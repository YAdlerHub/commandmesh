/**
 * IPC contract between the Electron main process and the desktop shell's own renderer pages
 * (quick command bar, startup status page) plus the narrow bridge exposed to the core web UI.
 * Desktop-shell only: nothing here crosses the network, so it does not belong in @aetheros/shared.
 */

export const IPC = {
  getInfo: 'desktop:get-info',
  getSettings: 'desktop:get-settings',
  setSetting: 'desktop:set-setting',
  openQuick: 'desktop:open-quick',
  quickList: 'quick:list',
  quickRun: 'quick:run',
  quickHide: 'quick:hide',
  quickChanged: 'quick:changed',
  statusGet: 'status:get',
  statusUpdate: 'status:update',
  statusRetry: 'status:retry',
  statusOpenLogs: 'status:open-logs',
  statusQuit: 'status:quit',
} as const;

export interface DesktopInfo {
  version: string;
  platform: string;
  coreUrl: string | null;
  quickShortcut: string;
  /** False when another app already owns the global shortcut. */
  quickShortcutRegistered: boolean;
  autoLaunchSupported: boolean;
}

export interface DesktopPreferences {
  autoLaunch: boolean;
  closeToTray: boolean;
}

export type DesktopPreferenceKey = keyof DesktopPreferences;

export type StartupPhase = 'starting' | 'ready' | 'error';

export interface StartupStatus {
  phase: StartupPhase;
  title: string;
  message: string;
  /** Technical detail (exit code, last log lines) shown collapsed under the friendly message. */
  detail?: string;
  logsDir: string;
}

export type QuickCommandGroup = 'Navigate' | 'Desktop';

export interface QuickCommand {
  id: string;
  title: string;
  subtitle?: string;
  group: QuickCommandGroup;
  enabled: boolean;
  /** Why the command is disabled, shown instead of pretending it works. */
  disabledReason?: string;
  /** Present for toggles: current state. */
  checked?: boolean;
  keywords?: readonly string[];
}

export interface QuickRunResult {
  ok: boolean;
  message?: string;
  /** Whether the bar should stay open (toggles) or hide (navigation). */
  keepOpen: boolean;
}

/** API exposed as `window.aetherDesktop` by the preload script. */
export interface DesktopBridge {
  readonly isDesktop: true;
  getInfo(): Promise<DesktopInfo>;
  getPreferences(): Promise<DesktopPreferences>;
  setPreference(key: DesktopPreferenceKey, value: boolean): Promise<DesktopPreferences>;
  openQuickCommand(): Promise<void>;
  quick: {
    list(): Promise<QuickCommand[]>;
    run(id: string): Promise<QuickRunResult>;
    hide(): Promise<void>;
    onChanged(listener: () => void): () => void;
  };
  status: {
    get(): Promise<StartupStatus>;
    retry(): Promise<void>;
    openLogs(): Promise<void>;
    quit(): Promise<void>;
    onUpdate(listener: (status: StartupStatus) => void): () => void;
  };
}
