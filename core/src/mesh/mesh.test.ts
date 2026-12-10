import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import {
  MESH_API,
  MESH_CLOSE,
  decodeFrame,
  type CoreToNode,
  type DeviceView,
  type Job,
  type JobEvent,
  type NodeInfo,
  type NodeToCore,
  type UiEvent,
} from '@aetheros/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../app.js';

const OWNER = 'owner-token-for-tests';

const INFO: NodeInfo = {
  hostname: 'desk-pc',
  platform: 'linux',
  arch: 'x64',
  osRelease: '6.1',
  agentVersion: '0.1.0',
  hardware: { cpuModel: 'Test CPU', cpuCores: 8, memoryTotalBytes: 16 * 2 ** 30, gpus: [] },
  tools: [],
  ollama: { reachable: false, models: [] },
  allowedRoots: ['/work'],
};

async function until(cond: () => boolean, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

class FakeNode {
  readonly received: CoreToNode[] = [];
  closeCode: number | undefined;
  private socket!: WebSocket;
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  async connect(): Promise<void> {
    this.socket = new WebSocket(this.url, { headers: { authorization: `Bearer ${this.token}` } });
    this.socket.on('message', (raw) =>
      this.received.push(JSON.parse(decodeFrame(raw)) as CoreToNode),
    );
    this.socket.on('close', (code) => (this.closeCode = code));
    await new Promise<void>((resolve, reject) => {
      this.socket.once('open', () => resolve());
      this.socket.once('error', reject);
      this.socket.once('unexpected-response', (_req, res) =>
        reject(new Error(`HTTP ${res.statusCode}`)),
      );
    });
  }
  send(message: NodeToCore): void {
    this.socket.send(JSON.stringify(message));
  }
  hello(resume: { jobId: string; lastSeq: number }[] = [], runningJobIds: string[] = []): void {
    this.send({ type: 'hello', info: INFO, resume, runningJobIds });
  }
  of<T extends CoreToNode['type']>(type: T): Extract<CoreToNode, { type: T }>[] {
    return this.received.filter((m): m is Extract<CoreToNode, { type: T }> => m.type === type);
  }
  close(): void {
    this.socket.close();
  }
}

describe('mesh hub over real sockets', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let http: string;
  let ws: string;
  let now: number;
  const nodes: FakeNode[] = [];

  beforeEach(async () => {
    now = Date.parse('2026-01-01T00:00:00.000Z');
    app = await buildApp({
      dbFile: ':memory:',
      dataDir: tmpdir(),
      ownerToken: OWNER,
      now: () => new Date(now),
      hub: { pairingTtlMs: 60_000, heartbeatMs: 60_000 },
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    http = `http://127.0.0.1:${port}`;
    ws = `ws://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    for (const n of nodes.splice(0)) n.close();
    await app.close();
  });

  const api = async <T>(
    path: string,
    init: {
      method?: string;
      body?: unknown;
      token?: string | null;
      headers?: Record<string, string>;
    } = {},
  ): Promise<{ status: number; body: T }> => {
    const res = await fetch(`${http}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.token === null ? {} : { authorization: `Bearer ${init.token ?? OWNER}` }),
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
  };

  async function pairNode(name = 'desk-pc'): Promise<{ deviceId: string; token: string }> {
    const code = (await api<{ code: string }>(MESH_API.pairing, { method: 'POST', body: {} })).body
      .code;
    const paired = await api<{ deviceId: string; token: string }>(MESH_API.pair, {
      method: 'POST',
      token: null,
      body: { code, name, kind: 'node' },
    });
    expect(paired.status).toBe(201);
    return paired.body;
  }

  async function onlineNode(
    name = 'desk-pc',
  ): Promise<{ node: FakeNode; deviceId: string; token: string }> {
    const { deviceId, token } = await pairNode(name);
    const node = new FakeNode(`${ws}/ws/mesh`, token);
    nodes.push(node);
    await node.connect();
    node.hello();
    await until(() => node.of('welcome').length === 1, 'welcome');
    return { node, deviceId, token };
  }

  /* ───────────── authentication & request hygiene ───────────── */

  it('rejects owner endpoints without credentials and accepts the owner bearer token', async () => {
    expect((await api(MESH_API.devices, { token: null })).status).toBe(401);
    expect((await api(MESH_API.devices, { token: 'wrong' })).status).toBe(401);
    expect((await api(MESH_API.devices)).status).toBe(200);
  });

  it('bootstraps a session from ?token=, sets an HttpOnly Strict cookie, and strips the token from the URL', async () => {
    const res = await fetch(`${http}/?token=${OWNER}&keep=1`, { redirect: 'manual' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/?keep=1');
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/aeos_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    const cookiePair = cookie.split(';')[0] ?? '';
    const status = await fetch(`${http}/api/v1/auth/status`, { headers: { cookie: cookiePair } });
    expect(await status.json()).toEqual({ authenticated: true });
    const anon = await fetch(`${http}/api/v1/auth/status`);
    expect(await anon.json()).toEqual({ authenticated: false });
  });

  it('does not set a cookie for a wrong bootstrap token', async () => {
    const res = await fetch(`${http}/?token=nope`, { redirect: 'manual' });
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('refuses requests whose Host is not this machine (DNS rebinding)', async () => {
    const { connect } = await import('node:net');
    const { port } = app.server.address() as AddressInfo;
    const statusLineFor = (host: string): Promise<string> =>
      new Promise((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () =>
          socket.write(`GET /api/v1/health HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`),
        );
        let buffered = '';
        socket.on('data', (d) => (buffered += String(d)));
        socket.on('error', reject);
        socket.on('close', () => resolve(buffered.split('\r\n')[0] ?? ''));
      });
    expect(await statusLineFor('evil.example:4317')).toContain('421');
    expect(await statusLineFor('127.0.0.1.evil.example')).toContain('421');
    expect(await statusLineFor(`127.0.0.1:${port}`)).toContain('200');
    expect(await statusLineFor(`localhost:${port}`)).toContain('200');
  });

  it('refuses cross-origin cookie-authenticated mutations (CSRF)', async () => {
    const boot = await fetch(`${http}/?token=${OWNER}`, { redirect: 'manual' });
    const cookie = (boot.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const evil = await fetch(`${http}${MESH_API.pairing}`, {
      method: 'POST',
      headers: { cookie, origin: 'http://evil.example', 'content-type': 'application/json' },
      body: '{}',
    });
    expect(evil.status).toBe(403);
    const ok = await fetch(`${http}${MESH_API.pairing}`, {
      method: 'POST',
      headers: { cookie, origin: http, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(ok.status).toBe(201);
  });

  /* ───────────── pairing ───────────── */

  it('issues XXXX-XXXX codes that redeem exactly once', async () => {
    const created = await api<{ code: string; expiresAt: string; pairUrl: string }>(
      MESH_API.pairing,
      {
        method: 'POST',
        body: {},
      },
    );
    expect(created.body.code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(created.body.pairUrl).toContain('commandmesh://pair?u=');
    const body = {
      code: created.body.code.toLowerCase().replace('-', ' '),
      name: 'Laptop',
      kind: 'node',
    };
    const first = await api<{ token: string }>(MESH_API.pair, {
      method: 'POST',
      token: null,
      body,
    });
    expect(first.status).toBe(201);
    expect(first.body.token).toMatch(/^aeos_/);
    expect((await api(MESH_API.pair, { method: 'POST', token: null, body })).status).toBe(403);
  });

  it('rejects expired codes and rate-limits brute force', async () => {
    const code = (await api<{ code: string }>(MESH_API.pairing, { method: 'POST', body: {} })).body
      .code;
    now += 61_000;
    expect(
      (
        await api(MESH_API.pair, {
          method: 'POST',
          token: null,
          body: { code, name: 'x', kind: 'node' },
        })
      ).status,
    ).toBe(403);
    for (let i = 0; i < 4; i += 1) {
      await api(MESH_API.pair, {
        method: 'POST',
        token: null,
        body: { code: `ZZZZ-000${i}`, name: 'x', kind: 'node' },
      });
    }
    const limited = await api<{ error: string }>(MESH_API.pair, {
      method: 'POST',
      token: null,
      body: { code: 'AAAA-BBBB', name: 'x', kind: 'node' },
    });
    expect(limited.status).toBe(429);
  });

  it('is honest that mobile pairing is not built yet', async () => {
    const code = (await api<{ code: string }>(MESH_API.pairing, { method: 'POST', body: {} })).body
      .code;
    const res = await api<{ error: string }>(MESH_API.pair, {
      method: 'POST',
      token: null,
      body: { code, name: 'Phone', kind: 'mobile' },
    });
    expect(res.status).toBe(501);
    expect(res.body.error).toBe('not_implemented');
  });

  /* ───────────── node connection ───────────── */

  it('rejects a socket without a valid device token (and never accepts the owner token)', async () => {
    await expect(new FakeNode(`${ws}/ws/mesh`, 'aeos_nope').connect()).rejects.toThrow(/401/);
    await expect(new FakeNode(`${ws}/ws/mesh`, OWNER).connect()).rejects.toThrow(/401/);
  });

  it('marks a node online after hello and offline after disconnect', async () => {
    const { node, deviceId } = await onlineNode('Desk PC');
    const online = (await api<DeviceView[]>(MESH_API.devices)).body.find((d) => d.id === deviceId);
    expect(online).toMatchObject({ name: 'Desk PC', online: true, kind: 'node' });
    expect(online?.info?.hostname).toBe('desk-pc');
    node.close();
    await new Promise((r) => setTimeout(r, 80));
    const offline = (await api<DeviceView[]>(MESH_API.devices)).body.find((d) => d.id === deviceId);
    expect(offline?.online).toBe(false);
    expect(offline?.info?.hostname).toBe('desk-pc'); // last known facts retained
  });

  it('closes the older socket when the same device connects again', async () => {
    const { node, token } = await onlineNode();
    const second = new FakeNode(`${ws}/ws/mesh`, token);
    nodes.push(second);
    await second.connect();
    second.hello();
    await until(() => node.closeCode === MESH_CLOSE.REPLACED, 'old socket replaced');
  });

  it('closes a socket that sends garbage or skips hello', async () => {
    const { token } = await pairNode();
    const rogue = new FakeNode(`${ws}/ws/mesh`, token);
    nodes.push(rogue);
    await rogue.connect();
    rogue.send({ type: 'pong' });
    await until(() => rogue.closeCode === MESH_CLOSE.PROTOCOL, 'protocol close');
  });

  /* ───────────── jobs ───────────── */

  it('cancelling a job that never reached a node ends it at once, with a newline-terminated note', async () => {
    const { deviceId } = await pairNode('never-connected');
    const created = await api<Job>(MESH_API.jobs, {
      method: 'POST',
      body: { nodeId: deviceId, spec: { kind: 'exec', command: 'echo', args: [], cwd: '/work' } },
    });
    expect(created.body.status).toBe('queued');
    const cancelled = await api<Job>(`${MESH_API.jobs}/${created.body.id}/cancel`, {
      method: 'POST',
      body: {},
    });
    expect(cancelled.body.status).toBe('cancelled');
    const events = await api<JobEvent[]>(`${MESH_API.jobs}/${created.body.id}/events`);
    expect(events.body.map((e) => [e.stream, e.data])).toEqual([
      ['system', 'Cancelled before it started.\n'],
    ]);
  });

  it('serves a single job by id and 404s for an unknown one', async () => {
    const { deviceId } = await onlineNode();
    const created = await api<Job>(MESH_API.jobs, {
      method: 'POST',
      body: { nodeId: deviceId, spec: { kind: 'exec', command: 'echo', args: [], cwd: '/work' } },
    });
    const fetched = await api<Job>(`${MESH_API.jobs}/${created.body.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body).toMatchObject({ id: created.body.id, nodeId: deviceId });
    expect((await api(`${MESH_API.jobs}/nope`)).status).toBe(404);
    expect((await api(`${MESH_API.jobs}/${created.body.id}`, { token: null })).status).toBe(401);
  });

  it('dispatches, streams events idempotently and records the result', async () => {
    const { node, deviceId } = await onlineNode();
    const created = await api<Job>(MESH_API.jobs, {
      method: 'POST',
      body: {
        nodeId: deviceId,
        spec: { kind: 'exec', command: 'echo', args: ['hi'], cwd: '/work/app' },
        idempotencyKey: 'k1',
      },
    });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('queued');
    await until(() => node.of('job.dispatch').length === 1, 'dispatch');
    const jobId = node.of('job.dispatch')[0]!.jobId;

    const at = new Date(now).toISOString();
    node.send({ type: 'job.started', jobId, at });
    const ev = (seq: number, data: string): JobEvent => ({
      jobId,
      seq,
      at,
      stream: 'stdout',
      data,
    });
    node.send({ type: 'job.event', event: ev(1, 'a') });
    node.send({ type: 'job.event', event: ev(2, 'b') });
    node.send({ type: 'job.event', event: ev(2, 'b') }); // replayed duplicate
    node.send({ type: 'job.event', event: ev(1, 'a') }); // replayed duplicate
    node.send({ type: 'job.finished', jobId, status: 'succeeded', exitCode: 0, at });
    await new Promise((r) => setTimeout(r, 120));

    const job = (await api<Job>(`${MESH_API.jobs}?nodeId=${deviceId}`)).body as unknown as Job[];
    expect(job[0]).toMatchObject({ status: 'succeeded', exitCode: 0, startedAt: at });
    const events = (await api<JobEvent[]>(`${MESH_API.jobs}/${jobId}/events`)).body;
    expect(events.map((e) => `${e.seq}:${e.data}`)).toEqual(['1:a', '2:b']); // no duplicates stored

    const again = await api<Job>(MESH_API.jobs, {
      method: 'POST',
      body: {
        nodeId: deviceId,
        spec: { kind: 'exec', command: 'echo', args: ['hi'], cwd: '/work/app' },
        idempotencyKey: 'k1',
      },
    });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(jobId);
  });

  it("refuses work outside the node's allowed roots before it ever reaches the node", async () => {
    const { deviceId, node } = await onlineNode();
    for (const cwd of ['/etc', '/work/../etc', '/workshop']) {
      const res = await api<{ error: string }>(MESH_API.jobs, {
        method: 'POST',
        body: { nodeId: deviceId, spec: { kind: 'exec', command: 'ls', args: [], cwd } },
      });
      expect(res.status, cwd).toBe(400);
      expect(res.body.error).toBe('outside_allowed_roots');
    }
    expect(node.of('job.dispatch')).toHaveLength(0);
  });

  it('queues work for an offline node and delivers it on connect', async () => {
    const { deviceId, token } = await pairNode();
    const queued = await api<Job>(MESH_API.jobs, {
      method: 'POST',
      body: { nodeId: deviceId, spec: { kind: 'exec', command: 'echo', args: [], cwd: '/work' } },
    });
    expect(queued.body.status).toBe('queued');
    const node = new FakeNode(`${ws}/ws/mesh`, token);
    nodes.push(node);
    await node.connect();
    node.hello();
    await until(() => node.of('job.dispatch').length === 1, 'delivery on connect');
  });

  it('cancels a running job via the node, and a never-started job immediately', async () => {
    const { node, deviceId } = await onlineNode();
    const run = (
      await api<Job>(MESH_API.jobs, {
        method: 'POST',
        body: {
          nodeId: deviceId,
          spec: { kind: 'exec', command: 'sleep', args: ['9'], cwd: '/work' },
        },
      })
    ).body;
    await until(() => node.of('job.dispatch').length === 1, 'dispatch');
    node.send({ type: 'job.started', jobId: run.id, at: new Date(now).toISOString() });
    await new Promise((r) => setTimeout(r, 60));
    const cancelled = await api<Job>(`${MESH_API.jobs}/${run.id}/cancel`, { method: 'POST' });
    expect(cancelled.status).toBe(202);
    expect(cancelled.body.cancelRequested).toBe(true);
    await until(() => node.of('job.cancel').length === 1, 'cancel delivered');
    node.send({
      type: 'job.finished',
      jobId: run.id,
      status: 'cancelled',
      exitCode: null,
      at: new Date(now).toISOString(),
    });
    await new Promise((r) => setTimeout(r, 80));
    expect((await api<Job[]>(`${MESH_API.jobs}?nodeId=${deviceId}`)).body[0]?.status).toBe(
      'cancelled',
    );

    node.close();
    await new Promise((r) => setTimeout(r, 80));
    const offlineJob = (
      await api<Job>(MESH_API.jobs, {
        method: 'POST',
        body: { nodeId: deviceId, spec: { kind: 'exec', command: 'x', args: [], cwd: '/work' } },
      })
    ).body;
    const res = await api<Job>(`${MESH_API.jobs}/${offlineJob.id}/cancel`, { method: 'POST' });
    expect(res.body.status).toBe('cancelled');
  });

  it('tells a reconnecting node which events it already has, so only the gap is resent', async () => {
    const { node, deviceId, token } = await onlineNode();
    const job = (
      await api<Job>(MESH_API.jobs, {
        method: 'POST',
        body: { nodeId: deviceId, spec: { kind: 'exec', command: 'echo', args: [], cwd: '/work' } },
      })
    ).body;
    await until(() => node.of('job.dispatch').length === 1, 'dispatch');
    const at = new Date(now).toISOString();
    node.send({ type: 'job.started', jobId: job.id, at });
    node.send({
      type: 'job.event',
      event: { jobId: job.id, seq: 1, at, stream: 'stdout', data: 'one' },
    });
    node.send({
      type: 'job.event',
      event: { jobId: job.id, seq: 2, at, stream: 'stdout', data: 'two' },
    });
    await new Promise((r) => setTimeout(r, 100));
    node.close();
    await new Promise((r) => setTimeout(r, 100));

    const back = new FakeNode(`${ws}/ws/mesh`, token);
    nodes.push(back);
    await back.connect();
    back.hello([{ jobId: job.id, lastSeq: 5 }], [job.id]);
    await until(() => back.of('welcome').length === 1, 'welcome');
    expect(back.of('welcome')[0]!.ackedSeq[job.id]).toBe(2);
    expect(back.of('job.dispatch')).toHaveLength(0); // already running: not re-dispatched
  });

  it('fails a running job the node no longer knows about, with an explanatory event', async () => {
    const { node, deviceId, token } = await onlineNode();
    const job = (
      await api<Job>(MESH_API.jobs, {
        method: 'POST',
        body: { nodeId: deviceId, spec: { kind: 'exec', command: 'x', args: [], cwd: '/work' } },
      })
    ).body;
    await until(() => node.of('job.dispatch').length === 1, 'dispatch');
    node.send({ type: 'job.started', jobId: job.id, at: new Date(now).toISOString() });
    await new Promise((r) => setTimeout(r, 80));
    node.close();
    await new Promise((r) => setTimeout(r, 80));
    const restarted = new FakeNode(`${ws}/ws/mesh`, token);
    nodes.push(restarted);
    await restarted.connect();
    restarted.hello([], []); // fresh process: knows nothing
    await until(() => restarted.of('welcome').length === 1, 'welcome');
    await new Promise((r) => setTimeout(r, 80));
    expect((await api<Job[]>(`${MESH_API.jobs}?nodeId=${deviceId}`)).body[0]?.status).toBe(
      'failed',
    );
    const events = (await api<JobEvent[]>(`${MESH_API.jobs}/${job.id}/events`)).body;
    expect(events.at(-1)).toMatchObject({ stream: 'system' });
    expect(events.at(-1)?.data).toMatch(/node restarted/i);
  });

  /* ───────────── revocation ───────────── */

  it('revocation closes the live socket at once, kills the token, and cancels queued work', async () => {
    const { node, deviceId, token } = await onlineNode();
    const queued = (
      await api<Job>(MESH_API.jobs, {
        method: 'POST',
        body: { nodeId: deviceId, spec: { kind: 'exec', command: 'x', args: [], cwd: '/work' } },
      })
    ).body;
    const res = await api(`${MESH_API.devices}/${deviceId}`, { method: 'DELETE' });
    expect(res.status).toBe(204);
    await until(() => node.closeCode === MESH_CLOSE.REVOKED, 'revoked close');
    expect((await api<DeviceView[]>(MESH_API.devices)).body.some((d) => d.id === deviceId)).toBe(
      false,
    );
    await expect(new FakeNode(`${ws}/ws/mesh`, token).connect()).rejects.toThrow(/401/);
    const jobs = (await api<Job[]>(`${MESH_API.jobs}?nodeId=${deviceId}`)).body;
    expect(jobs.find((j) => j.id === queued.id)?.status).toBe('cancelled');
    expect((await api(`${MESH_API.devices}/${deviceId}`, { method: 'DELETE' })).status).toBe(404);
  });

  /* ───────────── UI socket ───────────── */

  it('streams a snapshot then live device/telemetry/job events to the authenticated UI only', async () => {
    await expect(
      new Promise((_, reject) => {
        const s = new WebSocket(`${ws}/ws/ui`);
        s.on('unexpected-response', (_r, res) => reject(new Error(`HTTP ${res.statusCode}`)));
        s.on('open', () => reject(new Error('opened unauthenticated')));
        s.on('error', () => undefined);
      }),
    ).rejects.toThrow(/401/);

    const events: UiEvent[] = [];
    const ui = new WebSocket(`${ws}/ws/ui`, { headers: { authorization: `Bearer ${OWNER}` } });
    ui.on('message', (raw) => events.push(JSON.parse(decodeFrame(raw)) as UiEvent));
    await new Promise((r) => ui.once('open', r));
    await until(() => events.some((e) => e.type === 'snapshot'), 'snapshot');

    const { node, deviceId } = await onlineNode();
    await until(
      () =>
        events.some(
          (e) => e.type === 'device.upsert' && e.device.id === deviceId && e.device.online,
        ),
      'online upsert',
    );
    node.send({
      type: 'telemetry',
      telemetry: {
        at: new Date(now).toISOString(),
        cpuPercent: 12.5,
        memoryUsedBytes: 4,
        memoryTotalBytes: 8,
        loadAvg1m: null,
        gpus: [],
      },
    });
    await until(
      () => events.some((e) => e.type === 'device.telemetry' && e.telemetry.cpuPercent === 12.5),
      'telemetry',
    );
    ui.close();
  });
});
