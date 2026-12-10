import { randomUUID } from 'node:crypto';
import {
  HUB_API,
  HubEventSchema,
  SessionSchema,
  type HubEvent,
  type ProviderId,
  type RouteStep,
  type Session,
} from '@aetheros/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { openDb } from '../db.js';
import { HubStore } from './store.js';
import { startFakeProviders, type FakeProviders } from './testing/fake-providers.js';

const TOKEN = 'o'.repeat(43);
const KEY = 'sk-live-looking-key-0123456789';
let fake: FakeProviders;
let app: FastifyInstance;
let origin: string;

beforeAll(async () => {
  fake = await startFakeProviders({ wordDelayMs: 1 });
});
afterAll(async () => fake.close());

beforeEach(async () => {
  fake.requests.length = 0;
  app = await buildApp({
    dbFile: ':memory:',
    ownerToken: TOKEN,
    ai: { firstOutputTimeoutMs: 2000 },
  });
  origin = await app.listen({ host: '127.0.0.1', port: 0 });
});
afterEach(async () => {
  await app.close();
});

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

async function configure(...ids: ProviderId[]): Promise<void> {
  for (const id of ids) {
    const r = await call('PUT', `${HUB_API.providers}/${id}`, {
      baseUrl: fake.baseUrls[id],
      ...(id === 'ollama' ? {} : { apiKey: KEY }),
    });
    expect(r.status).toBe(200);
  }
}

const step = (providerId: ProviderId, model = 'm'): RouteStep => ({ providerId, model });

async function newSession(...route: RouteStep[]): Promise<string> {
  const r = await call<Session>('POST', HUB_API.sessions, { route });
  expect(r.status).toBe(201);
  return r.json.id;
}

async function send(id: string, text: string, messageId = randomUUID()) {
  return call('POST', `${HUB_API.sessions}/${id}/messages`, { id: messageId, text });
}

async function settled(id: string): Promise<Session> {
  let session!: Session;
  await expect
    .poll(async () => {
      session = SessionSchema.parse((await call('GET', `${HUB_API.sessions}/${id}`)).json);
      return session.streamingMessageId;
    })
    .toBeNull();
  return session;
}

const lastReply = (s: Session) => s.messages.filter((m) => m.role === 'assistant').at(-1)!;

describe('access', () => {
  it('refuses every hub endpoint without the owner token', async () => {
    const id = randomUUID();
    for (const [method, path] of [
      ['GET', HUB_API.providers],
      ['PUT', `${HUB_API.providers}/openai`],
      ['DELETE', `${HUB_API.providers}/openai/key`],
      ['GET', `${HUB_API.providers}/openai/models`],
      ['GET', HUB_API.prices],
      ['GET', HUB_API.usage],
      ['GET', HUB_API.sessions],
      ['POST', HUB_API.sessions],
      ['GET', `${HUB_API.sessions}/${id}`],
      ['POST', `${HUB_API.sessions}/${id}/messages`],
      ['POST', `${HUB_API.sessions}/${id}/cancel`],
      ['GET', `${HUB_API.sessions}/${id}/events`],
    ] as const) {
      expect((await call(method, path, undefined, false)).status, `${method} ${path}`).toBe(401);
    }
  });

  it('advertises the hub capability only because the routes exist', async () => {
    const health = (
      await call<{ capabilities: string[] }>('GET', '/api/v1/health', undefined, false)
    ).json;
    expect(health.capabilities).toContain('hub');
  });
});

