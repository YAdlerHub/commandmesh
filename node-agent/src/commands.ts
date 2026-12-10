import { realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { MESH_API, PairResponseSchema, type PairResponse } from '@aetheros/shared';
import { AgentClient } from './client.js';
import { loadConfig, resolveAgentHome, saveConfig, type AgentConfig } from './config.js';
import { AGENT_VERSION, scanNode } from './discovery/scan.js';
import { resolveRoots } from './jobs/sandbox.js';
import { TelemetrySampler } from './telemetry.js';
import { hostname } from 'node:os';

export interface Io {
  out(line: string): void;
  err(line: string): void;
  env: NodeJS.ProcessEnv;
  /** Resolves when the process should end (signal). Injected so tests can end `run`. */
  untilStopped(): Promise<void>;
}

export const USAGE = `commandmesh-agent ${AGENT_VERSION}

Usage:
  commandmesh-agent pair --code <CODE> [--url <http://host:port>] [--name <name>] [--allow <dir>]...
  commandmesh-agent pair --link "commandmesh://pair?u=...&c=..." [--name <name>] [--allow <dir>]...
  commandmesh-agent allow <dir>...        Add directories jobs may run in
  commandmesh-agent allow --replace [<dir>...]   Make the list exactly these (none = refuse all jobs)
  commandmesh-agent allow --list
  commandmesh-agent run                   Connect to the control plane and wait for jobs
  commandmesh-agent scan                  Print what this machine has (JSON) and exit
  commandmesh-agent status                Show the saved pairing

Environment:
  AETHEROS_AGENT_HOME   where the pairing is stored (default: ~/.aetheros-agent)

Jobs run only inside allowed directories. With none configured, every job is refused.`;

class UsageError extends Error {}

export function parsePairLink(link: string): { url: string; code: string } {
  let parsed: URL;
  try {
    parsed = new URL(link);
  } catch {
    throw new UsageError('That is not a valid pairing link.');
  }
  const url = parsed.searchParams.get('u');
  const code = parsed.searchParams.get('c');
  if (parsed.protocol !== 'commandmesh:' || !url || !code) {
    throw new UsageError(
      'That is not a CommandMesh pairing link (expected commandmesh://pair?u=…&c=…).',
    );
  }
  return { url, code };
}

function normaliseRoot(dir: string): string {
  const abs = isAbsolute(dir) ? dir : resolve(dir);
  try {
    return realpathSync.native(abs);
  } catch {
    throw new UsageError(`"${dir}" does not exist, so it cannot be allowed.`);
  }
}

function mergeRoots(existing: readonly string[], add: readonly string[]): string[] {
  return [...new Set([...existing, ...add.map(normaliseRoot)])];
}

async function pairCommand(args: string[], io: Io): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      code: { type: 'string' },
      url: { type: 'string' },
      link: { type: 'string' },
      name: { type: 'string' },
      allow: { type: 'string', multiple: true },
    },
    strict: true,
  });
  let url = values.url;
  let code = values.code;
  if (values.link) ({ url, code } = parsePairLink(values.link));
  if (!url)
    throw new UsageError('Missing --url (the control plane address, e.g. http://127.0.0.1:4317).');
  if (!code) throw new UsageError('Missing --code (generate one in the Mesh view).');
  const name = values.name?.trim() || hostname() || 'node';
  const home = resolveAgentHome(io.env);
  const roots = mergeRoots([], values.allow ?? []);

  let response: Response;
  try {
    response = await fetch(new URL(MESH_API.pair, url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, name, kind: 'node' }),
    });
  } catch (err) {
    io.err(`Could not reach ${url}: ${(err as Error).message}`);
    return 1;
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    io.err(
      response.status === 429
        ? 'Too many wrong codes. Wait a minute and try again.'
        : `Pairing failed: ${body.message ?? `HTTP ${response.status}`}`,
    );
    return 1;
  }
  const paired: PairResponse = PairResponseSchema.parse(await response.json());
  const config: AgentConfig = {
    serverUrl: new URL(url).origin,
    deviceId: paired.deviceId,
    token: paired.token,
    name,
    allowedRoots: roots,
  };
  saveConfig(home, config);
  io.out(`Paired as "${name}" (${paired.deviceId}).`);
  io.out(
    roots.length
      ? `Allowed directories: ${roots.join(', ')}`
      : 'No allowed directories yet, so every job will be refused. Add one with: commandmesh-agent allow <dir>',
  );
  io.out('Start the agent with: commandmesh-agent run');
  return 0;
}

function requireConfig(io: Io): AgentConfig | undefined {
  const config = loadConfig(resolveAgentHome(io.env));
  if (!config)
    io.err('This machine is not paired yet. Run: commandmesh-agent pair --code <CODE> --url <URL>');
  return config;
}

