import { TerminalServerMessageSchema, type TerminalServerMessage } from '@aetheros/shared';
import { TERMINAL_API, TERMINAL_CLOSE, terminalSocketPath } from '@aetheros/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp, type BuildAppOptions } from '../app.js';
import type { PtyModule } from './pty.js';
import { FakePty } from './testing/fake-pty.js';

const TOKEN = 'o'.repeat(43);
const apps: FastifyInstance[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  for (const a of apps.splice(0)) await a.close();
});

async function start(terminal?: NonNullable<BuildAppOptions['terminal']>) {
  const app = await buildApp({
    dbFile: ':memory:',
    ownerToken: TOKEN,
    // Whether this machine has git must not change what these tests expect.
    git: { gitCommand: 'tessera-no-such-git' },
    ...(terminal ? { terminal } : {}),
  });
  apps.push(app);
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  return { app, origin, ws: origin.replace('http', 'ws') };
}

async function call<T = unknown>(
  origin: string,
  method: string,
  path: string,
  body?: unknown,
  auth = true,
): Promise<{ status: number; json: T }> {
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
}

interface Page {
  socket: WebSocket;
  messages: TerminalServerMessage[];
  closed: Promise<{ code: number }>;
  send(message: unknown): void;
  text(): string;
}

async function open(
  ws: string,
  id: string,
  options: { after?: number; headers?: Record<string, string> } = {},
): Promise<Page> {
  const query = options.after === undefined ? '' : `?after=${options.after}`;
  const socket = new WebSocket(`${ws}${terminalSocketPath(id)}${query}`, {
    headers: { authorization: `Bearer ${TOKEN}`, ...options.headers },
  });
  sockets.push(socket);
  const messages: TerminalServerMessage[] = [];
  socket.on('message', (raw: Buffer) => {
    messages.push(TerminalServerMessageSchema.parse(JSON.parse(raw.toString('utf8'))));
  });
  const closed = new Promise<{ code: number }>((resolve) => {
    socket.on('close', (code) => resolve({ code }));
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
    socket.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
  });
  return {
    socket,
    messages,
    closed,
    send: (m) => socket.send(JSON.stringify(m)),
    text: () =>
      messages.map((m) => (m.type === 'snapshot' || m.type === 'output' ? m.data : '')).join(''),
  };
}

