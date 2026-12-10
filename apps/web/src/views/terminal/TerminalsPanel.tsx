import type { TerminalSession } from '@aetheros/shared';
import { useEffect, useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Button, Dot } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { formatRelative } from '../../lib/format.ts';
import { terminalApi } from '../../lib/terminal/api.ts';
import { useNow } from '../../lib/useNow.ts';
import { useResource, valueOf } from '../../lib/useResource.ts';
import { useActions } from '../../shell/useActions.ts';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';
import { describeEnd } from './status.ts';

/** How often the list looks again while it is on screen: terminals end without anyone clicking. */
const REFRESH_MS = 4000;

/** The Hub's list of terminals on this daemon: open one, stop one that is running, remove one that ended. */
export function TerminalsPanel() {
  const actions = useActions();
  const { state } = useWorkspace();
  const list = useResource((signal) => terminalApi.list(signal));
  const now = useNow(30_000);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = list.reload;
  useEffect(() => {
    const refresh = (): void => {
      if (document.visibilityState === 'visible') reload();
    };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [reload]);

  const terminals = valueOf(list.resource);

  const open = (t: TerminalSession): void => {
    const existing = state.tabs.find(
      (tab) =>
        tab.kind === 'terminal' && tab.tier !== 'archived' && tab.params['terminal'] === t.id,
    );
    if (existing) actions.goToTab(existing);
    else actions.openKind('terminal', { params: { terminal: t.id }, title: t.title, fresh: true });
  };

  const act = (run: () => Promise<unknown>): void => {
    setError(null);
    run().then(reload, (e: unknown) => setError(errorMessage(e)));
  };

  return (
    <Panel
      title="Terminals"
      aside={
        <Button
          variant="primary"
          onClick={() => actions.openKind('terminal', { fresh: true })}
          data-testid="new-terminal"
        >
          New terminal
        </Button>
      }
    >
      {list.resource.status === 'error' && (
        <p role="alert" className="mt-0 mb-2 text-danger">
          {list.resource.message}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-0 mb-2 text-danger">
          {error}
        </p>
      )}
      {terminals === undefined ? (
        <p className="m-0 text-muted">Loading…</p>
      ) : terminals.length === 0 ? (
        <p className="m-0 text-muted">
          No terminals yet. A terminal keeps running on the daemon when you close its tab.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0" data-testid="terminal-list">
          {terminals.map((t) => (
            <li
              key={t.id}
              className="flex items-center gap-3 border-t border-line py-1.5 first:border-t-0"
            >
              <Dot tone={t.status === 'running' ? 'ok' : 'muted'} />
              <button
                type="button"
                className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-titanium"
                onClick={() => open(t)}
              >
                <span className="block truncate font-mono">
                  {t.shell} · {t.cwd}
                </span>
                <span className="block truncate text-muted">
                  {t.status === 'running' ? 'Running' : describeEnd(t)} · started{' '}
                  {formatRelative(t.createdAt, now)}
                </span>
              </button>
              {t.status === 'exited' ? (
                <Button
                  aria-label={`Remove terminal ${t.title} in ${t.cwd}`}
                  onClick={() => act(() => terminalApi.remove(t.id))}
                >
                  Remove
                </Button>
              ) : confirming === t.id ? (
                <span className="flex items-center gap-1.5">
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirming(null);
                      act(() => terminalApi.kill(t.id));
                    }}
                  >
                    Stop it
                  </Button>
                  <Button onClick={() => setConfirming(null)}>Keep running</Button>
                </span>
              ) : (
                <Button
                  variant="danger"
                  aria-label={`Stop terminal ${t.title} in ${t.cwd}`}
                  onClick={() => setConfirming(t.id)}
                >
                  Stop
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
