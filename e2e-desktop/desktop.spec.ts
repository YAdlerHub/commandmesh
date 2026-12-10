import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  APP_DIR,
  cleanup,
  electronBinary,
  getMainBounds,
  launchApp,
  mainWindow,
  pressKeys,
  pressQuickBarShortcut,
  privateDir,
  setMainBounds,
  quickVisible,
  quickWindow,
  url,
  type RunningApp,
} from './app.ts';

test.describe.configure({ mode: 'serial' });

/** Where a Mesh tab's address ends up: /s/<space>/t/<tab>. */
const TAB_URL = /\/s\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}$/;

/** The desktop options live in the Settings tab. */
async function openSettings(window: Page): Promise<void> {
  await window.getByTestId('open-settings').click();
  await expect(window.getByTestId('desktop-panel')).toBeVisible();
}

let run: RunningApp | undefined;
test.afterEach(async () => {
  if (run) {
    expect(run.errors, 'console errors in the app windows').toEqual([]);
    await cleanup(run);
    run = undefined;
  }
});

test('starts its own daemon, shows the UI and reports the real desktop state', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  await expect(main).toHaveTitle(/Tessera/);
  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');

  // The daemon is a real local server: the same API a browser tab would use answers.
  const health = await fetch(`http://127.0.0.1:${run.port}/api/v1/health`);
  expect(health.status).toBe(200);

  await openSettings(main);
  const panel = main.getByTestId('desktop-panel');
  await expect(main.getByTestId('hotkey-status')).toContainText('Ctrl+Shift+Space');
  await expect(main.getByTestId('hotkey-status')).toContainText('Opens the quick command bar');
  await expect(main.getByTestId('agent-status')).toContainText('stopped');
  // The panel names the node as it will appear in Mesh, not a placeholder.
  await expect(panel).toContainText(`a node named ${hostname()}`);
  await expect(main.getByTestId('roots-empty')).toBeVisible();
  // Nothing runs code until the person opts in.
  await expect(main.getByTestId('autolaunch-agent')).not.toBeChecked();
  // This is an unpackaged build on Linux: it must say so instead of pretending to register a login item.
  await expect(main.getByTestId('launch-at-login')).toBeDisabled();
});

test('the real Ctrl+Shift+Space opens the quick bar; Enter opens a view; Esc closes it', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  const quick = await quickWindow(run);
  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
  expect(await quickVisible(run)).toBe(false);

  await pressQuickBarShortcut();
  await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(true);
  const input = quick.getByTestId('quick-input');
  await expect(input).toBeFocused();
  // What this daemon can open: the Hub, Mesh, a new AI chat, a coding agent, a terminal and Settings.
  await expect(quick.getByTestId('quick-item')).toHaveCount(7);

  await input.pressSequentially('mes', { delay: 60 });
  await input.press('Enter');
  await expect.poll(() => quickVisible(run as RunningApp)).toBe(false);
  await expect(main).toHaveURL(TAB_URL);
  await expect(main.getByRole('heading', { level: 1, name: 'Mesh' })).toBeVisible();

  // The same shortcut toggles it, and Escape closes it without doing anything.
  await pressQuickBarShortcut();
  await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(true);
  await pressQuickBarShortcut();
  await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(false);
  await pressQuickBarShortcut();
  await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(true);
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect.poll(() => quickVisible(run as RunningApp)).toBe(false);
  await expect(main).toHaveURL(TAB_URL);

  // Re-opened, it starts from a clean input.
  await input.fill('leftover');
  await pressQuickBarShortcut();
  await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(true);
  await expect(input).toHaveValue('');
});

