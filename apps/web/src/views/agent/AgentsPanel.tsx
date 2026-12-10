import type { AgentSession } from '@aetheros/shared';
import { useEffect, useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Badge, Button, Dot } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { agentApi } from '../../lib/agent/api.ts';
import { formatRelative } from '../../lib/format.ts';
import { useNow } from '../../lib/useNow.ts';
import { useResource, valueOf } from '../../lib/useResource.ts';
import { useActions } from '../../shell/useActions.ts';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';
import { isLive, sessionLine } from './status.ts';

/** How often the list looks again while it is on screen: an agent asks for approval without anyone clicking. */
const REFRESH_MS = 3000;

/** The Hub's list of coding-agent sessions: open one, see which are waiting on you, end or remove one. */
export function AgentsPanel() {
  const actions = useActions();
  const { state } = useWorkspace();
  const list = useResource((signal) => agentApi.sessions(signal));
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

  const sessions = valueOf(list.resource);

  const open = (s: AgentSession): void => {
    const existing = state.tabs.find(
      (tab) => tab.kind === 'agent' && tab.tier !== 'archived' && tab.params['agent'] === s.id,
    );
    if (existing) actions.goToTab(existing);
    else actions.openKind('agent', { params: { agent: s.id }, title: s.title, fresh: true });
  };

  const act = (run: () => Promise<unknown>): void => {
    setError(null);
    run().then(reload, (e: unknown) => setError(errorMessage(e)));
  };

  return (
    <Panel
      title="Coding agents"
      aside={
        <Button
          variant="primary"
          onClick={() => actions.openKind('agent', { fresh: true })}
          data-testid="new-agent"
        >
          New agent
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
      {sessions === undefined ? (
        <p className="m-0 text-muted">Loading…</p>
      ) : sessions.length === 0 ? (
        <p className="m-0 text-muted">
          No agent sessions. An agent keeps working on the daemon when you close its tab, and asks
          for your approval here before it acts.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0" data-testid="agent-list">
          {sessions.map((s) => (
            <li
              key={s.id}
              className="flex items-center gap-3 border-t border-line py-1.5 first:border-t-0"
            >
              <Dot
                tone={
                  s.waiting > 0
                    ? 'info'
                    : s.status === 'failed'
                      ? 'danger'
                      : isLive(s.status)
                        ? 'ok'
                        : 'muted'
                }
              />
              <button
                type="button"
                className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-titanium"
                onClick={() => open(s)}
              >
                <span className="block truncate font-mono">
                  {s.agentLabel} · {s.cwd}
                </span>
                <span className="block truncate text-muted">
                  {s.agentName ? `${s.agentName} · ` : ''}
                  {sessionLine(s)} · started {formatRelative(s.createdAt, now)}
                </span>
              </button>
              {s.waiting > 0 && <Badge tone="info">{s.waiting} to approve</Badge>}
              {!isLive(s.status) ? (
                <Button
                  aria-label={`Remove agent session ${s.title}`}
                  onClick={() => act(() => agentApi.remove(s.id))}
                >
                  Remove
                </Button>
              ) : confirming === s.id ? (
                <span className="flex items-center gap-1.5">
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirming(null);
                      act(() => agentApi.stop(s.id));
                    }}
                  >
                    End it
                  </Button>
                  <Button onClick={() => setConfirming(null)}>Keep running</Button>
                </span>
              ) : (
                <Button
                  variant="danger"
                  aria-label={`End agent session ${s.title}`}
                  onClick={() => setConfirming(s.id)}
                >
                  End
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
