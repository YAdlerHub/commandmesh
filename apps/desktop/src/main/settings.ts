import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Desktop-shell preferences persisted in `%APPDATA%/AetherOS/settings.json`.
 *
 * "Launch at login" is intentionally NOT stored here: the OS login-item registry is the single
 * source of truth, so a user disabling it in Task Manager is reflected immediately.
 */
export interface DesktopSettings {
  /** Closing the main window hides it to the tray instead of quitting. */
  closeToTray: boolean;
  /** Preferred loopback port for the bundled core. Falls back to a free port when taken. */
  port: number;
  /** Accelerator that toggles the quick command bar. */
  quickShortcut: string;
  /** Whether the one-time "still running in the tray" hint has been shown. */
  trayHintShown: boolean;
}

export const DEFAULT_PORT = 4317;
export const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+Space';

export const DEFAULT_SETTINGS: Readonly<DesktopSettings> = Object.freeze({
  closeToTray: true,
  port: DEFAULT_PORT,
  quickShortcut: DEFAULT_SHORTCUT,
  trayHintShown: false,
});

export function isValidPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65535;
}

/** Accepts any partial/garbled JSON and returns a complete, valid settings object. */
export function normalizeSettings(raw: unknown): DesktopSettings {
  const input = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const shortcut = input['quickShortcut'];
  return {
    closeToTray:
      typeof input['closeToTray'] === 'boolean'
        ? input['closeToTray']
        : DEFAULT_SETTINGS.closeToTray,
    port: isValidPort(input['port']) ? input['port'] : DEFAULT_SETTINGS.port,
    quickShortcut:
      typeof shortcut === 'string' && shortcut.trim().length > 0 && shortcut.length <= 64
        ? shortcut
        : DEFAULT_SETTINGS.quickShortcut,
    trayHintShown: input['trayHintShown'] === true,
  };
}

export interface SettingsStore {
  get(): DesktopSettings;
  update(patch: Partial<DesktopSettings>): DesktopSettings;
}

export function createSettingsStore(
  file: string,
  onWarning: (message: string) => void = () => undefined,
): SettingsStore {
  let current: DesktopSettings;
  if (existsSync(file)) {
    try {
      current = normalizeSettings(JSON.parse(readFileSync(file, 'utf8')));
    } catch (error) {
      // Keep the unreadable file for diagnosis instead of silently overwriting it.
      const backup = `${file}.corrupt-${Date.now()}`;
      try {
        renameSync(file, backup);
      } catch {
        /* best effort */
      }
      onWarning(
        `settings.json was unreadable (${String(error)}); moved to ${backup}, using defaults`,
      );
      current = { ...DEFAULT_SETTINGS };
    }
  } else {
    current = { ...DEFAULT_SETTINGS };
  }

  function persist(): void {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(current, null, 2));
    renameSync(tmp, file);
  }

  return {
    get: () => ({ ...current }),
    update(patch) {
      current = normalizeSettings({ ...current, ...patch });
      persist();
      return { ...current };
    },
  };
}