describe('providers and the vault', () => {
  it('lists five providers; Ollama needs no key; nothing in a response carries a key', async () => {
    const before = await call<{ id: string; keyState: string }[]>('GET', HUB_API.providers);
    expect(before.json.map((p) => p.id)).toEqual([
      'anthropic',
      'openai',
      'gemini',
      'openrouter',
      'ollama',
    ]);
    expect(Object.fromEntries(before.json.map((p) => [p.id, p.keyState]))).toMatchObject({
      anthropic: 'none',
      ollama: 'not-needed',
    });

    const saved = await call('PUT', `${HUB_API.providers}/anthropic`, { apiKey: KEY });
    expect(JSON.stringify(saved.json)).not.toContain(KEY);
    const after = await call('GET', HUB_API.providers);
    expect(JSON.stringify(after.json)).not.toContain(KEY);
    expect((after.json as { id: string; keyState: string }[])[0]).toMatchObject({
      id: 'anthropic',
      keyState: 'saved',
    });

    const cleared = await call<{ keyState: string }>(
      'DELETE',
      `${HUB_API.providers}/anthropic/key`,
    );
    expect(cleared.json.keyState).toBe('none');
  });

  it('rejects bad input without storing anything', async () => {
    for (const body of [
      { apiKey: 'short' },
      { baseUrl: 'javascript:alert(1)' },
      { baseUrl: 'http://user:pw@host' },
      { baseUrl: 'http://host/?q=1' },
      {},
    ]) {
      expect(
        (await call('PUT', `${HUB_API.providers}/openai`, body)).status,
        JSON.stringify(body),
      ).toBe(400);
    }
    expect((await call('PUT', `${HUB_API.providers}/ollama`, { apiKey: KEY })).status).toBe(400);
    expect((await call('PUT', `${HUB_API.providers}/nope`, { apiKey: KEY })).status).toBe(404);
  });

  it('lists a provider’s models with the saved key, and says plainly when there is none', async () => {
    expect((await call('GET', `${HUB_API.providers}/anthropic/models`)).status).toBe(409);
    await configure('anthropic');
    const models = await call<{ models: { id: string }[] }>(
      'GET',
      `${HUB_API.providers}/anthropic/models`,
    );
    expect(models.json.models.map((m) => m.id)).toEqual(['fake-opus', 'fake-sonnet']);
  });

  it('a key the provider refuses is reported as such, without echoing the key', async () => {
    await configure('openai');
    fake.setKey('openai', 'a-different-key');
    const r = await call<{ error: string; message: string }>(
      'GET',
      `${HUB_API.providers}/openai/models`,
    );
    fake.setKey('openai', null);
    expect(r.status).toBe(502);
    expect(r.json.error).toBe('provider_auth');
    expect(JSON.stringify(r.json)).not.toContain(KEY);
  });
});

describe('a conversation', () => {
  it('streams a reply, stores it with the usage the provider measured, and keeps the history', async () => {
    await configure('anthropic');
    const id = await newSession(step('anthropic', 'fake-opus'));
    const sent = await send(id, 'hello there');
    expect(sent.status).toBe(202);

    const session = await settled(id);
    const [user, reply] = session.messages;
    expect(user).toMatchObject({ role: 'user', content: 'hello there', status: 'complete' });
    expect(reply).toMatchObject({
      role: 'assistant',
      content: 'You said: hello there',
      status: 'complete',
      providerId: 'anthropic',
      model: 'fake-opus',
      committed: true,
      error: null,
      fallbacks: [],
    });
    expect(reply?.usage).toMatchObject({ inputTokens: 12, outputTokens: 4 });
    // No price entered and the provider reports no cost: the cost is unknown, not zero.
    expect(reply?.costUsd).toBeNull();

    await send(id, 'and again');
    await settled(id);
    const body = fake.requests.findLast((r) => r.provider === 'anthropic')?.body as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages.map((m) => m.content)).toEqual([
      'hello there',
      'You said: hello there',
      'and again',
    ]);
  });

  it('sends the same message id once: a retried request cannot double-send', async () => {
    await configure('openai');
    const id = await newSession(step('openai'));
    const messageId = randomUUID();
    expect((await send(id, 'once', messageId)).status).toBe(202);
    await settled(id);
    expect((await send(id, 'once', messageId)).status).toBe(200);
    const session = await settled(id);
    expect(session.messages).toHaveLength(2);
    expect(
      fake.requests.filter((r) => r.provider === 'openai' && r.method === 'POST'),
    ).toHaveLength(1);
  });

  it('refuses a second message while a reply is being written, then accepts it', async () => {
    await configure('openai');
    const id = await newSession(step('openai'));
    await send(id, 'a b c d [slow]');
    const busy = await send(id, 'too soon');
    expect(busy.status).toBe(409);
    expect((busy.json as { error: string }).error).toBe('reply_in_progress');
    await call('POST', `${HUB_API.sessions}/${id}/cancel`);
    await settled(id);
    expect((await send(id, 'now')).status).toBe(202);
    await settled(id);
  });

  it('Stop ends the reply, keeps what was written, and closes the provider connection', async () => {
    await configure('gemini');
    const id = await newSession(step('gemini'));
    await send(id, 'one two three four five six [slow]');
    await expect
      .poll(
        async () =>
          lastReply(SessionSchema.parse((await call('GET', `${HUB_API.sessions}/${id}`)).json))
            .content,
      )
      .not.toBe('');
    expect(fake.openStreams()).toBe(1);
    const cancelled = await call<{ cancelled: boolean }>(
      'POST',
      `${HUB_API.sessions}/${id}/cancel`,
    );
    expect(cancelled.json.cancelled).toBe(true);
    const session = await settled(id);
    const reply = lastReply(session);
    expect(reply.status).toBe('cancelled');
    expect(reply.content.startsWith('You')).toBe(true);
    expect(reply.content).not.toContain('six');
    expect(reply.committed).toBe(true);
    await expect.poll(() => fake.openStreams()).toBe(0);
    expect(
      (await call<{ cancelled: boolean }>('POST', `${HUB_API.sessions}/${id}/cancel`)).json
        .cancelled,
    ).toBe(false);
  });

  it('validates input and answers 404 for unknown conversations', async () => {
    expect((await call('POST', HUB_API.sessions, { route: [] })).status).toBe(400);
    expect(
      (
        await call('POST', HUB_API.sessions, {
          route: Array.from({ length: 5 }, () => step('ollama')),
        })
      ).status,
    ).toBe(400);
    expect(
      (await call('POST', HUB_API.sessions, { route: [{ providerId: 'x', model: 'm' }] })).status,
    ).toBe(400);
    const id = await newSession(step('ollama'));
    expect(
      (await call('POST', `${HUB_API.sessions}/${id}/messages`, { id: 'nope', text: 'x' })).status,
    ).toBe(400);
    expect((await send(id, '   ')).status).toBe(400);
    expect((await call('GET', `${HUB_API.sessions}/${randomUUID()}`)).status).toBe(404);
    expect((await call('GET', `${HUB_API.sessions}/not-a-uuid`)).status).toBe(404);
    expect((await send(randomUUID(), 'x')).status).toBe(404);
  });

  it('renames, changes the route and the system prompt, and deletes', async () => {
    await configure('ollama');
    const id = await newSession(step('ollama', 'one'));
    const patched = await call<Session>('PATCH', `${HUB_API.sessions}/${id}`, {
      title: 'Plans',
      route: [step('ollama', 'two')],
      system: 'Answer in French.',
    });
    expect(patched.json).toMatchObject({ title: 'Plans', system: 'Answer in French.' });
    await send(id, 'bonjour');
    await settled(id);
    const body = fake.requests.findLast((r) => r.provider === 'ollama')?.body as {
      model: string;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('two');
    expect(body.messages[0]).toEqual({ role: 'system', content: 'Answer in French.' });
    expect((await call('DELETE', `${HUB_API.sessions}/${id}`)).status).toBe(204);
    expect((await call('GET', `${HUB_API.sessions}/${id}`)).status).toBe(404);
    expect((await call('DELETE', `${HUB_API.sessions}/${id}`)).status).toBe(404);
  });
});