function allowCommand(args: string[], io: Io): number {
  const { values, positionals } = parseArgs({
    args,
    options: { list: { type: 'boolean' }, replace: { type: 'boolean' } },
    allowPositionals: true,
    strict: true,
  });
  const config = requireConfig(io);
  if (!config) return 1;
  if (values.replace) {
    // Make the allowlist exactly these directories (none at all means every job is refused).
    const replaced = { ...config, allowedRoots: positionals.map(normaliseRoot) };
    saveConfig(resolveAgentHome(io.env), replaced);
    io.out(
      replaced.allowedRoots.length > 0
        ? `Allowed directories: ${replaced.allowedRoots.join(', ')}`
        : 'No allowed directories. Every job is refused.',
    );
    io.out('Restart the agent for this to take effect.');
    return 0;
  }
  if (values.list || positionals.length === 0) {
    if (config.allowedRoots.length === 0) io.out('No allowed directories. Every job is refused.');
    else for (const root of config.allowedRoots) io.out(root);
    return 0;
  }
  const next = { ...config, allowedRoots: mergeRoots(config.allowedRoots, positionals) };
  saveConfig(resolveAgentHome(io.env), next);
  io.out(`Allowed directories: ${next.allowedRoots.join(', ')}`);
  io.out('Restart the agent for this to take effect.');
  return 0;
}

async function runCommand(io: Io): Promise<number> {
  const config = requireConfig(io);
  if (!config) return 1;
  const roots = resolveRoots(config.allowedRoots);
  const missing = config.allowedRoots.length - roots.length;
  if (missing > 0)
    io.err(
      `Ignoring ${missing} allowed director${missing === 1 ? 'y' : 'ies'} that no longer exist.`,
    );
  io.out(`${config.name}: connecting to ${config.serverUrl}`);
  if (roots.length === 0)
    io.out('No allowed directories: jobs will be refused until you run "allow <dir>".');

  let fatal: string | undefined;
  const scan = () =>
    scanNode({
      allowedRoots: roots,
      ...(config.ollamaUrl ? { ollamaUrl: config.ollamaUrl } : {}),
    });
  const first = await scan();
  const client = new AgentClient({
    serverUrl: config.serverUrl,
    token: config.token,
    scan,
    sampler: new TelemetrySampler(
      undefined,
      first.hardware.gpus.some((g) => /nvidia/i.test(g.name)),
    ),
    runner: { roots, ...(config.ollamaUrl ? { ollamaUrl: config.ollamaUrl } : {}) },
    log: (line) => io.out(line),
    onFatal: (reason) => {
      fatal = reason;
    },
  });
  client.start();
  await Promise.race([
    io.untilStopped(),
    new Promise<void>((done) => {
      const timer = setInterval(() => {
        if (fatal) {
          clearInterval(timer);
          done();
        }
      }, 200);
    }),
  ]);
  await client.stop();
  if (fatal) {
    io.err(fatal);
    return 2;
  }
  return 0;
}

async function scanCommand(io: Io): Promise<number> {
  const config = loadConfig(resolveAgentHome(io.env));
  const info = await scanNode({
    allowedRoots: resolveRoots(config?.allowedRoots ?? []),
    ...(config?.ollamaUrl ? { ollamaUrl: config.ollamaUrl } : {}),
  });
  io.out(JSON.stringify(info, null, 2));
  return 0;
}

function statusCommand(io: Io): number {
  const config = requireConfig(io);
  if (!config) return 1;
  io.out(`name:     ${config.name}`);
  io.out(`device:   ${config.deviceId}`);
  io.out(`server:   ${config.serverUrl}`);
  io.out(`allowed:  ${config.allowedRoots.join(', ') || '(none; every job is refused)'}`);
  return 0;
}

/** Returns the process exit code. Never throws for user mistakes. */
export async function runCli(argv: string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'pair':
        return await pairCommand(rest, io);
      case 'allow':
        return allowCommand(rest, io);
      case 'run':
        return await runCommand(io);
      case 'scan':
        return await scanCommand(io);
      case 'status':
        return statusCommand(io);
      case undefined:
      case 'help':
      case '--help':
      case '-h':
        io.out(USAGE);
        return command === undefined ? 1 : 0;
      case '--version':
      case '-v':
        io.out(AGENT_VERSION);
        return 0;
      default:
        io.err(`Unknown command "${command}".\n\n${USAGE}`);
        return 1;
    }
  } catch (err) {
    if (err instanceof UsageError) {
      io.err(err.message);
      return 1;
    }
    const code = (err as NodeJS.ErrnoException).code;
    if (
      code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ||
      code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE'
    ) {
      io.err(`${(err as Error).message}\n\n${USAGE}`);
      return 1;
    }
    io.err(`Unexpected error: ${(err as Error).message}`);
    return 1;
  }
}
