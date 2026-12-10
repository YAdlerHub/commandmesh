import type { RouteStep, Usage } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { ProviderError, type ProviderChunk } from './providers.js';
import { routeReply, type RouterEvent } from './router.js';

const A: RouteStep = { providerId: 'anthropic', model: 'a' };
const B: RouteStep = { providerId: 'openai', model: 'b' };
const C: RouteStep = { providerId: 'gemini', model: 'c' };
const USAGE: Usage = {
  inputTokens: 5,
  outputTokens: 2,
  cacheReadTokens: null,
  cacheWriteTokens: null,
};

type Script = (signal: AbortSignal) => AsyncGenerator<ProviderChunk>;

async function collect(
  steps: RouteStep[],
  scripts: Partial<Record<string, Script>>,
  options: { signal?: AbortSignal; timeout?: number } = {},
) {
  const opened: string[] = [];
  const events: RouterEvent[] = [];
  for await (const event of routeReply({
    steps,
    signal: options.signal ?? new AbortController().signal,
    firstOutputTimeoutMs: options.timeout ?? 1000,
    open: (step, signal) => {
      opened.push(step.model);
      const script = scripts[step.model];
      if (!script) throw new Error(`no script for ${step.model}`);
      return script(signal);
    },
  })) {
    events.push(event);
  }
  return { events, opened };
}

const ok = (...words: string[]): Script =>
  async function* () {
    for (const text of words) yield { type: 'text', text };
    yield { type: 'usage', usage: USAGE };
  };
const failsBefore = (
  kind: ConstructorParameters<typeof ProviderError>[0],
  message: string,
): Script =>
  // eslint-disable-next-line require-yield
  async function* () {
    throw new ProviderError(kind, message);
  };

const types = (events: RouterEvent[]) =>
  events.map((e) => (e.type === 'route' ? `route:${e.state}:${e.step.model}` : e.type));

