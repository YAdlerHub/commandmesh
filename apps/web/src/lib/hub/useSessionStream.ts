import { HUB_API, HubEventSchema, type Message } from '@aetheros/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiRequestError, errorMessage } from '../api.ts';
import { hubApi } from './api.ts';
import { applyEvent, initialState, withMessage, type SessionState } from './state.ts';

const EVENT_TYPES = [
  'message.created',
  'message.delta',
  'message.route',
  'message.fallback',
  'message.usage',
  'message.done',
] as const;

export type Stream =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ready'; state: SessionState; live: boolean; problem: string | null };

/**
 * Reads a conversation, then follows its events from the sequence number the read returned. If the
 * connection drops, or the daemon says it can no longer replay that far (`resync`), it reads the
 * conversation again and follows from there, so what is on screen always matches the daemon.
 */
export function useSessionStream(sessionId: string): {
  stream: Stream;
  accept: (message: Message) => void;
  replace: (next: (state: SessionState) => SessionState) => void;
} {
  const [state, setState] = useState<SessionState | null>(null);
  const [live, setLive] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();

    const schedule = (ms: number): void => {
      clearTimeout(timer);
      timer = setTimeout(() => void begin(), ms);
    };

    const begin = async (): Promise<void> => {
      source?.close();
      try {
        const session = await hubApi.session(sessionId, controller.signal);
        if (stopped) return;
        setState(initialState(session));
        setLoadedFor(sessionId);
        setProblem(null);
        const events = new EventSource(
          `${HUB_API.sessions}/${sessionId}/events?after=${session.eventSeq}`,
        );
        source = events;
        events.onopen = () => setLive(true);
        for (const type of EVENT_TYPES) {
          events.addEventListener(type, (raw) => {
            const parsed = HubEventSchema.safeParse(JSON.parse((raw as MessageEvent<string>).data));
            if (parsed.success) setState((prev) => (prev ? applyEvent(prev, parsed.data) : prev));
          });
        }
        events.addEventListener('resync', () => {
          events.close();
          setLive(false);
          schedule(0);
        });
        events.onerror = () => {
          events.close();
          setLive(false);
          schedule(1000);
        };
      } catch (error) {
        if (stopped || controller.signal.aborted) return;
        if (error instanceof ApiRequestError && error.status === 404) {
          setMissing(true);
          return;
        }
        setLive(false);
        setProblem(errorMessage(error));
        schedule(3000);
      }
    };

    void begin();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
      source?.close();
    };
  }, [sessionId]);

  const accept = useCallback(
    (message: Message) => setState((prev) => (prev ? withMessage(prev, message) : prev)),
    [],
  );
  const replace = useCallback(
    (next: (state: SessionState) => SessionState) => setState((prev) => (prev ? next(prev) : prev)),
    [],
  );

  if (missing) return { stream: { status: 'missing' }, accept, replace };
  if (!state || loadedFor !== sessionId) return { stream: { status: 'loading' }, accept, replace };
  return { stream: { status: 'ready', state, live, problem }, accept, replace };
}
