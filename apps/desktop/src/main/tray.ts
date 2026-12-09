import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron';
import type { StartupPhase } from '../shared/ipc.js';

export interface TrayState {
  coreUrl: string | null;
  phase: StartupPhase;
  autoLaunch: boolean;
  closeToTray: boolean;
}

export interface TrayOptions {
  iconDir: string;
  /** Undefined when the global shortcut could not be registered. */
  shortcutLabel: string | undefined;
  autoLaunchSupported: boolean;
  getState: () => TrayState;
  onOpen: () => void;
  onQuick: () => void;
  onToggleAutoLaunch: (enabled: boolean) => void;
  onToggleCloseToTray: (enabled: boolean) => void;
  onOpenLogs: () => void;
  onRetry: () => void;
  onQuit: () => void;
}

export interface TrayController {
  refresh(): void;
  hint(title: string, content: string): void;
  destroy(): void;
}

function statusLine(state: TrayState): string {
  if (state.phase === 'ready' && state.coreUrl)
    return `Running on ${state.coreUrl.replace('http://', '')}`;
  if (state.phase === 'starting') return 'Starting…';
  return 'Control plane stopped';
}

export function createTray(options: TrayOptions): TrayController {
  const iconFile = process.platform === 'win32' ? 'tray.ico' : 'tray.png';
  const iconPath = join(options.iconDir, iconFile);
  const image = existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath)
    : nativeImage.createEmpty();
  const tray = new Tray(image);

  const refresh = (): void => {
    const state = options.getState();
    tray.setToolTip(`AetherOS: ${statusLine(state)}`);
    const template: MenuItemConstructorOptions[] = [
      { label: 'Open AetherOS', click: options.onOpen },
      {
        label: 'Quick command',
        ...(options.shortcutLabel ? { accelerator: options.shortcutLabel } : {}),
        click: options.onQuick,
      },
      { type: 'separator' },
      // Informational row (no action), so it is rendered disabled rather than as a dead button.
      { label: statusLine(state), enabled: false },
      ...(state.phase === 'error'
        ? [{ label: 'Restart control plane', click: options.onRetry } as const]
        : []),
      { type: 'separator' },
      {
        label: options.autoLaunchSupported
          ? 'Launch at login'
          : 'Launch at login (installed app only)',
        type: 'checkbox',
        checked: state.autoLaunch,
        enabled: options.autoLaunchSupported,
        click: (item) => {
          options.onToggleAutoLaunch(item.checked);
          refresh();
        },
      },
      {
        label: 'Close to tray',
        type: 'checkbox',
        checked: state.closeToTray,
        click: (item) => {
          options.onToggleCloseToTray(item.checked);
          refresh();
        },
      },
      { label: 'Open logs folder', click: options.onOpenLogs },
      { type: 'separator' },
      { label: 'Quit AetherOS', click: options.onQuit },
    ];
    tray.setContextMenu(Menu.buildFromTemplate(template));
  };

  tray.on('click', options.onOpen);
  tray.on('double-click', options.onOpen);
  refresh();

  return {
    refresh,
    hint(title, content) {
      if (process.platform === 'win32') {
        tray.displayBalloon({ title, content, iconType: 'info', noSound: true });
      }
    },
    destroy() {
      if (!tray.isDestroyed()) tray.destroy();
    },
  };
}
