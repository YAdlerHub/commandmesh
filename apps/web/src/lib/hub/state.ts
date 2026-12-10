import type { HubEvent, Message, Session } from '@aetheros/shared';

/** What the conversation view holds: the last read of the session plus the events applied since. */
export interface SessionState {
  session: Session;
  /** Highest event sequence applied. Events at or below it are ignored (reconnects replay some). */
  seq: number;
}

export function initialState(session: Session): SessionState {
  return { session, seq: session.eventSeq };
}

function replaceMessage(messages: Message[], next: Message): Message[] {
  const at = messages.findIndex((m) => m.id === next.id);
  if (at === -1) return [...messages, next];
  return messages.map((m, i) => (i === at ? next : m));
}

function patch(messages: Message[], id: string, change: (m: Message) => Message): Message[] {
  return messages.map((m) => (m.id === id ? change(m) : m));
}

/**
 * Applies one daemon event. Pure and idempotent: the same event twice (a reconnect that replays
 * what was already seen) changes nothing the second time.
 */
export function applyEvent(state: SessionState, event: HubEvent): SessionState {
  if (event.seq <= state.seq) return state;
  const { session } = state;
  let next: Session;
  switch (event.type) {
    case 'message.created':
      next = {
        ...session,
        messages: replaceMessage(session.messages, event.message),
        streamingMessageId:
          event.message.role === 'assistant' && event.message.status === 'streaming'
            ? event.message.id
            : session.streamingMessageId,
      };
      break;
    case 'message.delta':
      next = {
        ...session,
        messages: patch(session.messages, event.messageId, (m) => ({
          ...m,
          content: m.content + event.text,
        })),
      };
      break;
    case 'message.route':
      next = {
        ...session,
        messages: patch(session.messages, event.messageId, (m) => ({
          ...m,
          providerId: event.step.providerId,
          model: event.step.model,
          committed: m.committed || event.state === 'COMMITTED',
        })),
      };
      break;
    case 'message.fallback':
      next = {
        ...session,
        messages: patch(session.messages, event.messageId, (m) => ({
          ...m,
          fallbacks: [...m.fallbacks, event.fallback],
        })),
      };
      break;
    case 'message.usage':
      next = {
        ...session,
        messages: patch(session.messages, event.messageId, (m) => ({
          ...m,
          usage: event.usage,
          costUsd: event.costUsd,
          costSource: event.costSource,
        })),
      };
      break;
    case 'message.done':
      next = {
        ...session,
        messages: replaceMessage(session.messages, event.message),
        streamingMessageId:
          session.streamingMessageId === event.message.id ? null : session.streamingMessageId,
      };
      break;
  }
  return { session: { ...next, messageCount: next.messages.length }, seq: event.seq };
}

/** Adds a message the daemon accepted (the answer to a send) without waiting for its event. */
export function withMessage(state: SessionState, message: Message): SessionState {
  if (state.session.messages.some((m) => m.id === message.id)) return state;
  const messages = [...state.session.messages, message];
  return { ...state, session: { ...state.session, messages, messageCount: messages.length } };
}

export interface Totals {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** Replies that reported usage, out of the replies that were produced. */
  measured: number;
  replies: number;
  costUsd: number | null;
  costed: number;
}

/** Sums only what providers reported. A reply with no usage adds nothing and is counted as unmeasured. */
export function totalsOf(messages: readonly Message[]): Totals {
  const t: Totals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    measured: 0,
    replies: 0,
    costUsd: null,
    costed: 0,
  };
  for (const m of messages) {
    if (m.role !== 'assistant' || !m.committed) continue;
    t.replies++;
    if (m.usage) {
      t.measured++;
      t.inputTokens += m.usage.inputTokens ?? 0;
      t.outputTokens += m.usage.outputTokens ?? 0;
      t.cacheReadTokens += m.usage.cacheReadTokens ?? 0;
    }
    if (m.costUsd !== null) {
      t.costed++;
      t.costUsd = (t.costUsd ?? 0) + m.costUsd;
    }
  }
  return t;
}
