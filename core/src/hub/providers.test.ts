import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADAPTERS, ProviderError, type ProviderChunk, type ProviderContext } from './providers.js';
import {
  startFakeProviders,
  type FakeProviderId,
  type FakeProviders,
} from './testing/fake-providers.js';

const KEY = 'sk-fake-key-0123456789';
let fake: FakeProviders;

beforeAll(async () => {
  fake = await startFakeProviders({ wordDelayMs: 1 });
});
afterAll(async () => fake.close());

const ctx = (id: FakeProviderId, apiKey: string | null = KEY): ProviderContext => ({
  baseUrl: fake.baseUrls[id],
  apiKey: id === 'ollama' || apiKey === null ? undefined : apiKey,
  fetch,
});

async function run(id: FakeProviderId, text: string, turns = 1, c = ctx(id)) {
  const chunks: ProviderChunk[] = [];
  const history = Array.from({ length: turns - 1 }, (_, i) => ({
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: `earlier ${i}`,
  }));
  for await (const chunk of ADAPTERS[id].stream(c, {
    model: 'm',
    system: 'Be brief.',
    turns: [...history, { role: 'user', content: text }],
    signal: new AbortController().signal,
  })) {
    chunks.push(chunk);
  }
  return {
    text: chunks.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join(''),
    usage: chunks.find((c) => c.type === 'usage'),
    chunks,
  };
}

const ALL: FakeProviderId[] = ['anthropic', 'openai', 'gemini', 'openrouter', 'ollama'];

describe.each(ALL)('%s adapter', (id) => {
  it('streams text in several pieces and reports measured usage', async () => {
    const { text, usage, chunks } = await run(id, 'hello brave new world');
    expect(text).toBe('You said: hello brave new world');
    expect(chunks.filter((c) => c.type === 'text').length).toBeGreaterThan(3);
    expect(usage?.type === 'usage' && usage.usage.outputTokens).toBeGreaterThan(0);
    expect(usage?.type === 'usage' && usage.usage.inputTokens).toBeGreaterThan(0);
  });

  it('maps HTTP failures to a kind the router can describe', async () => {
    for (const [status, kind] of [
      [429, 'rate_limit'],
      [500, 'server'],
    ] as const) {
      await expect(run(id, `x [fail:${status}]`)).rejects.toMatchObject({ kind, status });
    }
    if (id !== 'ollama') {
      await expect(run(id, 'x [fail:401]')).rejects.toMatchObject({ kind: 'auth' });
    }
  });

  it('lists the models the provider reports, sorted', async () => {
    const models = await ADAPTERS[id].listModels(ctx(id), new AbortController().signal);
    expect(models.length).toBe(2);
    expect(models.map((m) => m.id)).toEqual(models.map((m) => m.id).toSorted());
  });

  it('stops reading and closes the connection when aborted', async () => {
    const abort = new AbortController();
    const it = ADAPTERS[id].stream(ctx(id), {
      model: 'm',
      system: null,
      turns: [{ role: 'user', content: 'one two three four five [slow]' }],
      signal: abort.signal,
    });
    const first = await it.next();
    expect(first.done).toBe(false);
    expect(fake.openStreams()).toBe(1);
    abort.abort();
    await expect(it.next()).rejects.toThrow();
    await expect.poll(() => fake.openStreams()).toBe(0);
  });
});

describe('credentials', () => {
  it.each(['anthropic', 'openai', 'gemini', 'openrouter'] as const)(
    '%s is refused with no key and never sends a request',
    async (id) => {
      const before = fake.requests.length;
      await expect(run(id, 'hi', 1, ctx(id, null))).rejects.toMatchObject({
        kind: 'not_configured',
      });
      expect(fake.requests.length).toBe(before);
    },
  );

  it('sends the key in the header each provider documents, and never in the URL', async () => {
    for (const id of ['anthropic', 'openai', 'gemini', 'openrouter'] as const) await run(id, 'hi');
    const last = (id: FakeProviderId) => fake.requests.findLast((r) => r.provider === id);
    expect(last('anthropic')?.headers['x-api-key']).toBe(KEY);
    expect(last('anthropic')?.headers['anthropic-version']).toBe('2023-06-01');
    expect(last('openai')?.headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(last('openrouter')?.headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(last('gemini')?.headers['x-goog-api-key']).toBe(KEY);
    for (const r of fake.requests) expect(r.path).not.toContain(KEY);
  });

  it('removes the key from an error body that echoes it', async () => {
    const echo: typeof fetch = () =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { message: `bad key ${KEY} given` } }), {
          status: 401,
        }),
      );
    const error = await run('openai', 'x', 1, { ...ctx('openai'), fetch: echo }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).not.toContain(KEY);
    expect((error as Error).message).toContain('[key]');
  });

  it('reports an unreachable host as a network error', async () => {
    const error = await run('ollama', 'hi', 1, {
      baseUrl: 'http://127.0.0.1:9',
      apiKey: undefined,
      fetch,
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'network' });
  });
});

describe('wire details', () => {
  it('anthropic: the prompt total is fresh + cached input, with the cache split out', async () => {
    const { usage } = await run('anthropic', 'a b c', 3);
    // The fake reports 20 prompt tokens in total, 8 of them read from cache.
    expect(usage).toMatchObject({
      usage: { inputTokens: 20, cacheReadTokens: 8, cacheWriteTokens: 0 },
    });
  });

  it('anthropic: sends system separately and the turns in order', async () => {
    await run('anthropic', 'order check', 3);
    const body = fake.requests.findLast((r) => r.provider === 'anthropic')?.body as {
      system: string;
      stream: boolean;
      max_tokens: number;
      messages: { role: string; content: string }[];
    };
    expect(body.system).toBe('Be brief.');
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('openrouter reports the cost; openai does not; both split cached tokens', async () => {
    const router = await run('openrouter', 'hi', 3);
    const plain = await run('openai', 'hi', 3);
    expect(router.usage).toMatchObject({ costUsd: 0.000123, usage: { cacheReadTokens: 8 } });
    expect(plain.usage?.type === 'usage' && plain.usage.costUsd).toBeUndefined();
  });

  it('gemini: maps the assistant role to "model" and sends the system instruction', async () => {
    await run('gemini', 'roles', 3);
    const body = fake.requests.findLast((r) => r.provider === 'gemini')?.body as {
      systemInstruction: { parts: { text: string }[] };
      contents: { role: string }[];
    };
    expect(body.contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
    expect(body.systemInstruction.parts[0]?.text).toBe('Be brief.');
  });

  it('gemini: the stream ending without a final usage block yields no usage, not zeros', async () => {
    const noUsage: typeof fetch = () =>
      Promise.resolve(
        new Response('data: {"candidates":[{"content":{"parts":[{"text":"hi"}]}}]}\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        }),
      );
    const out = await run('gemini', 'x', 1, { ...ctx('gemini'), fetch: noUsage });
    expect(out.text).toBe('hi');
    expect(out.usage).toBeUndefined();
  });

  it('ollama: needs no key and sends none', async () => {
    await run('ollama', 'local');
    const req = fake.requests.findLast((r) => r.provider === 'ollama');
    expect(req?.headers['authorization']).toBeUndefined();
  });

  it('a chunk that is not JSON is a protocol error, not a crash', async () => {
    const garbage: typeof fetch = () =>
      Promise.resolve(
        new Response('data: {not json\n\n', { headers: { 'content-type': 'text/event-stream' } }),
      );
    await expect(run('openai', 'x', 1, { ...ctx('openai'), fetch: garbage })).rejects.toMatchObject(
      {
        kind: 'protocol',
      },
    );
  });
});
