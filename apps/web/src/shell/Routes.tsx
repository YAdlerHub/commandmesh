import { findTab } from '@aetheros/shared';
import { useEffect, useEffectEvent, useRef } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router';
import { Panel } from '../components/Panel.tsx';
import { Button } from '../components/ui.tsx';
import { TAB_COMPONENTS } from '../views/registry.ts';
import { Icon } from './icons.tsx';
import { displayKeys } from './keymap.ts';
import { readRemembered, remember, spacePath, tabPath } from './paths.ts';
import { useShell } from './ShellContext.tsx';
import { useActions } from './useActions.ts';
import { useCurrent } from './useCurrent.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';

/** `/` and unknown paths: go where this browser was last, else the first Space. */
export function Landing() {
  const { state } = useWorkspace();
  const remembered = readRemembered();
  const space = state.spaces.find((s) => s.id === remembered.spaceId) ?? state.spaces[0];
  if (!space) return null;
  const savedTab = remembered.tabBySpace?.[space.id];
  const tab = savedTab ? findTab(state, savedTab) : undefined;
  const usable =
    tab && tab.tier !== 'archived' && (tab.spaceId === space.id || tab.spaceId === null);
  return <Navigate to={usable ? tabPath(space.id, tab.id) : spacePath(space.id)} replace />;
}

/**
 * `/open/<kind>?param=value`: find or open a tab of that kind, then show it. The desktop quick bar
 * and old `/mesh` links use this, so nothing outside the shell needs to know about tab ids.
 */
export function OpenKind({ kind }: { kind?: string }) {
  const params = useParams();
  const [search] = useSearchParams();
  const actions = useActions();
  const { kinds, kindsReady } = useShell();
  const done = useRef(false);
  const target = kind ?? params['kind'] ?? '';
  const entry = kinds.find((k) => k.id === target);
  const allowed = entry?.available === true;
  const query = Object.fromEntries(search.entries());

  useEffect(() => {
    if (done.current || !allowed) return;
    done.current = true;
    actions.openKind(target, { params: query, replace: true });
    // Run once per visit to this route; the redirect replaces it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  if (!kindsReady || allowed) return null;
  return (
    <Notice title="Cannot open that">
      {entry
        ? `${entry.label}: ${entry.reason ?? 'unavailable'}.`
        : `There is no view called “${target}”.`}{' '}
      <Link className="text-cobalt hover:underline" to="/">
        Back to your Space
      </Link>
    </Notice>
  );
}

/** An empty Space: say what can be opened. Unavailable kinds are listed as such, never as dead tiles. */
export function SpaceHome() {
  const { space } = useCurrent();
  const { kinds } = useShell();
  const actions = useActions();
  const { state } = useWorkspace();
  const { pathname } = useLocation();

  useEffect(() => {
    if (space) remember(space.id);
  }, [space, pathname]);

  if (!space) return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-3xl p-8" data-testid="space-home">
      <h1 className="m-0 text-[20px] font-semibold">{space.name}</h1>
      <p className="mt-1 mb-6 text-muted">
        {state.tabs.some((t) => t.spaceId === space.id && t.tier !== 'archived')
          ? 'Pick a tab from the sidebar, or open something new.'
          : 'This Space is empty. Open something to start.'}{' '}
        Press{' '}
        <kbd className="rounded border border-line px-1.5 font-mono">{displayKeys('Mod+K')}</kbd> to
        search or run anything.
      </p>
      <ul
        className="m-0 grid list-none grid-cols-1 gap-2 p-0 sm:grid-cols-2"
        data-testid="launcher"
      >
        {kinds.map((kind) => (
          <li key={kind.id}>
            <button
              type="button"
              disabled={!kind.available}
              title={kind.available ? undefined : kind.reason}
              data-testid={`launch-${kind.id}`}
              onClick={() => actions.openKind(kind.id)}
              className="flex h-full w-full items-start gap-3 rounded-lg border border-line bg-obsidian p-3 text-left enabled:hover:border-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className={`mt-0.5 ${kind.available ? 'text-accent' : 'text-muted'}`}>
                <Icon name={kind.id} size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{kind.label}</span>
                <span className="block text-muted">{kind.summary}</span>
              </span>
              {!kind.available && (
                <span className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[11px] text-muted">
                  {kind.reason === 'Not implemented yet' ? 'Not built yet' : 'Unavailable'}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What a tab route shows: the tab's own view, or an honest reason there is none. */
export function TabRoute() {
  const { spaceId, tabId } = useParams();
  const { state, dispatch } = useWorkspace();
  const { kinds, kindsReady } = useShell();
  const actions = useActions();
  const tab = tabId ? findTab(state, tabId) : undefined;
  // Using a tab keeps it out of the archive; remember it as this Space's last tab.
  const activeId = tab && tab.tier !== 'archived' ? tab.id : undefined;
  const touchIfStale = useEffectEvent((id: string, lastActiveAt: string | undefined) => {
    if (document.visibilityState !== 'visible') return;
    if (lastActiveAt === undefined || Date.now() - Date.parse(lastActiveAt) > 5 * 60_000) {
      void dispatch({ type: 'tab.touch', id });
    }
  });
  useEffect(() => {
    if (!activeId) return;
    if (spaceId) remember(spaceId, activeId);
    touchIfStale(activeId, tab?.lastActiveAt);
    // While the tab stays open, keep refreshing it so it is not archived under the user.
    const timer = setInterval(() => touchIfStale(activeId, undefined), 10 * 60_000);
    return () => clearInterval(timer);
    // The staleness check reads lastActiveAt once, on activation, on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, spaceId]);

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
  return (
    <View
      key={tab.id}
      tab={tab}
      onParams={(params) => {
        if (JSON.stringify(params) !== JSON.stringify(tab.params)) {
          void dispatch({ type: 'tab.update', id: tab.id, params });
        }
      }}
    />
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-xl p-8" data-testid="tab-notice">
      <Panel title={title}>{children}</Panel>
    </div>
  );
}
