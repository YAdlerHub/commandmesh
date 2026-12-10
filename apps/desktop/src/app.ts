import { hostname } from 'node:os';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
  type IpcMainInvokeEvent,
} from 'electron';
import {
  DESKTOP_CHANNELS as CH,
  QUICK_BAR_LABEL,
  QUICK_BAR_PATH,
  type DesktopState,
  type HotkeyStatus,
} from '@aetheros/shared';
import { AgentController } from './agent.js';
import { DaemonController, pickPort, type DaemonInfo } from './daemon.js';
import { registerQuickBarHotkey, unregisterQuickBarHotkey } from './hotkey.js';
import { keepsRunningWhenMainWindowCloses } from './lifecycle.js';
import { isTrustedSender, parseAppPath, parseListedRoot, parseSettingsPatch } from './ipcGuard.js';
import { QUICK_BAR_SIZE, quickBarBounds } from './quickBarPlacement.js';
import { SettingsStore } from './settings.js';
import { buildTrayTemplate } from './trayMenu.js';
import { MIN_SIZE, WindowStateStore, resolveWindow, type Display } from './windowState.js';
import { APP_NAME } from '@aetheros/shared';

export interface DesktopOptions {
  /** Folder holding main.js, daemon.mjs, agent.mjs, web/ and icons/. */
  appDir: string;
  /** Start in the tray without opening a window (used for "start when I sign in"). */
  hidden: boolean;
  preferredPort: number;
}

const toDisplay = (d: Electron.Display): Display => ({
  id: d.id,
  workArea: { ...d.workArea },
});

/** Everything the desktop shell does, wired to Electron. The decisions live in the pure modules. */
export class DesktopApp {
  private readonly settings: SettingsStore;
  private readonly windowState: WindowStateStore;
  private daemon!: DaemonController;
  private info!: DaemonInfo;
  private agent!: AgentController;
  private hotkey: HotkeyStatus = {
    label: QUICK_BAR_LABEL,
    registered: false,
    reason: 'Not registered yet.',
  };
  private main: BrowserWindow | undefined;
  private quick: BrowserWindow | undefined;
  private tray: Tray | undefined;
  private saveTimer: NodeJS.Timeout | undefined;
  private quitting = false;
  private shutdownPromise: Promise<void> | undefined;

  constructor(private readonly options: DesktopOptions) {
    const userData = app.getPath('userData');
    this.settings = new SettingsStore(join(userData, 'settings.json'));
    this.windowState = new WindowStateStore(join(userData, 'window-state.json'));
  }

  get url(): string {
    return this.info.url;
  }

  /** The main window, for smoke tests. */
  get mainWindow(): BrowserWindow | undefined {
    return this.main;
  }

  /* ───────────────────────────────── startup ───────────────────────────────── */

  async start(): Promise<void> {
    const userData = app.getPath('userData');
    const port = await pickPort(this.options.preferredPort);
    this.daemon = new DaemonController({
      execPath: process.execPath,
      script: join(this.options.appDir, 'daemon.mjs'),
      webDir: join(this.options.appDir, 'web'),
      dataDir: join(userData, 'daemon-data'),
      port,
    });
    this.info = await this.daemon.start();

    // Sign this app's own session in once, so every window (including the hidden quick bar)
    // already holds the owner cookie. The token never reaches the page's JavaScript.
    await session.defaultSession.fetch(
      `${this.info.url}/?token=${encodeURIComponent(this.info.token)}`,
    );
    this.hardenSession();

    this.agent = new AgentController({
      execPath: process.execPath,
      script: join(this.options.appDir, 'agent.mjs'),
      agentHome: join(userData, 'agent'),
      daemon: () => this.info,
      roots: () => this.settings.get().allowedRoots,
      nodeName: () => hostname() || 'this-computer',
      onStatus: () => this.broadcast(),
    });

    this.reconcileLoginItem();
    this.registerIpc();
    this.createTray();
    this.hotkey = registerQuickBarHotkey(globalShortcut, () => this.toggleQuickBar());
    this.quick = this.createQuick();
    if (!this.options.hidden) this.createMain();
    this.broadcast();

    if (this.settings.get().autoLaunchAgent) void this.agent.start();
  }

  state(): DesktopState {
    return {
      appVersion: app.getVersion(),
      platform: process.platform,
      settings: this.settings.get(),
      agent: this.agent.status(),
      hotkey: this.hotkey,
      loginItemSupported: this.loginItemSupported(),
    };
  }

