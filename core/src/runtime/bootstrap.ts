import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';
import { processEnvironment, resolveCommand, type Command } from '@aetheros/local-runtime';
import { ControlError } from '../control-errors.js';

const catalog = [
  { id: 'codex', name: 'OpenAI Codex', winget: 'OpenAI.Codex' },
  { id: 'claude', name: 'Claude Code', winget: 'Anthropic.ClaudeCode' },
  { id: 'agy', name: 'Antigravity CLI', winget: 'Google.AntigravityCLI' },
  { id: 'gemini', name: 'Gemini CLI (legacy)', winget: '' },
  { id: 'ollama', name: 'Ollama', winget: 'Ollama.Ollama' },
  { id: 'docker', name: 'Docker Desktop', winget: 'Docker.DockerDesktop' },
  { id: 'node', name: 'Node.js LTS', winget: 'OpenJS.NodeJS.LTS' },
] as const;
type Action = 'install' | 'update';
export interface RuntimeOption {
  id: string;
  name: string;
  action: Action;
  available: boolean;
  reason?: string;
}
export interface BootstrapJob {
  id: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  output: string;
}
type Runner = (
  command: Command,
  args: readonly string[],
  cwd: string,
  signal: AbortSignal,
  emit: (text: string) => void,
) => Promise<number>;
const run: Runner = (cmd, args, cwd, signal, emit) =>
  new Promise((resolve, reject) => {
    const proc = spawn(cmd.file, [...(cmd.prefix ?? []), ...args], {
      cwd,
      signal,
      env: processEnvironment(),
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [proc.stdout, proc.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (text: string) => emit(text));
    }
    proc.once('error', reject);
    proc.once('close', (code) => resolve(code ?? -1));
  });
const conflict = (msg: string) => new ControlError(409, 'bootstrap_unavailable', msg);
const sanitized = (text: string) => stripVTControlCharacters(text).replace(/[^\P{Cc}\n\t]/gu, '');

/** Desktop-only dispatcher. Callers supply a logical option and action, never an executable,
 * package, argument list, URL, registry, working directory or environment from the network. */
export function createBootstrap(
  workspaceDir: () => string,
  deps: {
    platform?: NodeJS.Platform;
    resolve?: typeof resolveCommand;
    run?: Runner;
  } = {},
) {
  const platform = deps.platform ?? process.platform,
    resolve = deps.resolve ?? resolveCommand,
    runner = deps.run ?? run;
  const jobs = new Map<string, BootstrapJob>();
  const active = new Map<string, AbortController>();
  async function options(): Promise<RuntimeOption[]> {
    const [winget, npm] = await Promise.all([
      platform === 'win32' ? resolve('winget') : undefined,
      resolve('npm'),
    ]);
    return Promise.all(
      catalog.map(async (item) => {
        const installed = await resolve(item.id);
        const available = !!(item.winget ? winget : npm);
        return {
          id: item.id,
          name: item.name,
          action: installed ? 'update' : 'install',
          available,
          ...(!available
            ? {
                reason: item.winget
                  ? 'Requires Windows and the winget package manager.'
                  : 'Requires npm on this machine.',
              }
            : {}),
        };
      }),
    );
  }
  function launch(cmd: Command, args: string[], label: string) {
    if (active.size) throw conflict('Another installer or model pull is in progress.');
    while (jobs.size >= 40) jobs.delete(jobs.keys().next().value!);
    const job: BootstrapJob = { id: randomUUID(), status: 'running', output: label + '\n' };
    const cwd = workspaceDir();
    const controller = new AbortController();
    const emit = (s: string) => {
      job.output = (job.output + sanitized(s)).slice(-12_000);
    };
    active.set(job.id, controller);
    jobs.set(job.id, job);
    const deadline = setTimeout(() => controller.abort(), 30 * 60_000);
    deadline.unref();
    void runner(cmd, args, cwd, controller.signal, emit)
      .then((code) => {
        if (controller.signal.aborted) return;
        job.status = code === 0 ? 'done' : 'failed';
        emit('\nProcess exited with code ' + code + '.');
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          job.status = 'failed';
          emit('\nCould not run the selected installer.');
        }
      })
      .finally(() => {
        clearTimeout(deadline);
        if (controller.signal.aborted) {
          job.status = 'cancelled';
          emit(
            '\nStopped waiting. External installers may finish independently; verify installed state.',
          );
        }
        active.delete(job.id);
      });
    return { ...job };
  }
  return {
    options,
    async start(id: string, action: string) {
      const spec = catalog.find((c) => c.id === id);
      if (!spec || (action !== 'install' && action !== 'update'))
        throw new ControlError(
          400,
          'unknown_installer',
          'Select an allowlisted installer and operation.',
        );
      if (spec.winget && platform !== 'win32')
        throw conflict('This installer requires Windows and winget.');
      const [manager, installed] = await Promise.all([
        resolve(spec.winget ? 'winget' : 'npm'),
        resolve(spec.id),
      ]);
      if (!manager) throw conflict('Required package manager was not found on this machine.');
      if (action !== (installed ? 'update' : 'install'))
        throw conflict('Installed state changed. Refresh the runtime options.');
      const args = spec.winget
        ? [
            action === 'install' ? 'install' : 'upgrade',
            '--id',
            spec.winget,
            '--exact',
            '--source',
            'winget',
            '--accept-package-agreements',
            '--accept-source-agreements',
            '--disable-interactivity',
          ]
        : [
            'install',
            '--global',
            '--registry=https://registry.npmjs.org/',
            '@google/gemini-cli@latest',
          ];
      return launch(
        manager,
        args,
        `${action === 'install' ? 'Installing' : 'Updating'} ${spec.name}.`,
      );
    },
    async pull(modelName: string) {
      if (!/^[a-z0-9][a-z0-9_-]{0,62}(?::[a-z0-9][a-z0-9_.-]{0,62})?$/i.test(modelName))
        throw new ControlError(
          400,
          'invalid_model',
          'Use an Ollama library model name with an optional tag; registry URLs and paths are not allowed.',
        );
      const cmd = await resolve('ollama');
      if (!cmd) throw conflict('Ollama CLI was not found on this machine.');
      return launch(cmd, ['pull', modelName], 'Pulling Ollama model ' + modelName + '.');
    },
    get(id: string) {
      const j = jobs.get(id);
      if (!j) throw new ControlError(404, 'not_found', 'Runtime job not found.');
      return { ...j };
    },
    cancel(id: string) {
      const ctrl = active.get(id);
      if (!ctrl) throw conflict('Runtime job is not running.');
      ctrl.abort();
      const j = jobs.get(id)!;
      j.status = 'cancelled';
      return { ...j };
    },
    close() {
      for (const ctrl of active.values()) ctrl.abort();
    },
  };
}
