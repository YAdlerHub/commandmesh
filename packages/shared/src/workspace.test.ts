import { describe, expect, it } from 'vitest';
import {
  WORKSPACE_LIMITS,
  WorkspaceCommandRequestSchema,
  WorkspaceStateSchema,
  applyCommand,
  applyCommands,
  createInitialWorkspace,
  groupTabs,
  sweepArchive,
  type WorkspaceCommandInput,
  type WorkspaceState,
} from './workspace.js';

const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const SPACE = id(1);
const OTHER = id(2);
const T0 = new Date('2026-01-01T00:00:00.000Z');
const later = (hours: number): Date => new Date(T0.getTime() + hours * 3_600_000);

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** Parses through the schema the way the daemon does, so defaults are applied. */
function run(state: WorkspaceState, input: WorkspaceCommandInput, now = T0): WorkspaceState {
  const [command] = WorkspaceCommandRequestSchema.parse({ commands: [input] }).commands;
  if (!command) throw new Error('no command');
  const result = applyCommand(deepFreeze(state), command, now);
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  expect(WorkspaceStateSchema.safeParse(result.state).success).toBe(true);
  return result.state;
}

function refuse(state: WorkspaceState, input: WorkspaceCommandInput): string {
  const [command] = WorkspaceCommandRequestSchema.parse({ commands: [input] }).commands;
  if (!command) throw new Error('no command');
  const result = applyCommand(state, command, T0);
  if (result.ok) throw new Error('expected the command to be refused');
  return result.code;
}

type OpenTab = Extract<WorkspaceCommandInput, { type: 'tab.open' }>;

const open = (n: number, extra: Partial<OpenTab> = {}): OpenTab => ({
  type: 'tab.open',
  id: id(100 + n),
  spaceId: SPACE,
  kind: 'mesh',
  title: `Tab ${n}`,
  ...extra,
});

const titles = (tabs: { title: string }[]): string[] => tabs.map((t) => t.title);

describe('workspace state', () => {
  it('starts with one Space and no tabs, and validates', () => {
    const state = createInitialWorkspace(SPACE);
    expect(WorkspaceStateSchema.safeParse(state).success).toBe(true);
    expect(state.spaces).toHaveLength(1);
    expect(state.tabs).toEqual([]);
  });

  it('rejects states that break the tier rules', () => {
    const base = run(createInitialWorkspace(SPACE), open(1));
    const [tab] = base.tabs;
    if (!tab) throw new Error('no tab');
    const bad = (patch: object): boolean =>
      WorkspaceStateSchema.safeParse({ ...base, tabs: [{ ...tab, ...patch }] }).success;
    expect(bad({})).toBe(true);
    expect(bad({ spaceId: null })).toBe(false); // only favorites have no Space
    expect(bad({ tier: 'favorite' })).toBe(false); // a favorite must have no Space
    expect(bad({ tier: 'archived' })).toBe(false); // archived needs archivedAt
    expect(bad({ spaceId: id(99) })).toBe(false); // missing Space
  });
});

describe('opening and ordering tabs', () => {
  const start = createInitialWorkspace(SPACE);

  it('puts new Today tabs on top and new pinned tabs at the end', () => {
    let s = run(start, open(1));
    s = run(s, open(2));
    s = run(s, open(3, { tier: 'pinned' }));
    s = run(s, open(4, { tier: 'pinned' }));
    const g = groupTabs(s, SPACE);
    expect(titles(g.today)).toEqual(['Tab 2', 'Tab 1']);
    expect(titles(g.pinned)).toEqual(['Tab 3', 'Tab 4']);
  });

  it('is idempotent: opening an existing id changes nothing', () => {
    const once = run(start, open(1));
    expect(run(once, { ...open(1), title: 'Different' })).toBe(once);
  });

  it('refuses a missing Space and enforces the per-Space cap', () => {
    expect(refuse(start, open(1, { spaceId: id(50) }))).toBe('not_found');
    let s = start;
    for (let i = 0; i < WORKSPACE_LIMITS.tabsPerSpace; i++) s = run(s, open(i));
    expect(refuse(s, open(9999))).toBe('limit_reached');
  });

  it('never mutates the state it was given', () => {
    // run() freezes its input; reaching here without a TypeError proves nothing was written to it.
    expect(() => run(run(start, open(1)), { type: 'tab.close', id: id(101) })).not.toThrow();
  });
});

