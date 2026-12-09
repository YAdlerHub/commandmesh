import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:tls';
import { setTimeout as wait } from 'node:timers/promises';
import {
  ControlStateSchema,
  PairBundleSchema,
  PairResultSchema,
  MessageSchema,
  type Message,
  type NodeInfo,
  type Task,
  type Workflow,
} from '@aetheros/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, type RawData } from 'ws';
import { buildApp } from './app.js';
import { decodeFrame } from './mesh.js';
import { Store } from './store.js';

const inventory: NodeInfo = {
  id: 'local',
  name: 'test-node',
  platform: 'linux',
  arch: 'x64',
  cpu: 'CPU',
  cores: 2,
  ramTotal: 1024,
  ramFree: 512,
  uptimeSeconds: 3,
  tools: [],
};
let dir: string, app: FastifyInstance;
const open = () =>
  buildApp({
    control: {
      dataDir: dir,
      workspaceDir: join(dir, 'workspace'),
      meshHost: '127.0.0.1',
      meshAdvertiseHost: '127.0.0.1',
      meshPort: 0,
      inventory: () => Promise.resolve(inventory),
    },
  });
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'commandmesh-test-'));
  app = await open();
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});
const getState = async () => ControlStateSchema.parse((await app.inject('/api/v1/state')).json());
const post = (path: string, payload: Record<string, unknown> = {}) =>
  app.inject({ method: 'POST', url: '/api/v1/' + path, payload });
async function until(test: () => Promise<boolean>, timeout = 3500) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await wait(15);
  }
  throw new Error('Timed out waiting for state transition.');
}
const taskStatus = (id: string, status: Task['status']) =>
  until(async () => (await getState()).tasks.find((t) => t.id === id)?.status === status);
