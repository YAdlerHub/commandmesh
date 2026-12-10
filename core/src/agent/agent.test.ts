import {
  AGENT_API,
  AGENT_RESYNC_EVENT,
  AgentDefinitionSchema,
  AgentEventSchema,
  AgentSessionDetailSchema,
  applyAgentEvent,
  type AgentDefinition,
  type AgentEvent,
  type AgentSessionDetail,
  type PermissionItem,
} from '@aetheros/shared';
import type { FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';

const TOKEN = 'o'.repeat(43);
const FAKE_AGENT = fileURLToPath(new URL('./testing/fake-agent.ts', import.meta.url));

let app: FastifyInstance;
let origin: string;

async function boot(agent: Parameters<typeof buildApp>[0] = {}): Promise<void> {
  app = await buildApp({ dbFile: ':memory:', ownerToken: TOKEN, ...agent });
  origin = await app.listen({ host: '127.0.0.1', port: 0 });
}
beforeEach(async () => boot({ agent: { cancelGraceMs: 800, killGraceMs: 300 } }));
afterEach(async () => app.close());

async function call<T = unknown>(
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

async function until<T>(check: () => Promise<T | false | undefined>, what: string): Promise<T> {
  const end = Date.now() + 15_000;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

async function addFakeAgent(): Promise<AgentDefinition> {
  const { status, json } = await call<AgentDefinition>('POST', AGENT_API.agents, {
    label: 'Fake agent',
    command: process.execPath,
    args: ['--disable-warning=ExperimentalWarning', FAKE_AGENT],
  });
  expect(status).toBe(201);
  return AgentDefinitionSchema.parse(json);
}

const read = async (id: string): Promise<AgentSessionDetail> =>
  AgentSessionDetailSchema.parse((await call('GET', `${AGENT_API.sessions}/${id}`)).json);

async function startSession(): Promise<string> {
  const agent = await addFakeAgent();
  const created = await call<AgentSessionDetail>('POST', AGENT_API.sessions, { agentId: agent.id });
  expect(created.status).toBe(201);
  const id = created.json.id;
  await until(async () => (await read(id)).status === 'ready', 'ready');
  return id;
}

let promptCounter = 0;
async function send(id: string, text: string): Promise<number> {
  promptCounter += 1;
  const promptId = `00000000-0000-4000-9000-${String(promptCounter).padStart(12, '0')}`;
  return (await call('POST', `${AGENT_API.sessions}/${id}/prompts`, { id: promptId, text })).status;
}

describe('who may use it', () => {
  it('is for the owner only, on every route', async () => {
    const calls: [string, string, unknown?][] = [
      ['GET', AGENT_API.agents],
      ['POST', AGENT_API.agents, { label: 'x', command: 'x', args: [] }],
      ['DELETE', `${AGENT_API.agents}/gemini`],
      ['GET', AGENT_API.sessions],
      ['POST', AGENT_API.sessions, { agentId: 'gemini' }],
      ['GET', `${AGENT_API.sessions}/00000000-0000-4000-8000-000000000001`],
      ['POST', `${AGENT_API.sessions}/00000000-0000-4000-8000-000000000001/prompts`, {}],
      ['POST', `${AGENT_API.sessions}/00000000-0000-4000-8000-000000000001/cancel`, {}],
      ['POST', `${AGENT_API.sessions}/00000000-0000-4000-8000-000000000001/approvals/p1`, {}],
      ['GET', `${AGENT_API.sessions}/00000000-0000-4000-8000-000000000001/events`],
    ];
    for (const [method, path, body] of calls) {
      expect((await call(method, path, body, false)).status, `${method} ${path}`).toBe(401);
    }
  });

  it('is advertised by the daemon, and starts nothing by itself', async () => {
    const health = await call<{ capabilities: string[] }>(
      'GET',
      '/api/v1/health',
      undefined,
      false,
    );
    expect(health.json.capabilities).toContain('agent');
    expect((await call('GET', AGENT_API.sessions)).json).toEqual([]);
  });
});

describe('agent definitions', () => {
  it('lists the built-in agents, with whether each is installed here', async () => {
    const { json } = await call<unknown[]>('GET', AGENT_API.agents);
    const agents = json.map((a) => AgentDefinitionSchema.parse(a));
    expect(agents.map((a) => a.id)).toEqual(['gemini', 'claude']);
    expect(agents.every((a) => a.available === (a.reason === null))).toBe(true);
  });

  it('adds and removes an agent, and refuses a bad command, a built-in removal and a missing one', async () => {
    const agent = await addFakeAgent();
    expect(agent).toMatchObject({ builtin: false, available: true, label: 'Fake agent' });
    expect(
      (await call('POST', AGENT_API.agents, { label: 'x', command: './relative', args: [] }))
        .status,
    ).toBe(400);
    expect((await call('POST', AGENT_API.agents, { label: '', command: 'x' })).status).toBe(400);
    expect((await call('DELETE', `${AGENT_API.agents}/gemini`)).status).toBe(400);
    expect((await call('DELETE', `${AGENT_API.agents}/${agent.id}`)).status).toBe(204);
    expect((await call('DELETE', `${AGENT_API.agents}/${agent.id}`)).status).toBe(404);
  });
});

describe('a session, end to end over HTTP', () => {
  it('starts, takes a prompt and shows the reply, and ends when removed', async () => {
    const id = await startSession();
    expect(await send(id, 'hello over http')).toBe(202);
    const done = await until(async () => {
      const s = await read(id);
      return s.status === 'ready' && s.stopReason ? s : false;
    }, 'the reply');
    expect(done.items.map((i) => i.kind)).toEqual(['user', 'agent']);
    expect(done.items[1]).toMatchObject({ text: 'You said: hello over http' });
    expect(((await call('GET', AGENT_API.sessions)).json as unknown[]).length).toBe(1);
    expect((await call('DELETE', `${AGENT_API.sessions}/${id}`)).status).toBe(204);
    expect((await call('GET', `${AGENT_API.sessions}/${id}`)).status).toBe(404);
  });

  it('answers a bad request, a missing session and a busy agent with words, not a crash', async () => {
    const id = await startSession();
    expect(
      (await call('POST', `${AGENT_API.sessions}/${id}/prompts`, { text: 'no id' })).status,
    ).toBe(400);
    expect((await call('GET', `${AGENT_API.sessions}/not-a-uuid`)).status).toBe(404);
    expect(
      (await call('GET', `${AGENT_API.sessions}/00000000-0000-4000-8000-0000000000aa`)).status,
    ).toBe(404);
    expect((await call('POST', AGENT_API.sessions, { agentId: 'gemini' })).json).toMatchObject({
      error: 'agent_unavailable',
    });
    expect((await call('POST', AGENT_API.sessions, { agentId: 'Not An Id' })).status).toBe(400);
    expect(await send(id, '/slow')).toBe(202);
    const busy = await call<{ error: string; message: string }>(
      'POST',
      `${AGENT_API.sessions}/${id}/prompts`,
      { id: '00000000-0000-4000-9000-ffffffffffff', text: 'again' },
    );
    expect(busy.status).toBe(409);
    expect(busy.json).toMatchObject({ error: 'not_ready' });
    expect((await call('POST', `${AGENT_API.sessions}/${id}/cancel`, {})).json).toEqual({
      cancelled: true,
    });
  });

  it('puts an approval in front of the person and carries out only what they choose', async () => {
    const id = await startSession();
    expect(await send(id, '/edit docs/a.md')).toBe(202);
    const waiting = await until(async () => {
      const s = await read(id);
      const p = s.items.find((i): i is PermissionItem => i.kind === 'permission');
      return p?.status === 'pending' ? { s, p } : false;
    }, 'the approval');
    expect(waiting.s.waiting).toBe(1);
    const path = `${AGENT_API.sessions}/${id}/approvals/${waiting.p.id}`;

    expect((await call('POST', path, { optionId: 'rm-rf' })).status).toBe(400);
    expect(
      (await call('POST', `${AGENT_API.sessions}/${id}/approvals/p404`, { optionId: 'allow' }))
        .status,
    ).toBe(404);
    expect((await call('POST', path, { optionId: 'allow' })).status).toBe(202);
    expect((await call('POST', path, { optionId: 'allow' })).status).toBe(200); // the same answer again
    expect((await call('POST', path, { optionId: 'reject' })).status).toBe(409);

    const done = await until(async () => {
      const s = await read(id);
      return s.status === 'ready' ? s : false;
    }, 'the turn to finish');
    expect(done.items.find((i) => i.kind === 'tool')).toMatchObject({
      status: 'completed',
      content: [{ type: 'diff', path: 'docs/a.md' }],
    });
  });

  it('reports a session that needs a sign-in, and goes on once signed in', async () => {
    await app.close();
    await boot({ agent: { env: { ...process.env, FAKE_AGENT_AUTH: '1' } } });
    const agent = await addFakeAgent();
    const { json } = await call<AgentSessionDetail>('POST', AGENT_API.sessions, {
      agentId: agent.id,
    });
    await until(async () => (await read(json.id)).status === 'auth_required', 'sign-in needed');
    const path = `${AGENT_API.sessions}/${json.id}/authenticate`;
    expect((await call('POST', path, { methodId: 'nope' })).status).toBe(400);
    expect((await call('POST', path, { methodId: 'fake-login' })).status).toBe(202);
    await until(async () => (await read(json.id)).status === 'ready', 'ready after sign-in');
  });
});

describe('events over server-sent events', () => {
  async function follow(
    id: string,
    after: number | null,
    until_: (events: AgentEvent[]) => boolean,
    headers: Record<string, string> = {},
  ): Promise<{ events: AgentEvent[]; ids: number[]; resync: boolean; type: string | null }> {
    const query = after === null ? '' : `?after=${after}`;
    const response = await fetch(`${origin}${AGENT_API.sessions}/${id}/events${query}`, {
      headers: { authorization: `Bearer ${TOKEN}`, ...headers },
    });
    const events: AgentEvent[] = [];
    const ids: number[] = [];
    let resync = false;
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let cut: number;
      while ((cut = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const name = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        const sse = /^id: (\d+)$/m.exec(block)?.[1];
        if (name === AGENT_RESYNC_EVENT) resync = true;
        else if (data) {
          events.push(AgentEventSchema.parse(JSON.parse(data)));
          if (sse) ids.push(Number(sse));
        }
      }
      if (resync || until_(events)) break;
    }
    await reader.cancel();
    return { events, ids, resync, type: response.headers.get('content-type') };
  }

  it('streams what happens after a read, with ids a browser can resume from', async () => {
    const id = await startSession();
    const before = await read(id);
    const following = follow(id, before.eventSeq, (e) =>
      e.some((x) => x.type === 'status.changed' && x.status === 'ready'),
    );
    await send(id, 'stream this please');
    const { events, ids, type } = await following;
    expect(type).toContain('text/event-stream');
    expect(ids).toEqual(events.map((e) => e.seq));
    expect(events.map((e) => e.seq)).toEqual(
      Array.from({ length: events.length }, (_, i) => before.eventSeq + i + 1),
    );
    // What a page ends up showing equals what the daemon holds: nothing lost, nothing doubled.
    const shown = events.reduce(applyAgentEvent, before);
    const now = await read(id);
    expect({ ...shown, updatedAt: '' }).toEqual({ ...now, updatedAt: '' });
  });

  it('resumes from Last-Event-ID after a dropped connection, and the query wins when both are given', async () => {
    const id = await startSession();
    await send(id, 'one two three four');
    await until(async () => (await read(id)).stopReason === 'end_turn', 'the turn');
    const latest = (await read(id)).eventSeq;
    const resumed = await follow(id, null, (e) => e.length >= 2, {
      'last-event-id': String(latest - 2),
    });
    expect(resumed.events.map((e) => e.seq)).toEqual([latest - 1, latest]);
    const everything = await follow(id, 0, (e) => e.length >= latest, {
      'last-event-id': String(latest - 2),
    });
    expect(everything.events.map((e) => e.seq)[0]).toBe(1);
    expect(everything.resync).toBe(false);
  });

  it('says to read again when the log no longer reaches back', async () => {
    await app.close();
    await boot({ agent: { replayEvents: 3 } });
    const id = await startSession();
    await send(id, 'some words to fill the log');
    await until(async () => (await read(id)).stopReason === 'end_turn', 'the turn');
    const { events, resync } = await follow(id, 1, () => false);
    expect(resync).toBe(true);
    expect(events).toEqual([]);
  });

  it('says to read again when the session is removed under a follower', async () => {
    const id = await startSession();
    const following = follow(id, (await read(id)).eventSeq, () => false);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await call('DELETE', `${AGENT_API.sessions}/${id}`);
    const { resync } = await following;
    expect(resync).toBe(true);
  });
});
