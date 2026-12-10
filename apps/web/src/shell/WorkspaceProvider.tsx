import type { WorkspaceCommandInput, WorkspaceState } from '@aetheros/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { WorkspaceClient, type WorkspaceView } from './workspaceClient.ts';

interface Value {
  client: WorkspaceClient;
  view: WorkspaceView;
}

const Context = createContext<Value | null>(null);
const POLL_MS = 5_000;

/** Owns the browser's copy of the workspace and keeps it fresh (poll, focus, tab becoming visible). */
export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => new WorkspaceClient());
  const view = useSyncExternalStore(client.subscribe, client.getView);

  useEffect(() => {
    void client.refresh();
    const refresh = (): void => {
      if (document.visibilityState === 'visible') void client.refresh();
    };
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [client]);

  return <Context.Provider value={{ client, view }}>{children}</Context.Provider>;
}

function useValue(): Value {
  const value = useContext(Context);
  if (!value) throw new Error('useWorkspace must be used inside <WorkspaceProvider>.');
  return value;
}

/** Load status, for the gate that decides what to show before the workspace is ready. */
export function useWorkspaceStatus(): WorkspaceView & { retry: () => void } {
  const { client, view } = useValue();
  return { ...view, retry: () => void client.refresh() };
}

/** The workspace once it is ready (the gate guarantees that for everything inside the frame). */
export function useWorkspace(): {
  state: WorkspaceState;
  revision: number;
  saving: boolean;
  notice: string | null;
  dispatch: (
    commands: WorkspaceCommandInput | readonly WorkspaceCommandInput[],
  ) => Promise<boolean>;
  dismissNotice: () => void;
  notify: (message: string) => void;
} {
  const { client, view } = useValue();
  const dispatch = useCallback(
    (commands: WorkspaceCommandInput | readonly WorkspaceCommandInput[]) =>
      client.dispatch(commands),
    [client],
  );
  const dismissNotice = useCallback(() => client.dismissNotice(), [client]);
  const notify = useCallback((message: string) => client.notify(message), [client]);
  if (!view.snapshot) throw new Error('The workspace is not loaded yet.');
  return {
    state: view.snapshot.state,
    revision: view.snapshot.revision,
    saving: view.saving,
    notice: view.notice,
    dispatch,
    dismissNotice,
    notify,
  };
}
