import { PROVIDER_LABELS, type SessionSummary } from '@aetheros/shared';
import { useEffect, useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Button } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { formatRelative } from '../../lib/format.ts';
import { hubApi } from '../../lib/hub/api.ts';
import { useResource, valueOf } from '../../lib/useResource.ts';
import { useNow } from '../../lib/useNow.ts';
import { useActions } from '../../shell/useActions.ts';
import { useShell } from '../../shell/ShellContext.tsx';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';
import { AgentsPanel } from '../agent/AgentsPanel.tsx';
import { TerminalsPanel } from '../terminal/TerminalsPanel.tsx';
import { ProvidersPanel } from './ProvidersPanel.tsx';
import { PricesPanel, UsagePanel } from './UsagePanels.tsx';

/** The AI & CLI Hub's home: conversations, provider credentials, prices and measured usage. */
export function HubView() {
  const { kinds } = useShell();
  const hasTerminals = kinds.some((k) => k.id === 'terminal' && k.available);
  const hasAgents = kinds.some((k) => k.id === 'agent' && k.available);
  const providers = useResource(() => hubApi.providers());
  const sessions = useResource(() => hubApi.sessions());
  const prices = useResource(() => hubApi.prices());
  const usage = useResource(() => hubApi.usage());

  // Conversations and totals change while you chat in another tab; look again when this one is shown.
  const reloadSessions = sessions.reload;
  const reloadUsage = usage.reload;
  useEffect(() => {
    const refresh = (): void => {
      if (document.visibilityState !== 'visible') return;
      reloadSessions();
      reloadUsage();
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [reloadSessions, reloadUsage]);

  const providerList = valueOf(providers.resource);
  const failed = [providers, sessions, prices, usage].find((r) => r.resource.status === 'error');

  return (
    <div
      className="mx-auto grid max-w-5xl items-start gap-4 p-5 @3xl:grid-cols-2"
      data-testid="hub"
    >
      {failed?.resource.status === 'error' && (
        <p role="alert" className="col-span-full m-0 text-danger">
          {failed.resource.message}
        </p>
      )}
      <div className="col-span-full">
        <ConversationsPanel
          sessions={valueOf(sessions.resource)}
          onChanged={sessions.reload}
          noProvider={
            providerList !== undefined && providerList.every((p) => p.keyState === 'none')
          }
        />
      </div>
      {hasAgents && (
        <div className="col-span-full">
          <AgentsPanel />
        </div>
      )}
      {hasTerminals && (
        <div className="col-span-full">
          <TerminalsPanel />
        </div>
      )}
      {providerList && (
        <ProvidersPanel
          providers={providerList}
          onChange={(next) => providers.set(providerList.map((p) => (p.id === next.id ? next : p)))}
        />
      )}
      <div className="flex flex-col gap-4">
        <UsagePanel totals={valueOf(usage.resource) ?? { rows: [] }} />
        <PricesPanel prices={valueOf(prices.resource) ?? []} onChange={prices.set} />
      </div>
    </div>
  );
}

function routeSummary(s: SessionSummary): string {
  const [first, ...rest] = s.route;
  if (!first) return '';
  return `${PROVIDER_LABELS[first.providerId]} · ${first.model}${rest.length ? ` +${rest.length} fallback${rest.length === 1 ? '' : 's'}` : ''}`;
}

function ConversationsPanel({
  sessions,
  onChanged,
  noProvider,
}: {
  sessions: SessionSummary[] | undefined;
  onChanged: () => void;
  noProvider: boolean;
}) {
  const actions = useActions();
  const { state } = useWorkspace();
  const now = useNow(30_000);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = (s: SessionSummary): void => {
    const existing = state.tabs.find(
      (t) => t.kind === 'session' && t.tier !== 'archived' && t.params['session'] === s.id,
    );
    if (existing) actions.goToTab(existing);
    else actions.openKind('session', { params: { session: s.id }, title: s.title, fresh: true });
  };

  return (
    <Panel
      title="Conversations"
      aside={
        <Button
          variant="primary"
          onClick={() => actions.openKind('session', { fresh: true })}
          data-testid="new-chat"
        >
          New chat
        </Button>
      }
    >
      {noProvider && (
        <p className="mt-0 mb-3 text-muted">
          No cloud provider has a key yet. Add one below, or use Ollama if it is running on this
          machine.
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
        <p className="m-0 text-muted">No conversations yet. Start one with New chat.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0" data-testid="conversation-list">
          {sessions.map((s) => (
            <li
              key={s.id}
              className="flex items-center gap-3 border-t border-line py-1.5 first:border-t-0"
            >
              <button
                type="button"
                className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-titanium"
                onClick={() => open(s)}
              >
                <span className="block truncate font-medium">{s.title}</span>
                <span className="block truncate text-muted">
                  {routeSummary(s)} · {s.messageCount} message{s.messageCount === 1 ? '' : 's'} ·{' '}
                  {formatRelative(s.updatedAt, now)}
                </span>
              </button>
              {confirming === s.id ? (
                <span className="flex items-center gap-1.5">
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirming(null);
                      hubApi
                        .deleteSession(s.id)
                        .then(onChanged, (e: unknown) => setError(errorMessage(e)));
                    }}
                  >
                    Delete for good
                  </Button>
                  <Button onClick={() => setConfirming(null)}>Keep</Button>
                </span>
              ) : (
                <Button
                  variant="danger"
                  aria-label={`Delete conversation ${s.title}`}
                  onClick={() => setConfirming(s.id)}
                >
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
