import { findTab } from '@aetheros/shared';
import { useEffect, useRef } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router';
import { Icon } from './icons.tsx';
import { displayKeys } from './keymap.ts';
import { readRemembered, remember, spacePath, tabPath } from './paths.ts';
import { useShell } from './ShellContext.tsx';
import { SplitView } from './SplitView.tsx';
import { Notice, TabPane } from './TabPane.tsx';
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

/** What a tab route shows: one tab, or the split view the URL asks for. */
export function TabRoute() {
  const { spaceId, tabId } = useParams();
  const { state } = useWorkspace();
  const { panes } = useCurrent();
  const tab = tabId ? findTab(state, tabId) : undefined;
  // Remember this as the Space's last tab (only a tab that is really open).
  const activeId = tab && tab.tier !== 'archived' ? tab.id : undefined;
  useEffect(() => {
    if (activeId && spaceId) remember(spaceId, activeId);
  }, [activeId, spaceId]);

  if (tab && spaceId && panes.length > 0) {
    return <SplitView panes={panes} focusedId={tab.id} spaceId={spaceId} />;
  }
  return <TabPane tab={tab} spaceId={spaceId} />;
}