describe('routing: fall back only before output', () => {
  it('moves to the next route when the first fails before any output, and records why', async () => {
    await configure('anthropic', 'openai');
    const id = await newSession(step('anthropic', 'a'), step('openai', 'b'));
    await send(id, 'please [fail:429]');
    // The second provider also receives the [fail:429] marker, so allow it to fail too…
    let reply = lastReply(await settled(id));
    expect(reply.status).toBe('error');
    expect(reply.fallbacks).toHaveLength(1);
    expect(reply.error?.message).toContain('Every route failed');

    // …and now a prompt only the first route rejects: use a rate-limited first provider.
    fake.requests.length = 0;
    const id2 = await newSession(step('ollama', 'x'), step('openai', 'b'));
    await configure('ollama');
    await call('PUT', `${HUB_API.providers}/ollama`, { baseUrl: 'http://127.0.0.1:9' });
    await send(id2, 'hello');
    reply = lastReply(await settled(id2));
    expect(reply).toMatchObject({
      status: 'complete',
      providerId: 'openai',
      model: 'b',
      committed: true,
      content: 'You said: hello',
    });
    expect(reply.fallbacks).toHaveLength(1);
    expect(reply.fallbacks[0]).toMatchObject({
      from: { providerId: 'ollama' },
      to: { providerId: 'openai' },
    });
    expect(reply.fallbacks[0]?.reason).toContain('Could not reach');
  });

  it('skips a provider with no key, with the reason, and continues', async () => {
    await configure('openai');
    const id = await newSession(step('anthropic', 'a'), step('openai', 'b'));
    await send(id, 'hi');
    const reply = lastReply(await settled(id));
    expect(reply.status).toBe('complete');
    expect(reply.fallbacks[0]?.reason).toContain('No anthropic API key is saved');
    expect(fake.requests.some((r) => r.provider === 'anthropic')).toBe(false);
  });

  it('once text has streamed, a failure is a failure: the next provider is never asked', async () => {
    await configure('anthropic', 'openai');
    const id = await newSession(step('anthropic', 'a'), step('openai', 'b'));
    await send(id, 'one two three four five six seven eight [break]');
    const reply = lastReply(await settled(id));
    expect(reply.status).toBe('error');
    expect(reply.committed).toBe(true);
    expect(reply.providerId).toBe('anthropic');
    expect(reply.content.startsWith('You said:')).toBe(true);
    expect(reply.fallbacks).toEqual([]);
    expect(fake.requests.filter((r) => r.provider === 'openai')).toHaveLength(0);
  });

  it('the person can retry on another route explicitly after a failure', async () => {
    await configure('anthropic', 'openai');
    const id = await newSession(step('anthropic', 'a'));
    await send(id, 'one two three four five six [break]');
    expect(lastReply(await settled(id)).status).toBe('error');
    await call('PATCH', `${HUB_API.sessions}/${id}`, { route: [step('openai', 'b')] });
    await send(id, 'try again');
    const reply = lastReply(await settled(id));
    expect(reply).toMatchObject({ status: 'complete', providerId: 'openai' });
    // The broken half-reply is not sent back to the new provider as if it were an answer.
    const body = fake.requests.findLast((r) => r.provider === 'openai')?.body as {
      messages: { role: string }[];
    };
    expect(body.messages.map((m) => m.role)).toEqual(['user', 'user']);
  });
});

