import { findTab, type WorkspaceState } from '@aetheros/shared';

/**
 * Split view is an arrangement of ONE window, so it lives in that window's URL, next to the Space
 * and tab: `/s/<space>/t/<tab>?split=<id>,<id>,<id>`. The path tab is the focused pane; `split`
 * lists every pane in screen order, the focused one included.
 *
 * A link can go stale (a tab archived or deleted since), so the list is always cleaned against the
 * workspace before use. A stale id costs a pane, never an error.
 */
export const MAX_PANES = 4;
export const MIN_PANES = 2;

const PARAM = 'split';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids from `?split=a,b,c`: well-formed only, no repeats, at most MAX_PANES. Order is kept. */
export function parseSplit(search: string): string[] {
  const raw = new URLSearchParams(search).get(PARAM);
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    const id = part.trim().toLowerCase();
    if (ID.test(id)) seen.add(id);
    if (seen.size === MAX_PANES) break;
  }
  return [...seen];
}

/**
 * The panes that can really be shown: the tabs that exist, are open (not archived) and belong to
 * this Space or are Favorites. Returns [] unless the focused tab is among them and there are at
 * least two, because one pane is just a normal tab.
 */
export function cleanSplit(
  state: WorkspaceState,
  spaceId: string,
  focusedId: string,
  ids: readonly string[],
): string[] {
  const usable = ids.filter((id) => {
    const tab = findTab(state, id);
    return (
      tab !== undefined &&
      tab.tier !== 'archived' &&
      (tab.tier === 'favorite' || tab.spaceId === spaceId)
    );
  });
  return usable.length >= MIN_PANES && usable.includes(focusedId) ? usable : [];
}

/** `?split=a,b` for two or more panes, '' otherwise (so a plain tab has a plain URL). */
export function splitSearch(ids: readonly string[]): string {
  return ids.length >= MIN_PANES ? `?${PARAM}=${ids.join(',')}` : '';
}

/**
 * The pane list after adding `id`: starts from the current panes (or just the focused tab), skips a
 * tab that is already there, and says so when the window is full instead of dropping something.
 */
export function addPane(
  current: readonly string[],
  focusedId: string,
  id: string,
): { panes: string[]; full: boolean } {
  const base = current.length >= MIN_PANES ? [...current] : [focusedId];
  if (base.includes(id)) return { panes: base.length >= MIN_PANES ? base : [], full: false };
  if (base.length >= MAX_PANES) return { panes: base, full: true };
  return { panes: [...base, id], full: false };
}

/** The pane list after removing `id`; fewer than two panes means the split is over. */
export function removePane(current: readonly string[], id: string): string[] {
  const rest = current.filter((p) => p !== id);
  return rest.length >= MIN_PANES ? rest : [];
}
