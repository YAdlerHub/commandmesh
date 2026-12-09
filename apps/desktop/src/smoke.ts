import { writeFileSync } from 'node:fs';
import { app } from 'electron';
import type { DesktopApp } from './app.js';

/**
 * Release smoke test (`Tessera.exe --smoke-test`): proves a freshly built installer's app can start
 * its daemon, load the UI in a window and reach the preload bridge, then exits 0. Prints one line
 * the workflow greps for. Runs against a throwaway data folder.
 */
export async function runSmokeTest(desktop: DesktopApp): Promise<void> {
  const timer = setTimeout(() => {
    console.error('SMOKE_FAIL: timed out after 60 s');
    app.exit(1);
  }, 60_000);

  try {
    const win = desktop.mainWindow;
    if (!win) throw new Error('the main window was not created');
    await new Promise<void>((resolve, reject) => {
      if (!win.webContents.isLoading()) return resolve();
      win.webContents.once('did-finish-load', () => resolve());
      win.webContents.once('did-fail-load', (_e, code, desc) =>
        reject(new Error(`load failed: ${desc} (${code})`)),
      );
    });

    const report = (await win.webContents.executeJavaScript(`(async () => {
      const bridge = window.aetherosDesktop;
      const state = bridge ? await bridge.getState() : null;
      const health = await fetch('/api/v1/health').then((r) => r.json());
      // Wait for React to draw the real shell (the framed content card), not just the empty #root.
      const shell = () => document.querySelector('[data-testid="frame"]');
      for (let i = 0; i < 100 && !shell(); i++) await new Promise((r) => setTimeout(r, 100));
      return {
        title: document.title,
        hasBridge: !!bridge,
        platform: state && state.platform,
        appVersion: state && state.appVersion,
        hotkeyRegistered: state && state.hotkey.registered,
        daemonVersion: health.version,
        rendered: !!shell(),
      };
    })()`)) as {
      title: string;
      hasBridge: boolean;
      rendered: boolean;
      daemonVersion: string;
    };

    if (!report.hasBridge) throw new Error('the preload bridge is missing');
    if (!report.rendered) throw new Error('the UI did not render');
    const line = `SMOKE_OK ${JSON.stringify(report)}`;
    process.stdout.write(`${line}\n`);
    // A GUI-subsystem Windows exe does not reliably write to a console, so CI reads this file.
    const reportFile = process.env['AETHEROS_SMOKE_REPORT'];
    if (reportFile) writeFileSync(reportFile, `${line}\n`);
    clearTimeout(timer);
    await desktop.shutdown();
    app.exit(0);
  } catch (error) {
    const failure = `SMOKE_FAIL: ${error instanceof Error ? error.message : String(error)}`;
    console.error(failure);
    const reportFile = process.env['AETHEROS_SMOKE_REPORT'];
    if (reportFile) writeFileSync(reportFile, `${failure}\n`);
    clearTimeout(timer);
    await desktop.shutdown().catch(() => undefined);
    app.exit(1);
  }
}
