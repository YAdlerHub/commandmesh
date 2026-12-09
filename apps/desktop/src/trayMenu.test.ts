import { describe, expect, it, vi } from 'vitest';
import type { DesktopState } from '@aetheros/shared';
import { buildTrayTemplate, type TrayActions } from './trayMenu.js';

const state = (over: Partial<DesktopState> = {}): DesktopState => ({
  appVersion: '0.1.0',
  platform: 'win32',
  settings: { autoLaunchAgent: false, launchAtLogin: false, allowedRoots: [] },
  agent: { state: 'stopped', pid: null, detail: null, paired: false, nodeName: null },
  hotkey: { label: 'Ctrl+Shift+Space', registered: true, reason: null },
  loginItemSupported: true,
  ...over,
});

const actions = (): TrayActions => ({
  openMain: vi.fn(),
  openQuickBar: vi.fn(),
  toggleAgent: vi.fn(),
  setAutoLaunchAgent: vi.fn(),
  setLaunchAtLogin: vi.fn(),
  quit: vi.fn(),
});

const labels = (s: DesktopState) => buildTrayTemplate(s, actions()).map((i) => i.label ?? '---');

describe('tray menu', () => {
  it('offers the core actions with the shortcut shown', () => {
    expect(labels(state())).toEqual([
      'Open AetherOS',
      'Quick command bar (Ctrl+Shift+Space)',
      '---',
      'Local node agent: stopped',
      'Start local node agent',
      'Start the agent with AetherOS',
      'Start AetherOS when I sign in',
      '---',
      'Quit AetherOS',
    ]);
  });

  it('turns the start item into stop while the agent runs, and locks it while starting', () => {
    const running = buildTrayTemplate(
      state({
        agent: { state: 'running', pid: 5, detail: 'online', paired: true, nodeName: 'pc' },
      }),
      actions(),
    );
    expect(running[4]).toMatchObject({ label: 'Stop local node agent', enabled: true });
    const starting = buildTrayTemplate(
      state({ agent: { state: 'starting', pid: 5, detail: null, paired: true, nodeName: 'pc' } }),
      actions(),
    );
    expect(starting[3]?.label).toBe('Local node agent: starting…');
    expect(starting[4]).toMatchObject({ label: 'Stop local node agent', enabled: false });
  });

  it('shows a failed agent honestly and lets the person start it again', () => {
    const items = buildTrayTemplate(
      state({
        agent: { state: 'failed', pid: null, detail: 'rejected', paired: true, nodeName: 'pc' },
      }),
      actions(),
    );
    expect(items[3]?.label).toBe('Local node agent: failed');
    expect(items[4]).toMatchObject({ label: 'Start local node agent', enabled: true });
  });

  it('does not claim the shortcut works when it could not be registered', () => {
    const items = labels(
      state({ hotkey: { label: 'Ctrl+Shift+Space', registered: false, reason: 'in use' } }),
    );
    expect(items[1]).toBe('Quick command bar (Ctrl+Shift+Space unavailable)');
  });

  it('reflects the settings as checkboxes and disables login items where unsupported', () => {
    const items = buildTrayTemplate(
      state({
        platform: 'linux',
        loginItemSupported: false,
        settings: { autoLaunchAgent: true, launchAtLogin: false, allowedRoots: [] },
      }),
      actions(),
    );
    expect(items[5]).toMatchObject({ type: 'checkbox', checked: true });
    expect(items[6]).toMatchObject({ type: 'checkbox', checked: false, enabled: false });
  });

  it('wires every item to the right action', () => {
    const a = actions();
    const items = buildTrayTemplate(state(), a);
    const click = (i: number, checked = false): void =>
      (items[i]?.click as (item: { checked: boolean }) => void)({ checked });
    click(0);
    click(1);
    click(4);
    click(5, true);
    click(6, true);
    click(8);
    expect(a.openMain).toHaveBeenCalled();
    expect(a.openQuickBar).toHaveBeenCalled();
    expect(a.toggleAgent).toHaveBeenCalled();
    expect(a.setAutoLaunchAgent).toHaveBeenCalledWith(true);
    expect(a.setLaunchAtLogin).toHaveBeenCalledWith(true);
    expect(a.quit).toHaveBeenCalled();
  });
});
