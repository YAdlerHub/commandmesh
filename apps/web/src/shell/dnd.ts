import type { WorkspaceCommandInput } from '@aetheros/shared';

/**
 * The rules of drag-and-drop in the sidebar, apart from the library that tracks the pointer.
 *
 * A drag ends with an `activeId` (what was picked up) and an `overId` (what it was released over).
 * Those ids come in three shapes: a tab (its id), a Space button (`space:<id>`) and an area of the
 * sidebar (`zone:favorites|pinned|today`, so an empty or short list can still be dropped on).
 * `resolveDrop` turns them into at most one workspace command; everything else, including limits,
 * is the shared `applyCommand`'s business, so a drag can never make a layout the daemon would refuse.
 */

/**
 * An area of the sidebar a tab can be dropped on: Favorites, loose Pinned, Today, or one folder
 * (`folder:<id>`). Folders are Pinned only; a folder is its own list with its own order.
 */
export type Zone = 'favorites' | 'pinned' | 'today' | `folder:${string}`;

const FIXED_ZONES = ['favorites', 'pinned', 'today'] as const;
const ZONE_PREFIX = 'zone:';
const FOLDER_PREFIX = 'folder:';
const SPACE_PREFIX = 'space:';

export const zoneId = (zone: Zone): string => `${ZONE_PREFIX}${zone}`;
export const folderZone = (folderId: string): Zone => `${FOLDER_PREFIX}${folderId}`;
export const spaceDragId = (spaceId: string): string => `${SPACE_PREFIX}${spaceId}`;

/** The folder a zone stands for, or null for the other areas. */
export function folderOfZone(zone: Zone): string | null {
  return zone.startsWith(FOLDER_PREFIX) ? zone.slice(FOLDER_PREFIX.length) : null;
}

export function parseZone(id: string): Zone | null {
  if (!id.startsWith(ZONE_PREFIX)) return null;
  const zone = id.slice(ZONE_PREFIX.length);
  if (zone.startsWith(FOLDER_PREFIX) && zone.length > FOLDER_PREFIX.length) {
    return zone as Zone;
  }
  return FIXED_ZONES.find((z) => z === zone) ?? null;
}

export function parseSpaceDragId(id: string): string | null {
  return id.startsWith(SPACE_PREFIX) ? id.slice(SPACE_PREFIX.length) : null;
}

/** What the sidebar shows right now: tab ids in display order, per area, and the Spaces in order. */
export interface DropLayout {
  favorites: string[];
  /** Loose pinned tabs: the ones in no folder. */
  pinned: string[];
  today: string[];
  /** Folder id to the ids of the tabs in it, in order (collapsed folders included). */
  folders: Record<string, string[]>;
  spaces: string[];
}

export interface DropInput {
  layout: DropLayout;
  /** The Space the sidebar is showing. */
  spaceId: string;
  activeId: string;
  overId: string;
  /**
   * Whether the dragged item was released on the far half of the item it is over (below it in a
   * list, to the right of it in the Favorites grid). Only matters when moving between areas.
   */
  after: boolean;
}

export type Drop =
  | { kind: 'tab'; command: Extract<WorkspaceCommandInput, { type: 'tab.move' }> }
  | { kind: 'tab-to-space'; tabId: string; spaceId: string }
  | { kind: 'space'; command: Extract<WorkspaceCommandInput, { type: 'space.move' }> };

/** The tab ids in an area, in order. */
export function listOf(layout: DropLayout, zone: Zone): readonly string[] {
  const folder = folderOfZone(zone);
  if (folder !== null) return layout.folders[folder] ?? [];
  return layout[zone as 'favorites' | 'pinned' | 'today'];
}

/** The area a tab id is currently shown in, if any. */
export function zoneOf(layout: DropLayout, tabId: string): Zone | null {
  for (const zone of FIXED_ZONES) if (layout[zone].includes(tabId)) return zone;
  for (const [folder, ids] of Object.entries(layout.folders)) {
    if (ids.includes(tabId)) return folderZone(folder);
  }
  return null;
}

