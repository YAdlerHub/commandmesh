import { mkdirSync, mkdtempSync, realpathSync, statSync, symlinkSync } from 'node:fs';
import { createServer, connect, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '@aetheros/core/app';
import {
  MESH_API,
  type DeviceView,
  type Job,
  type JobEvent,
  type NodeInfo,
} from '@aetheros/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentClient } from './client.js';
import { runCli, parsePairLink, type Io } from './commands.js';
import { loadConfig } from './config.js';
import { TelemetrySampler } from './telemetry.js';

const OWNER = 'owner-token-for-agent-tests';
const NODE = process.execPath;
const tmp = (p: string): string => realpathSync.native(mkdtempSync(join(tmpdir(), p)));

async function until(
  cond: () => boolean | Promise<boolean>,
  what: string,
  ms = 10_000,
  detail?: () => string,
) {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}${detail ? `\n${detail()}` : ''}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** A TCP relay we can sever, to simulate a network drop without touching the agent or the core. */
class Relay {
  private readonly sockets = new Set<Socket>();
  private server: Server;
  port = 0;
  /** While true, new connections are refused (an outage, not just a blip). */
  blocked = false;
  constructor(private readonly targetPort: number) {
    this.server = createServer((client) => {
      if (this.blocked) return void client.destroy();
      const upstream = connect(this.targetPort, '127.0.0.1');
      this.sockets.add(client).add(upstream);
      client.pipe(upstream).pipe(client);
      const drop = (): void => {
        client.destroy();
        upstream.destroy();
      };
      client.on('error', drop);
      upstream.on('error', drop);
      client.on('close', drop);
      upstream.on('close', drop);
    });
  }
  async listen(): Promise<void> {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.port = (this.server.address() as { port: number }).port;
  }
  sever(): void {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
  }
  async close(): Promise<void> {
    this.sever();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

describe('agent ⇄ core, real sockets and real processes', { timeout: 45_000 }, () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let base: string;
  let port: number;
  let home: string;
  let root: string;
  const cleanup: (() => Promise<void> | void)[] = [];

  beforeEach(async () => {
    app = await buildApp({
      dbFile: ':memory:',
      dataDir: tmp('core-'),
      ownerToken: OWNER,
      hub: { heartbeatMs: 60_000 },
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    port = (app.server.address() as { port: number }).port;
    base = `http://127.0.0.1:${port}`;
    home = tmp('agent-home-');
    root = tmp('agent-root-');
  });

  afterEach(async () => {
    for (const fn of cleanup.splice(0).reverse()) await fn();
    await app.close();
  });

  const owner = async <T>(path: string, init: { method?: string; body?: unknown } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${OWNER}`,
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
  };

  const io = (stop?: Promise<void>): Io & { stdout: string[]; stderr: string[] } => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    return {
      stdout,
      stderr,
      out: (l) => stdout.push(l),
      err: (l) => stderr.push(l),
      env: { AETHEROS_AGENT_HOME: home },
      untilStopped: () => stop ?? new Promise<void>(() => undefined),
    };
  };

  const newCode = async (): Promise<string> =>
    (await owner<{ code: string }>(MESH_API.pairing, { method: 'POST', body: {} })).body.code;

  async function pairViaCli(extra: string[] = []): Promise<void> {
    const out = io();
    const code = await runCli(
      [
        'pair',
        '--url',
        base,
        '--code',
        await newCode(),
        '--name',
        'test-node',
        '--allow',
        root,
        ...extra,
      ],
      out,
    );
    expect(out.stderr).toEqual([]);
    expect(code).toBe(0);
  }

  const devices = async () => (await owner<DeviceView[]>(MESH_API.devices)).body;
  const jobEvents = async (id: string) =>
    (await owner<JobEvent[]>(`${MESH_API.jobs}/${id}/events`)).body;
  const getJob = async (id: string) => (await owner<Job>(`${MESH_API.jobs}/${id}`)).body;
  const textOf = (events: JobEvent[], stream?: JobEvent['stream']) =>
    events
      .filter((e) => !stream || e.stream === stream)
      .map((e) => e.data)
      .join('');

  function startAgent(
    url = base,
    overrides: Partial<ConstructorParameters<typeof AgentClient>[0]> = {},
  ) {
    const config = loadConfig(home)!;
    const events: string[] = [];
    const states: string[] = [];
    let fatal: string | undefined;
    const client = new AgentClient({
      serverUrl: url,
      token: config.token,
      scan: () =>
        Promise.resolve({
          hostname: 'test-node',
          platform: process.platform,
          arch: process.arch,
          osRelease: 'test',
          agentVersion: '0.1.0',
          hardware: { cpuModel: 'Test CPU', cpuCores: 4, memoryTotalBytes: 8 * 2 ** 30, gpus: [] },
          tools: [],
          ollama: { reachable: false, models: [] },
          allowedRoots: config.allowedRoots,
        } satisfies NodeInfo),
      runner: { roots: config.allowedRoots },
      sampler: new TelemetrySampler(),
      telemetryMs: 100,
      backoffMs: { min: 20, max: 100 },
      log: (l) => events.push(l),
      onFatal: (r) => (fatal = r),
      onState: (s) => states.push(s),
      ...overrides,
    });
    cleanup.push(() => client.stop());
    client.start();
    return { client, events, states, fatal: () => fatal, deviceId: config.deviceId };
  }

  describe('pairing through the CLI', () => {
    it('stores a 0600 config with the token and the allowed directory', async () => {
      await pairViaCli();
      const config = loadConfig(home)!;
      expect(config).toMatchObject({ name: 'test-node', serverUrl: base, allowedRoots: [root] });
      expect(config.token).toMatch(/^aeos_/);
      if (process.platform !== 'win32') {
        expect(statSync(join(home, 'config.json')).mode & 0o777).toBe(0o600);
      }
      expect((await devices()).map((d) => d.name)).toEqual(['test-node']);
    });

    it('explains a wrong code, an unreachable server and a missing flag in plain language', async () => {
      const wrong = io();
      expect(await runCli(['pair', '--url', base, '--code', 'AAAA-BBBB'], wrong)).toBe(1);
      expect(wrong.stderr.join(' ')).toMatch(/Pairing failed/);
      expect(loadConfig(home)).toBeUndefined();

      const down = io();
      expect(
        await runCli(['pair', '--url', 'http://127.0.0.1:1', '--code', 'AAAA-BBBB'], down),
      ).toBe(1);
      expect(down.stderr.join(' ')).toMatch(/Could not reach/);

      const missing = io();
      expect(await runCli(['pair', '--url', base], missing)).toBe(1);
      expect(missing.stderr.join(' ')).toMatch(/Missing --code/);
    });

    it('pairs from a commandmesh:// link, as a scanned QR code would supply', async () => {
      const code = await newCode();
      const out = io();
      const link = `commandmesh://pair?u=${encodeURIComponent(base)}&c=${code}`;
      expect(parsePairLink(link)).toEqual({ url: base, code });
      expect(await runCli(['pair', '--link', link, '--name', 'via-link'], out)).toBe(0);
      expect(loadConfig(home)?.name).toBe('via-link');
      expect(() => parsePairLink('https://example.com')).toThrow(/not a CommandMesh pairing link/);
    });

    it('a pairing code is single use', async () => {
      const code = await newCode();
      expect(await runCli(['pair', '--url', base, '--code', code, '--name', 'a'], io())).toBe(0);
      const second = io();
      expect(await runCli(['pair', '--url', base, '--code', code, '--name', 'b'], second)).toBe(1);
      expect(second.stderr.join(' ')).toMatch(/Pairing failed/);
    });

    it('allow rejects a directory that does not exist and persists one that does', async () => {
      await pairViaCli();
      const extra = tmp('extra-');
      const out = io();
      expect(await runCli(['allow', extra], out)).toBe(0);
      expect(loadConfig(home)?.allowedRoots).toEqual([root, extra]);
      const bad = io();
      expect(await runCli(['allow', join(extra, 'nope')], bad)).toBe(1);
      expect(bad.stderr.join(' ')).toMatch(/does not exist/);
    });

    it('allow --replace makes the allowlist exactly the given directories, including none', async () => {
      await pairViaCli();
      const other = tmp('other-');
      expect(await runCli(['allow', '--replace', other], io())).toBe(0);
      expect(loadConfig(home)?.allowedRoots).toEqual([other]); // the pairing-time root is gone
      const out = io();
      expect(await runCli(['allow', '--replace'], out)).toBe(0);
      expect(loadConfig(home)?.allowedRoots).toEqual([]);
      expect(out.stdout.join(' ')).toMatch(/Every job is refused/);
      const bad = io();
      expect(await runCli(['allow', '--replace', join(other, 'nope')], bad)).toBe(1);
      expect(loadConfig(home)?.allowedRoots).toEqual([]); // a bad path changes nothing
    });

    it('run before pairing says how to pair', async () => {
      const out = io();
      expect(await runCli(['run'], out)).toBe(1);
      expect(out.stderr.join(' ')).toMatch(/not paired yet/);
    });
  });

  describe('running jobs', () => {
    it(
      '`run` brings the node online with real discovery, then executes a dispatched job',
      { timeout: 90_000 },
      async () => {
        await pairViaCli();
        let stop!: () => void;
        const stopped = new Promise<void>((r) => (stop = r));
        const out = io(stopped);
        const running = runCli(['run'], out);
        cleanup.push(async () => {
          stop();
          await running;
        });
        // Real discovery is slow on a cold Windows machine (PowerShell, npm.cmd), so allow for it and
        // show what the agent printed if it still does not arrive.
        await until(
          async () => (await devices())[0]?.online === true,
          'node online',
          40_000,
          () => [...out.stdout, ...out.stderr].join('\n'),
        );
        const device = (await devices())[0]!;
        expect(device.info?.hardware.cpuCores).toBeGreaterThan(0);
        expect(device.info?.tools.some((t) => t.id === 'node' && t.status === 'installed')).toBe(
          true,
        );
        expect(device.info?.allowedRoots).toEqual([root]);
        await until(async () => (await devices())[0]?.telemetry !== null, 'telemetry');

        const dispatched = await owner<Job>(MESH_API.jobs, {
          method: 'POST',
          body: {
            nodeId: device.id,
            spec: {
              kind: 'exec',
              command: NODE,
              args: ['-e', "console.log('hello from the node')"],
              cwd: root,
            },
          },
        });
        expect(dispatched.status).toBe(201);
        await until(
          async () => (await getJob(dispatched.body.id)).status === 'succeeded',
          'job success',
        );
        expect(textOf(await jobEvents(dispatched.body.id), 'stdout')).toContain(
          'hello from the node',
        );
        expect((await getJob(dispatched.body.id)).exitCode).toBe(0);

        stop();
        expect(await running).toBe(0);
        await until(async () => (await devices())[0]?.online === false, 'node offline after stop');
      },
    );

    it('refuses a cwd outside the allowed roots at the core, and a symlink escape at the node', async () => {
      await pairViaCli();
      const agent = startAgent();
      await until(async () => (await devices())[0]?.online === true, 'online');
      const nodeId = agent.deviceId;
      const outside = tmp('outside-');
      const spec = (cwd: string) => ({
        kind: 'exec' as const,
        command: NODE,
        args: ['-e', "console.log('should not run')"],
        cwd,
      });

      const refused = await owner<{ error: string }>(MESH_API.jobs, {
        method: 'POST',
        body: { nodeId, spec: spec(outside) },
      });
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(refused.status).toBeLessThan(500);

      const link = join(root, 'escape');
      let linked = true;
      try {
        symlinkSync(outside, link, 'dir');
      } catch {
        linked = false; // no symlink privilege on this host
      }
      if (linked) {
        const escaped = await owner<Job>(MESH_API.jobs, {
          method: 'POST',
          body: { nodeId, spec: spec(link) },
        });
        expect(escaped.status).toBe(201); // lexically inside the root, so the core lets it through…
        await until(
          async () => (await getJob(escaped.body.id)).status === 'failed',
          'node refusal',
        );
        const events = await jobEvents(escaped.body.id); // …and the node refuses after resolving the link
        expect(textOf(events, 'system')).toMatch(/outside this node's allowed directories/);
        expect(textOf(events, 'stdout')).not.toContain('should not run');
      }
    });

    it('cancels a long-running job and the core records it as cancelled', async () => {
      await pairViaCli();
      const agent = startAgent();
      await until(async () => (await devices())[0]?.online === true, 'online');
      const job = (
        await owner<Job>(MESH_API.jobs, {
          method: 'POST',
          body: {
            nodeId: agent.deviceId,
            spec: {
              kind: 'exec',
              command: NODE,
              args: ['-e', "console.log('started'); setInterval(()=>{},1000)"],
              cwd: root,
            },
          },
        })
      ).body;
      await until(
        async () => textOf(await jobEvents(job.id), 'stdout').includes('started'),
        'job output',
      );
      const cancelled = await owner<Job>(`${MESH_API.jobs}/${job.id}/cancel`, {
        method: 'POST',
        body: {},
      });
      expect(cancelled.status).toBeLessThan(300);
      await until(async () => (await getJob(job.id)).status === 'cancelled', 'cancelled');
    });

    it('runs inside an isolated git worktree on the node', async () => {
      await pairViaCli();
      const repo = join(root, 'repo');
      mkdirSync(repo);
      const { execFileSync } = await import('node:child_process');
      const git = (...a: string[]) =>
        execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo });
      git('init', '-q');
      git('commit', '-q', '--allow-empty', '-m', 'init');
      const agent = startAgent();
      await until(async () => (await devices())[0]?.online === true, 'online');
      const job = (
        await owner<Job>(MESH_API.jobs, {
          method: 'POST',
          body: {
            nodeId: agent.deviceId,
            spec: {
              kind: 'exec',
              command: NODE,
              args: ['-e', 'console.log(process.cwd())'],
              cwd: repo,
              worktree: { repo },
            },
          },
        })
      ).body;
      await until(async () => (await getJob(job.id)).status === 'succeeded', 'success', 20_000);
      expect(textOf(await jobEvents(job.id), 'stdout')).toContain('.aetheros-worktrees');
    });
  });

  describe('resilience', () => {
    it('survives a network drop mid-job: the agent reconnects and the core ends up with every event exactly once, in order', async () => {
      await pairViaCli();
      const relay = new Relay(port);
      await relay.listen();
      cleanup.push(() => relay.close());
      const agent = startAgent(`http://127.0.0.1:${relay.port}`);
      await until(async () => (await devices())[0]?.online === true, 'online via relay');

      // Prints 30 numbered lines over ~3 s, then exits.
      const script =
        "let i=0; const t=setInterval(()=>{ console.log('line '+(++i)); if(i===30){clearInterval(t)} },100)";
      const job = (
        await owner<Job>(MESH_API.jobs, {
          method: 'POST',
          body: {
            nodeId: agent.deviceId,
            spec: { kind: 'exec', command: NODE, args: ['-e', script], cwd: root },
          },
        })
      ).body;
      await until(
        async () => textOf(await jobEvents(job.id), 'stdout').includes('line 5'),
        'early output',
      );

      const before = agent.states.length;
      relay.blocked = true;
      relay.sever(); // the network goes away while the job keeps running on the node…
      await new Promise((r) => setTimeout(r, 900)); // …long enough to miss ~9 lines of output
      const during = textOf(await jobEvents(job.id), 'stdout');
      relay.blocked = false;
      await until(() => agent.states.slice(before).includes('online'), 'agent reconnects', 15_000);
      expect(agent.states.slice(before)).toContain('offline');
      expect(during).not.toContain('line 12'); // proves the core really was missing output
      await until(
        async () => (await getJob(job.id)).status === 'succeeded',
        'job completes',
        20_000,
      );

      const events = await jobEvents(job.id);
      const seqs = events.map((e) => e.seq);
      expect(seqs).toEqual(seqs.map((_, i) => i + 1)); // no gaps, no duplicates
      const lines = textOf(events, 'stdout')
        .split('\n')
        .filter((l) => l.startsWith('line '));
      expect(lines).toEqual(Array.from({ length: 30 }, (_, i) => `line ${i + 1}`)); // nothing lost, nothing doubled
      expect(agent.events.some((l) => /disconnected/.test(l))).toBe(true);
    });

    it('stops for good when the node is revoked, instead of reconnecting forever', async () => {
      await pairViaCli();
      const agent = startAgent();
      await until(async () => (await devices())[0]?.online === true, 'online');
      const revoked = await owner(`${MESH_API.devices}/${agent.deviceId}`, { method: 'DELETE' });
      expect(revoked.status).toBeLessThan(300);
      await until(() => agent.fatal() !== undefined, 'fatal notice');
      expect(agent.fatal()).toMatch(/revoked|rejected/i);
      expect(agent.client.status).toBe('stopped');
      await new Promise((r) => setTimeout(r, 400)); // give a buggy reconnect loop time to show itself
      expect(agent.client.status).toBe('stopped');
    });

    it('keeps retrying with backoff while the control plane is unreachable, then recovers', async () => {
      await pairViaCli();
      const relay = new Relay(port);
      await relay.listen();
      cleanup.push(() => relay.close());
      const agent = startAgent(`http://127.0.0.1:${relay.port}`);
      await until(() => agent.client.status === 'online', 'online');
      const before = agent.states.length;
      relay.sever();
      await until(() => agent.states.slice(before).includes('online'), 'back online', 15_000);
      expect(agent.states.slice(before)).toEqual(['offline', 'connecting', 'online']);
      expect((await devices())[0]?.online).toBe(true);
    });
  });
});