test('the chords a browser keeps for itself reach the page here: close, restore and number tabs', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
  await main.getByTestId('open-settings').click();
  await expect(main.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await main.getByTestId('new-tab').click();
  await main.getByTestId('palette-input').pressSequentially('mes', { delay: 40 });
  await main.getByTestId('palette-input').press('Enter');
  await expect(main.getByRole('heading', { level: 1, name: 'Mesh' })).toBeVisible();
  const rows = main.getByTestId('today').getByTestId('tab-row');
  await expect(rows).toHaveCount(2);

  // These go in through the X server to the focused window, so what is proved is that the desktop
  // window receives them and nothing in Electron claims them first. Windows and macOS deliver keys
  // differently and are not covered here.
  await main.bringToFront();
  await pressKeys('Control_L', '2');
  await expect(main.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await pressKeys('Control_L', 'w');
  await expect(rows).toHaveCount(1);
  await pressKeys('Control_L', 'Shift_L', 't');
  await expect(rows).toHaveCount(2);
  await expect(main.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
});

test('starts and stops the local node agent, which really appears in the Mesh view', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
  await openSettings(main);
  const toggle = main.getByTestId('agent-toggle');
  await expect(toggle).toHaveText('Start agent');
  await toggle.click();
  await expect(main.getByTestId('agent-status')).toContainText('running', { timeout: 40_000 });
  await expect(toggle).toHaveText('Stop agent');

  await main.goto(url(main, '/mesh'));
  await expect(main.getByTestId('device-detail')).toContainText(hostname(), { timeout: 20_000 });
  await expect(main.getByTestId('device-detail')).toContainText('Online', { timeout: 20_000 });

  await main.goto(url(main, '/'));
  await openSettings(main);
  await main.getByTestId('agent-toggle').click();
  await expect(main.getByTestId('agent-status')).toContainText('stopped', { timeout: 20_000 });
  await main.goto(url(main, '/mesh'));
  await expect(main.getByTestId('device-detail')).toContainText('Offline', { timeout: 20_000 });
});

test('allowed folders: add through the folder dialog, run a command there from the quick bar, then remove', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  const folder = privateDir('aeos-desktop-root-');

  // The native dialog cannot be clicked under test, so the main process answers it as if the
  // person had picked `folder`. Everything after that is the app's real behaviour.
  await run.app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [picked] });
  }, folder);

  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
  await openSettings(main);
  await main.getByTestId('add-root').click();
  await expect(main.getByTestId('roots-list')).toContainText(folder);
  expect(JSON.parse(readFileSync(join(run.userData, 'settings.json'), 'utf8'))).toMatchObject({
    allowedRoots: [folder],
  });

  await main.getByTestId('agent-toggle').click();
  await expect(main.getByTestId('agent-status')).toContainText('running', { timeout: 40_000 });

  const quick = await quickWindow(run);
  await pressQuickBarShortcut();
  await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(true);
  const input = quick.getByTestId('quick-input');
  // The node must be online with its folder before the bar offers to run anything on it.
  await input.fill(`> node -e "console.log('desk-' + 6 * 7)"`);
  await expect(quick.getByTestId('quick-item')).toContainText(`Run on ${hostname()}`, {
    timeout: 30_000,
  });
  await expect(quick.getByTestId('quick-item')).toContainText(folder);
  await input.press('Enter');
  await expect(quick.getByTestId('quick-outcome')).toContainText('Sent to');

  await quick.getByRole('button', { name: 'Show in Mesh' }).click();
  await expect(main).toHaveURL(TAB_URL);
  await expect(main.getByLabel('Job output')).toContainText('desk-42', { timeout: 25_000 });
  await expect(main.getByTestId('job-log').getByText('succeeded')).toBeVisible();

  // Removing the folder shrinks the node's allowlist: it now has nowhere to run work.
  await main.goto(url(main, '/'));
  await openSettings(main);
  await main.getByRole('button', { name: `Remove ${folder}` }).click();
  await expect(main.getByTestId('roots-empty')).toBeVisible();
  await pressQuickBarShortcut();
  await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(true);
  await input.fill('> node --version');
  await expect(quick.getByTestId('quick-notice')).toContainText('allowed folder', {
    timeout: 40_000,
  });
});

