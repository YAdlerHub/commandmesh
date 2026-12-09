import {
  WorkspaceCommandSchema,
  applyCommands,
  createInitialWorkspace,
  type WorkspaceCommandInput,
} from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { addPane, cleanSplit, MAX_PANES, parseSplit, removePane, splitSearch } from './split.ts';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOME = id(1);
const LAB = id(2);
const NOW = new Date('2026-12-09T12:00:00Z');

function build(...commands: WorkspaceCommandInput[]) {
  const start = createInitialWorkspace(HOME);
  // Parsing fills in the defaults (tier, params), exactly as the daemon and the client do.
  const result = applyCommands(
    start,
    commands.map((c) => WorkspaceCommandSchema.parse(c)),
    NOW,
  );
  if (!result.ok) throw new Error(result.message);
  return result.state;
}

const open = (n: number, spaceId = HOME): WorkspaceCommandInput => ({
  type: 'tab.open',
  id: id(100 + n),
  spaceId,
  kind: 'mesh',
  title: `Tab ${n}`,
});
const T = (n: number): string => id(100 + n);

describe('parseSplit', () => {
  it('reads ids in order and ignores everything that is not an id', () => {
    expect(parseSplit(`?split=${T(1)},nope,${T(2)}`)).toEqual([T(1), T(2)]);
    expect(parseSplit('')).toEqual([]);
    expect(parseSplit('?split=')).toEqual([]);
    expect(parseSplit('?other=1')).toEqual([]);
  });

  it('drops repeats and caps the list at four panes', () => {
    expect(parseSplit(`?split=${T(1)},${T(1)},${T(2)}`)).toEqual([T(1), T(2)]);
    const many = [1, 2, 3, 4, 5, 6].map(T).join(',');
    expect(parseSplit(`?split=${many}`)).toHaveLength(MAX_PANES);
    expect(parseSplit(`?split=${many}`)).toEqual([1, 2, 3, 4].map(T));
  });

  it('accepts upper-case ids and normalises them', () => {
    expect(parseSplit(`?split=${T(1).toUpperCase()},${T(2)}`)).toEqual([T(1), T(2)]);
  });
});

describe('cleanSplit', () => {
  const state = build(
    { type: 'space.create', id: LAB, name: 'Lab', icon: 'flask', accent: 'amber' },
    open(1),
    open(2),
    open(3),
    open(4, LAB),
    { type: 'tab.close', id: T(3) },
    { type: 'tab.move', id: T(2), tier: 'favorite' },
  );

  it('keeps open tabs of this Space and Favorites', () => {
    expect(cleanSplit(state, HOME, T(1), [T(1), T(2)])).toEqual([T(1), T(2)]);
  });

  it('drops archived tabs, tabs of another Space, and ids that do not exist', () => {
    expect(cleanSplit(state, HOME, T(1), [T(1), T(2), T(3), T(4), id(999)])).toEqual([T(1), T(2)]);
  });

  it('is not a split when fewer than two panes survive', () => {
    expect(cleanSplit(state, HOME, T(1), [T(1), T(3)])).toEqual([]);
    expect(cleanSplit(state, HOME, T(1), [T(1)])).toEqual([]);
    expect(cleanSplit(state, HOME, T(1), [])).toEqual([]);
  });

  it('is not a split when the focused tab is not one of the panes', () => {
    expect(cleanSplit(state, HOME, T(4), [T(1), T(2)])).toEqual([]);
  });
});

describe('splitSearch', () => {
  it('writes the panes back, and nothing for a plain tab', () => {
    expect(splitSearch([T(1), T(2)])).toBe(`?split=${T(1)},${T(2)}`);
    expect(splitSearch([T(1)])).toBe('');
    expect(splitSearch([])).toBe('');
  });

  it('round-trips through parseSplit', () => {
    const panes = [T(3), T(1), T(2)];
    expect(parseSplit(splitSearch(panes))).toEqual(panes);
  });
});

describe('addPane', () => {
  it('starts a split from the focused tab', () => {
    expect(addPane([], T(1), T(2))).toEqual({ panes: [T(1), T(2)], full: false });
  });

  it('appends to an existing split, in screen order', () => {
    expect(addPane([T(1), T(2)], T(2), T(3))).toEqual({ panes: [T(1), T(2), T(3)], full: false });
  });

  it('does not add a tab that is already a pane', () => {
    expect(addPane([T(1), T(2)], T(1), T(2))).toEqual({ panes: [T(1), T(2)], full: false });
    expect(addPane([], T(1), T(1))).toEqual({ panes: [], full: false });
  });

  it('says the split is full instead of dropping a pane', () => {
    const four = [1, 2, 3, 4].map(T);
    expect(addPane(four, T(1), T(5))).toEqual({ panes: four, full: true });
    // The last free slot still works.
    expect(addPane([1, 2, 3].map(T), T(1), T(4)).full).toBe(false);
  });
});

describe('removePane', () => {
  it('removes one pane and keeps the order', () => {
    expect(removePane([T(1), T(2), T(3)], T(2))).toEqual([T(1), T(3)]);
  });

  it('ends the split when fewer than two panes would remain', () => {
    expect(removePane([T(1), T(2)], T(1))).toEqual([]);
  });
});
