import type { Tab } from '@aetheros/shared';
import { useEffect, useEffectEvent } from 'react';
import { Link } from 'react-router';
import { Panel } from '../components/Panel.tsx';
import { Button } from '../components/ui.tsx';
import { TAB_COMPONENTS } from '../views/registry.ts';
import { spacePath, tabPath } from './paths.ts';
import { useShell } from './ShellContext.tsx';
import { useActions } from './useActions.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';

export function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-xl p-8" data-testid="tab-notice">
      <Panel title={title}>{children}</Panel>
    </div>
  );
}

/**
 * Using a tab keeps it out of the archive: touch it when it is shown and now and then while it
 * stays open. Every visible pane does this, not only the focused one.
 */
function useKeepAlive(tab: Tab | undefined): void {
  const { dispatch } = useWorkspace();
  const activeId = tab && tab.tier !== 'archived' ? tab.id : undefined;
  const touchIfStale = useEffectEvent((id: string, lastActiveAt: string | undefined) => {
    if (document.visibilityState !== 'visible') return;
    if (lastActiveAt === undefined || Date.now() - Date.parse(lastActiveAt) > 5 * 60_000) {
      void dispatch({ type: 'tab.touch', id });
    }
  });
  useEffect(() => {
    if (!activeId) return;
    touchIfStale(activeId, tab?.lastActiveAt);
    const timer = setInterval(() => touchIfStale(activeId, undefined), 10 * 60_000);
    return () => clearInterval(timer);
    // The staleness check reads lastActiveAt once, on activation, on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);
}

/**
 * One tab's view, or an honest reason there is none. The same component fills the whole window and
 * each pane of a split view, so a pane can never behave differently from a full-window tab.
 */
export function TabPane({ tab, spaceId }: { tab: Tab | undefined; spaceId: string | undefined }) {
  const { state, dispatch } = useWorkspace();
  const { kinds, kindsReady } = useShell();
  const actions = useActions();
  useKeepAlive(tab);

  if (!tab) {
    return (
      <Notice title="This tab no longer exists">
        It may have been deleted from another window.{' '}
        {spaceId && (
          <Link className="text-cobalt hover:underline" to={spacePath(spaceId)}>
            Back to the Space
          </Link>
        )}
      </Notice>
    );
  }
  if (tab.spaceId !== null && tab.spaceId !== spaceId) {
    // Not redirected automatically: a tab that was just moved away from this window would race
    // with the step the move itself takes. Say where it went instead.
    const owner = state.spaces.find((s) => s.id === tab.spaceId);
    return (
      <Notice title={`“${tab.title}” is in another Space`}>
        <Link className="text-cobalt hover:underline" to={tabPath(tab.spaceId, tab.id)}>
          Open it in {owner?.name ?? 'its Space'}
        </Link>
      </Notice>
    );
  }
  if (tab.tier === 'archived') {
    return (
      <Notice title={`“${tab.title}” is archived`}>
        <p className="mt-0">Restore it to put it back in Today.</p>
        <Button
          variant="primary"
          onClick={() => void actions.restore(tab)}
          data-testid="restore-tab"
        >
          Restore tab
        </Button>
      </Notice>
    );
  }

  const View = TAB_COMPONENTS[tab.kind];
  const entry = kinds.find((k) => k.id === tab.kind);
  if (!View) {
    return (
      <Notice title="This kind of tab is not available">
        This build has no view for <code className="font-mono">{tab.kind}</code>. It was probably
        created by a newer version. The tab is kept; you can close or move it.
      </Notice>
    );
  }
  if (kindsReady && entry && !entry.available) {
    return (
      <Notice title={`${entry.label} is unavailable`}>
        {entry.reason ?? 'It cannot be opened.'}
      </Notice>
    );
  }
  // The view lays itself out by the width it is given (a container query), not by the window's:
  // the same view must fit a full window and one pane of four.
  return (
    <div className="@container h-full">
      <View
        key={tab.id}
        tab={tab}
        onParams={(params) => {
          if (JSON.stringify(params) !== JSON.stringify(tab.params)) {
            void dispatch({ type: 'tab.update', id: tab.id, params });
          }
        }}
      />
    </div>
  );
}