describe('routeReply', () => {
  it('commits at the first text and finishes on the first route', async () => {
    const { events, opened } = await collect([A, B], { a: ok('he', 'llo'), b: ok('never') });
    expect(types(events)).toEqual([
      'route:PRE_STREAM:a',
      'route:COMMITTED:a',
      'text',
      'text',
      'usage',
      'done',
    ]);
    expect(opened).toEqual(['a']);
  });

  it('falls back when the first route fails before any output, and says why', async () => {
    const { events, opened } = await collect([A, B], {
      a: failsBefore('rate_limit', 'HTTP 429: slow down'),
      b: ok('fine'),
    });
    expect(opened).toEqual(['a', 'b']);
    const fallback = events.find((e) => e.type === 'fallback');
    expect(fallback).toMatchObject({
      fallback: { from: A, to: B, reason: expect.stringContaining('HTTP 429') as unknown },
    });
    expect(types(events)).toEqual([
      'route:PRE_STREAM:a',
      'fallback',
      'route:PRE_STREAM:b',
      'route:COMMITTED:b',
      'text',
      'usage',
      'done',
    ]);
  });

  it('NEVER moves to another provider after output has started', async () => {
    const { events, opened } = await collect([A, B], {
      a: async function* () {
        yield { type: 'text', text: 'partial ' };
        throw new ProviderError('network', 'connection dropped');
      },
      b: ok('must not be asked'),
    });
    expect(opened).toEqual(['a']);
    expect(events.at(-1)).toMatchObject({
      type: 'failed',
      committed: true,
      cancelled: false,
      error: { code: 'network' },
    });
    expect(events.some((e) => e.type === 'fallback')).toBe(false);
  });

  it('treats a stream with no text as a failure of that route, before commit', async () => {
    const { events, opened } = await collect([A, B], {
      a: async function* () {
        yield { type: 'usage', usage: USAGE };
      },
      b: ok('answer'),
    });
    expect(opened).toEqual(['a', 'b']);
    expect(events.find((e) => e.type === 'fallback')).toMatchObject({
      fallback: { reason: expect.stringContaining('no text') as unknown },
    });
  });

  it('drops usage reported by an abandoned attempt and releases it after the commit otherwise', async () => {
    const abandoned = await collect([A, B], {
      a: async function* () {
        yield { type: 'usage', usage: { ...USAGE, inputTokens: 999 } };
        throw new ProviderError('server', 'boom');
      },
      b: ok('x'),
    });
    const usages = abandoned.events.filter((e) => e.type === 'usage');
    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({ usage: { inputTokens: 5 } });

    const early = await collect([A], {
      a: async function* () {
        yield { type: 'usage', usage: USAGE };
        yield { type: 'text', text: 'hi' };
      },
    });
    expect(types(early.events)).toEqual([
      'route:PRE_STREAM:a',
      'route:COMMITTED:a',
      'usage',
      'text',
      'done',
    ]);
  });

  it('gives up on a route that is silent past the timeout and tries the next', async () => {
    let aborted = false;
    const { events, opened } = await collect(
      [A, B],
      {
        a: async function* (signal) {
          await new Promise<void>((resolve) => {
            signal.addEventListener('abort', () => {
              aborted = true;
              resolve();
            });
          });
          yield { type: 'text', text: 'too late' };
        },
        b: ok('on time'),
      },
      { timeout: 30 },
    );
    expect(opened).toEqual(['a', 'b']);
    expect(aborted).toBe(true);
    expect(events.find((e) => e.type === 'fallback')).toMatchObject({
      fallback: { reason: expect.stringContaining('No output after') as unknown },
    });
    expect(events.at(-1)).toMatchObject({ type: 'done', step: B });
  });

  it('the timeout applies only until the first text: a slow stream afterwards is fine', async () => {
    const { events } = await collect(
      [A],
      {
        a: async function* () {
          yield { type: 'text', text: 'one' };
          await new Promise((r) => setTimeout(r, 80));
          yield { type: 'text', text: 'two' };
        },
      },
      { timeout: 30 },
    );
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('reports every route failing, naming the last', async () => {
    const { events } = await collect([A, B, C], {
      a: failsBefore('auth', 'HTTP 401'),
      b: failsBefore('server', 'HTTP 500'),
      c: failsBefore('network', 'unreachable'),
    });
    const failed = events.at(-1);
    expect(failed).toMatchObject({ type: 'failed', committed: false, cancelled: false });
    expect(failed?.type === 'failed' && failed.error.message).toContain('Every route failed');
    expect(failed?.type === 'failed' && failed.error.message).toContain('unreachable');
    expect(events.filter((e) => e.type === 'fallback')).toHaveLength(2);
  });

  it('with a single route the error is the provider’s own, not a route summary', async () => {
    const { events } = await collect([A], { a: failsBefore('auth', 'HTTP 401: bad key') });
    expect(events.at(-1)).toMatchObject({
      type: 'failed',
      error: { code: 'auth', message: 'HTTP 401: bad key' },
    });
  });

  it('Stop ends the reply as cancelled and does not try another route', async () => {
    const abort = new AbortController();
    const { events, opened } = await collect(
      [A, B],
      {
        a: async function* (signal) {
          yield { type: 'text', text: 'start ' };
          abort.abort();
          await new Promise((_r, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
            if (signal.aborted) reject(new Error('aborted'));
          });
        },
        b: ok('no'),
      },
      { signal: abort.signal },
    );
    expect(opened).toEqual(['a']);
    expect(events.at(-1)).toMatchObject({ type: 'failed', cancelled: true, committed: true });
  });

  it('Stop before the first output is cancelled too, and does not fall back', async () => {
    const abort = new AbortController();
    const { events, opened } = await collect(
      [A, B],
      {
        a: async function* (signal) {
          abort.abort();
          await new Promise((_r, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
            if (signal.aborted) reject(new Error('aborted'));
          });
          yield { type: 'text', text: 'x' };
        },
        b: ok('no'),
      },
      { signal: abort.signal },
    );
    expect(opened).toEqual(['a']);
    expect(events.at(-1)).toMatchObject({ type: 'failed', cancelled: true, committed: false });
  });

  it('closes the provider stream it opened, whatever happens', async () => {
    let closed = 0;
    const tracked: Script = async function* () {
      try {
        yield { type: 'text', text: 'a' };
        yield { type: 'text', text: 'b' };
      } finally {
        closed++;
      }
    };
    await collect([A], { a: tracked });
    expect(closed).toBe(1);
  });
});
