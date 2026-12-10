import {
  WorkspaceCommandSchema,
  applyCommands,
  createInitialWorkspace,
  groupTabs,
  type WorkspaceCommandInput,
  type WorkspaceState,
} from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import {
  folderOfZone,
  folderZone,
  isAfter,
  parseSpaceDragId,
  parseZone,
  reorderKey,
  resolveDrop,
  spaceDragId,
  stepWithin,
  zoneId,
  type Drop,
  type DropLayout,
} from './dnd.ts';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOME = id(1);
const LAB = id(2);
const NOW = new Date('2026-12-09T12:00:00Z');
const T = (n: number): string => id(100 + n);

function run(state: WorkspaceState, ...commands: WorkspaceCommandInput[]): WorkspaceState {
  const result = applyCommands(
    state,
    commands.map((c) => WorkspaceCommandSchema.parse(c)),
    NOW,
  );
  if (!result.ok) throw new Error(result.message);
  return result.state;
}

/** Home with tabs 1-3 in Today, 4-5 Pinned, 6 a Favorite; plus a second Space. */
function start(): WorkspaceState {
  const open = (n: number) => ({
    type: 'tab.open' as const,
    id: T(n),
    spaceId: HOME,
    kind: 'mesh',
    title: `Tab ${n}`,
  });
  // New tabs open at the top of Today, so opening 6..1 leaves Today as 1, 2, 3, 4, 5, 6.
  return run(
    createInitialWorkspace(HOME),
    { type: 'space.create', id: LAB, name: 'Lab', icon: 'flask', accent: 'amber' },
    open(6),
    open(5),
    open(4),
    open(3),
    open(2),
    open(1),
    { type: 'tab.move', id: T(4), tier: 'pinned' },
    { type: 'tab.move', id: T(5), tier: 'pinned' },
    { type: 'tab.move', id: T(6), tier: 'favorite' },
  );
}

function layoutOf(state: WorkspaceState, spaceId = HOME): DropLayout {
  const g = groupTabs(state, spaceId);
  return {
    favorites: g.favorites.map((t) => t.id),
    pinned: g.pinned.map((t) => t.id),
    today: g.today.map((t) => t.id),
    folders: Object.fromEntries(g.folders.map((f) => [f.folder.id, f.tabs.map((t) => t.id)])),
    spaces: state.spaces.map((s) => spaceDragId(s.id)).map((s) => s.slice('space:'.length)),
  };
}

/** Drops `activeId` over `overId`, applies the resulting command with the real rules, returns the new layout. */
function drag(
  state: WorkspaceState,
  activeId: string,
  overId: string,
  after = false,
): { drop: Drop | null; next: DropLayout } {
  const layout = layoutOf(state);
  const drop = resolveDrop({ layout, spaceId: HOME, activeId, overId, after });
  if (!drop) return { drop, next: layout };
  const next =
    drop.kind === 'tab-to-space'
      ? run(state, { type: 'tab.move', id: drop.tabId, tier: 'today', spaceId: drop.spaceId })
      : run(state, drop.command);
  return { drop, next: layoutOf(next) };
}

describe('ids', () => {
  it('round-trips zones and Space buttons and rejects anything else', () => {
    expect(parseZone(zoneId('pinned'))).toBe('pinned');
    expect(parseZone('zone:nope')).toBeNull();
    expect(parseZone(T(1))).toBeNull();
    expect(parseSpaceDragId(spaceDragId(LAB))).toBe(LAB);
    expect(parseSpaceDragId(T(1))).toBeNull();
  });
});

describe('resolveDrop: tabs inside one list', () => {
  it('puts the dragged tab where the one it was released over was, in either direction', () => {
    const s = start();
    expect(drag(s, T(1), T(3)).next.today).toEqual([T(2), T(3), T(1)]);
    expect(drag(s, T(3), T(1)).next.today).toEqual([T(3), T(1), T(2)]);
    expect(drag(s, T(1), T(2)).next.today).toEqual([T(2), T(1), T(3)]);
  });

  it('works the same in Pinned', () => {
    expect(drag(start(), T(4), T(5)).next.pinned).toEqual([T(5), T(4)]);
  });

  it('sends a tab released on the empty part of its own area to the end', () => {
    expect(drag(start(), T(1), zoneId('today')).next.today).toEqual([T(2), T(3), T(1)]);
  });

  it('does nothing when a tab is released where it already is', () => {
    const s = start();
    expect(
      resolveDrop({
        layout: layoutOf(s),
        spaceId: HOME,
        activeId: T(2),
        overId: T(2),
        after: false,
      }),
    ).toBeNull();
    expect(drag(s, T(3), zoneId('today')).drop).toBeNull();
    // Down from first to second is a move; "over itself" is not.
    expect(drag(s, T(1), T(2)).drop).not.toBeNull();
  });
});