async function until(check: () => boolean, label: string, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

const made: FakePty[] = [];
const fakeModule: PtyModule = {
  spawn(file, args, options) {
    const p = new FakePty(file, args, options);
    made.push(p);
    return p;
  },
};
const lastFake = (): FakePty => {
  const p = made.at(-1);
  if (!p) throw new Error('nothing spawned');
  return p;
};
afterEach(() => {
  made.length = 0;
});

describe('terminals through the daemon (stand-in pseudo-terminal)', () => {
  it('advertises the capability only when a pseudo-terminal library is available', async () => {
    const withPty = await start({ pty: fakeModule });
    const health = await call<{ capabilities: string[] }>(withPty.origin, 'GET', '/api/v1/health');
    expect(health.json.capabilities).toEqual(['mesh', 'hub', 'agent', 'terminal']);

    const without = await start({ pty: null });
    const bare = await call<{ capabilities: string[] }>(without.origin, 'GET', '/api/v1/health');
    expect(bare.json.capabilities).toEqual(['mesh', 'hub', 'agent']);
    // And the routes do not exist: nothing pretends.
    expect((await call(without.origin, 'GET', TERMINAL_API.sessions)).status).toBe(404);
  });

  it('is for the owner only, over HTTP and over the socket', async () => {
    const { origin, ws } = await start({ pty: fakeModule });
    expect((await call(origin, 'GET', TERMINAL_API.sessions, undefined, false)).status).toBe(401);
    expect((await call(origin, 'POST', TERMINAL_API.sessions, {}, false)).status).toBe(401);

    const made1 = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {});
    expect(made1.status).toBe(201);
    await expect(
      open(ws, made1.json.id, { headers: { authorization: 'Bearer wrong' } }),
    ).rejects.toThrow(/HTTP 401/);
    await expect(
      open(ws, made1.json.id, { headers: { origin: 'http://evil.example' } }),
    ).rejects.toThrow(/HTTP 403/);
  });

  it('a new page is sent what the terminal has written, then new output, and can type', async () => {
    const { origin, ws } = await start({ pty: fakeModule });
    const { json: t } = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {
      cols: 80,
      rows: 24,
    });
    lastFake().emit('$ ');
    const page = await open(ws, t.id);
    await until(() => page.text() === '$ ', 'the first screen');
    expect(page.messages[0]).toEqual({ type: 'snapshot', data: '$ ', end: 2 });

    lastFake().emit('ls\r\n');
    await until(() => page.text() === '$ ls\r\n', 'new output');

    page.send({ type: 'input', data: 'pwd\r' });
    page.send({ type: 'resize', cols: 132, rows: 43 });
    await until(() => lastFake().size.cols === 132, 'the resize');
    expect(lastFake().written).toEqual(['pwd\r']);
    expect(lastFake().size).toEqual({ cols: 132, rows: 43 });
    const info = await call<{ cols: number; rows: number }>(
      origin,
      'GET',
      `${TERMINAL_API.sessions}/${t.id}`,
    );
    expect(info.json).toMatchObject({ cols: 132, rows: 43 });
  });

  it('a page that reconnects gets only what it missed, and one that is too far behind starts again', async () => {
    const { origin, ws } = await start({ pty: fakeModule });
    const { json: t } = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {});
    lastFake().emit('one ');
    const first = await open(ws, t.id);
    await until(() => first.text() === 'one ', 'first');
    const seen = first.messages.at(-1);
    const end = seen && 'end' in seen ? seen.end : -1;
    first.socket.close();
    await first.closed;

    lastFake().emit('two ');
    lastFake().emit('three');
    const again = await open(ws, t.id, { after: end });
    await until(() => again.text() === 'two three', 'the missed output');
    expect(again.messages[0]?.type).toBe('output'); // not a snapshot: nothing is redrawn

    const ahead = await open(ws, t.id, { after: 9999 });
    await until(() => ahead.text() === 'one two three', 'a fresh screen');
    expect(ahead.messages[0]?.type).toBe('snapshot');
  });

  it('every page sees the exit; the terminal stays readable until it is removed', async () => {
    const { origin, ws } = await start({ pty: fakeModule });
    const { json: t } = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {});
    const a = await open(ws, t.id);
    const b = await open(ws, t.id);
    lastFake().emit('done\r\n');
    lastFake().end(3);
    const isExit = (p: Page) => p.messages.some((m) => m.type === 'exit' && m.exitCode === 3);
    await until(() => isExit(a) && isExit(b), 'the exit on both pages');

    const info = await call<{ status: string; exitCode: number }>(
      origin,
      'GET',
      `${TERMINAL_API.sessions}/${t.id}`,
    );
    expect(info.json).toMatchObject({ status: 'exited', exitCode: 3 });
    const late = await open(ws, t.id);
    await until(() => late.messages.some((m) => m.type === 'exit'), 'a late page');
    expect(late.text()).toBe('done\r\n');

    const removed = await call(origin, 'DELETE', `${TERMINAL_API.sessions}/${t.id}`);
    expect(removed.status).toBe(204);
    expect((await a.closed).code).toBe(TERMINAL_CLOSE.gone);
    expect((await call(origin, 'GET', `${TERMINAL_API.sessions}/${t.id}`)).status).toBe(404);
  });

  it('kill ends the process but keeps the terminal', async () => {
    const { origin } = await start({ pty: fakeModule, killGraceMs: 10_000 });
    const { json: t } = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {});
    const killed = await call(origin, 'POST', `${TERMINAL_API.sessions}/${t.id}/kill`);
    expect(killed.status).toBe(202);
    expect(lastFake().kills).toEqual([undefined]);
    lastFake().end(0, 1);
    const list = await call<{ id: string; status: string }[]>(origin, 'GET', TERMINAL_API.sessions);
    expect(list.json).toMatchObject([{ id: t.id, status: 'exited' }]);
  });

  it('closes a socket that sends something it does not understand', async () => {
    const { origin, ws } = await start({ pty: fakeModule });
    const { json: t } = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {});
    const bad = await open(ws, t.id);
    bad.socket.send('not json');
    expect((await bad.closed).code).toBe(1008);
    const odd = await open(ws, t.id);
    odd.send({ type: 'rm -rf' });
    expect((await odd.closed).code).toBe(1008);
    expect(lastFake().written).toEqual([]);
    const huge = await open(ws, t.id);
    huge.send({ type: 'resize', cols: 1, rows: 1 });
    expect((await huge.closed).code).toBe(1008);
  });

  it('a socket for a terminal that does not exist is closed as gone', async () => {
    const { ws } = await start({ pty: fakeModule });
    const none = await open(ws, '6f1c2f0e-8c1a-4a56-9b53-2f0a3c0d7a11');
    expect((await none.closed).code).toBe(TERMINAL_CLOSE.gone);
    const garbage = await open(ws, 'not-an-id');
    expect((await garbage.closed).code).toBe(TERMINAL_CLOSE.gone);
  });

  it('validates what it is asked to start, with reasons', async () => {
    const { origin } = await start({ pty: fakeModule });
    const relative = await call<{ error: string }>(origin, 'POST', TERMINAL_API.sessions, {
      cwd: 'relative',
    });
    expect(relative.status).toBe(400);
    expect(relative.json.error).toBe('invalid_cwd');
    const tooWide = await call<{ error: string }>(origin, 'POST', TERMINAL_API.sessions, {
      cols: 5000,
    });
    expect(tooWide.status).toBe(400);
    expect(tooWide.json.error).toBe('invalid_request');
    const noShell = await call<{ error: string }>(origin, 'POST', TERMINAL_API.sessions, {
      shell: 'definitely-not-a-shell',
    });
    expect(noShell.json.error).toBe('unknown_shell');
    expect((await call(origin, 'DELETE', `${TERMINAL_API.sessions}/not-an-id`)).status).toBe(404);
  });

  it('lists shells without revealing where they are on disk', async () => {
    const { origin } = await start({ pty: fakeModule });
    const shells = await call<{ shells: { id: string }[]; defaultShell: string; home: string }>(
      origin,
      'GET',
      TERMINAL_API.shells,
    );
    expect(shells.json.shells.length).toBeGreaterThan(0);
    expect(shells.json.shells.map((s) => s.id)).toContain(shells.json.defaultShell);
    expect(Object.keys(shells.json.shells[0] ?? {}).sort()).toEqual(['id', 'label']);
  });
});

