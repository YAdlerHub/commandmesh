import { findTab, groupTabs, type Folder, type Tab } from '@aetheros/shared';
import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { stepWithin, type Drop } from './dnd.ts';
import { nthTab, stepSpace, stepTab, tabOrder } from './order.ts';
import { remember, readRemembered, spacePath, tabPath } from './paths.ts';
import { addPane, removePane, splitSearch } from './split.ts';
import { useShell } from './ShellContext.tsx';
import { useCurrent } from './useCurrent.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';

export interface OpenOptions {
  params?: Record<string, string>;
  spaceId?: string;
  /** Open another tab of this kind even if one already exists. */
  fresh?: boolean;
  /** Tab title when it is not the kind's name (for example a conversation's own title). */
  title?: string;
  /** Replace the current history entry (for redirects such as /open/mesh). */
  replace?: boolean;
}

/** Every user-level action on the workspace, shared by the sidebar, palette and routes. */
export function useActions() {
  const { state, dispatch, notify } = useWorkspace();
  const { kinds } = useShell();
  const { space, tab: currentTab, panes } = useCurrent();
  const navigate = useNavigate();
  const fallbackSpaceId = space?.id ?? state.spaces[0]?.id ?? '';

  return useMemo(() => {
    const paneIds = panes.map((p) => p.id);
    const inSplit = (tab: Tab): boolean => paneIds.includes(tab.id);

    const goToTab = (tab: Tab, spaceId = tab.spaceId ?? fallbackSpaceId, replace = false): void => {
      remember(spaceId, tab.id);
      // Going to a tab that is already a pane just moves focus; anywhere else leaves the split.
      const keep = spaceId === space?.id && inSplit(tab) ? splitSearch(paneIds) : '';
      void navigate(`${tabPath(spaceId, tab.id)}${keep}`, { replace });
    };

    /** Whether "open in split view" makes sense for this tab right now. */
    const canSplit = (tab: Tab): boolean =>
      currentTab !== undefined &&
      space !== undefined &&
      tab.tier !== 'archived' &&
      (tab.tier === 'favorite' || tab.spaceId === space.id) &&
      (panes.length > 0 ? !inSplit(tab) : tab.id !== currentTab.id);

    /** Put `tab` next to the tab in view (up to four panes) and focus it. */
    const addToSplit = (tab: Tab): void => {
      if (!currentTab || !space) return;
      const { panes: next, full } = addPane(paneIds, currentTab.id, tab.id);
      if (full) {
        notify('Split view holds at most 4 tabs. Close a pane first.');
        return;
      }
      remember(space.id, tab.id);
      void navigate(`${tabPath(space.id, tab.id)}${splitSearch(next)}`);
    };

    /** Take one pane out of the split; the split ends when one pane would be left. */
    const closePane = (tab: Tab): void => {
      if (!currentTab || !space) return;
      const next = removePane(paneIds, tab.id);
      const at = paneIds.indexOf(tab.id);
      const focus =
        tab.id === currentTab.id
          ? (next[Math.min(at, next.length - 1)] ?? paneIds.find((id) => id !== tab.id))
          : currentTab.id;
      if (!focus) return;
      remember(space.id, focus);
      void navigate(`${tabPath(space.id, focus)}${splitSearch(next)}`);
    };

    const closeSplit = (): void => {
      if (!currentTab || !space) return;
      void navigate(tabPath(space.id, currentTab.id));
    };

    /** Make another pane the focused one without changing the arrangement. */
    const focusPane = (tab: Tab): void => {
      if (!space || tab.id === currentTab?.id) return;
      remember(space.id, tab.id);
      void navigate(`${tabPath(space.id, tab.id)}${splitSearch(paneIds)}`, { replace: true });
    };

    const goToSpace = (spaceId: string): void => {
      const saved = readRemembered().tabBySpace?.[spaceId];
      const tab = saved ? state.tabs.find((t) => t.id === saved) : undefined;
      if (tab && tab.tier !== 'archived' && (tab.spaceId === spaceId || tab.tier === 'favorite')) {
        goToTab(tab, spaceId);
        return;
      }
      remember(spaceId);
      void navigate(spacePath(spaceId));
    };

    /** Focus the tab of this kind if there is one in the Space (or a favorite); otherwise open one. */
    const openKind = (kind: string, options: OpenOptions = {}): string | null => {
      const spaceId = options.spaceId ?? fallbackSpaceId;
      const entry = kinds.find((k) => k.id === kind);
      // Never open a tab for something this build or daemon cannot show.
      if (!entry?.available) return null;
      const existing =
        options.fresh || entry.multiple
          ? undefined
          : state.tabs.find(
              (t) =>
                t.kind === kind &&
                t.tier !== 'archived' &&
                (t.spaceId === spaceId || t.tier === 'favorite'),
            );
      if (existing) {
        if (options.params) {
          const merged = { ...existing.params, ...options.params };
          if (JSON.stringify(merged) !== JSON.stringify(existing.params)) {
            void dispatch({ type: 'tab.update', id: existing.id, params: merged });
          }
        }
        goToTab(existing, spaceId, options.replace);
        return existing.id;
      }
      const id = crypto.randomUUID();
      void dispatch({
        type: 'tab.open',
        id,
        spaceId,
        kind,
        title: options.title ?? entry.label,
        params: options.params ?? {},
      });
      remember(spaceId, id);
      void navigate(tabPath(spaceId, id), { replace: options.replace ?? false });
      return id;
    };

    /**
     * If this window is showing `tab`, move it to the next neighbour (or the Space home). A tab that
     * is a pane of the split just leaves it, so a pane never lingers in the address for a tab that
     * is gone (and comes back if the tab is restored later).
     */
    const stepAway = (tab: Tab): void => {
      if (inSplit(tab)) {
        closePane(tab);
        return;
      }
      if (currentTab?.id !== tab.id || tab.spaceId === null) return;
      const groups = groupTabs(state, tab.spaceId);
      // Pinned reads folders first, then the loose tabs, so that is the order to step through.
      const group =
        tab.tier === 'pinned'
          ? [...groups.folders.flatMap((g) => g.tabs), ...groups.pinned]
          : groups.today;
      const i = group.findIndex((t) => t.id === tab.id);
      const next = group[i + 1] ?? group[i - 1];
      if (next) goToTab(next);
      else {
        remember(tab.spaceId);
        void navigate(spacePath(tab.spaceId));
      }
    };

    /** Close a Today tab (it is archived) and move to its neighbour if it was the one in view. */
    const closeTab = (tab: Tab): void => {
      if (tab.tier !== 'today' || tab.spaceId === null) return;
      stepAway(tab);
      void dispatch({ type: 'tab.close', id: tab.id });
    };

    const moveToSpace = (tab: Tab, spaceId: string) => {
      stepAway(tab);
      return dispatch({
        type: 'tab.move',
        id: tab.id,
        tier: tab.tier === 'favorite' || tab.tier === 'archived' ? 'today' : tab.tier,
        spaceId,
      });
    };

    /** Moves a tab one place within its list (Pinned, Today or Favorites); null at either end. */
    const reorder = (tab: Tab, delta: -1 | 1) => {
      if (tab.tier === 'archived') return null;
      const siblings = state.tabs.filter(
        (t) =>
          t.tier === tab.tier &&
          (tab.tier === 'favorite' || t.spaceId === tab.spaceId) &&
          t.folderId === tab.folderId,
      );
      const step = stepWithin(
        siblings.map((t) => t.id),
        tab.id,
        delta,
      );
      if (!step) return null;
      void dispatch({ type: 'tab.move', id: tab.id, tier: tab.tier, index: step.index });
      return step;
    };

    const foldersOf = (spaceId: string | null): Folder[] =>
      spaceId === null ? [] : state.folders.filter((f) => f.spaceId === spaceId);

    /** Makes a folder (open, named "New folder") at the end of the Space's folders and returns its id. */
    const createFolder = (spaceId: string): string => {
      const id = crypto.randomUUID();
      void dispatch({ type: 'folder.create', id, spaceId, name: 'New folder' });
      return id;
    };

    /** Carries out what a drag in the sidebar resolved to. */
    const applyDrop = (drop: Drop): void => {
      if (drop.kind === 'tab-to-space') {
        const tab = findTab(state, drop.tabId);
        if (tab) void moveToSpace(tab, drop.spaceId);
        return;
      }
      void dispatch(drop.command);
    };

    const restore = async (tab: Tab): Promise<void> => {
      goToTab(tab);
      await dispatch({ type: 'tab.restore', id: tab.id });
    };

    /** Brings back the tab archived most recently in this Space. */
    const restoreLatest = async (): Promise<boolean> => {
      if (!space) return false;
      const latest = groupTabs(state, space.id).archived[0];
      if (!latest) {
        notify('Nothing to restore in this Space.');
        return false;
      }
      await restore(latest);
      return true;
    };

    /** Previous or next tab in sidebar order, wrapping; a tab outside a split leaves the split. */
    const stepTabBy = (delta: -1 | 1): void => {
      if (!space) return;
      const next = stepTab(tabOrder(state, space.id), currentTab?.id, delta);
      if (next && next.id !== currentTab?.id) goToTab(next);
    };

    /** The nth tab in sidebar order (9 is the last). Returns whether there was such a tab. */
    const goToNthTab = (n: number): boolean => {
      if (!space) return false;
      const tab = nthTab(tabOrder(state, space.id), n);
      if (!tab) return false;
      if (tab.id !== currentTab?.id) goToTab(tab);
      return true;
    };

    const stepSpaceBy = (delta: -1 | 1): void => {
      const next = stepSpace(state.spaces, space?.id, delta);
      if (next && next.id !== space?.id) goToSpace(next.id);
    };

    return {
      goToTab,
      goToSpace,
      inSplit,
      canSplit,
      addToSplit,
      closePane,
      closeSplit,
      focusPane,
      splitActive: panes.length > 0,
      openKind,
      closeTab,
      pin: (tab: Tab) => dispatch({ type: 'tab.move', id: tab.id, tier: 'pinned' }),
      unpin: (tab: Tab) => dispatch({ type: 'tab.move', id: tab.id, tier: 'today', index: 0 }),
      favorite: (tab: Tab) => dispatch({ type: 'tab.move', id: tab.id, tier: 'favorite' }),
      unfavorite: (tab: Tab) =>
        dispatch({ type: 'tab.move', id: tab.id, tier: 'pinned', spaceId: fallbackSpaceId }),
      rename: (tab: Tab, title: string) => dispatch({ type: 'tab.update', id: tab.id, title }),
      moveToSpace,
      reorder,
      applyDrop,
      foldersOf,
      createFolder,
      renameFolder: (folder: Folder, name: string) =>
        dispatch({ type: 'folder.update', id: folder.id, name }),
      toggleFolder: (folder: Folder) =>
        dispatch({ type: 'folder.update', id: folder.id, collapsed: !folder.collapsed }),
      deleteFolder: (folder: Folder) => dispatch({ type: 'folder.delete', id: folder.id }),
      /** Pin a tab into a folder of its Space, or (null) take it out to loose Pinned. */
      moveToFolder: (tab: Tab, folderId: string | null) =>
        dispatch({ type: 'tab.move', id: tab.id, tier: 'pinned', folderId }),
      restore,
      restoreLatest,
      stepTabBy,
      goToNthTab,
      stepSpaceBy,
      remove: (tab: Tab) => dispatch({ type: 'tab.delete', id: tab.id }),
      clearToday: (spaceId: string) => dispatch({ type: 'archive.clear', spaceId }),
    };
  }, [state, dispatch, notify, kinds, fallbackSpaceId, space, currentTab, panes, navigate]);
}

export type Actions = ReturnType<typeof useActions>;