describe('resolveDrop: tabs between areas', () => {
  it('pins a Today tab, before or after the tab it was released over', () => {
    const s = start();
    expect(drag(s, T(1), T(4), false).next).toMatchObject({
      pinned: [T(1), T(4), T(5)],
      today: [T(2), T(3)],
    });
    expect(drag(s, T(1), T(4), true).next.pinned).toEqual([T(4), T(1), T(5)]);
    expect(drag(s, T(1), T(5), true).next.pinned).toEqual([T(4), T(5), T(1)]);
  });

  it('pins into an empty Pinned area, and unpins into Today', () => {
    const s = run(
      start(),
      { type: 'tab.move', id: T(4), tier: 'today' },
      { type: 'tab.move', id: T(5), tier: 'today' },
    );
    expect(layoutOf(s).pinned).toEqual([]);
    expect(drag(s, T(2), zoneId('pinned')).next).toMatchObject({ pinned: [T(2)] });
    const unpinned = drag(start(), T(4), T(2), true);
    expect(unpinned.next.today).toEqual([T(1), T(2), T(4), T(3)]);
    expect(unpinned.next.pinned).toEqual([T(5)]);
  });

  it('makes a Favorite without naming a Space, and a Favorite back into this Space', () => {
    const s = start();
    const fav = drag(s, T(2), zoneId('favorites'));
    expect(fav.drop).toMatchObject({ kind: 'tab', command: { tier: 'favorite' } });
    expect(fav.drop?.kind === 'tab' && fav.drop.command.spaceId).toBeUndefined();
    expect(fav.next.favorites).toEqual([T(6), T(2)]);
    const back = drag(s, T(6), T(1));
    expect(back.drop).toMatchObject({ kind: 'tab', command: { spaceId: HOME } });
    expect(back.next).toMatchObject({ favorites: [], today: [T(6), T(1), T(2), T(3)] });
  });

  it('reorders Favorites and inserts among them', () => {
    const s = run(
      start(),
      { type: 'tab.move', id: T(1), tier: 'favorite' },
      { type: 'tab.move', id: T(2), tier: 'favorite' },
    );
    expect(layoutOf(s).favorites).toEqual([T(6), T(1), T(2)]);
    expect(drag(s, T(2), T(6)).next.favorites).toEqual([T(2), T(6), T(1)]);
    expect(drag(s, T(3), T(1), true).next.favorites).toEqual([T(6), T(1), T(3), T(2)]);
  });
});

const F1 = id(501);
const F2 = id(502);

/** The start layout plus two folders: Docs holds Tab 1 and Tab 2, Build is empty. */
function withFolders(): WorkspaceState {
  return run(
    start(),
    { type: 'folder.create', id: F1, spaceId: HOME, name: 'Docs' },
    { type: 'folder.create', id: F2, spaceId: HOME, name: 'Build' },
    { type: 'tab.move', id: T(1), tier: 'pinned', folderId: F1 },
    { type: 'tab.move', id: T(2), tier: 'pinned', folderId: F1 },
  );
}

describe('folder zones', () => {
  it('round-trip, and tell folders from the fixed areas', () => {
    expect(parseZone(zoneId(folderZone(F1)))).toBe(folderZone(F1));
    expect(folderOfZone(folderZone(F1))).toBe(F1);
    expect(folderOfZone('pinned')).toBeNull();
    expect(parseZone('zone:folder:')).toBeNull();
  });
});

describe('resolveDrop: folders', () => {
  it('puts a tab into a folder: at the end when released on the folder, beside a tab otherwise', () => {
    const s = withFolders();
    expect(layoutOf(s).folders).toEqual({ [F1]: [T(1), T(2)], [F2]: [] });
    const end = drag(s, T(3), zoneId(folderZone(F1)));
    expect(end.drop).toMatchObject({
      kind: 'tab',
      command: { tier: 'pinned', folderId: F1, spaceId: HOME },
    });
    expect(end.next.folders[F1]).toEqual([T(1), T(2), T(3)]);
    expect(end.next.today).toEqual([]);
    expect(drag(s, T(3), T(1)).next.folders[F1]).toEqual([T(3), T(1), T(2)]);
    expect(drag(s, T(3), T(1), true).next.folders[F1]).toEqual([T(1), T(3), T(2)]);
    expect(drag(s, T(3), zoneId(folderZone(F2))).next.folders[F2]).toEqual([T(3)]);
  });

  it('pins a loose pinned tab into a folder and takes it out again', () => {
    const s = withFolders();
    const inn = drag(s, T(5), zoneId(folderZone(F2)));
    expect(inn.next.pinned).toEqual([T(4)]);
    expect(inn.next.folders[F2]).toEqual([T(5)]);
    const out = drag(s, T(1), T(4), true);
    expect(out.drop).toMatchObject({ command: { tier: 'pinned', folderId: null } });
    expect(out.next.pinned).toEqual([T(4), T(1), T(5)]);
    expect(out.next.folders[F1]).toEqual([T(2)]);
  });

  it('reorders inside a folder, and moves between folders', () => {
    const s = withFolders();
    expect(drag(s, T(1), T(2)).next.folders[F1]).toEqual([T(2), T(1)]);
    expect(drag(s, T(2), zoneId(folderZone(F1))).drop).toBeNull(); // already last
    const across = drag(s, T(1), zoneId(folderZone(F2)));
    expect(across.next.folders).toEqual({ [F1]: [T(2)], [F2]: [T(1)] });
  });

  it('takes a tab out of a folder into Today, or into Favorites, which leaves the folder', () => {
    const s = withFolders();
    const today = drag(s, T(1), T(3), true);
    expect(today.drop).toMatchObject({ command: { tier: 'today' } });
    expect(today.next.today).toEqual([T(3), T(1)]);
    expect(today.next.folders[F1]).toEqual([T(2)]);
    expect(drag(s, T(2), zoneId('favorites')).next.favorites).toEqual([T(6), T(2)]);
  });

  it('puts a Favorite into a folder of this Space', () => {
    const s = withFolders();
    const { next } = drag(s, T(6), zoneId(folderZone(F2)));
    expect(next.favorites).toEqual([]);
    expect(next.folders[F2]).toEqual([T(6)]);
  });

  it('ignores a folder that is not there any more', () => {
    expect(drag(withFolders(), T(3), zoneId(folderZone(id(999)))).drop).toBeNull();
  });
});

