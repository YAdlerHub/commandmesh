import { HEALTH_PATH, HealthSchema, type Health } from '@aetheros/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

export type HealthState =
  | { status: 'loading' }
  | { status: 'ok'; health: Health; receivedAt: number }
  | { status: 'error'; message: string };

const POLL_MS = 5_000;

/** Turns low-level fetch/validation failures into something a person can act on. */
export function describeHealthError(error: unknown): string {
  if (error instanceof TypeError) {
    return 'No response from the daemon. It may not be running, or the port is blocked.';
  }
  if (error instanceof Error && error.name === 'ZodError') {
    return 'The daemon answered, but its response did not match the expected contract. The app and daemon versions may differ.';
  }
  return error instanceof Error ? error.message : 'Unknown error';
}

/** Polls the daemon and validates every response against the shared contract. */
export function useHealth(): { state: HealthState; refresh: () => void } {
  const [state, setState] = useState<HealthState>({ status: 'loading' });
  const inflight = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    fetch(HEALTH_PATH, { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Daemon answered HTTP ${res.status}`);
        const health = HealthSchema.parse(await res.json());
        setState({ status: 'ok', health, receivedAt: Date.now() });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: 'error', message: describeHealthError(error) });
      });
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => {
      clearInterval(timer);
      inflight.current?.abort();
    };
  }, [refresh]);

  return { state, refresh };
}
