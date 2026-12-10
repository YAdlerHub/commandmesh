import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, Menu } from 'electron';
import { DesktopApp } from './app.js';
import { runSmokeTest } from './smoke.js';
import { APP_NAME } from '@aetheros/shared';

const argv = new Set(process.argv.slice(1));
const smoke = argv.has('--smoke-test');
const appDir = dirname(fileURLToPath(import.meta.url));

// Tests and the Windows release workflow run against a private data folder.
const userDataOverride =
  process.env['AETHEROS_DESKTOP_USER_DATA'] ??
  (smoke ? mkdtempSync(join(tmpdir(), 'aetheros-smoke-')) : undefined);
if (userDataOverride) app.setPath('userData', userDataOverride);

app.setAppUserModelId('com.aetheros.desktop');
if (process.platform !== 'darwin') Menu.setApplicationMenu(null);

const desktop = new DesktopApp({
  appDir,
  // Windows passes --hidden (set by the login item); macOS reports it instead.
  hidden: argv.has('--hidden') || app.getLoginItemSettings().wasOpenedAtLogin,
  preferredPort: Number(process.env['AETHEROS_DESKTOP_PORT'] ?? 4317),
});

// The smoke test must not collide with a real running instance, so it skips the lock.
if (!smoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => desktop.openMain());
  app.on('activate', () => desktop.openMain());

  let shutdownDone = false;
  app.on('before-quit', (event) => {
    desktop.markQuitting();
    if (shutdownDone) return;
    event.preventDefault();
    void desktop.shutdown().finally(() => {
      shutdownDone = true;
      app.quit();
    });
  });
  // Closing the last window must not quit while the tray keeps the app alive (window 'close'
  // hides it there); on Linux the window really closes, so quit then.
  app.on('window-all-closed', () => {
    if (process.platform === 'linux' || smoke) app.quit();
  });

  void app.whenReady().then(async () => {
    try {
      await desktop.start();
      if (smoke) await runSmokeTest(desktop);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`${APP_NAME} could not start: ${message}`);
      if (smoke) {
        console.error('SMOKE_FAIL');
        app.exit(1);
        return;
      }
      const { dialog } = await import('electron');
      dialog.showErrorBox(`${APP_NAME} could not start`, message);
      app.exit(1);
    }
  });
}
