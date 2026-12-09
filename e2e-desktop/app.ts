import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const APP_DIR = join(ROOT, 'apps', 'desktop', 'app');
const XKEY = join(ROOT, 'scripts', 'xkey.py');

/** The Electron binary that the desktop package installed (a path string when required from Node). */
export function electronBinary(): string {
  return createRequire(join(ROOT, 'apps', 'desktop', 'package.json'))('electron') as string;
}

export function privateDir(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

let nextPort = 4500 + Math.floor(Math.random() * 200);
export function freePort(): number {
  return nextPort++;
}

export interface RunningApp {
  app: ElectronApplication;
  userData: string;
  port: number;
  /** Console errors and uncaught exceptions from every window: the zero-error budget. */
  errors: string[];
}

export async function launchApp(options: { userData?: string } = {}): Promise<RunningApp> {
  const userData = options.userData ?? privateDir('aeos-desktop-');
  const port = freePort();
  const errors: string[] = [];
  const app = await electron.launch({
    executablePath: electronBinary(),
    args: ['--no-sandbox', APP_DIR],
    env: {
      ...process.env,
      AETHEROS_DESKTOP_USER_DATA: userData,
      AETHEROS_DESKTOP_PORT: String(port),
    },
  });
  const watch = (page: Page): void => {
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  };
  for (const page of app.windows()) watch(page);
  app.on('window', watch);
  return { app, userData, port, errors };
}

export async function cleanup(run: RunningApp, removeData = true): Promise<void> {
  await run.app.close().catch(() => undefined);
  if (removeData) rmSync(run.userData, { recursive: true, force: true });
}

const isQuick = (page: Page): boolean => new URL(page.url()).pathname === '/quick';

/** The main window, found by URL (the hidden quick-bar window is a page too). */
export async function mainWindow(run: RunningApp): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(
      () => {
        found = run.app.windows().find((p) => p.url().startsWith('http') && !isQuick(p));
        return found !== undefined;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  const page = found as Page;
  await page.waitForLoadState('domcontentloaded');
  return page;
}

export async function quickWindow(run: RunningApp): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(
      () => {
        found = run.app.windows().find(isQuick);
        return found !== undefined;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  return found as Page;
}

/**
 * Windows are told apart by URL: the page's <title> overrides the BrowserWindow title, so the
 * quick bar and the main window are both titled with the product name once loaded.
 */
export async function quickVisible(run: RunningApp): Promise<boolean> {
  return run.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some(
      (w) => w.webContents.getURL().endsWith('/quick') && w.isVisible(),
    ),
  );
}

export async function getMainBounds(
  run: RunningApp,
): Promise<{ x: number; y: number; width: number; height: number } | undefined> {
  return run.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().endsWith('/quick'))
      ?.getBounds(),
  );
}

export async function setMainBounds(
  run: RunningApp,
  bounds: { x: number; y: number; width: number; height: number },
): Promise<void> {
  await run.app.evaluate(({ BrowserWindow }, wanted) => {
    BrowserWindow.getAllWindows()
      .find((w) => !w.webContents.getURL().endsWith('/quick'))
      ?.setBounds(wanted);
  }, bounds);
}

/**
 * Presses a chord through the X server, like a person at the keyboard: the real operating-system
 * input path, not a synthetic event injected into the page. Keys are X keysym names, modifiers
 * first (`pressKeys('Control_L', 'Shift_L', 'space')`).
 */
export async function pressKeys(...keysyms: string[]): Promise<void> {
  const display = process.env['DISPLAY'];
  if (!display) throw new Error('DISPLAY is not set: run these tests under xvfb-run.');
  await new Promise<void>((resolve, reject) => {
    const child = spawn('python3', [XKEY, ...keysyms], {
      env: { ...process.env, DISPLAY: display },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`xkey.py exited with ${code}`)),
    );
  });
}

export const pressQuickBarShortcut = (): Promise<void> =>
  pressKeys('Control_L', 'Shift_L', 'space');

export const url = (page: Page, path: string): string => new URL(path, page.url()).href;
