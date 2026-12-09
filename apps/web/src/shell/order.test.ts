import {
  WorkspaceCommandSchema,
  applyCommands,
  createInitialWorkspace,
  type WorkspaceCommandInput,
  type WorkspaceState,
} from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { nthTab, stepSpace, stepTab, tabOrder } from './order.ts';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOME = id(1);
const LAB = id(2);
const F1 = id(50);
const T = (n: number): string => id(100 + n);
const NOW = new Date('2026-12-09T12:00:00Z');

function run(state: WorkspaceState, ...commands: WorkspaceCommandInput[]): WorkspaceState {
  const result = applyCommands(
    state,
    commands.map((c) => WorkspaceCommandSchema.parse(c)),
    NOW,
  );
  if (!result.ok) throw new Error(result.message);
  return result.state;
}

/**
 * Home: Favorite 7; folder Docs holds 2 then 1; loose Pinned 3; Today 4, 5 (4 on top);
 * 6 is archived; Lab has tab 8 in Today.
 */
function layout(): WorkspaceState {
  const open = (n: number, spaceId = HOME) => ({
    type: 'tab.open' as const,
    id: T(n),
    spaceId,
    kind: 'mesh',
    title: `Tab ${n}`,
  });
  return run(
    createInitialWorkspace(HOME),
    { type: 'space.create', id: LAB, name: 'Lab', icon: 'flask', accent: 'amber' },
    { type: 'folder.create', id: F1, spaceId: HOME, name: 'Docs' },
    open(8, LAB),
    open(7),
    open(6),
    open(5),
    open(4),
    open(3),
    open(2),
    open(1),
    { type: 'tab.move', id: T(7), tier: 'favorite' },
    { type: 'tab.move', id: T(2), tier: 'pinned', folderId: F1 },
    { type: 'tab.move', id: T(1), tier: 'pinned', folderId: F1 },
    { type: 'tab.move', id: T(3), tier: 'pinned' },
    { type: 'tab.close', id: T(6) },
  );
}

const ids = (tabs: readonly { id: string }[]): number[] =>
  tabs.map((t) => Number(t.id.slice(-3)) - 100);

describe('tabOrder', () => {
  it('lists Favorites, folder tabs, loose Pinned, then Today, and leaves out the archive', () => {
    expect(ids(tabOrder(layout(), HOME))).toEqual([7, 2, 1, 3, 4, 5]);
  });

  it('shows another Space its own tabs plus the global Favorites', () => {
    expect(ids(tabOrder(layout(), LAB))).toEqual([7, 8]);
  });

  it('counts the tabs of a collapsed folder', () => {
    const s = run(layout(), { type: 'folder.update', id: F1, collapsed: true });
    expect(ids(tabOrder(s, HOME))).toEqual([7, 2, 1, 3, 4, 5]);
  });
});

describe('stepTab', () => {
  const order = tabOrder(layout(), HOME);

  it('moves one place and wraps at both ends', () => {
    expect(ids([stepTab(order, T(3), 1)!])).toEqual([4]);
    expect(ids([stepTab(order, T(3), -1)!])).toEqual([1]);
    expect(ids([stepTab(order, T(5), 1)!])).toEqual([7]);
    expect(ids([stepTab(order, T(7), -1)!])).toEqual([5]);
  });

  it('starts from the ends when nothing is in view', () => {
    expect(ids([stepTab(order, undefined, 1)!])).toEqual([7]);
    expect(ids([stepTab(order, undefined, -1)!])).toEqual([5]);
    expect(ids([stepTab(order, T(99), 1)!])).toEqual([7]);
  });

  it('has nowhere to go with no tabs, and stays put with one', () => {
    expect(stepTab([], undefined, 1)).toBeNull();
    const one = order.slice(0, 1);
    expect(stepTab(one, T(7), 1)?.id).toBe(T(7));
  });
});

describe('nthTab', () => {
  const order = tabOrder(layout(), HOME);

  it('picks by position, 1 first', () => {
    expect(ids([nthTab(order, 1)!])).toEqual([7]);
    expect(ids([nthTab(order, 4)!])).toEqual([3]);
    expect(ids([nthTab(order, 5)!])).toEqual([4]);
  });

  it('takes 9 as the last tab, as browsers do, even with fewer than nine', () => {
    expect(ids([nthTab(order, 9)!])).toEqual([5]);
  });

  it('does nothing past the end or for a number that is not 1 to 9', () => {
    expect(nthTab(order, 7)).toBeNull();
    expect(nthTab(order, 0)).toBeNull();
    expect(nthTab(order, 10)).toBeNull();
    expect(nthTab(order, 1.5)).toBeNull();
    expect(nthTab([], 1)).toBeNull();
    expect(nthTab([], 9)).toBeNull();
  });
});

describe('stepSpace', () => {
  const spaces = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('moves one place and wraps', () => {
    expect(stepSpace(spaces, 'a', 1)?.id).toBe('b');
    expect(stepSpace(spaces, 'a', -1)?.id).toBe('c');
    expect(stepSpace(spaces, 'c', 1)?.id).toBe('a');
  });

  it('starts from the ends when the current Space is unknown, and has nothing to step with none', () => {
    expect(stepSpace(spaces, undefined, 1)?.id).toBe('a');
    expect(stepSpace(spaces, 'zzz', -1)?.id).toBe('c');
    expect(stepSpace([], 'a', 1)).toBeNull();
  });
});