describe('measured usage and cost', () => {
  it('records a provider-reported cost, and computes cost only from a price the owner entered', async () => {
    await configure('openrouter', 'anthropic');
    const routed = await newSession(step('openrouter', 'fake/router-a'));
    await send(routed, 'cost check');
    const withCost = lastReply(await settled(routed));
    expect(withCost).toMatchObject({ costUsd: 0.000123, costSource: 'provider' });

    const direct = await newSession(step('anthropic', 'fake-opus'));
    await send(direct, 'no price yet');
    expect(lastReply(await settled(direct)).costUsd).toBeNull();

    const prices = await call('PUT', HUB_API.prices, {
      providerId: 'anthropic',
      model: 'fake-opus',
      inputPerMillion: 10,
      outputPerMillion: 50,
      cacheReadPerMillion: null,
    });
    expect(prices.status).toBe(200);
    await send(direct, 'priced now');
    const priced = lastReply(await settled(direct));
    // 16 prompt tokens × $10/M + 6 output tokens × $50/M (the fake reports 8 + 2 turns × 4 input).
    const usage = priced.usage!;
    expect(priced.costSource).toBe('price-table');
    expect(priced.costUsd).toBeCloseTo(
      (usage.inputTokens! * 10 + usage.outputTokens! * 50) / 1_000_000,
      12,
    );

    const totals = await call<{
      rows: { providerId: string; replies: number; costUsd: number | null; inputTokens: number }[];
    }>('GET', HUB_API.usage);
    const anthropicRow = totals.json.rows.find((r) => r.providerId === 'anthropic')!;
    expect(anthropicRow.replies).toBe(2);
    // Only the priced reply has a cost; the unpriced one is not counted as free.
    expect(anthropicRow.costUsd).toBeCloseTo(priced.costUsd!, 12);
    expect(totals.json.rows.find((r) => r.providerId === 'openrouter')?.costUsd).toBeCloseTo(
      0.000123,
      9,
    );
  });

  it('manages prices: replace, list, delete, reject nonsense', async () => {
    const price = {
      providerId: 'openai',
      model: 'm',
      inputPerMillion: 1,
      outputPerMillion: 2,
      cacheReadPerMillion: 0.5,
    };
    await call('PUT', HUB_API.prices, price);
    await call('PUT', HUB_API.prices, { ...price, inputPerMillion: 3 });
    expect((await call<unknown[]>('GET', HUB_API.prices)).json).toEqual([
      { ...price, inputPerMillion: 3 },
    ]);
    expect((await call('PUT', HUB_API.prices, { ...price, inputPerMillion: -1 })).status).toBe(400);
    expect((await call('DELETE', `${HUB_API.prices}?provider=openai&model=m`)).json).toEqual([]);
  });
});

