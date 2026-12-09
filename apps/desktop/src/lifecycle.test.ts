import { describe, expect, it } from 'vitest';
import { keepsRunningWhenMainWindowCloses } from './lifecycle.js';

describe('keepsRunningWhenMainWindowCloses', () => {
  it('hides to the tray on Windows and macOS when a tray exists', () => {
    expect(keepsRunningWhenMainWindowCloses('win32', true)).toBe(true);
    expect(keepsRunningWhenMainWindowCloses('darwin', true)).toBe(true);
  });

  it('quits when there is no tray to come back from', () => {
    expect(keepsRunningWhenMainWindowCloses('win32', false)).toBe(false);
    expect(keepsRunningWhenMainWindowCloses('darwin', false)).toBe(false);
  });

  it('quits on Linux and other platforms, where a tray cannot be relied on', () => {
    expect(keepsRunningWhenMainWindowCloses('linux', true)).toBe(false);
    expect(keepsRunningWhenMainWindowCloses('freebsd', true)).toBe(false);
  });
});