describe('tiers', () => {
  const start = createInitialWorkspace(SPACE);
  const withTabs = (): WorkspaceState => [1, 2, 3].reduce((s, n) => run(s, open(n)), start); // today: 3, 2, 1

  it('closing a Today tab archives it; restoring brings it back on top', () => {
    let s = run(withTabs(), { type: 'tab.close', id: id(102) }, later(1));
    expect(titles(groupTabs(s, SPACE).today)).toEqual(['Tab 3', 'Tab 1']);
    expect(titles(groupTabs(s, SPACE).archived)).toEqual(['Tab 2']);
    s = run(s, { type: 'tab.restore', id: id(102) }, later(2));
    expect(titles(groupTabs(s, SPACE).today)).toEqual(['Tab 2', 'Tab 3', 'Tab 1']);
    expect(groupTabs(s, SPACE).archived).toEqual([]);
  });

  it('refuses to close a pinned tab or a favorite', () => {
    let s = run(withTabs(), { type: 'tab.move', id: id(101), tier: 'pinned' });
    expect(refuse(s, { type: 'tab.close', id: id(101) })).toBe('not_closable');
    s = run(s, { type: 'tab.move', id: id(101), tier: 'favorite' });
    expect(refuse(s, { type: 'tab.close', id: id(101) })).toBe('not_closable');
  });

  it('moves between tiers at a chosen position', () => {
    let s = withTabs();
    s = run(s, { type: 'tab.move', id: id(101), tier: 'pinned' });
    s = run(s, { type: 'tab.move', id: id(102), tier: 'pinned', index: 0 });
    expect(titles(groupTabs(s, SPACE).pinned)).toEqual(['Tab 2', 'Tab 1']);
    expect(titles(groupTabs(s, SPACE).today)).toEqual(['Tab 3']);
    // Reordering inside a group.
    s = run(s, { type: 'tab.move', id: id(101), tier: 'pinned', index: 0 });
    expect(titles(groupTabs(s, SPACE).pinned)).toEqual(['Tab 1', 'Tab 2']);
  });

  it('favorites belong to no Space, show in every Space, and need a Space to leave', () => {
    let s = run(start, {
      type: 'space.create',
      id: OTHER,
      name: 'Lab',
      icon: 'flask',
      accent: 'teal',
    });
    s = run(s, open(1));
    s = run(s, { type: 'tab.move', id: id(101), tier: 'favorite' });
    const fav = s.tabs.find((t) => t.id === id(101));
    expect(fav).toMatchObject({ tier: 'favorite', spaceId: null });
    expect(titles(groupTabs(s, SPACE).favorites)).toEqual(['Tab 1']);
    expect(titles(groupTabs(s, OTHER).favorites)).toEqual(['Tab 1']);
    expect(refuse(s, { type: 'tab.move', id: id(101), tier: 'today' })).toBe('invalid_request');
    s = run(s, { type: 'tab.move', id: id(101), tier: 'today', spaceId: OTHER });
    expect(titles(groupTabs(s, OTHER).today)).toEqual(['Tab 1']);
    expect(groupTabs(s, OTHER).favorites).toEqual([]);
  });

  it('caps favorites', () => {
    let s = start;
    for (let i = 0; i < WORKSPACE_LIMITS.favorites; i++) {
      s = run(s, open(i));
      s = run(s, { type: 'tab.move', id: id(100 + i), tier: 'favorite' });
    }
    s = run(s, open(500));
    expect(refuse(s, { type: 'tab.move', id: id(600), tier: 'favorite' })).toBe('limit_reached');
    // Reordering an existing favorite is not "joining" and must still work at the cap.
    expect(() =>
      run(s, { type: 'tab.move', id: id(100), tier: 'favorite', index: 3 }),
    ).not.toThrow();
  });

  it('clearing a Space archives its Today tabs and leaves pinned ones', () => {
    let s = withTabs();
    s = run(s, { type: 'tab.move', id: id(101), tier: 'pinned' });
    s = run(s, { type: 'archive.clear', spaceId: SPACE }, later(1));
    const g = groupTabs(s, SPACE);
    expect(titles(g.pinned)).toEqual(['Tab 1']);
    expect(g.today).toEqual([]);
    expect(g.archived).toHaveLength(2);
  });

  it('deleting is permanent and idempotent', () => {
    let s = run(withTabs(), { type: 'tab.close', id: id(101) });
    s = run(s, { type: 'tab.delete', id: id(101) });
    expect(s.tabs.find((t) => t.id === id(101))).toBeUndefined();
    expect(run(s, { type: 'tab.delete', id: id(101) })).toBe(s);
  });
});