async function pairBundle(scope: 'mobile' | 'node' = 'mobile') {
  const response = await post(scope === 'mobile' ? 'pairing' : 'node/pairing');
  const bundle = PairBundleSchema.parse(response.json());
  const url = new URL(bundle.url);
  // Obtain the public leaf on a separate connection carrying no application data.
  const socket = connect({ host: url.hostname, port: Number(url.port), rejectUnauthorized: false });
  await once(socket, 'secureConnect');
  const leaf = new X509Certificate(socket.getPeerCertificate().raw);
  socket.destroy();
  expect(leaf.fingerprint256.replaceAll(':', '').toLowerCase()).toBe(bundle.fingerprint);
  const ca = leaf.toString();
  async function lan(
    path: string,
    token?: string,
    body?: Record<string, unknown>,
    method = body ? 'POST' : 'GET',
  ) {
    return new Promise<{ status: number; json: unknown }>((resolve, reject) => {
      const req = request(
        url.origin + '/api/v1/' + path,
        {
          method,
          ca,
          headers: {
            ...(token ? { authorization: 'Bearer ' + token } : {}),
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (s: string) => {
            text += s;
          });
          res.on('end', () => {
            try {
              resolve({ status: res.statusCode!, json: JSON.parse(text) as unknown });
            } catch (err) {
              reject(err instanceof Error ? err : new Error('Invalid response.'));
            }
          });
        },
      );
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }
  const enroll = async () =>
    PairResultSchema.parse(
      (await lan(scope + '/pair', undefined, { code: bundle.code, deviceName: 'test ' + scope }))
        .json,
    );
  const ws = (token: string) =>
    new WebSocket(url.origin.replace('https:', 'wss:') + '/ws/mesh', {
      ca,
      headers: { authorization: 'Bearer ' + token },
    });
  return { bundle, lan, enroll, ws };
}

describe('persistent local control plane', () => {
  it('refuses remote sockets, hostile host/origin and non-JSON mutations', async () => {
    for (const opts of [
      { remoteAddress: '192.0.2.1' },
      { headers: { host: 'other.example' } },
      { headers: { origin: 'https://other.example' } },
      { headers: { 'sec-fetch-site': 'cross-site' } },
    ]) {
      expect((await app.inject({ url: '/api/v1/state', ...opts })).statusCode).toBe(403);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/pairing',
          payload: '{}',
          headers: { 'content-type': 'text/plain' },
        })
      ).statusCode,
    ).toBe(415);
    expect((await getState()).nodes[0]?.name).toBe('test-node');
  });
  it('persists and really searches captured notes including their sources; deletion deindexes', async () => {
    const sourceUrl = 'https://example.test/guide';
    const added = await post('notes', {
      title: 'Release Guide',
      body: 'Cobalt artifact checklist',
      sourceUrl,
    });
    expect(added.statusCode).toBe(200);
    await post('notes', { title: 'Other', body: 'Not the target' });
    await app.close();
    app = await open();
    const rows = (await app.inject('/api/v1/notes?q=coba%20check')).json<{
      notes: { id: string; sourceUrl: string }[];
    }>();
    expect(rows.notes).toHaveLength(1);
    expect(rows.notes[0]?.sourceUrl).toBe(sourceUrl);
    expect((await app.inject('/api/v1/notes?q=%22%20OR%20%2A')).statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'DELETE', url: '/api/v1/notes/' + rows.notes[0]!.id }))
        .statusCode,
    ).toBe(200);
    expect((await app.inject('/api/v1/notes?q=cobalt')).json()).toEqual({ notes: [] });
  });
  it('records a real offline workspace response and its question durably, without made-up usage', async () => {
    await post('tasks', { title: 'Review' });
    const reply = await post('chat', { provider: 'local', prompt: 'How many tasks are waiting?' });
    const message = MessageSchema.parse(reply.json<{ message: unknown }>().message);
    expect(message.text).toContain('1 awaiting approval');
    expect(message.usage).toBeUndefined();
    await app.close();
    app = await open();
    const { messages } = await getState();
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[1]).toEqual(message);
  });
  it('runs real DAG dependencies and resumes the original approved snapshot after restart and edits', async () => {
    const nodes = [
      { id: 'later', label: 'Capture', kind: 'note', x: 2, y: 0, text: 'approved capture' },
      { id: 'gate', label: 'Review', kind: 'approval', x: 1, y: 0 },
      { id: 'scan', label: 'Scan', kind: 'inventory', x: 0, y: 0 },
    ];
    const edges = [
      { id: '1', source: 'scan', target: 'gate' },
      { id: '2', source: 'gate', target: 'later' },
    ];
    const wf = { name: 'Capture after review', nodes, edges };
    expect(
      (
        await post('workflows', {
          ...wf,
          edges: [...edges, { id: '3', source: 'later', target: 'scan' }],
        })
      ).statusCode,
    ).toBe(400);
    const { workflow } = (await post('workflows', wf)).json<{ workflow: Workflow }>();
    const { task } = (await post('workflows/' + workflow.id + '/run')).json<{ task: Task }>();
    await taskStatus(task.id, 'pending_approval');
    let s = await getState();
    expect(s.tasks[0]?.steps?.map((n) => n.status)).toEqual(['done', 'pending_approval', 'queued']);
    expect(s.tasks[0]?.steps?.[0]?.output).toContain('test-node');
    expect(s.notes).toHaveLength(0);
    await post('workflows', {
      ...wf,
      id: workflow.id,
      nodes: [{ id: 'other', label: 'Changed', kind: 'note', x: 0, y: 0 }],
      edges: [],
    });
    await app.close();
    app = await open();
    expect((await post('tasks/' + task.id + '/decision', { decision: 'approve' })).statusCode).toBe(
      200,
    );
    await taskStatus(task.id, 'done');
    s = await getState();
    expect(s.notes.map((n) => n.body)).toEqual(['approved capture']);
    expect((await post('tasks/' + task.id + '/decision', { decision: 'approve' })).statusCode).toBe(
      409,
    );
  });
  it('cancels a running workflow before later side effects; handles manual approval and rejection', async () => {
    const nodes = [
      { id: 'wait', label: 'Pause', kind: 'delay', text: '5000', x: 0, y: 0 },
      { id: 'write', kind: 'note', label: 'No capture', x: 1, y: 0 },
    ];
    const { workflow } = (
      await post('workflows', {
        name: 'Cancel test',
        nodes,
        edges: [{ id: '1', source: 'wait', target: 'write' }],
      })
    ).json<{ workflow: Workflow }>();
    const { task } = (await post('workflows/' + workflow.id + '/run')).json<{ task: Task }>();
    await taskStatus(task.id, 'running');
    await post('tasks/' + task.id + '/cancel');
    await taskStatus(task.id, 'cancelled');
    expect((await getState()).notes).toHaveLength(0);
    for (const decision of ['approve', 'reject']) {
      const { task: t } = (await post('tasks', { title: 'Manual review' })).json<{ task: Task }>();
      expect(t.status).toBe('pending_approval');
      await post('tasks/' + t.id + '/decision', { decision });
      await taskStatus(t.id, decision === 'approve' ? 'done' : 'cancelled');
    }
  });
});
describe('native TLS boundary and authenticated mesh', () => {
  it('refuses expired or superseded enrollment codes', async () => {
    const old = await pairBundle();
    const live = await pairBundle();
    expect(
      (await old.lan('mobile/pair', undefined, { code: old.bundle.code, deviceName: 'superseded' }))
        .status,
    ).toBe(401);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(live.bundle.expiresAt!) + 1);
    try {
      expect(
        (
          await live.lan('mobile/pair', undefined, {
            code: live.bundle.code,
            deviceName: 'expired',
          })
        ).status,
      ).toBe(401);
    } finally {
      clock.mockRestore();
    }
  });
  it('uses a stable leaf, one-use scoped codes, bearer-only mobile surface and immediate revocation', async () => {
    const m = await pairBundle();
    expect(
      (await m.lan('node/pair', undefined, { code: m.bundle.code, deviceName: 'wrong scope' }))
        .status,
    ).toBe(401);
    const paired = await m.enroll();
    expect(
      (await m.lan('mobile/pair', undefined, { code: m.bundle.code, deviceName: 'repeat' })).status,
    ).toBe(401);
    expect((await m.lan('mobile/state')).status).toBe(401);
    expect((await m.lan('runtime/config', paired.token)).status).toBe(404);
    expect((await m.lan('pairing', paired.token, {})).status).toBe(404);
    expect(
      (await m.lan('mobile/chat', paired.token, { provider: 'openai', prompt: 'no cloud' })).status,
    ).toBe(403);
    const seed = new Store(dir);
    const desktopMessage: Message = {
      id: 'desktop-conversation',
      provider: 'codex-cli',
      role: 'assistant',
      text: 'Desktop CLI output',
      createdAt: new Date().toISOString(),
    };
    seed.put('messages', desktopMessage);
    seed.close();
    expect((await m.lan('mobile/chat', paired.token, { prompt: 'Show task status' })).status).toBe(
      200,
    );
    const state = ControlStateSchema.parse((await m.lan('mobile/state', paired.token)).json);
    expect(state.messages.map((m) => m.provider)).toEqual(['local', 'local']);
    expect((await getState()).messages).toContainEqual(desktopMessage);
    expect(state.devices).toEqual([]);
    expect((await getState()).devices).toHaveLength(1);
    const ws = m.ws(paired.token);
    await once(ws, 'open');
    const change = once(ws, 'message');
    expect(
      (await m.lan('mobile/notes', paired.token, { title: 'Mobile', body: 'Native capture' }))
        .status,
    ).toBe(200);
    expect(decodeFrame(((await change) as [RawData])[0])).toContain('state.changed');
    ws.close();
    await once(ws, 'close');
    await app.close();
    app = await open();
    const again = await pairBundle();
    expect(again.bundle.fingerprint).toBe(m.bundle.fingerprint);
    expect((await again.lan('mobile/state', paired.token)).status).toBe(200);
    const live = again.ws(paired.token);
    await once(live, 'open');
    const disconnected = once(live, 'close');
    await post('devices/' + paired.deviceId + '/revoke');
    await disconnected;
    expect((await again.lan('mobile/state', paired.token)).status).toBe(401);
    expect(JSON.stringify(await getState())).not.toContain(paired.token);
  });
  it('binds node telemetry and inventory jobs to the authenticated node identity', async () => {
    const mesh = await pairBundle('node'),
      paired = await mesh.enroll();
    expect((await mesh.lan('mobile/state', paired.token)).status).toBe(401);
    const ws = mesh.ws(paired.token);
    await once(ws, 'open');
    ws.send(
      JSON.stringify({
        type: 'node.inventory',
        node: { ...inventory, id: 'forged', name: 'worker' },
      }),
    );
    await until(async () =>
      (await getState()).nodes.some((n) => n.id === paired.deviceId && n.online === true),
    );
    const job = once(ws, 'message');
    const { task } = (
      await post('tasks', { title: 'Inspect worker', kind: 'inventory', nodeId: paired.deviceId })
    ).json<{ task: Task }>();
    const [frame] = (await job) as [RawData];
    const msg = JSON.parse(decodeFrame(frame)) as { type: string; jobId: string; kind: string };
    expect(msg).toMatchObject({ type: 'node.job', kind: 'inventory' });
    ws.send(
      JSON.stringify({
        type: 'node.result',
        jobId: msg.jobId,
        output: 'worker inventory complete',
      }),
    );
    await taskStatus(task.id, 'done');
    expect((await getState()).tasks[0]?.output).toBe('worker inventory complete');
    ws.close();
    await once(ws, 'close');
    await until(async () =>
      (await getState()).nodes.some((n) => n.id === paired.deviceId && n.online === false),
    );
    expect(
      (await post('tasks', { title: 'Offline', kind: 'inventory', nodeId: paired.deviceId }))
        .statusCode,
    ).toBe(409);
  });
});
