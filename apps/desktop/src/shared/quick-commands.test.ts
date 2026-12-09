import { VIEWS } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { buildQuickCommands, filterCommands, scoreCommand } from './quick-commands.js';

const base = {
  views: VIEWS,
  capabilities: ['memory'] as const,
  autoLaunch: false,
  autoLaunchSupported: true,
  closeToTray: true,
};

describe('buildQuickCommands', () => {
  it('enables only views the running core serves and explains the rest', () => {
    const commands = buildQuickCommands(base);
    const memory = commands.find((c) => c.id === 'view:memory');
    const hub = commands.find((c) => c.id === 'view:hub');
    expect(memory).toMatchObject({ enabled: true });
    expect(hub).toMatchObject({
      enabled: false,
      disabledReason: 'Not available in this build yet',
    });
    expect(commands.filter((c) => c.id.startsWith('view:'))).toHaveLength(VIEWS.length);
  });

  it('disables navigation while the core is down', () => {
    const commands = buildQuickCommands({ ...base, capabilities: undefined });
    expect(commands.find((c) => c.id === 'app:overview')).toMatchObject({
      enabled: false,
      disabledReason: 'Core is not running',
    });
    expect(commands.find((c) => c.id === 'app:show')?.enabled).toBe(true);
  });

  it('reflects toggle state and platform support', () => {
    const commands = buildQuickCommands({ ...base, autoLaunch: true, autoLaunchSupported: false });
    expect(commands.find((c) => c.id === 'pref:autoLaunch')).toMatchObject({
      checked: true,
      enabled: false,
      disabledReason: 'Not supported on this platform',
    });
    expect(commands.find((c) => c.id === 'pref:closeToTray')?.checked).toBe(true);
  });
});

describe('filterCommands', () => {
  const commands = buildQuickCommands(base);

  it('returns everything in original order for an empty query', () => {
    expect(filterCommands(commands, '  ').map((c) => c.id)).toEqual(commands.map((c) => c.id));
  });

  it('ranks prefix matches first', () => {
    expect(filterCommands(commands, 'mem')[0]?.id).toBe('view:memory');
    expect(filterCommands(commands, 'quit')[0]?.id).toBe('app:quit');
    expect(filterCommands(commands, 'startup')[0]?.id).toBe('pref:autoLaunch');
  });

  it('drops non-matching commands', () => {
    expect(filterCommands(commands, 'zzzz')).toEqual([]);
  });

  it('supports subsequence matching on titles', () => {
    const quit = commands.find((c) => c.id === 'app:quit');
    expect(quit && scoreCommand(quit, 'qtae')).toBeGreaterThan(0);
  });
});