  private broadcast(): void {
    const state = this.state();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CH.state, state);
    }
    this.refreshTray(state);
  }

  /* ───────────────────────────────── windows ───────────────────────────────── */

  private webPreferences(): Electron.WebPreferences {
    return {
      preload: join(this.options.appDir, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    };
  }

  /** The window may only ever show the daemon's own pages; links elsewhere open in the browser. */
  private lockDown(win: BrowserWindow): void {
    const origin = new URL(this.info.url).origin;
    win.webContents.on('will-navigate', (event, target) => {
      if (new URL(target).origin !== origin) {
        event.preventDefault();
        this.openExternal(target);
      }
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      this.openExternal(url);
      return { action: 'deny' };
    });
  }

  private openExternal(target: string): void {
    try {
      const url = new URL(target);
      if (url.protocol === 'https:' || url.protocol === 'http:') void shell.openExternal(url.href);
    } catch {
      /* not a URL: ignore */
    }
  }

  private hardenSession(): void {
    const ses = session.defaultSession;
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
  }

  createMain(path = '/'): BrowserWindow {
    const displays = screen.getAllDisplays().map(toDisplay);
    const resolved = resolveWindow(
      this.windowState.load(),
      displays,
      toDisplay(screen.getPrimaryDisplay()),
    );
    const win = new BrowserWindow({
      ...resolved.bounds,
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      show: false,
      title: APP_NAME,
      backgroundColor: '#0B0F14',
      autoHideMenuBar: true,
      webPreferences: this.webPreferences(),
    });
    if (resolved.maximized) win.maximize();
    if (resolved.fullscreen) win.setFullScreen(true);
    this.lockDown(win);

    const scheduleSave = (): void => {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.saveWindowState(win), 300);
    };
    win.on('resize', scheduleSave);
    win.on('move', scheduleSave);
    win.on('maximize', scheduleSave);
    win.on('unmaximize', scheduleSave);
    win.on('close', (event) => {
      this.saveWindowState(win);
      if (this.quitting) return;
      if (keepsRunningWhenMainWindowCloses(process.platform, this.tray !== undefined)) {
        event.preventDefault();
        win.hide();
      } else {
        // The hidden quick-bar window means Electron never reports "all windows closed", so
        // quitting has to be explicit or the daemon and agent would keep running unseen.
        app.quit();
      }
    });
    win.on('closed', () => {
      if (this.main === win) this.main = undefined;
    });
    win.once('ready-to-show', () => win.show());
    void win.loadURL(`${this.info.url}${path}`);
    this.main = win;
    return win;
  }

  private saveWindowState(win: BrowserWindow): void {
    if (win.isDestroyed()) return;
    const b = win.getNormalBounds();
    this.windowState.save({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen(),
    });
  }

  openMain(path?: string): void {
    const win = this.main;
    if (!win || win.isDestroyed()) {
      this.createMain(path ?? '/');
    } else {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (path) win.webContents.send(CH.navigate, path);
    }
  }

  private createQuick(): BrowserWindow {
    const win = new BrowserWindow({
      width: QUICK_BAR_SIZE.width,
      height: QUICK_BAR_SIZE.height,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      title: `${APP_NAME} quick command`,
      backgroundColor: '#141921',
      webPreferences: this.webPreferences(),
    });
    this.lockDown(win);
    win.on('blur', () => this.hideQuickBar());
    win.on('close', (event) => {
      if (!this.quitting) {
        event.preventDefault();
        win.hide();
      }
    });
    void win.loadURL(`${this.info.url}${QUICK_BAR_PATH}`);
    return win;
  }

  toggleQuickBar(): void {
    if (this.quick?.isVisible()) this.hideQuickBar();
    else this.showQuickBar();
  }

  showQuickBar(): void {
    const win =
      this.quick && !this.quick.isDestroyed() ? this.quick : (this.quick = this.createQuick());
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    win.setBounds(quickBarBounds(display.workArea));
    win.show();
    win.focus();
    win.webContents.send(CH.quickShown);
  }

  hideQuickBar(): void {
    if (this.quick && !this.quick.isDestroyed() && this.quick.isVisible()) this.quick.hide();
  }

  /* ─────────────────────────────────── tray ─────────────────────────────────── */

  private createTray(): void {
    try {
      const icon = nativeImage.createFromPath(join(this.options.appDir, 'icons', 'tray.png'));
      this.tray = new Tray(icon);
      this.tray.setToolTip(APP_NAME);
      this.tray.on('click', () => this.openMain());
    } catch {
      this.tray = undefined; // no tray on this desktop: the window then closes normally
    }
  }

  private refreshTray(state: DesktopState): void {
    if (!this.tray || this.tray.isDestroyed()) return;
    this.tray.setContextMenu(
      Menu.buildFromTemplate(
        buildTrayTemplate(state, {
          openMain: () => this.openMain(),
          openQuickBar: () => this.showQuickBar(),
          toggleAgent: () => {
            const running = ['running', 'starting'].includes(this.agent.status().state);
            void (running ? this.agent.stop() : this.agent.start());
          },
          setAutoLaunchAgent: (enabled) => this.updateSettings({ autoLaunchAgent: enabled }),
          setLaunchAtLogin: (enabled) => this.updateSettings({ launchAtLogin: enabled }),
          quit: () => app.quit(),
        }),
      ),
    );
  }

  /* ───────────────────────────────── settings ───────────────────────────────── */

  private loginItemSupported(): boolean {
    // Registering the development Electron binary as a login item would be wrong, so only a
    // packaged app on Windows or macOS offers it.
    return process.platform !== 'linux' && app.isPackaged;
  }

  /** Reflects what the OS says (the person may have disabled the entry in system settings). */
  private reconcileLoginItem(): void {
    if (!this.loginItemSupported()) return;
    const actual = app.getLoginItemSettings().openAtLogin;
    if (actual !== this.settings.get().launchAtLogin)
      this.settings.update({ launchAtLogin: actual });
  }

  private updateSettings(patch: { autoLaunchAgent?: boolean; launchAtLogin?: boolean }): void {
    const next = this.settings.update(patch);
    if (patch.launchAtLogin !== undefined && this.loginItemSupported()) {
      app.setLoginItemSettings({
        openAtLogin: next.launchAtLogin,
        args: ['--hidden'],
      });
    }
    this.broadcast();
  }

  /* ────────────────────────────────────── IPC ────────────────────────────────── */

  private registerIpc(): void {
    const origin = new URL(this.info.url).origin;
    const handle = (
      channel: string,
      fn: (arg: unknown, event: IpcMainInvokeEvent) => unknown,
    ): void => {
      ipcMain.handle(channel, (event, arg: unknown) => {
        if (!isTrustedSender(event.senderFrame?.url, origin)) {
          throw new Error('Refused: this page is not part of the app.');
        }
        return fn(arg, event);
      });
    };

    handle(CH.getState, () => this.state());
    handle(CH.updateSettings, (arg) => {
      this.updateSettings(parseSettingsPatch(arg));
      return this.state();
    });
    handle(CH.chooseRoot, async (_arg, event) => {
      const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
      const options: Electron.OpenDialogOptions = {
        title: 'Choose a folder the local node agent may run jobs in',
        properties: ['openDirectory'],
      };
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options);
      const picked = result.filePaths[0];
      if (!result.canceled && picked) {
        const real = realpathSync.native(picked);
        if (this.settings.addRoot(real)) await this.agent.syncRoots();
      }
      this.broadcast();
      return this.state();
    });
    handle(CH.removeRoot, async (arg) => {
      const root = parseListedRoot(arg, this.settings.get().allowedRoots);
      this.settings.removeRoot(root);
      await this.agent.syncRoots();
      this.broadcast();
      return this.state();
    });
    handle(CH.startAgent, async () => {
      await this.agent.start();
      return this.state();
    });
    handle(CH.stopAgent, async () => {
      await this.agent.stop();
      return this.state();
    });
    handle(CH.quickOpen, (arg) => {
      this.hideQuickBar();
      this.openMain(parseAppPath(arg));
    });
    handle(CH.quickHide, () => this.hideQuickBar());
  }

  /* ───────────────────────────────── shutdown ────────────────────────────────── */

  markQuitting(): void {
    this.quitting = true;
  }

  /** Stops everything this app started: the agent first (it cancels running jobs), then the daemon. */
  /** Safe to call any number of times: every caller waits for the same, single shutdown. */
  shutdown(): Promise<void> {
    this.shutdownPromise ??= this.runShutdown();
    return this.shutdownPromise;
  }

  private async runShutdown(): Promise<void> {
    this.quitting = true;
    unregisterQuickBarHotkey(globalShortcut);
    clearTimeout(this.saveTimer);
    if (this.main && !this.main.isDestroyed()) this.saveWindowState(this.main);
    // Close every window first. The person asked to quit, and with the daemon stopping underneath
    // them the pages would only sit there retrying a connection that is gone.
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.destroy();
    }
    const within = (p: Promise<void>, ms: number): Promise<void> =>
      Promise.race([p, new Promise<void>((r) => setTimeout(r, ms))]);
    await within(this.agent?.shutdown() ?? Promise.resolve(), 8000);
    await within(this.daemon?.stop() ?? Promise.resolve(), 8000);
    this.tray?.destroy();
  }
}