/** Where in the workspace an area is: its tier, and which folder (null for loose) when Pinned. */
function placeOf(zone: Zone): { tier: 'favorite' | 'pinned' | 'today'; folderId?: string | null } {
  const folder = folderOfZone(zone);
  if (folder !== null) return { tier: 'pinned', folderId: folder };
  if (zone === 'pinned') return { tier: 'pinned', folderId: null };
  return { tier: zone === 'favorites' ? 'favorite' : 'today' };
}

/** What a release means, or null when nothing should change (dropped where it already is, or on nothing). */
export function resolveDrop({ layout, spaceId, activeId, overId, after }: DropInput): Drop | null {
  if (activeId === overId) return null;

  // Reordering Spaces: only a release over another Space button counts.
  const movingSpace = parseSpaceDragId(activeId);
  if (movingSpace !== null) {
    const target = parseSpaceDragId(overId);
    if (target === null) return null;
    const from = layout.spaces.indexOf(movingSpace);
    const to = layout.spaces.indexOf(target);
    if (from < 0 || to < 0 || from === to) return null;
    return { kind: 'space', command: { type: 'space.move', id: movingSpace, index: to } };
  }

  const from = zoneOf(layout, activeId);
  if (from === null) return null; // not on screen any more: another window changed the layout

  // Dropped on a Space button: the tab moves to that Space (a no-op for the Space already shown).
  const overSpace = parseSpaceDragId(overId);
  if (overSpace !== null) {
    if (overSpace === spaceId || !layout.spaces.includes(overSpace)) return null;
    return { kind: 'tab-to-space', tabId: activeId, spaceId: overSpace };
  }

  const overZone = parseZone(overId);
  const to = overZone ?? zoneOf(layout, overId);
  if (to === null) return null;
  const folder = folderOfZone(to);
  if (folder !== null && !(folder in layout.folders)) return null; // deleted from another window

  const list = listOf(layout, to);
  if (from === to) {
    // Inside one list the dragged tab takes the place of the one it was released over; released on
    // the area itself (below the last tab) it goes to the end.
    const target = overZone ? list.length - 1 : list.indexOf(overId);
    if (target === list.indexOf(activeId)) return null;
    return {
      kind: 'tab',
      command: { type: 'tab.move', id: activeId, ...placeOf(to), index: target },
    };
  }

  // Into another list: before or after the tab released over, or at the end of the area.
  const at = overZone ? list.length : list.indexOf(overId) + (after ? 1 : 0);
  return {
    kind: 'tab',
    command: {
      type: 'tab.move',
      id: activeId,
      ...placeOf(to),
      index: at,
      ...(to === 'favorites' ? {} : { spaceId }),
    },
  };
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Whether the centre of the dragged box is past the centre of the one it is over, along `axis`. */
export function isAfter(dragged: Box, over: Box, axis: 'x' | 'y'): boolean {
  return axis === 'x'
    ? dragged.left + dragged.width / 2 > over.left + over.width / 2
    : dragged.top + dragged.height / 2 > over.top + over.height / 2;
}

/**
 * The keyboard way to reorder: where `id` lands when moved one place up (-1) or down (+1) in its
 * list, or null at the end of the list.
 */
export function stepWithin(
  ids: readonly string[],
  id: string,
  delta: -1 | 1,
): { index: number; position: number; size: number } | null {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  return { index: to, position: to + 1, size: ids.length };
}

interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Ctrl/Cmd+Shift+Up/Down on a focused tab moves it one place. Not Alt+Up/Down: that goes to the
 * previous or next tab, anywhere.
 */
export function reorderKey(event: KeyLike): -1 | 1 | null {
  if (!(event.ctrlKey || event.metaKey) || !event.shiftKey || event.altKey) return null;
  if (event.key === 'ArrowUp') return -1;
  if (event.key === 'ArrowDown') return 1;
  return null;
}
