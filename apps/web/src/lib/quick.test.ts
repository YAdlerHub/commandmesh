import {
  createInitialWorkspace,
  type DeviceView,
  type NodeInfo,
  type WorkspaceState,
} from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { resolveKinds } from './nav.ts';
import { buildQuickItems, isRunQuery, type QuickContext } from './quick.ts';

const info = (allowedRoots: string[]): NodeInfo => ({
  hostname: 'h',
  platform: 'linux',
  arch: 'x64',
  osRelease: '1',
  agentVersion: '0.1.0',
  hardware: { cpuModel: 'c', cpuCores: 1, memoryTotalBytes: 1, gpus: [] },
  tools: [],
  ollama: { reachable: false, models: [] },
  allowedRoots,
});

const device = (name: string, online: boolean, roots: string[]): DeviceView =>
  ({
    id: `id-${name}`,
    name,
    kind: 'node',
    online,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: null,
    revokedAt: null,
    telemetry: null,
    info: info(roots),
  }) as unknown as DeviceView;

const kinds = resolveKinds(['mesh'], new Set(['mesh', 'settings']));
const base: QuickContext = { kinds, devices: [] };

const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const SPACE = id(1);

function workspace(): WorkspaceState {
  const s = createInitialWorkspace(SPACE);
  const tab = (n: number, title: string, tier: 'today' | 'pinned' | 'favorite' | 'archived') => ({
    id: id(100 + n),
    spaceId: tier === 'favorite' ? null : SPACE,
    kind: 'mesh',
    title,
    params: {},
    tier,
    folderId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastActiveAt: '2026-01-01T00:00:00.000Z',
    archivedAt: tier === 'archived' ? '2026-01-01T01:00:00.000Z' : null,
  });
  return {
    ...s,
    spaces: [...s.spaces, { id: id(2), name: 'Lab', icon: 'flask', accent: 'teal' }],
    tabs: [
      tab(1, 'Build box', 'today'),
      tab(2, 'Prod', 'pinned'),
      tab(3, 'Settings', 'favorite'),
      tab(4, 'Old notes', 'archived'),
    ],
  };
}

describe('isRunQuery', () => {
  it('recognises ">" and "run " prefixes only', () => {
    expect(isRunQuery('> ls')).toBe(true);
    expect(isRunQuery('RUN ls')).toBe(true);
    expect(isRunQuery('runtime')).toBe(false);
    expect(isRunQuery('mesh')).toBe(false);
  });
});

describe('buildQuickItems (quick-bar window: no workspace)', () => {
  it('offers only available views, filtered by what was typed', () => {
    const all = buildQuickItems('', base).items.map((i) => i.label);
    expect(all).toEqual(['Open Mesh', 'Open Settings']);
    expect(buildQuickItems('me', base).items.map((i) => i.label)).toEqual(['Open Mesh']);
    const miss = buildQuickItems('zzz', base);
    expect(miss.items).toEqual([]);
    expect(miss.notice).toContain('Nothing matches');
  });

  it('never offers a view the daemon or the build lacks', () => {
    const none = { ...base, kinds: resolveKinds([], new Set(['mesh'])) };
    expect(buildQuickItems('mesh', none).items).toEqual([]);
    const hub = { ...base, kinds: resolveKinds(['hub', 'mesh'], new Set(['mesh'])) };
    expect(buildQuickItems('hub', hub).items).toEqual([]);
  });

  it('says it is still checking, not "nothing matches", until the daemon has answered', () => {
    const waiting = {
      ...base,
      kinds: resolveKinds(undefined, new Set(['mesh', 'settings'])),
      kindsReady: false,
    };
    const early = buildQuickItems('mesh', waiting);
    expect(early.items).toEqual([]);
    expect(early.notice).toBe('Still checking what this daemon can open…');
    // What needs no capability (Settings) is already offered while waiting.
    expect(buildQuickItems('', waiting).items.map((i) => i.label)).toEqual(['Open Settings']);
    expect(buildQuickItems('mesh', { ...waiting, kindsReady: true }).notice).toContain(
      'Nothing matches',
    );
    expect(buildQuickItems('mesh', { ...base, kindsReady: true }).items).toHaveLength(1);
  });

  it('turns "> command" into one run action per online node with an allowed folder', () => {
    const ctx = {
      ...base,
      devices: [
        device('desk', true, ['/work']),
        device('off', false, ['/x']),
        device('bare', true, []),
      ],
    };
    const { items } = buildQuickItems('> node --version', ctx);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'run',
      label: 'Run on desk',
      command: 'node',
      args: ['--version'],
      cwd: '/work',
    });
  });

  it('explains why nothing can run instead of showing a dead list', () => {
    expect(buildQuickItems('>', base).notice).toContain('Type a command');
    expect(buildQuickItems('> ls', base).notice).toBe('No node is online to run this on.');
    expect(buildQuickItems('> ls', { ...base, devices: [device('d', true, [])] }).notice).toContain(
      'allowed folder',
    );
    expect(buildQuickItems('> "unterminated', base).notice).toBeTruthy();
  });
});