describe('events: follow a reply, replay after a reload', () => {
  async function readEvents(
    id: string,
    after: number,
    until: (events: HubEvent[]) => boolean,
  ): Promise<{ events: HubEvent[]; resync: boolean; ids: number[] }> {
    const controller = new AbortController();
    const response = await fetch(`${origin}${HUB_API.sessions}/${id}/events?after=${after}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
      signal: controller.signal,
    });
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const events: HubEvent[] = [];
    const ids: number[] = [];
    let resync = false;
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        let at: number;
        while ((at = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          if (block.includes('event: resync')) resync = true;
          const data = /^data: (.*)$/m.exec(block)?.[1];
          const idLine = /^id: (\d+)$/m.exec(block)?.[1];
          if (data && data !== '{}') {
            events.push(HubEventSchema.parse(JSON.parse(data)));
            ids.push(Number(idLine));
          }
        }
        if (resync || until(events)) break;
      }
    } finally {
      controller.abort();
    }
    return { events, resync, ids };
  }

  it('delivers a live reply in order, with each event’s sequence as the SSE id', async () => {
    await configure('anthropic');
    const id = await newSession(step('anthropic', 'm'));
    const start = SessionSchema.parse(
      (await call('GET', `${HUB_API.sessions}/${id}`)).json,
    ).eventSeq;
    const reading = readEvents(id, start, (e) => e.some((x) => x.type === 'message.done'));
    await send(id, 'stream this please');
    const { events, ids } = await reading;
    const kinds = events.map((e) => e.type);
    expect(kinds[0]).toBe('message.created'); // the person's message
    expect(kinds[1]).toBe('message.created'); // the empty reply
    expect(kinds.indexOf('message.route')).toBeLessThan(kinds.indexOf('message.delta'));
    expect(kinds.at(-1)).toBe('message.done');
    expect(ids).toEqual(events.map((e) => e.seq));
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    const text = events.flatMap((e) => (e.type === 'message.delta' ? [e.text] : [])).join('');
    expect(text).toBe('You said: stream this please');
  });

  it('a window that reloads mid-reply sees the same reply: read, then follow from eventSeq', async () => {
    await configure('openai');
    const id = await newSession(step('openai'));
    await send(id, 'a b c d e f g h [slow]');
    await expect
      .poll(
        async () =>
          lastReply(SessionSchema.parse((await call('GET', `${HUB_API.sessions}/${id}`)).json))
            .content,
      )
      .toContain('You');
    const snapshot = SessionSchema.parse((await call('GET', `${HUB_API.sessions}/${id}`)).json);
    expect(snapshot.streamingMessageId).not.toBeNull();
    const before = lastReply(snapshot).content;
    const { events } = await readEvents(id, snapshot.eventSeq, (e) =>
      e.some((x) => x.type === 'message.done'),
    );
    const tail = events.flatMap((e) => (e.type === 'message.delta' ? [e.text] : [])).join('');
    // Nothing lost and nothing doubled between the snapshot and the events that followed it.
    expect(before + tail).toBe('You said: a b c d e f g h');
    expect(events.at(-1)).toMatchObject({ type: 'message.done', message: { status: 'complete' } });
  });

  it('replays what was missed from an earlier sequence number', async () => {
    await configure('ollama');
    const id = await newSession(step('ollama'));
    await send(id, 'replay me');
    const done = await settled(id);
    const { events } = await readEvents(id, done.eventSeq - 2, (e) => e.length >= 2);
    expect(events.map((e) => e.seq)).toEqual([done.eventSeq - 1, done.eventSeq]);
  });

  it('asks the client to read the session again when the log no longer reaches back', async () => {
    await configure('ollama');
    const id = await newSession(step('ollama'));
    for (let i = 0; i < 30; i++) {
      await send(id, 'a b c d e f g h i j k l');
      await settled(id);
    }
    const { resync, events } = await readEvents(id, 1, () => false);
    expect(resync).toBe(true);
    expect(events).toEqual([]);
  });
});

describe('restart', () => {
  it('marks a reply that was being written when the daemon stopped as interrupted', () => {
    const db = openDb(':memory:');
    const store = new HubStore(db, () => new Date());
    const session = store.createSession(randomUUID(), { route: [step('ollama')] });
    store.insertMessage({
      id: randomUUID(),
      sessionId: session.id,
      role: 'assistant',
      content: 'half',
      status: 'streaming',
      providerId: 'ollama',
      model: 'm',
      committed: true,
      usage: null,
      costUsd: null,
      costSource: null,
      fallbacks: [],
      error: null,
      createdAt: new Date().toISOString(),
    });
    expect(store.markInterrupted()).toBe(1);
    expect(store.messages(session.id)[0]).toMatchObject({ status: 'interrupted', content: 'half' });
  });

  it('deleting a conversation while it is answering stops the reply', async () => {
    await configure('openai');
    const id = await newSession(step('openai'));
    await send(id, 'a b c d e f [slow]');
    await expect.poll(() => fake.openStreams()).toBe(1);
    expect((await call('DELETE', `${HUB_API.sessions}/${id}`)).status).toBe(204);
    await expect.poll(() => fake.openStreams()).toBe(0);
  });
});