describe('terminals through the daemon (a real pseudo-terminal)', () => {
  it('runs a real shell: typed input comes back, and the exit code is reported', async () => {
    const { origin, ws } = await start();
    const health = await call<{ capabilities: string[] }>(origin, 'GET', '/api/v1/health');
    expect(health.json.capabilities).toContain('terminal');

    const { json: t } = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {});
    const page = await open(ws, t.id);
    // The typed line is echoed by the shell and then run: the marker appears at least twice.
    page.send({ type: 'input', data: 'echo hello-from-a-real-pty\r' });
    await until(
      () => page.text().split('hello-from-a-real-pty').length >= 3,
      'the echo and its output',
    );

    page.send({ type: 'input', data: 'exit 7\r' });
    await until(() => page.messages.some((m) => m.type === 'exit'), 'the shell to exit');
    expect(page.messages.find((m) => m.type === 'exit')).toEqual({
      type: 'exit',
      exitCode: 7,
      signal: null,
    });
    const info = await call<{ status: string; exitCode: number }>(
      origin,
      'GET',
      `${TERMINAL_API.sessions}/${t.id}`,
    );
    expect(info.json).toMatchObject({ status: 'exited', exitCode: 7 });
  }, 60_000);

  it('kill really ends a running shell', async () => {
    const { origin, ws } = await start();
    const { json: t } = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {});
    const page = await open(ws, t.id);
    await until(() => page.messages.length > 0, 'the shell to start');
    await call(origin, 'POST', `${TERMINAL_API.sessions}/${t.id}/kill`);
    await until(() => page.messages.some((m) => m.type === 'exit'), 'the shell to end');
    const info = await call<{ status: string }>(origin, 'GET', `${TERMINAL_API.sessions}/${t.id}`);
    expect(info.json.status).toBe('exited');
  }, 60_000);

  it.skipIf(process.platform === 'win32')(
    'the shell does not inherit the daemon owner token',
    async () => {
      const { origin, ws } = await start({ env: { ...process.env, AETHEROS_OWNER_TOKEN: TOKEN } });
      const { json: t } = await call<{ id: string }>(origin, 'POST', TERMINAL_API.sessions, {
        shell: 'sh',
      });
      const page = await open(ws, t.id);
      page.send({ type: 'input', data: 'echo "[${AETHEROS_OWNER_TOKEN}]"\r' });
      await until(() => page.text().includes('[]'), 'the shell to print an empty value');
      expect(page.text()).not.toContain(TOKEN);
    },
    60_000,
  );
});