describe('updating tabs', () => {
  it('renames a tab and replaces its params; refuses a missing tab', () => {
    const s = run(createInitialWorkspace(SPACE), open(1));
    const t = run(s, {
      type: 'tab.update',
      id: id(101),
      title: '  Lab node  ',
      params: { node: 'x' },
    });
    expect(t.tabs[0]).toMatchObject({ title: 'Lab node', params: { node: 'x' } });
    expect(refuse(s, { type: 'tab.update', id: id(999), title: 'x' })).toBe('not_found');
  });

  it('touching refreshes lastActiveAt, but not for archived tabs', () => {
    let s = run(createInitialWorkspace(SPACE), open(1));
    s = run(s, { type: 'tab.touch', id: id(101) }, later(5));
    expect(s.tabs[0]?.lastActiveAt).toBe(later(5).toISOString());
    s = run(s, { type: 'tab.close', id: id(101) }, later(6));
    const again = run(s, { type: 'tab.touch', id: id(101) }, later(7));
    expect(again).toBe(s);
  });
});

describe('Spaces', () => {
  const start = createInitialWorkspace(SPACE);

  it('creates, updates and reorders; creation is idempotent', () => {
    const create = {
      type: 'space.create',
      id: OTHER,
      name: 'Lab',
      icon: 'flask',
      accent: 'teal',
    } as const;
    let s = run(start, create);
    expect(run(s, create)).toBe(s);
    s = run(s, { type: 'space.update', id: OTHER, name: 'Research', accent: 'amber' });
    expect(s.spaces[1]).toMatchObject({ name: 'Research', accent: 'amber', icon: 'flask' });
    s = run(s, { type: 'space.move', id: OTHER, index: 0 });
    expect(s.spaces.map((x) => x.id)).toEqual([OTHER, SPACE]);
  });

  it('deleting a Space removes its tabs but not favorites; the last Space is protected', () => {
    let s = run(start, {
      type: 'space.create',
      id: OTHER,
      name: 'Lab',
      icon: 'flask',
      accent: 'teal',
    });
    s = run(s, open(1));
    s = run(s, open(2, { spaceId: OTHER }));
    s = run(s, { type: 'tab.move', id: id(101), tier: 'favorite' });
    s = run(s, { type: 'space.delete', id: OTHER });
    expect(s.tabs.map((t) => t.title)).toEqual(['Tab 1']);
    expect(refuse(s, { type: 'space.delete', id: SPACE })).toBe('last_space');
    expect(run(s, { type: 'space.delete', id: OTHER })).toBe(s);
  });

  it('caps the number of Spaces', () => {
    let s = start;
    for (let i = 1; i < WORKSPACE_LIMITS.spaces; i++) {
      s = run(s, {
        type: 'space.create',
        id: id(1000 + i),
        name: `S${i}`,
        icon: 'code',
        accent: 'slate',
      });
    }
    expect(
      refuse(s, {
        type: 'space.create',
        id: id(2000),
        name: 'Extra',
        icon: 'code',
        accent: 'slate',
      }),
    ).toBe('limit_reached');
  });
});