describe('buildQuickItems (inside the shell)', () => {
  const ctx = (): QuickContext => ({
    ...base,
    workspace: { state: workspace(), spaceId: SPACE },
  });

  it('lists open tabs first, then views, other Spaces and actions; archived tabs stay hidden', () => {
    const labels = buildQuickItems('', ctx()).items.map((i) => i.label);
    expect(labels.slice(0, 3)).toEqual([
      'Switch to Build box',
      'Switch to Prod',
      'Switch to Settings',
    ]);
    expect(labels).toContain('Open Mesh');
    expect(labels).toContain('Go to Space Lab');
    expect(labels).toContain('New Space');
    expect(labels.some((l) => l.includes('Old notes'))).toBe(false);
  });

  it('does not offer to switch to the Space you are already in', () => {
    const labels = buildQuickItems('go to space', ctx()).items.map((i) => i.label);
    expect(labels).toEqual(['Go to Space Lab']);
  });

  it('finds archived tabs only when searching, and offers to restore them', () => {
    const { items } = buildQuickItems('old', ctx());
    expect(items[0]).toMatchObject({ kind: 'restore', label: 'Restore Old notes' });
  });

  it('ranks prefix matches above substring matches', () => {
    const labels = buildQuickItems('pr', ctx()).items.map((i) => i.label);
    expect(labels[0]).toBe('Switch to Prod');
  });

  it('keeps run queries working inside the shell', () => {
    const withNode = { ...ctx(), devices: [device('desk', true, ['/work'])] };
    expect(buildQuickItems('> ls', withNode).items[0]).toMatchObject({ kind: 'run' });
  });
});

describe('buildQuickItems: split view', () => {
  const withSplit = (focusedId?: string, paneIds: string[] = []): QuickContext => ({
    ...base,
    workspace: { state: workspace(), spaceId: SPACE, focusedId, paneIds },
  });
  const labels = (c: QuickContext, q = ''): string[] =>
    buildQuickItems(q, c).items.map((i) => i.label);

  it('offers nothing to split with when no tab is in view', () => {
    expect(labels(withSplit(undefined), 'split')).toEqual([]);
  });

  it('offers every other open tab, but not the one in view or archived ones', () => {
    expect(labels(withSplit(id(101)), 'split with')).toEqual([
      'Split with Prod',
      'Split with Settings',
    ]);
  });

  it('keeps the tab list ahead of split entries', () => {
    const all = labels(withSplit(id(101)));
    expect(all.indexOf('Switch to Settings')).toBeLessThan(all.indexOf('Split with Prod'));
  });

  it('does not offer tabs that are already panes, and offers to close the split', () => {
    const c = withSplit(id(101), [id(101), id(102)]);
    expect(labels(c, 'split')).toEqual(['Split with Settings', 'Close split view']);
  });

  it('stops offering to add panes when the split is full', () => {
    const four = [id(101), id(102), id(103), id(105)];
    const l = labels(withSplit(id(101), four), 'split');
    expect(l).toEqual(['Close split view']);
  });

  it('has no close entry when there is no split', () => {
    expect(labels(withSplit(id(101)), 'close split')).toEqual([]);
  });
});
