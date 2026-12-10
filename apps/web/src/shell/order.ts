import { groupTabs, type Tab, type WorkspaceState } from '@aetheros/shared';

/**
 * The tabs of a Space in the order the sidebar shows them, top to bottom: Favorites, then each
 * folder's tabs, then loose Pinned, then Today. Archived tabs are not in it. A collapsed folder's
 * tabs still count: the order is about where a tab is, not whether its folder is open.
 */
export function tabOrder(state: WorkspaceState, spaceId: string): Tab[] {
  const groups = groupTabs(state, spaceId);
  return [
    ...groups.favorites,
    ...groups.folders.flatMap((g) => g.tabs),
    ...groups.pinned,
    ...groups.today,
  ];
}

/**
 * The tab `delta` places from `currentId`, wrapping at either end. When the current tab is not in
 * the list (a Space with nothing open in view), forward goes to the first and back to the last.
 */
export function stepTab(
  order: readonly Tab[],
  currentId: string | undefined,
  delta: -1 | 1,
): Tab | null {
  if (order.length === 0) return null;
  const at = order.findIndex((t) => t.id === currentId);
  if (at === -1) return (delta === 1 ? order[0] : order[order.length - 1]) ?? null;
  return order[(at + delta + order.length) % order.length] ?? null;
}

/** The nth tab (1 is the first). 9 is always the last one, as in browsers; null past the end. */
export function nthTab(order: readonly Tab[], n: number): Tab | null {
  if (order.length === 0 || !Number.isInteger(n) || n < 1 || n > 9) return null;
  if (n === 9) return order[order.length - 1] ?? null;
  return order[n - 1] ?? null;
}

/** The Space `delta` places from `currentId` in the order of the Space bar, wrapping. */
export function stepSpace<T extends { id: string }>(
  spaces: readonly T[],
  currentId: string | undefined,
  delta: -1 | 1,
): T | null {
  if (spaces.length === 0) return null;
  const at = spaces.findIndex((s) => s.id === currentId);
  if (at === -1) return (delta === 1 ? spaces[0] : spaces[spaces.length - 1]) ?? null;
  return spaces[(at + delta + spaces.length) % spaces.length] ?? null;
}
