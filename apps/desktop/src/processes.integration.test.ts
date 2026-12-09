import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MESH_API, type DeviceView, type Job } from '@aetheros/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentController } from './agent.js';
import { DaemonController, pickPort, type DaemonInfo } from './daemon.js';

const root = (rel: string): string => fileURLToPath(new URL(`../../../${rel}`, import.meta.url));
const CORE = root('core/dist/main.js');
const AGENT = root('node-agent/dist/cli.js');
const NODE = process.execPath;
const tmp = (p: string): string => realpathSync.native(mkdtempSync(join(tmpdir(), p)));

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function until(
  cond: () => boolean | Promise<boolean>,
  what: string,
  ms = 30_000,
  detail?: () => Promise<string> | string,
) {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}${detail ? `\n${await detail()}` : ''}`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function startDaemon(over: { port?: number; dataDir?: string } = {}) {
  const dataDir = over.dataDir ?? tmp('d-data-');
  const port = over.port ?? (await pickPort(0));
  const daemon = new DaemonController({
    execPath: NODE,
    script: CORE,
    webDir: tmp('d-web-'),
    dataDir,
    port,
  });
  const info = await daemon.start();
  cleanup.push(() => daemon.stop());
  return { daemon, info, dataDir, port };
}

const api = async <T>(
  info: DaemonInfo,
  path: string,
  init: { method?: string; body?: unknown } = {},
) => {
  const res = await fetch(`${info.url}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${info.token}`,
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
};

function makeAgent(getInfo: () => DaemonInfo, roots: () => string[], home = tmp('d-agent-')) {
  const statuses: string[] = [];
  const agent = new AgentController({
    execPath: NODE,
    script: AGENT,
    agentHome: home,
    daemon: getInfo,
    roots,
    nodeName: () => 'desktop-test',
    onStatus: (s) => statuses.push(`${s.state}:${s.detail ?? ''}`),
  });
  cleanup.push(() => agent.stop());
  return { agent, home, statuses };
}

const devices = async (info: DaemonInfo) => (await api<DeviceView[]>(info, MESH_API.devices)).body;

describe('DaemonController', { timeout: 60_000 }, () => {
  it('starts the real daemon, returns its URL and owner token, and frees the port on stop', async () => {
    const { daemon, info, port } = await startDaemon();
    expect(info.url).toBe(`http://127.0.0.1:${port}`);
    expect(info.token.length).toBeGreaterThanOrEqual(32);
    expect((await fetch(`${info.url}/api/v1/health`)).status).toBe(200);
    // The token really authorises the owner API.
    expect((await api(info, MESH_API.devices)).status).toBe(200);
    await daemon.stop();
    await expect(fetch(`${info.url}/api/v1/health`)).rejects.toThrow();
    await expect(pickPort(port)).resolves.toBe(port); // the port is free again
  });

  it('falls back to another port when the preferred one is taken', async () => {
    const first = await startDaemon();
    const second = await pickPort(first.port);
    expect(second).not.toBe(first.port);
  });

  it('reports why it could not start, with the daemon output', async () => {
    const daemon = new DaemonController({
      execPath: NODE,
      script: join(tmp('d-nope-'), 'missing.js'),
      webDir: tmp('d-web-'),
      dataDir: tmp('d-data-'),
      port: await pickPort(0),
    });
    await expect(daemon.start(4000)).rejects.toThrow(/daemon/i);
  });

  it('exits when the process that started it disappears (no orphans holding the port)', async () => {
    if (process.platform === 'win32') return; // exercised through the same IPC path; kill semantics differ
    const port = await pickPort(0);
    const parent = spawn(
      NODE,
      [
        '-e',
        `const {spawn}=require('child_process');
         const c=spawn(process.execPath,['--disable-warning=ExperimentalWarning',${JSON.stringify(CORE)}],
           {stdio:['ignore','ignore','ignore','ipc'],env:{...process.env,AETHEROS_PORT:'${port}',AETHEROS_DATA_DIR:${JSON.stringify(tmp('orph-'))},AETHEROS_WEB_DIR:${JSON.stringify(tmp('orph-web-'))}}});
         console.log(c.pid); setInterval(()=>{},1000);`,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    let out = '';
    parent.stdout.on('data', (d: Buffer) => (out += d.toString()));
    await until(() => /\d+\n/.test(out), 'daemon pid');
    const daemonPid = Number(out.trim());
    await until(
      async () =>
        (await fetch(`http://127.0.0.1:${port}/api/v1/health`).catch(() => ({ ok: false }))).ok,
      'daemon up',
    );
    cleanup.push(() => {
      try {
        process.kill(daemonPid, 'SIGKILL');
      } catch {
        /* gone */
      }
    });
    parent.kill('SIGKILL'); // the "desktop app" crashes
    await until(
      () => {
        try {
          process.kill(daemonPid, 0);
          return false;
        } catch {
          return true;
        }
      },
      'daemon to exit after its parent died',
      10_000,
    );
  });
});

