import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from './api.ts';

export type Resource<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; message: string; data?: T };

/**
 * Loads something from the daemon once and again whenever `reload` is called. The last good value
 * stays visible while a reload is in flight or has failed, so a refresh never blanks the screen.
 */
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>): {
  resource: Resource<T>;
  reload: () => void;
  set: (data: T) => void;
} {
  const [resource, setResource] = useState<Resource<T>>({ status: 'loading' });
  const inflight = useRef<AbortController | null>(null);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });

  const reload = useCallback(() => {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    loader.current(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setResource({ status: 'ready', data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setResource((prev) => ({
          status: 'error',
          message: errorMessage(error),
          ...(prev.status === 'ready' ? { data: prev.data } : {}),
        }));
      },
    );
  }, []);

  useEffect(() => {
    reload();
    return () => inflight.current?.abort();
  }, [reload]);

  const set = useCallback((data: T) => setResource({ status: 'ready', data }), []);
  return { resource, reload, set };
}

/** The value if there is one (even stale), else undefined. */
export function valueOf<T>(resource: Resource<T>): T | undefined {
  return resource.status === 'ready'
    ? resource.data
    : resource.status === 'error'
      ? resource.data
      : undefined;
}
