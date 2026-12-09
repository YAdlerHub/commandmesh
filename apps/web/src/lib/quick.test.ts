import type { DeviceView } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { buildQuickItems, isRunQuery, meshPathFor } from './quick.ts';
import type { NavEntry } from './nav.ts';

const nav = (over: Partial<NavEntry> & Pick<NavEntry, 'id' | 'label'>): NavEntry => ({
  path: `/${over.id}`,
  summary: `${over.label} summary`,
  available: true,
  ...over,
});

const NAV: NavEntry[] = [
  nav({ id: 'mesh', label: 'Mesh' }),
  nav({ id: 'tasks', label: 'Tasks', available: false, reason: 'Not implemented yet' }),
  nav({ id: 'memory', label: 'Memory', available: false, reason: 'Not implemented yet' }),
];

const device = (over: Partial<DeviceView> & { id: string; name: string }): DeviceView =>
  ({
    kind: 'node',
    online: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastSeenAt: null,
    telemetry: null,
    info: {
      hostname: over.name,
      platform: 'linux',
      arch: 'x64',
      osRelease: '6',
      agentVersion: '0.1.0',
      hardware: { cpuModel: 'cpu', cpuCores: 4, memoryTotalBytes: 1, gpus: [] },
      tools: [],
      ollama: { reachable: false, url: '', models: [] },
      allowedRoots: ['/work'],
    },
    ...over,
  }) as DeviceView;

describe('buildQuickItems: opening views', () => {
  it('lists only views that work, never the ones that are not built', () => {
    const r = buildQuickItems('', { nav: NAV, devices: [] });
    expect(r.items.map((i) => i.label)).toEqual(['Open Mesh']);
    expect(r.notice).toBeNull();
  });

  it('filters by what was typed, case-insensitively', () => {
    expect(buildQuickItems('mE', { nav: NAV, devices: [] }).items).toHaveLength(1);
    const none = buildQuickItems('tasks', { nav: NAV, devices: [] });
    expect(none.items).toEqual([]); // Tasks exists but is not built, so it is not offered
    expect(none.notice).toBe('Nothing matches “tasks”.');
  });

  it('opens the view at its own path', () => {
    const [item] = buildQuickItems('mesh', { nav: NAV, devices: [] }).items;
    expect(item).toMatchObject({ kind: 'open', path: '/mesh' });
  });
});

describe('buildQuickItems: running a command', () => {
  const a = device({ id: 'a', name: 'workstation' });
  const b = device({ id: 'b', name: 'laptop', online: false });
  const c = device({ id: 'c', name: 'bare' });
  c.info!.allowedRoots = [];

  it('recognises both prefixes', () => {
    expect(isRunQuery('> node -v')).toBe(true);
    expect(isRunQuery('  >node')).toBe(true);
    expect(isRunQuery('run node -v')).toBe(true);
    expect(isRunQuery('RUN node')).toBe(true);
    expect(isRunQuery('runtime')).toBe(false);
    expect(isRunQuery('mesh')).toBe(false);
  });

  it('offers the command only on online nodes that have an allowed folder', () => {
    const r = buildQuickItems('> node --version', { nav: NAV, devices: [a, b, c] });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      kind: 'run',
      label: 'Run on workstation',
      command: 'node',
      args: ['--version'],
      cwd: '/work',
    });
  });

  it('splits quoted arguments the same way as the Mesh run panel', () => {
    const r = buildQuickItems(`> node -e "console.log('a b')"`, { nav: NAV, devices: [a] });
    expect(r.items[0]).toMatchObject({ args: ['-e', "console.log('a b')"] });
  });

  it('explains instead of offering something that would fail', () => {
    expect(buildQuickItems('>', { nav: NAV, devices: [a] }).notice).toMatch(/Type a command/);
    expect(buildQuickItems('> node "x', { nav: NAV, devices: [a] }).notice).toMatch(/quote/);
    expect(buildQuickItems('> node', { nav: NAV, devices: [b] }).notice).toBe(
      'No node is online to run this on.',
    );
    expect(buildQuickItems('> node', { nav: NAV, devices: [c] }).notice).toMatch(
      /no online node has an allowed folder/i,
    );
    expect(buildQuickItems('> node', { nav: NAV, devices: [] }).items).toEqual([]);
  });

  it('shows the same command on every eligible node', () => {
    const d = device({ id: 'd', name: 'second' });
    const r = buildQuickItems('run git status', { nav: NAV, devices: [a, d] });
    expect(r.items.map((i) => i.label)).toEqual(['Run on workstation', 'Run on second']);
  });

  it('points the main window at the node page', () => {
    expect(meshPathFor(a)).toBe('/mesh?node=a');
    expect(meshPathFor(device({ id: 'x y', name: 'n' }))).toBe('/mesh?node=x%20y');
  });
});
