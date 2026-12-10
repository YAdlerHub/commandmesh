import { z } from 'zod';

/** The quick command bar's global shortcut, in Electron accelerator syntax and as shown to people. */
export const QUICK_BAR_ACCELERATOR = 'CommandOrControl+Shift+Space';
export const QUICK_BAR_LABEL = 'Ctrl+Shift+Space';

/** Path of the web UI's quick command bar. The desktop shell loads it in its own small window. */
export const QUICK_BAR_PATH = '/quick';

export const DesktopSettingsSchema = z.object({
  /** Start the local node agent whenever the desktop app starts. */
  autoLaunchAgent: z.boolean(),
  /** Start the desktop app (hidden, in the tray) when this person signs in to the computer. */
  launchAtLogin: z.boolean(),
  /** Folders the local node agent may run jobs in. It refuses everything outside them. */
  allowedRoots: z.array(z.string().min(1).max(4096)).max(32),
});
export type DesktopSettings = z.infer<typeof DesktopSettingsSchema>;

/** What the UI may change directly. Folders go through the native chooser, never typed paths. */
export const DesktopSettingsPatchSchema = z
  .object({ autoLaunchAgent: z.boolean(), launchAtLogin: z.boolean() })
  .partial()
  .strict();
export type DesktopSettingsPatch = z.infer<typeof DesktopSettingsPatchSchema>;

export const LocalAgentStateSchema = z.enum(['stopped', 'starting', 'running', 'failed']);
export type LocalAgentState = z.infer<typeof LocalAgentStateSchema>;

export const LocalAgentStatusSchema = z.object({
  state: LocalAgentStateSchema,
  pid: z.number().int().nullable(),
  /** The newest thing the agent said, or why it stopped. Null when there is nothing to say yet. */
  detail: z.string().nullable(),
  /** Whether this computer holds a pairing with the local control plane. */
  paired: z.boolean(),
  /** The node's name in the Mesh view, once paired. */
  nodeName: z.string().nullable(),
});
export type LocalAgentStatus = z.infer<typeof LocalAgentStatusSchema>;

export const HotkeyStatusSchema = z.object({
  label: z.string(),
  registered: z.boolean(),
  /** Why the shortcut is not active (for example another application already owns it). */
  reason: z.string().nullable(),
});
export type HotkeyStatus = z.infer<typeof HotkeyStatusSchema>;

export const DesktopStateSchema = z.object({
  appVersion: z.string(),
  platform: z.string(),
  settings: DesktopSettingsSchema,
  agent: LocalAgentStatusSchema,
  hotkey: HotkeyStatusSchema,
  /** False where the OS has no per-user login items we can set (Linux). */
  loginItemSupported: z.boolean(),
});
export type DesktopState = z.infer<typeof DesktopStateSchema>;

/**
 * The only surface the desktop shell exposes to the web UI (via the preload script, with context
 * isolation on). Every method is validated again in the main process; the renderer is untrusted.
 */
export interface DesktopBridge {
  getState(): Promise<DesktopState>;
  updateSettings(patch: DesktopSettingsPatch): Promise<DesktopState>;
  /** Opens the native folder chooser. Resolves with the unchanged state if it is cancelled. */
  chooseAllowedRoot(): Promise<DesktopState>;
  removeAllowedRoot(path: string): Promise<DesktopState>;
  startAgent(): Promise<DesktopState>;
  stopAgent(): Promise<DesktopState>;
  /** Pushes state changes (agent start/stop, hotkey registration, setting changes). */
  onState(listener: (state: DesktopState) => void): () => void;
  /** The main window is asked to show another page (for example from the quick bar). */
  onNavigate(listener: (path: string) => void): () => void;
  quick: {
    /** Shows `path` in the main window and hides the quick bar. */
    openInMain(path: string): void;
    hide(): void;
    /** Fires each time the shortcut brings the quick bar up, so it can reset and focus its input. */
    onShown(listener: () => void): () => void;
  };
}

/** Channel names between the preload script and the main process. Defined once, used by both. */
export const DESKTOP_CHANNELS = {
  getState: 'aeos:get-state',
  updateSettings: 'aeos:update-settings',
  chooseRoot: 'aeos:choose-root',
  removeRoot: 'aeos:remove-root',
  startAgent: 'aeos:start-agent',
  stopAgent: 'aeos:stop-agent',
  quickOpen: 'aeos:quick-open',
  quickHide: 'aeos:quick-hide',
  state: 'aeos:state',
  navigate: 'aeos:navigate',
  quickShown: 'aeos:quick-shown',
} as const;

/** A path the shell may open in the main window: same-origin, absolute, no scheme or host. */
export function isSafeAppPath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length <= 200 &&
    /^\/(?!\/)[A-Za-z0-9/_\-.?=&%]*$/.test(path) &&
    !path.includes('..')
  );
}
