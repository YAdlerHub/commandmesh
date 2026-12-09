import { join } from 'node:path';
import { BrowserWindow, screen, type Rectangle } from 'electron';
import type { Logger } from './logger.js';
import {
  loadWindowState,
  rescueBounds,
  resolveWindowState,
  saveWindowState,
  type DisplayArea,
  type WindowState,
} from './window-state.js';

const BACKGROUND = '#0B0F14';
const SURFACE = '#141921';

export const MAIN_DEFAULTS = { width: 1360, height: 860, minWidth: 960, minHeight: 600 };
export const QUICK_SIZE = { width: 680, height: 440 };
export const QUICK_TITLE = 'AetherOS Quick Command';

export interface WindowDeps {
  preload: string;
  rendererDir: string;
  windowStateFile: string;
  iconPath: string | undefined;
  devTools: boolean;
  log: Logger;
}

function secureWebPreferences(deps: WindowDeps): Electron.WebPreferences {
  return {
    preload: deps.preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    spellcheck: false,
    devTools: deps.devTools,
  };
}

function displays(): DisplayArea[] {
  return screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea }));
}

function primary(): DisplayArea {
  const p = screen.getPrimaryDisplay();
  return { id: p.id, workArea: p.workArea };
}

export function createMainWindow(deps: WindowDeps): BrowserWindow {
  const state = resolveWindowState(
    loadWindowState(deps.windowStateFile),
    displays(),
    primary(),
    MAIN_DEFAULTS,
  );
  const win = new BrowserWindow({
    ...state.bounds,
    minWidth: MAIN_DEFAULTS.minWidth,
    minHeight: MAIN_DEFAULTS.minHeight,
    show: false,
    title: 'AetherOS',
    backgroundColor: BACKGROUND,
    autoHideMenuBar: true,
    ...(deps.iconPath ? { icon: deps.iconPath } : {}),
    webPreferences: secureWebPreferences(deps),
  });
  if (state.maximized) win.maximize();
  trackWindowState(win, deps);
  return win;
}

function trackWindowState(win: BrowserWindow, deps: WindowDeps): void {
  let timer: NodeJS.Timeout | undefined;
  let lastNormal: Rectangle = win.getNormalBounds();

  const snapshot = (): WindowState => {
    if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) {
      lastNormal = win.getNormalBounds();
    }
    return { bounds: lastNormal, maximized: win.isMaximized() };
  };
  const persist = (): void => {
    if (win.isDestroyed()) return;
    try {
      saveWindowState(deps.windowStateFile, snapshot());
    } catch (error) {
      deps.log.error('could not save window state', error);
    }
  };
  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(persist, 400);
  };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) {
    win.on(event as 'resize', schedule);
  }
  win.on('close', persist);
  win.on('hide', persist);

  // Monitor unplugged / resolution or scaling changed: pull the window back on-screen.
  const rescue = (): void => {
    if (win.isDestroyed() || win.isMaximized() || win.isFullScreen()) return;
    const next = rescueBounds(win.getBounds(), displays(), primary());
    if (next) {
      deps.log.info(`display change left window off-screen; moving to ${JSON.stringify(next)}`);
      win.setBounds(next);
    }
  };
  screen.on('display-removed', rescue);
  screen.on('display-metrics-changed', rescue);
  win.once('closed', () => {
    screen.off('display-removed', rescue);
    screen.off('display-metrics-changed', rescue);
  });
}

export function createQuickWindow(deps: WindowDeps): BrowserWindow {
  const win = new BrowserWindow({
    width: QUICK_SIZE.width,
    height: QUICK_SIZE.height,
    show: false,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: QUICK_TITLE,
    backgroundColor: SURFACE,
    ...(deps.iconPath ? { icon: deps.iconPath } : {}),
    webPreferences: secureWebPreferences(deps),
  });
  win.setAlwaysOnTop(true, 'pop-up-menu');
  win.on('blur', () => {
    if (!win.webContents.isDevToolsOpened()) win.hide();
  });
  void win.loadFile(join(deps.rendererDir, 'quick.html'));
  return win;
}

/** Shows the quick bar centred horizontally in the upper third of the display under the cursor. */
export function positionQuickWindow(win: BrowserWindow): void {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = display.workArea;
  const x = Math.round(area.x + (area.width - QUICK_SIZE.width) / 2);
  const y = Math.round(area.y + Math.max(0, (area.height - QUICK_SIZE.height) / 4));
  win.setBounds({ x, y, width: QUICK_SIZE.width, height: QUICK_SIZE.height });
}