describe('AgentController', { timeout: 120_000 }, () => {
  it('pairs the local agent on first start, connects, and runs a job inside an allowed folder only', async () => {
    const { info } = await startDaemon();
    const allowed = tmp('d-allowed-');
    const outside = tmp('d-outside-');
    const { agent, statuses } = makeAgent(
      () => info,
      () => [allowed],
    );

    // Even before pairing, the status names the node the way it will appear in the mesh.
    expect(agent.status()).toMatchObject({
      state: 'stopped',
      paired: false,
      nodeName: 'desktop-test',
    });
    await agent.start();
    await until(() => agent.status().state === 'running', 'running');
    expect(agent.status()).toMatchObject({ paired: true, nodeName: 'desktop-test' });
    expect(statuses.some((s) => s.startsWith('starting'))).toBe(true);

    const [device] = await devices(info);
    expect(device).toMatchObject({ name: 'desktop-test', online: true });
    expect(device?.info?.allowedRoots).toEqual([allowed]);

    const dispatch = (cwd: string) =>
      api<Job & { error?: string }>(info, MESH_API.jobs, {
        method: 'POST',
        body: {
          nodeId: device!.id,
          spec: { kind: 'exec', command: NODE, args: ['-e', "console.log('ran-' + (6*7))"], cwd },
        },
      });

    const posted = await dispatch(allowed);
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    const job = async () => (await api<Job>(info, `${MESH_API.jobs}/${posted.body.id}`)).body;
    await until(
      async () => ['succeeded', 'failed', 'cancelled'].includes((await job()).status),
      'job end',
      30_000,
      async () => `${JSON.stringify(await job())}\n${statuses.join('\n')}`,
    );
    expect((await job()).status).toBe('succeeded');

    // The control plane refuses a folder outside the node's allowlist before sending anything.
    const refused = await dispatch(outside);
    expect(refused.status).toBe(400);
    expect(refused.body.error).toBe('outside_allowed_roots');
  });

  it('stop() takes the node offline and a second start() reuses the same pairing', async () => {
    const { info } = await startDaemon();
    const { agent } = makeAgent(
      () => info,
      () => [],
    );
    await agent.start();
    await until(() => agent.status().state === 'running', 'running');
    const id = (await devices(info))[0]!.id;
    await agent.stop();
    expect(agent.status()).toMatchObject({ state: 'stopped', pid: null, paired: true });
    await until(async () => (await devices(info))[0]?.online === false, 'offline');
    await agent.start();
    await until(() => agent.status().state === 'running', 'running again');
    const after = await devices(info);
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe(id);
  });

  it('applies a changed folder list by restarting the agent: the removed folder is refused afterwards', async () => {
    const { info } = await startDaemon();
    const a = tmp('d-a-');
    const b = tmp('d-b-');
    let roots = [a, b];
    const { agent } = makeAgent(
      () => info,
      () => roots,
    );
    await agent.start();
    await until(() => agent.status().state === 'running', 'running');
    expect((await devices(info))[0]?.info?.allowedRoots).toEqual([a, b]);

    roots = [a];
    await agent.syncRoots();
    await until(async () => {
      const d = (await devices(info))[0];
      return d?.online === true && d.info?.allowedRoots.length === 1;
    }, 'new folder list');
    expect((await devices(info))[0]?.info?.allowedRoots).toEqual([a]);
    // The daemon sees the node before the agent's own status flips from "starting" (slow on Windows).
    await until(() => agent.status().state === 'running', 'running after the folder change');
  });

  it('does not silently re-pair a node the owner revoked on purpose', async () => {
    const { info } = await startDaemon();
    const { agent } = makeAgent(
      () => info,
      () => [],
    );
    await agent.start();
    await until(() => agent.status().state === 'running', 'running');
    const id = (await devices(info))[0]!.id;
    await api(info, `${MESH_API.devices}/${id}`, { method: 'DELETE' });
    await until(() => agent.status().state === 'stopped', 'stopped after revoke');
    expect(agent.status()).toMatchObject({ paired: false });
    expect(agent.status().detail).toMatch(/revoked/i);
    expect(await devices(info)).toEqual([]); // nothing came back by itself
    // An explicit start pairs afresh, as a new device.
    await agent.start();
    await until(() => agent.status().state === 'running', 'running again');
    const again = await devices(info);
    expect(again).toHaveLength(1);
    expect(again[0]?.id).not.toBe(id);
  });

  it('pairs again, once, when the daemon was reset and no longer knows its token', async () => {
    const first = await startDaemon();
    const { agent, home } = makeAgent(
      () => current,
      () => [],
    );
    let current: DaemonInfo = first.info;
    await agent.start();
    await until(() => agent.status().state === 'running', 'running');
    await agent.stop();
    await first.daemon.stop();

    // Same address, brand new database: the saved token means nothing to it any more.
    const second = await startDaemon({ port: first.port, dataDir: tmp('d-reset-') });
    current = second.info;
    expect(existsSync(join(home, 'config.json'))).toBe(true);
    await agent.start();
    await until(
      async () => agent.status().state === 'running' && (await devices(second.info)).length === 1,
      'running after re-pair',
    );
    expect((await devices(second.info))[0]).toMatchObject({ name: 'desktop-test', online: true });
  });

  it('follows the daemon to a new port when it restarts on the same data', async () => {
    const first = await startDaemon();
    let current: DaemonInfo = first.info;
    const { agent } = makeAgent(
      () => current,
      () => [],
    );
    await agent.start();
    await until(() => agent.status().state === 'running', 'running');
    const id = (await devices(first.info))[0]!.id;
    await agent.stop();
    await first.daemon.stop();

    mkdirSync(first.dataDir, { recursive: true });
    const second = await startDaemon({ dataDir: first.dataDir }); // new random port, same database
    expect(second.port).not.toBe(first.port);
    current = second.info;
    await agent.start();
    await until(() => agent.status().state === 'running', 'running on the new port');
    const list = await devices(second.info);
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe(id); // the same device, not a new pairing
  });

  it('reports a clear failure when the daemon cannot be reached for pairing', async () => {
    const { agent } = makeAgent(
      () => ({ url: 'http://127.0.0.1:9', token: 'x'.repeat(40) }),
      () => [],
    );
    await agent.start();
    expect(agent.status().state).toBe('failed');
    expect(agent.status().detail).toBeTruthy();
    expect(agent.status().paired).toBe(false);
  });
});
