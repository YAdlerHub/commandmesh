import {
  AGENT_API,
  AGENT_EVENT_TYPES,
  AGENT_RESYNC_EVENT,
  AgentEventSchema,
  applyAgentEvent,
  type AgentSessionDetail,
} from '@aetheros/shared';
import { useEffect, useState } from 'react';
import { ApiRequestError, errorMessage } from '../api.ts';
import { agentApi } from './api.ts';

export type AgentStream =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ready'; session: AgentSessionDetail; live: boolean; problem: string | null };

/**
 * Reads an agent session, then follows its events from the sequence number the read returned. If the
 * connection drops, or the daemon says it can no longer replay that far (`resync`), it reads the
 * session again and follows from there, so what is on screen always matches the daemon.
 */
export function useAgentStream(sessionId: string): AgentStream {
  const [session, setSession] = useState<AgentSessionDetail | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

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
        const read = await agentApi.session(sessionId, controller.signal);
        if (stopped) return;
        setSession(read);
        setLoadedFor(sessionId);
        setProblem(null);
        const events = new EventSource(
          `${AGENT_API.sessions}/${sessionId}/events?after=${read.eventSeq}`,
        );
        source = events;
        events.onopen = () => setLive(true);
        for (const type of AGENT_EVENT_TYPES) {
          events.addEventListener(type, (raw) => {
            const parsed = AgentEventSchema.safeParse(
              JSON.parse((raw as MessageEvent<string>).data),
            );
            if (parsed.success) {
              setSession((prev) => (prev ? applyAgentEvent(prev, parsed.data) : prev));
            }
          });
        }
        events.addEventListener(AGENT_RESYNC_EVENT, () => {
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

  if (missing) return { status: 'missing' };
  if (!session || loadedFor !== sessionId) return { status: 'loading' };
  return { status: 'ready', session, live, problem };
}
