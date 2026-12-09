import { describe, expect, it } from 'vitest';
import {
  DesktopSettingsPatchSchema,
  DesktopSettingsSchema,
  DesktopStateSchema,
  QUICK_BAR_ACCELERATOR,
  QUICK_BAR_LABEL,
  isSafeAppPath,
} from './desktop.js';

describe('desktop contracts', () => {
  it('accepts a settings patch for the two toggles and nothing else', () => {
    expect(DesktopSettingsPatchSchema.parse({ autoLaunchAgent: true })).toEqual({
      autoLaunchAgent: true,
    });
    expect(DesktopSettingsPatchSchema.parse({})).toEqual({});
    // Folders can only be added through the native chooser, never smuggled in through a patch.
    expect(DesktopSettingsPatchSchema.safeParse({ allowedRoots: ['/etc'] }).success).toBe(false);
    expect(DesktopSettingsPatchSchema.safeParse({ autoLaunchAgent: 'yes' }).success).toBe(false);
  });

  it('bounds the allowed folder list', () => {
    const base = { autoLaunchAgent: false, launchAtLogin: false };
    expect(DesktopSettingsSchema.safeParse({ ...base, allowedRoots: [''] }).success).toBe(false);
    expect(
      DesktopSettingsSchema.safeParse({
        ...base,
        allowedRoots: Array.from({ length: 33 }, (_, i) => `/p${i}`),
      }).success,
    ).toBe(false);
  });

  it('validates a full state and keeps the shortcut label and accelerator in step', () => {
    const state = {
      appVersion: '0.1.0',
      platform: 'win32',
      settings: { autoLaunchAgent: true, launchAtLogin: false, allowedRoots: ['C:\\work'] },
      agent: { state: 'running', pid: 12, detail: 'online', paired: true, nodeName: 'pc' },
      hotkey: { label: QUICK_BAR_LABEL, registered: true, reason: null },
      loginItemSupported: true,
    };
    expect(DesktopStateSchema.parse(state)).toEqual(state);
    expect(
      DesktopStateSchema.safeParse({ ...state, agent: { ...state.agent, state: 'zombie' } })
        .success,
    ).toBe(false);
    expect(QUICK_BAR_ACCELERATOR.replace('CommandOrControl', 'Ctrl')).toBe(
      QUICK_BAR_LABEL.replace('Space', 'Space'),
    );
  });
});

describe('isSafeAppPath', () => {
  it('allows ordinary in-app paths', () => {
    for (const p of ['/', '/mesh', '/mesh?device=abc-123&job=9', '/tasks/42']) {
      expect(isSafeAppPath(p), p).toBe(true);
    }
  });

  it('rejects anything that could leave the app or smuggle a scheme', () => {
    for (const p of [
      '//evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '/..%2f..',
      '/a/../b',
      'mesh',
      '/x y',
      '/<script>',
      '/' + 'a'.repeat(300),
      '',
      undefined,
      42,
    ]) {
      expect(isSafeAppPath(p), String(p)).toBe(false);
    }
  });
});
