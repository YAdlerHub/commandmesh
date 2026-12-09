import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  app,
  globalShortcut,
  ipcMain,
  Menu,
  shell,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from 'electron';
import { APP_VERSION, VIEWS, type Capability } from '@aetheros/shared';
import {
  IPC,
  type DesktopInfo,
  type DesktopPreferences,
  type QuickRunResult,
  type StartupStatus,
} from '../shared/ipc.js';
import { buildQuickCommands, VIEW_COMMAND_PREFIX } from '../shared/quick-commands.js';
import { CoreProcess, CoreStartError } from './core-process.js';
import { installSecurityPolicy, type LivePolicy } from './harden.js';
import { createLogger } from './logger.js';
import { resolvePaths } from './paths.js';
import { choosePort } from './ports.js';
import { isTrustedAppUrl } from './security.js';
import { createSettingsStore } from './settings.js';
import { createTray, type TrayController } from './tray.js';
import {
  createMainWindow,
  createQuickWindow,
  positionQuickWindow,
  type WindowDeps,
} from './windows.js';

const APP_ID = 'dev.aetheros.desktop';

// One AetherOS per user session: a second launch just focuses the running instance.
// `AetherOS.exe --quit` asks a running instance to shut down cleanly (used by scripts and CI).
const QUIT_FLAG = '--quit';
const HIDDEN_FLAG = '--hidden';
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else if (process.argv.includes(QUIT_FLAG)) {
  // Nothing else was running, so there is nothing to stop.
  app.quit();
} else {
  void run();
}

