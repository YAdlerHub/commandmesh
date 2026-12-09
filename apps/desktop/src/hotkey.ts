import { QUICK_BAR_ACCELERATOR, QUICK_BAR_LABEL, type HotkeyStatus } from '@aetheros/shared';

/** The slice of Electron's `globalShortcut` we use, so the logic is testable without Electron. */
export interface ShortcutApi {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
}

/**
 * Registers the global quick-bar shortcut and reports honestly whether it is active. Registration
 * fails when another application already owns the combination (or the OS refuses it); in that case
 * the UI says so instead of pretending the shortcut works.
 */
export function registerQuickBarHotkey(api: ShortcutApi, onPress: () => void): HotkeyStatus {
  try {
    if (api.register(QUICK_BAR_ACCELERATOR, onPress)) {
      return { label: QUICK_BAR_LABEL, registered: true, reason: null };
    }
    return {
      label: QUICK_BAR_LABEL,
      registered: false,
      reason: `Another application already uses ${QUICK_BAR_LABEL}, or the system did not allow it.`,
    };
  } catch (error) {
    return {
      label: QUICK_BAR_LABEL,
      registered: false,
      reason: error instanceof Error ? error.message : 'The shortcut could not be registered.',
    };
  }
}

export function unregisterQuickBarHotkey(api: ShortcutApi): void {
  try {
    api.unregister(QUICK_BAR_ACCELERATOR);
  } catch {
    /* already gone */
  }
}
