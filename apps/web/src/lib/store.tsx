import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, describeError } from './api.ts';
import type { ControlState } from './contract.ts';

export type Connection = 'loading' | 'live' | 'offline';

interface ControlContextValue {
  /** Last good snapshot. Kept while the daemon is briefly unreachable so screens do not blank. */
  state: ControlState | undefined;
  connection: Connection;
  error?: string;
  lastUpdated?: number;
  refresh: () => Promise<void>;
}

const ControlContext = createContext<ControlContextValue | null>(null);

const LIVE_MS = 2_000;
const OFFLINE_MS = 6_000;

/** Polls GET /api/v1/state while the window is visible; backs off during outages. */
export function ControlProvider({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const [state, setState] = useState<ControlState | undefined>();
  const [connection, setConnection] = useState<Connection>('loading');
  const [error, setError] = useState<string | undefined>();
  const [lastUpdated, setLastUpdated] = useState<number | undefined>();
  const inflight = useRef<AbortController | null>(null);

  /** Resolves true when the daemon answered; false on outage (or when superseded). */
  const refreshOnce = useCallback(async (): Promise<boolean> => {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    try {
      const next = await api.state(controller.signal);
      if (controller.signal.aborted) return true;
      setState(next);
      setConnection('live');
      setError(undefined);
      setLastUpdated(Date.now());
      return true;
    } catch (e) {
      if (controller.signal.aborted) return true;
      setConnection('offline');
      setError(describeError(e));
      return false;
    }
  }, []);

  const refresh = useCallback(async () => {
    await refreshOnce();
  }, [refreshOnce]);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const loop = async () => {
      let ok = true;
      if (document.visibilityState === 'visible') ok = await refreshOnce();
      if (stopped) return;
      timer = setTimeout(() => void loop(), ok ? LIVE_MS : OFFLINE_MS);
    };
    void loop();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshOnce();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      inflight.current?.abort();
    };
  }, [enabled, refreshOnce]);

  const value = useMemo(
    () => ({ state, connection, error, lastUpdated, refresh }),
    [state, connection, error, lastUpdated, refresh],
  );
  return <ControlContext.Provider value={value}>{children}</ControlContext.Provider>;
}

export function useControl(): ControlContextValue {
  const ctx = useContext(ControlContext);
  if (!ctx) throw new Error('useControl must be used inside <ControlProvider>');
  return ctx;
}

/** Fetches once on mount and then on an interval; keeps the last value during outages. */
export function usePolled<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  intervalMs: number | null,
): { data: T | undefined; error: string | undefined; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const run = async () => {
      try {
        const value = await fetcherRef.current(controller.signal);
        if (stopped) return;
        setData(value);
        setError(undefined);
      } catch (e) {
        if (stopped) return;
        setError(describeError(e));
      } finally {
        if (!stopped) {
          setLoading(false);
          if (intervalMs) timer = setTimeout(() => void run(), intervalMs);
        }
      }
    };
    void run();
    return () => {
      stopped = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [intervalMs, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}