describe('automatic archive', () => {
  const base = (): WorkspaceState => {
    let s = createInitialWorkspace(SPACE);
    s = run(s, open(1)); // today
    s = run(s, open(2, { tier: 'pinned' }));
    s = run(s, open(3));
    s = run(s, { type: 'tab.move', id: id(103), tier: 'favorite' });
    return s;
  };

  it('archives only Today tabs older than the window', () => {
    const s = sweepArchive(base(), later(13));
    expect(s.tabs.find((t) => t.id === id(101))?.tier).toBe('archived');
    expect(s.tabs.find((t) => t.id === id(102))?.tier).toBe('pinned');
    expect(s.tabs.find((t) => t.id === id(103))?.tier).toBe('favorite');
  });

  it('keeps a tab that was used recently, using the exact boundary', () => {
    let s = base();
    s = run(s, { type: 'tab.touch', id: id(101) }, later(10));
    expect(sweepArchive(s, later(21)).tabs.find((t) => t.id === id(101))?.tier).toBe('today');
    expect(sweepArchive(s, later(22.5)).tabs.find((t) => t.id === id(101))?.tier).toBe('archived');
  });

  it('archives only once a tab is strictly older than the window', () => {
    const s = base();
    expect(sweepArchive(s, later(12)).tabs.find((t) => t.id === id(101))?.tier).toBe('today');
    const justOver = new Date(later(12).getTime() + 1);
    expect(sweepArchive(s, justOver).tabs.find((t) => t.id === id(101))?.tier).toBe('archived');
  });

  it('honours the setting, including never', () => {
    const never = run(base(), { type: 'settings.update', archiveAfterHours: null });
    expect(sweepArchive(never, later(10_000))).toBe(never);
    const week = run(base(), { type: 'settings.update', archiveAfterHours: 168 });
    expect(sweepArchive(week, later(100))).toBe(week);
    expect(sweepArchive(week, later(169)).tabs.find((t) => t.id === id(101))?.tier).toBe(
      'archived',
    );
  });

  it('returns the same object when nothing changed', () => {
    const s = base();
    expect(sweepArchive(s, later(1))).toBe(s);
  });

  it('drops the oldest archived tabs beyond the cap', () => {
    let s = createInitialWorkspace(SPACE);
    const total = WORKSPACE_LIMITS.archived + 5;
    for (let i = 0; i < total; i++) {
      s = run(s, open(i));
      s = run(s, { type: 'tab.close', id: id(100 + i) }, later(i));
      if ((i + 1) % 100 === 0) s = sweepArchive(s, later(i));
    }
    s = sweepArchive(s, later(total));
    const archived = s.tabs.filter((t) => t.tier === 'archived');
    expect(archived).toHaveLength(WORKSPACE_LIMITS.archived);
    expect(archived.some((t) => t.id === id(100))).toBe(false); // the oldest went first
    expect(archived.some((t) => t.id === id(100 + total - 1))).toBe(true);
  });
});

describe('batches', () => {
  it('apply atomically: one failing command rolls back the whole batch', () => {
    const start = createInitialWorkspace(SPACE);
    const { commands } = WorkspaceCommandRequestSchema.parse({
      commands: [open(1), { type: 'tab.update', id: id(999), title: 'nope' }],
    });
    const result = applyCommands(start, commands, T0);
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
    expect(start.tabs).toEqual([]);
  });

  it('rejects empty or oversized batches and unknown commands at the schema', () => {
    expect(WorkspaceCommandRequestSchema.safeParse({ commands: [] }).success).toBe(false);
    expect(
      WorkspaceCommandRequestSchema.safeParse({
        commands: Array.from({ length: WORKSPACE_LIMITS.commandsPerRequest + 1 }, () => open(1)),
      }).success,
    ).toBe(false);
    expect(
      WorkspaceCommandRequestSchema.safeParse({ commands: [{ type: 'drop.table' }] }).success,
    ).toBe(false);
    expect(
      WorkspaceCommandRequestSchema.safeParse({ commands: [open(1, { title: '' })] }).success,
    ).toBe(false);
    expect(
      WorkspaceCommandRequestSchema.safeParse({ commands: [open(1, { kind: 'Has Space' })] })
        .success,
    ).toBe(false);
  });
});
