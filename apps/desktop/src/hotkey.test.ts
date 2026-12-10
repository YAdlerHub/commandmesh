import { describe, expect, it, vi } from 'vitest';
import { QUICK_BAR_ACCELERATOR, QUICK_BAR_LABEL } from '@aetheros/shared';
import { registerQuickBarHotkey, unregisterQuickBarHotkey } from './hotkey.js';

describe('quick bar hotkey', () => {
  it('registers Ctrl+Shift+Space and reports it as active', () => {
    const register = vi.fn(() => true);
    const press = vi.fn();
    const status = registerQuickBarHotkey({ register, unregister: vi.fn() }, press);
    expect(register).toHaveBeenCalledWith(QUICK_BAR_ACCELERATOR, press);
    expect(status).toEqual({ label: QUICK_BAR_LABEL, registered: true, reason: null });
  });

  it('says so when another application already owns the combination', () => {
    const status = registerQuickBarHotkey({ register: () => false, unregister: vi.fn() }, vi.fn());
    expect(status.registered).toBe(false);
    expect(status.reason).toMatch(/already uses Ctrl\+Shift\+Space/);
  });

  it('reports a thrown registration error instead of crashing the app', () => {
    const status = registerQuickBarHotkey(
      {
        register: () => {
          throw new Error('accelerator not supported');
        },
        unregister: vi.fn(),
      },
      vi.fn(),
    );
    expect(status).toMatchObject({ registered: false, reason: 'accelerator not supported' });
  });

  it('unregisters, tolerating an API that throws', () => {
    const unregister = vi.fn();
    unregisterQuickBarHotkey({ register: () => true, unregister });
    expect(unregister).toHaveBeenCalledWith(QUICK_BAR_ACCELERATOR);
    expect(() =>
      unregisterQuickBarHotkey({
        register: () => true,
        unregister: () => {
          throw new Error('x');
        },
      }),
    ).not.toThrow();
  });
});