test('remembers the window size and position across restarts', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
  const wanted = { x: 140, y: 90, width: 1010, height: 690 };
  await setMainBounds(run, wanted);
  await expect
    .poll(() => existsSync(join((run as RunningApp).userData, 'window-state.json')), {
      timeout: 10_000,
    })
    .toBe(true);
  await new Promise((r) => setTimeout(r, 600)); // the save is debounced

  const userData = run.userData;
  await run.app.close();
  const again = await launchApp({ userData });
  run = again;
  await mainWindow(again);
  const bounds = await getMainBounds(again);
  expect(bounds).toEqual(wanted);
});

test('auto-launch toggle: the agent starts by itself on the next launch, and stops doing so when turned off', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
  await openSettings(main);
  await main.getByTestId('autolaunch-agent').check();
  await expect(main.getByTestId('autolaunch-agent')).toBeChecked();
  await expect
    .poll(
      () =>
        JSON.parse(readFileSync(join((run as RunningApp).userData, 'settings.json'), 'utf8')) as {
          autoLaunchAgent: boolean;
        },
    )
    .toMatchObject({ autoLaunchAgent: true });

  const userData = run.userData;
  await run.app.close();
  run = await launchApp({ userData });
  const second = await mainWindow(run);
  await expect(second.getByTestId('daemon-status')).toContainText('Daemon online');
  await openSettings(second);
  // Nobody clicked Start: the setting did it.
  await expect(second.getByTestId('agent-status')).toContainText(/starting|running/, {
    timeout: 40_000,
  });
  await expect(second.getByTestId('agent-status')).toContainText('running', { timeout: 40_000 });
  await expect(second.getByTestId('autolaunch-agent')).toBeChecked();

  await second.getByTestId('autolaunch-agent').uncheck();
  await run.app.close();
  run = await launchApp({ userData });
  const third = await mainWindow(run);
  await expect(third.getByTestId('daemon-status')).toContainText('Daemon online');
  await openSettings(third);
  await expect(third.getByTestId('autolaunch-agent')).not.toBeChecked();
  await expect(third.getByTestId('agent-status')).toContainText('stopped');
});

test('a second launch hands over to the running app instead of starting another', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');

  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn(electronBinary(), ['--no-sandbox', APP_DIR], {
      env: {
        ...process.env,
        AETHEROS_DESKTOP_USER_DATA: (run as RunningApp).userData,
        AETHEROS_DESKTOP_PORT: String((run as RunningApp).port + 50),
      },
      stdio: 'ignore',
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('the second launch did not exit'));
    }, 20_000);
    child.once('exit', (c) => {
      clearTimeout(timer);
      resolve(c);
    });
  });
  expect(code).toBe(0);
  expect(
    run.app.windows().filter((p) => p.url().startsWith('http') && !p.url().endsWith('/quick')),
  ).toHaveLength(1);
  // The second instance never got to start its own daemon on its own port.
  await expect(fetch(`http://127.0.0.1:${run.port + 50}/api/v1/health`)).rejects.toThrow();
});

test('closing the main window with no tray to return to quits the whole app', async () => {
  run = await launchApp();
  const main = await mainWindow(run);
  await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
  const exited = new Promise<number | null>((resolve) =>
    (run as RunningApp).app.process().once('exit', (code) => resolve(code)),
  );
  await run.app
    .evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().endsWith('/quick'))
        ?.close();
    })
    .catch(() => undefined); // the app may exit before the call returns
  const result = await Promise.race([
    exited,
    new Promise<'still running'>((r) => setTimeout(() => r('still running'), 20_000)),
  ]);
  expect(result, 'the app should exit instead of lingering invisibly').not.toBe('still running');
  // Nothing is left serving: the daemon went down with the app.
  await expect(fetch(`http://127.0.0.1:${run.port}/api/v1/health`)).rejects.toThrow();
});