async function run(): Promise<void> {
  app.setAppUserModelId(APP_ID);
  const startHidden = process.argv.includes(HIDDEN_FLAG);

  await app.whenReady();

  const paths = resolvePaths();
  const log = createLogger(paths.logsDir, 'main', !app.isPackaged);
  log.info(
    `AetherOS ${APP_VERSION} starting (electron ${process.versions.electron}, node ${process.versions.node}, ${process.platform}-${process.arch}, packaged=${app.isPackaged}, hidden=${startHidden})`,
  );
  process.on('uncaughtException', (error) => log.error('uncaught exception', error));
  process.on('unhandledRejection', (error) => log.error('unhandled rejection', error));
  for (const dir of [paths.dataDir, paths.workspaceDir]) mkdirSync(dir, { recursive: true });

  const settings = createSettingsStore(paths.settingsFile, (m) => log.warn(m));
  const policy: LivePolicy = { coreOrigin: undefined, rendererDirUrl: paths.rendererDirUrl };
  installSecurityPolicy(policy, log);
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);

  const autoLaunchSupported =
    app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin');
  const loginItem = { path: process.execPath, args: ['--hidden'] };
  const getAutoLaunch = (): boolean =>
    autoLaunchSupported && app.getLoginItemSettings(loginItem).openAtLogin;
  const setAutoLaunch = (enabled: boolean): void => {
    if (!autoLaunchSupported) return;
    app.setLoginItemSettings({ openAtLogin: enabled, ...loginItem });
    log.info(`launch at login ${enabled ? 'enabled' : 'disabled'}`);
  };

  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const iconPath = existsSync(join(paths.assetsDir, iconFile))
    ? join(paths.assetsDir, iconFile)
    : undefined;
  const windowDeps: WindowDeps = {
    preload: paths.preload,
    rendererDir: paths.rendererDir,
    windowStateFile: paths.windowStateFile,
    iconPath,
    devTools: !app.isPackaged || process.env['AETHEROS_DEVTOOLS'] === '1',
    log,
  };

  let quitting = false;
  let coreUrl: string | null = null;
  let capabilities: Capability[] | undefined;
  let status: StartupStatus = {
    phase: 'starting',
    title: 'Starting AetherOS',
    message: 'Starting the local control plane…',
    logsDir: paths.logsDir,
  };
  const core = new CoreProcess(log);
  const statusPage = join(paths.rendererDir, 'status.html');

  // ---- main window -------------------------------------------------------------------------
  let mainWindow: BrowserWindow | undefined;
  const ensureMainWindow = (): BrowserWindow => {
    if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
    const win = createMainWindow(windowDeps);
    mainWindow = win;
    win.on('close', (event) => {
      if (quitting) return;
      if (settings.get().closeToTray && tray) {
        event.preventDefault();
        win.hide();
        if (!settings.get().trayHintShown) {
          tray.hint(
            'AetherOS is still running',
            'Use the tray icon or Ctrl+Shift+Space to reopen it.',
          );
          settings.update({ trayHintShown: true });
        }
        return;
      }
      quitting = true;
      app.quit();
    });
    win.on('page-title-updated', (event) => event.preventDefault());
    // Renderer warnings/errors (CSP violations, failed fetches, React errors) land in main.log.
    win.webContents.on('console-message', (event) => {
      if (event.level === 'warning' || event.level === 'error') {
        log.warn(
          `renderer ${event.level}: ${event.message} (${event.sourceId}:${event.lineNumber})`,
        );
      }
    });
    win.webContents.on('render-process-gone', (_event, details) => {
      log.error(`main renderer gone: ${details.reason} (${details.exitCode})`);
    });
    win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame) return;
      log.warn(`load failed ${code} ${description} for ${url}`);
      if (coreUrl && url.startsWith(coreUrl)) {
        setStatus({
          phase: 'error',
          title: 'Could not open the interface',
          message: 'The control plane is running but its interface failed to load.',
          detail: `${code} ${description}\n${url}`,
          logsDir: paths.logsDir,
        });
      }
    });
    win.once('ready-to-show', () => {
      if (!startHidden || status.phase === 'error') win.show();
    });
    if (coreUrl) void win.loadURL(coreUrl);
    else void win.loadFile(statusPage);
    return win;
  };
  const showMainWindow = (): void => {
    const win = ensureMainWindow();
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };

  // ---- quick command bar -------------------------------------------------------------------
  let quickWindow: BrowserWindow | undefined;
  const ensureQuickWindow = (): BrowserWindow => {
    if (quickWindow && !quickWindow.isDestroyed()) return quickWindow;
    quickWindow = createQuickWindow(windowDeps);
    return quickWindow;
  };
  const toggleQuick = (): void => {
    const win = ensureQuickWindow();
    if (win.isVisible() && win.isFocused()) {
      win.hide();
      return;
    }
    positionQuickWindow(win);
    win.webContents.send(IPC.quickChanged);
    win.show();
    win.focus();
  };
  const notifyQuickChanged = (): void => {
    if (quickWindow && !quickWindow.isDestroyed()) quickWindow.webContents.send(IPC.quickChanged);
  };

  // ---- global shortcut ---------------------------------------------------------------------
  const shortcut = settings.get().quickShortcut;
  let shortcutRegistered = false;
  try {
    shortcutRegistered = globalShortcut.register(shortcut, toggleQuick);
  } catch (error) {
    log.error(`invalid quick shortcut "${shortcut}"`, error);
  }
  if (!shortcutRegistered) {
    log.warn(`global shortcut ${shortcut} is unavailable (in use by another app?)`);
  }
  const shortcutLabel = shortcut.replace(
    'CommandOrControl',
    process.platform === 'darwin' ? 'Cmd' : 'Ctrl',
  );

  // ---- tray --------------------------------------------------------------------------------
  let tray: TrayController | undefined;
  try {
    tray = createTray({
      iconDir: paths.assetsDir,
      shortcutLabel: shortcutRegistered ? shortcutLabel : undefined,
      autoLaunchSupported,
      getState: () => ({
        coreUrl,
        phase: status.phase,
        autoLaunch: getAutoLaunch(),
        closeToTray: settings.get().closeToTray,
      }),
      onOpen: showMainWindow,
      onQuick: toggleQuick,
      onToggleAutoLaunch: (enabled) => {
        setAutoLaunch(enabled);
        notifyQuickChanged();
      },
      onToggleCloseToTray: (enabled) => {
        settings.update({ closeToTray: enabled });
        notifyQuickChanged();
      },
      onOpenLogs: () => void shell.openPath(paths.logsDir),
      onRetry: () => void restartCore(),
      onQuit: () => {
        quitting = true;
        app.quit();
      },
    });
  } catch (error) {
    log.error('tray unavailable; closing the window will quit', error);
  }

  // ---- startup status ----------------------------------------------------------------------
  function setStatus(next: StartupStatus): void {
    status = next;
    tray?.refresh();
    notifyQuickChanged();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(IPC.statusUpdate, status);
      if (status.phase === 'error') {
        const onStatusPage = mainWindow.webContents.getURL().startsWith(paths.rendererDirUrl);
        if (!onStatusPage) void mainWindow.loadFile(statusPage);
        showMainWindow();
      }
    }
  }

  function writeRuntimeFile(running: { url: string; port: number; pid: number | undefined }): void {
    try {
      writeFileSync(
        paths.runtimeFile,
        JSON.stringify(
          {
            url: running.url,
            port: running.port,
            corePid: running.pid ?? null,
            desktopPid: process.pid,
            version: APP_VERSION,
            startedAt: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
    } catch (error) {
      log.error('could not write runtime.json', error);
    }
  }

  async function startCore(): Promise<void> {
    setStatus({
      phase: 'starting',
      title: 'Starting AetherOS',
      message: 'Starting the local control plane…',
      logsDir: paths.logsDir,
    });
    const preferred = settings.get().port;
    try {
      const choice = await choosePort(preferred);
      if (choice.fallback) {
        log.warn(`port ${preferred} is in use; using ${choice.port} instead`);
      }
      const running = await core.start({
        entry: paths.coreEntry,
        port: choice.port,
        webDir: paths.webDir,
        dataDir: paths.dataDir,
        workspaceDir: paths.workspaceDir,
        logsDir: paths.logsDir,
      });
      coreUrl = running.url;
      policy.coreOrigin = running.url;
      capabilities = running.health.capabilities;
      writeRuntimeFile(running);
      setStatus({
        phase: 'ready',
        title: 'AetherOS is running',
        message: choice.fallback
          ? `Port ${preferred} was busy, so the control plane is on port ${choice.port}.`
          : `Control plane running on port ${choice.port}.`,
        logsDir: paths.logsDir,
      });
      const win = ensureMainWindow();
      await win.loadURL(running.url);
    } catch (error) {
      coreUrl = null;
      policy.coreOrigin = undefined;
      capabilities = undefined;
      log.error('core failed to start', error);
      setStatus({
        phase: 'error',
        title: 'AetherOS could not start',
        message: `${
          error instanceof CoreStartError
            ? error.message
            : 'Something went wrong while starting the local control plane.'
        } Try again; if it keeps failing, the technical details and logs show why.`,
        detail: error instanceof CoreStartError ? error.detail : String(error),
        logsDir: paths.logsDir,
      });
    }
  }

  async function restartCore(): Promise<void> {
    core.stop();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await startCore();
  }

  core.onUnexpectedExit((code) => {
    coreUrl = null;
    policy.coreOrigin = undefined;
    capabilities = undefined;
    rmSync(paths.runtimeFile, { force: true });
    setStatus({
      phase: 'error',
      title: 'The control plane stopped',
      message:
        'The AetherOS control plane stopped unexpectedly. Your data is safe; try restarting it.',
      detail: `exit code ${code}\n${core.lastOutput()}`,
      logsDir: paths.logsDir,
    });
  });

  // ---- IPC ---------------------------------------------------------------------------------
  const senderUrl = (event: IpcMainInvokeEvent): string => event.senderFrame?.url ?? '';
  const isMain = (event: IpcMainInvokeEvent): boolean =>
    mainWindow !== undefined &&
    !mainWindow.isDestroyed() &&
    event.sender === mainWindow.webContents &&
    isTrustedAppUrl(senderUrl(event), policy);
  const isQuick = (event: IpcMainInvokeEvent): boolean =>
    quickWindow !== undefined &&
    !quickWindow.isDestroyed() &&
    event.sender === quickWindow.webContents &&
    isTrustedAppUrl(senderUrl(event), policy);
  const isStatusPage = (event: IpcMainInvokeEvent): boolean =>
    isMain(event) && senderUrl(event).startsWith(paths.rendererDirUrl);
  const guard =
    <A extends unknown[], R>(
      allow: (event: IpcMainInvokeEvent) => boolean,
      handler: (...args: A) => R,
    ) =>
    (event: IpcMainInvokeEvent, ...args: A): R => {
      if (!allow(event)) {
        log.warn(`rejected IPC from untrusted sender ${senderUrl(event)}`);
        throw new Error('forbidden');
      }
      return handler(...args);
    };
  const mainOrQuick = (event: IpcMainInvokeEvent): boolean => isMain(event) || isQuick(event);

  const preferences = (): DesktopPreferences => ({
    autoLaunch: getAutoLaunch(),
    closeToTray: settings.get().closeToTray,
  });

  ipcMain.handle(
    IPC.getInfo,
    guard(mainOrQuick, (): DesktopInfo => ({
      version: APP_VERSION,
      platform: process.platform,
      coreUrl,
      quickShortcut: shortcutLabel,
      quickShortcutRegistered: shortcutRegistered,
      autoLaunchSupported,
    })),
  );
  ipcMain.handle(IPC.getSettings, guard(mainOrQuick, preferences));
  ipcMain.handle(
    IPC.setSetting,
    guard(mainOrQuick, (key: unknown, value: unknown): DesktopPreferences => {
      if (typeof value !== 'boolean') throw new Error('value must be boolean');
      if (key === 'autoLaunch') setAutoLaunch(value);
      else if (key === 'closeToTray') settings.update({ closeToTray: value });
      else throw new Error('unknown setting');
      tray?.refresh();
      notifyQuickChanged();
      return preferences();
    }),
  );
  ipcMain.handle(IPC.openQuick, guard(isMain, toggleQuick));
  ipcMain.handle(
    IPC.quickList,
    guard(isQuick, () =>
      buildQuickCommands({
        views: VIEWS,
        capabilities,
        autoLaunch: getAutoLaunch(),
        autoLaunchSupported,
        closeToTray: settings.get().closeToTray,
      }),
    ),
  );
  ipcMain.handle(
    IPC.quickRun,
    guard(isQuick, (id: unknown): QuickRunResult => runQuickCommand(id)),
  );
  ipcMain.handle(
    IPC.quickHide,
    guard(isQuick, () => quickWindow?.hide()),
  );
  ipcMain.handle(
    IPC.statusGet,
    guard(isMain, () => status),
  );
  ipcMain.handle(
    IPC.statusRetry,
    guard(isStatusPage, () => void restartCore()),
  );
  ipcMain.handle(
    IPC.statusOpenLogs,
    guard(isStatusPage, () => void shell.openPath(paths.logsDir)),
  );
  ipcMain.handle(
    IPC.statusQuit,
    guard(isStatusPage, () => {
      quitting = true;
      app.quit();
    }),
  );

  function navigateMain(path: string): void {
    showMainWindow();
    if (coreUrl && mainWindow) void mainWindow.loadURL(new URL(path, coreUrl).href);
  }

  function runQuickCommand(id: unknown): QuickRunResult {
    if (typeof id !== 'string') return { ok: false, message: 'Unknown command', keepOpen: true };
    const commands = buildQuickCommands({
      views: VIEWS,
      capabilities,
      autoLaunch: getAutoLaunch(),
      autoLaunchSupported,
      closeToTray: settings.get().closeToTray,
    });
    const command = commands.find((c) => c.id === id);
    if (!command) return { ok: false, message: 'Unknown command', keepOpen: true };
    if (!command.enabled) {
      return { ok: false, message: command.disabledReason ?? 'Unavailable', keepOpen: true };
    }
    log.info(`quick command: ${id}`);
    if (id.startsWith(VIEW_COMMAND_PREFIX)) {
      const view = VIEWS.find((v) => `${VIEW_COMMAND_PREFIX}${v.id}` === id);
      if (view) navigateMain(view.path);
      return { ok: true, keepOpen: false };
    }
    switch (id) {
      case 'app:show':
        showMainWindow();
        return { ok: true, keepOpen: false };
      case 'app:overview':
        navigateMain('/');
        return { ok: true, keepOpen: false };
      case 'pref:autoLaunch': {
        setAutoLaunch(!getAutoLaunch());
        tray?.refresh();
        const on = getAutoLaunch();
        return { ok: true, message: `Launch at login ${on ? 'on' : 'off'}`, keepOpen: true };
      }
      case 'pref:closeToTray': {
        const next = settings.update({ closeToTray: !settings.get().closeToTray });
        tray?.refresh();
        return {
          ok: true,
          message: `Close to tray ${next.closeToTray ? 'on' : 'off'}`,
          keepOpen: true,
        };
      }
      case 'app:logs':
        void shell.openPath(paths.logsDir);
        return { ok: true, keepOpen: false };
      case 'app:quit':
        quitting = true;
        setImmediate(() => app.quit());
        return { ok: true, keepOpen: false };
      default:
        return { ok: false, message: 'Unknown command', keepOpen: true };
    }
  }

  // ---- lifecycle ---------------------------------------------------------------------------
  app.on('second-instance', (_event, argv) => {
    if (argv.includes(QUIT_FLAG)) {
      log.info('quit requested by a second instance');
      quitting = true;
      app.quit();
      return;
    }
    // A login-item launch while already running should not pop the window up.
    if (argv.includes(HIDDEN_FLAG)) return;
    log.info('second instance launched; focusing existing window');
    showMainWindow();
  });
  app.on('activate', showMainWindow);
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('window-all-closed', () => {
    if (!tray) app.quit();
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    core.stop();
    tray?.destroy();
    rmSync(paths.runtimeFile, { force: true });
    log.info('AetherOS exiting');
  });

  ensureMainWindow();
  await startCore();
}
