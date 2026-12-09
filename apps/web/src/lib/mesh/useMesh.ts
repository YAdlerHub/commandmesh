import { MESH_API, JobEventSchema, UI_WS_PATH, UiEventSchema } from '@aetheros/shared';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { z } from 'zod';
import { api } from '../api.ts';
import { initialMeshState, meshReducer } from './store.ts';

export type Connection = 'connecting' | 'live' | 'reconnecting';

/** Exponential backoff with jitter, capped. Exposed for tests. */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(10_000, 500 * 2 ** attempt);
  return Math.round(500 + random() * (ceiling - 500));
}

/**
 * Live view of the mesh. A fresh `snapshot` arrives on every (re)connect, so state converges
 * after any outage without the client tracking sequence numbers itself.
 */
export function useMesh() {
  const [state, dispatch] = useReducer(meshReducer, initialMeshState);
  const [connection, setConnection] = useState<Connection>('connecting');
  const loading = useRef(new Set<string>());

  useEffect(() => {
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let disposed = false;

    const open = (): void => {
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${scheme}://${location.host}${UI_WS_PATH}`);
      socket.onmessage = (message) => {
        let json: unknown;
        try {
          json = JSON.parse(String(message.data));
        } catch {
          return;
        }
        const parsed = UiEventSchema.safeParse(json);
        if (!parsed.success) return;
        if (parsed.data.type === 'snapshot') {
          attempt = 0;
          setConnection('live');
        }
        dispatch(parsed.data);
      };
      socket.onclose = () => {
        if (disposed) return;
        setConnection('reconnecting');
        timer = setTimeout(open, reconnectDelay(attempt++));
      };
    };
    open();

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
    };
  }, []);

  /** Loads the stored output of a job (history that predates this page load). */
  const loadLogs = useCallback((jobId: string) => {
    if (loading.current.has(jobId)) return;
    loading.current.add(jobId);
    api(`${MESH_API.jobs}/${encodeURIComponent(jobId)}/events`, {
      schema: z.array(JobEventSchema),
    })
      .then((events) => dispatch({ type: 'logs.loaded', jobId, events }))
      .catch(() => undefined)
      .finally(() => loading.current.delete(jobId));
  }, []);

  return { state, connection, loadLogs };
}