describe('resolveDrop: Space buttons', () => {
  it('sends a tab to another Space when released on its button', () => {
    const s = start();
    const { drop } = drag(s, T(1), spaceDragId(LAB));
    expect(drop).toEqual({ kind: 'tab-to-space', tabId: T(1), spaceId: LAB });
  });

  it('ignores a release on the Space already shown, or on a Space that is gone', () => {
    const s = start();
    expect(drag(s, T(1), spaceDragId(HOME)).drop).toBeNull();
    expect(drag(s, T(1), spaceDragId(id(99))).drop).toBeNull();
  });

  it('reorders Spaces by dragging one button over another', () => {
    const s = start();
    const { drop } = drag(s, spaceDragId(HOME), spaceDragId(LAB));
    expect(drop).toEqual({ kind: 'space', command: { type: 'space.move', id: HOME, index: 1 } });
    const moved = run(s, (drop as Extract<Drop, { kind: 'space' }>).command);
    expect(moved.spaces.map((x) => x.id)).toEqual([LAB, HOME]);
  });

  it('never drops a Space onto a tab or an area', () => {
    const s = start();
    expect(drag(s, spaceDragId(HOME), T(1)).drop).toBeNull();
    expect(drag(s, spaceDragId(HOME), zoneId('pinned')).drop).toBeNull();
  });
});

describe('resolveDrop: stale or meaningless drags', () => {
  it('ignores a tab that is not on screen, and a target that is not either', () => {
    const s = start();
    expect(drag(s, T(99), T(1)).drop).toBeNull();
    expect(drag(s, T(1), T(99)).drop).toBeNull();
    expect(drag(s, T(1), 'something-else').drop).toBeNull();
  });
});

describe('isAfter', () => {
  const over = { left: 0, top: 100, width: 200, height: 30 };
  it('compares centres along the axis', () => {
    expect(isAfter({ left: 0, top: 120, width: 200, height: 30 }, over, 'y')).toBe(true);
    expect(isAfter({ left: 0, top: 90, width: 200, height: 30 }, over, 'y')).toBe(false);
    expect(
      isAfter(
        { left: 60, top: 0, width: 40, height: 40 },
        { left: 0, top: 0, width: 200, height: 40 },
        'x',
      ),
    ).toBe(false);
    expect(
      isAfter(
        { left: 190, top: 0, width: 40, height: 40 },
        { left: 0, top: 0, width: 200, height: 40 },
        'x',
      ),
    ).toBe(true);
  });
});

describe('keyboard reorder', () => {
  const ids = [T(1), T(2), T(3)];
  it('steps one place and stops at either end', () => {
    expect(stepWithin(ids, T(2), -1)).toEqual({ index: 0, position: 1, size: 3 });
    expect(stepWithin(ids, T(2), 1)).toEqual({ index: 2, position: 3, size: 3 });
    expect(stepWithin(ids, T(1), -1)).toBeNull();
    expect(stepWithin(ids, T(3), 1)).toBeNull();
    expect(stepWithin(ids, T(9), 1)).toBeNull();
  });

  it('is Ctrl or Cmd with Shift and an up or down arrow, and nothing else', () => {
    const key = (key: string, o: Partial<Parameters<typeof reorderKey>[0]> = {}) =>
      reorderKey({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });
    expect(key('ArrowUp', { ctrlKey: true, shiftKey: true })).toBe(-1);
    expect(key('ArrowDown', { metaKey: true, shiftKey: true })).toBe(1);
    expect(key('ArrowDown', { ctrlKey: true })).toBeNull(); // no Shift
    expect(key('ArrowDown', { shiftKey: true })).toBeNull(); // no Ctrl/Cmd
    expect(key('ArrowDown', { ctrlKey: true, shiftKey: true, altKey: true })).toBeNull();
    expect(key('ArrowLeft', { ctrlKey: true, shiftKey: true })).toBeNull();
  });
});
