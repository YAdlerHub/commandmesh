import type { HubEvent, Message, Session } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { applyEvent, initialState, totalsOf, withMessage } from './state.ts';

const SID = '11111111-1111-4111-8111-111111111111';
const mk = (over: Partial<Message> & { id: string }): Message => ({
  sessionId: SID,
  role: 'assistant',
  content: '',
  status: 'streaming',
  providerId: null,
  model: null,
  committed: false,
  usage: null,
  costUsd: null,
  costSource: null,
  fallbacks: [],
  error: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});
const R = '22222222-2222-4222-8222-222222222222';
const U = '33333333-3333-4333-8333-333333333333';
const session = (over: Partial<Session> = {}): Session => ({
  id: SID,
  title: 't',
  route: [{ providerId: 'ollama', model: 'm' }],
  system: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  messageCount: 0,
  messages: [],
  eventSeq: 10,
  streamingMessageId: null,
  ...over,
});

describe('applyEvent', () => {
  it('builds a reply from created → route → deltas → usage → done', () => {
    const events: HubEvent[] = [
      {
        type: 'message.created',
        seq: 11,
        message: mk({ id: U, role: 'user', status: 'complete', content: 'hi' }),
      },
      { type: 'message.created', seq: 12, message: mk({ id: R }) },
      {
        type: 'message.route',
        seq: 13,
        messageId: R,
        state: 'PRE_STREAM',
        step: { providerId: 'ollama', model: 'm' },
        attempt: 1,
      },
      {
        type: 'message.route',
        seq: 14,
        messageId: R,
        state: 'COMMITTED',
        step: { providerId: 'ollama', model: 'm' },
        attempt: 1,
      },
      { type: 'message.delta', seq: 15, messageId: R, text: 'Hel' },
      { type: 'message.delta', seq: 16, messageId: R, text: 'lo' },
      {
        type: 'message.usage',
        seq: 17,
        messageId: R,
        usage: { inputTokens: 3, outputTokens: 2, cacheReadTokens: null, cacheWriteTokens: null },
        costUsd: null,
        costSource: null,
      },
    ];
    let state = initialState(session());
    for (const e of events) state = applyEvent(state, e);
    expect(state.session.streamingMessageId).toBe(R);
    expect(state.session.messages.at(-1)).toMatchObject({
      content: 'Hello',
      committed: true,
      providerId: 'ollama',
    });

    state = applyEvent(state, {
      type: 'message.done',
      seq: 18,
      message: mk({ id: R, status: 'complete', content: 'Hello', committed: true }),
    });
    expect(state.session.streamingMessageId).toBeNull();
    expect(state.session.messages).toHaveLength(2);
    expect(state.seq).toBe(18);
  });

  it('ignores an event it has already applied (a reconnect replays some)', () => {
    let state = initialState(
      session({ messages: [mk({ id: R, content: 'a' })], streamingMessageId: R }),
    );
    const delta: HubEvent = { type: 'message.delta', seq: 11, messageId: R, text: 'b' };
    state = applyEvent(state, delta);
    const again = applyEvent(state, delta);
    expect(again).toBe(state);
    expect(state.session.messages[0]?.content).toBe('ab');
    // An event from before the snapshot is dropped too.
    expect(applyEvent(state, { ...delta, seq: 5 })).toBe(state);
  });

  it('records a fallback with its reason and does not mark the reply committed', () => {
    const state = applyEvent(
      initialState(session({ messages: [mk({ id: R })], streamingMessageId: R })),
      {
        type: 'message.fallback',
        seq: 11,
        messageId: R,
        fallback: {
          from: { providerId: 'openai', model: 'a' },
          to: { providerId: 'ollama', model: 'b' },
          reason: 'HTTP 429',
        },
      },
    );
    expect(state.session.messages[0]?.fallbacks).toHaveLength(1);
    expect(state.session.messages[0]?.committed).toBe(false);
  });

  it('never un-commits a reply when an older route event arrives', () => {
    let state = initialState(
      session({ messages: [mk({ id: R, committed: true })], streamingMessageId: R }),
    );
    state = applyEvent(state, {
      type: 'message.route',
      seq: 11,
      messageId: R,
      state: 'PRE_STREAM',
      step: { providerId: 'ollama', model: 'm' },
      attempt: 1,
    });
    expect(state.session.messages[0]?.committed).toBe(true);
  });

  it('adding a message the daemon accepted twice does not duplicate it', () => {
    const base = initialState(session());
    const user = mk({ id: U, role: 'user', status: 'complete' });
    const once = withMessage(base, user);
    expect(withMessage(once, user)).toBe(once);
    // …and the event for the same message afterwards replaces it rather than appending.
    const after = applyEvent(once, { type: 'message.created', seq: 11, message: user });
    expect(after.session.messages).toHaveLength(1);
  });
});

describe('totalsOf', () => {
  it('sums reported usage only and counts unmeasured replies separately', () => {
    const t = totalsOf([
      mk({
        id: '1',
        status: 'complete',
        committed: true,
        usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 4, cacheWriteTokens: null },
        costUsd: 0.5,
        costSource: 'provider',
      }),
      mk({ id: '2', status: 'complete', committed: true, usage: null }),
      mk({
        id: '3',
        status: 'complete',
        committed: true,
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: null, cacheWriteTokens: null },
      }),
      mk({ id: '4', role: 'user', status: 'complete' }),
      mk({ id: '5', status: 'error', committed: false }),
    ]);
    expect(t).toMatchObject({
      inputTokens: 11,
      outputTokens: 6,
      cacheReadTokens: 4,
      measured: 2,
      replies: 3,
      costed: 1,
    });
    expect(t.costUsd).toBe(0.5);
  });

  it('cost is null (unknown), not zero, when nothing has a cost', () => {
    expect(totalsOf([mk({ id: '1', status: 'complete', committed: true })]).costUsd).toBeNull();
  });
});
