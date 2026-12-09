/**
 * Desktop proof. `pnpm proof:desktop [--commit]`
 *
 * Drives the REAL built Electron app (its own daemon, tray, windows) and records the actual X11
 * screen with ffmpeg. The shortcut is a real key press injected through the X server (XTEST), so
 * the same OS-level path a keyboard takes. Mouse clicks and typing inside the windows go through
 * the DevTools protocol, exactly like the browser proofs, and the cursor dot and captions are a
 * cosmetic overlay drawn inside each window (the X pointer is not recorded).
 *
 * Two things are scripted instead of performed by hand, and the docs say so: the native folder
 * chooser is answered by the harness, and the window is moved by setting its bounds (there is no
 * window manager under Xvfb, so no title bar or taskbar either).
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import {
  cleanup,
  getMainBounds,
  launchApp,
  mainWindow,
  pressQuickBarShortcut,
  privateDir,
  quickVisible,
  quickWindow,
  setMainBounds,
  type RunningApp,
} from '../../e2e-desktop/app.ts';
import { encodeGifClip, encodeVideo, optimisePng } from './lib/encode.ts';
import { humanClick, humanKey, humanScrollTo, humanType, pause } from './lib/human.ts';
import { installOverlay, setCaption } from './lib/overlay.ts';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCREEN = { width: 1280, height: 800 };
/** A tab's address: /s/<space>/t/<tab>. */
const TAB_URL = /\/s\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}$/;
/** The link of a tab row in the sidebar, by its title. */
const tabLink = (page: Page, title: string) =>
  page.getByTestId('tab-row').getByRole('link', { name: title, exact: true });

// No display (a plain terminal): run this same script under a virtual one.
if (!process.env['DISPLAY']) {
  const result = spawnSync(
    'xvfb-run',
    [
      '-a',
      '-s',
      `-screen 0 ${SCREEN.width}x${SCREEN.height}x24`,
      process.execPath,
      '--import',
      'tsx',
      process.argv[1] ?? '',
      ...process.argv.slice(2),
    ],
    { stdio: 'inherit' },
  );
  process.exit(result.status ?? 1);
}
const DISPLAY = process.env['DISPLAY'] ?? ':99';

class ScreenRecorder {
  private child: ChildProcess | undefined;
  startedAt = 0;
  constructor(private readonly file: string) {}

  async start(): Promise<void> {
    this.startedAt = Date.now();
    this.child = spawn(
      'ffmpeg',
      [
        ...['-hide_banner', '-loglevel', 'error', '-y'],
        ...['-f', 'x11grab', '-draw_mouse', '0', '-framerate', '20'],
        ...['-video_size', `${SCREEN.width}x${SCREEN.height}`, '-i', DISPLAY],
        ...['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p'],
        this.file,
      ],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    );
    await new Promise((r) => setTimeout(r, 1200));
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.stdin?.write('q');
    child.stdin?.end();
    await exited;
  }
}

/** What a person would see: a frame of the whole screen, not a render of one page. */
function screenshot(file: string): void {
  const result = spawnSync(
    'ffmpeg',
    [
      ...['-hide_banner', '-loglevel', 'error', '-y', '-f', 'x11grab', '-draw_mouse', '0'],
      ...['-video_size', `${SCREEN.width}x${SCREEN.height}`, '-i', DISPLAY],
      ...['-frames:v', '1', file],
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  if (result.status !== 0) throw new Error('could not capture a screenshot');
  optimisePng(file);
}

async function main(): Promise<void> {
  const commit = process.argv.includes('--commit');
  const workDir = join(REPO_ROOT, '.proof-tmp', 'desktop');
  rmSync(workDir, { recursive: true, force: true });
  const outDir = join(workDir, 'out');
  mkdirSync(outDir, { recursive: true });
  const rawFile = join(workDir, 'raw.mkv');

  const host = hostname();
  const project = privateDir('aeos-proof-project-');
  writeFileSync(join(project, 'README.md'), '# demo project\n');

  const shots: string[] = [];
  const chapters: { slug: string; title: string; at: number }[] = [];
  const shot = (name: string): void => {
    screenshot(join(outDir, `${name}.png`));
    shots.push(`${name}.png`);
  };
  const chapter = (slug: string, title: string): void =>
    void chapters.push({ slug, title, at: Date.now() });

  const recorder = new ScreenRecorder(rawFile);
  let run: RunningApp | undefined;
  let failure: unknown;
  let startedAt = 0;
  const allErrors: string[] = [];

  const prepare = async (app: RunningApp): Promise<void> => {
    await installOverlay(app.app.context());
    for (const page of app.app.windows()) {
      if (page.url().startsWith('http')) await page.reload();
    }
  };

  try {
    await recorder.start();
    run = await launchApp();
    await prepare(run);
    let main = await mainWindow(run);
    await setMainBounds(run, { x: 0, y: 0, width: SCREEN.width, height: SCREEN.height });
    await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
    // Answer the native folder chooser as if the person had picked `project` (see the header note).
    await run.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [picked] });
    }, project);
    await pause(main, 800);
    startedAt = Date.now();

    /* ── 1 · The app opens its own daemon and shows its real state ── */
    chapter('launch', 'The desktop app opens with its own local daemon');
    await setCaption(main, 'Tessera desktop: it starts its own local daemon, no browser needed');
    await pause(main, 2200);
    shot('01-home');
    await humanClick(main, main.getByTestId('open-settings'));
    await expect(main.getByTestId('desktop-panel')).toBeVisible();
    await humanScrollTo(main, main.getByTestId('desktop-panel'));
    await setCaption(main, 'Settings tab: shortcut, local node agent, allowed folders');
    await expect(main.getByTestId('hotkey-status')).toContainText('Ctrl+Shift+Space');
    await expect(main.getByTestId('roots-empty')).toBeVisible();
    await pause(main, 2200);
    shot('02-desktop-panel');

    /* ── 2 · Quick command bar, including its honest empty states ── */
    chapter('quick-bar', 'Ctrl+Shift+Space opens the quick command bar');
    await setCaption(main, 'A real Ctrl+Shift+Space key press, from anywhere on the desktop');
    await pause(main, 1200);
    await pressQuickBarShortcut();
    await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(true);
    const quick = await quickWindow(run);
    await expect(quick.getByTestId('quick-input')).toBeFocused();
    await pause(main, 1400);
    shot('03-quick-bar-open');
    await humanType(quick, quick.getByTestId('quick-input'), '> node --version', 70);
    await expect(quick.getByTestId('quick-notice')).toContainText('No node is online');
    await setCaption(main, 'No node is online yet, so the bar says so instead of pretending');
    await pause(main, 2200);
    shot('04-quick-no-node');
    await quick.getByTestId('quick-input').fill('');
    await humanType(quick, quick.getByTestId('quick-input'), 'mes', 90);
    await pause(main, 900);
    await humanKey(quick, 'Enter');
    await expect.poll(() => quickVisible(run as RunningApp)).toBe(false);
    await expect(main).toHaveURL(TAB_URL);
    await setCaption(main, 'Enter opens Mesh as a tab in the main window; nothing is paired yet');
    await expect(main.getByTestId('mesh-empty')).toBeVisible();
    await pause(main, 2200);
    shot('05-mesh-empty');

    /* ── 3 · Allow a folder, start the local node agent, see it in Mesh ── */
    chapter('agent', 'Allow a folder and start the local node agent');
    await setCaption(main, 'Next: in Settings, allow a folder and start the local agent');
    await pause(main, 1200);
    await humanClick(main, main.getByTestId('open-settings'));
    await humanScrollTo(main, main.getByTestId('desktop-panel'));
    await setCaption(main, 'Allowed folders: the agent may only run work inside these');
    await humanClick(main, main.getByTestId('add-root'));
    await expect(main.getByTestId('roots-list')).toContainText(project);
    await pause(main, 1500);
    await setCaption(main, 'Opt in to starting the agent whenever the app starts (off by default)');
    await humanClick(main, main.getByTestId('autolaunch-agent'));
    await expect(main.getByTestId('autolaunch-agent')).toBeChecked();
    await pause(main, 1200);
    await humanClick(main, main.getByTestId('agent-toggle'));
    await setCaption(main, 'Start agent: it pairs itself with this app and connects');
    await expect(main.getByTestId('agent-status')).toContainText('running', { timeout: 40_000 });
    await pause(main, 1500);
    shot('06-agent-running');
    await humanClick(main, tabLink(main, 'Mesh'));
    await expect(main.getByTestId('device-detail')).toContainText('Online', { timeout: 20_000 });
    await expect(main.getByTestId('telemetry-live')).toBeVisible({ timeout: 20_000 });
    await setCaption(main, `${host} is now a node in the mesh, with its real hardware and tools`);
    await pause(main, 2600);
    shot('07-mesh-local-node');

    /* ── 4 · Run a command from the quick bar and watch it stream in Mesh ── */
    chapter('run', 'Run a command on the node from the quick bar');
    await setCaption(main, 'Ctrl+Shift+Space again, then > followed by a command');
    await pressQuickBarShortcut();
    await expect.poll(() => quickVisible(run as RunningApp), { timeout: 10_000 }).toBe(true);
    await expect(quick.getByTestId('quick-input')).toHaveValue('');
    await humanType(
      quick,
      quick.getByTestId('quick-input'),
      `> node -e "console.log('proof-' + 6 * 7)"`,
      55,
    );
    await expect(quick.getByTestId('quick-item')).toContainText(`Run on ${host}`, {
      timeout: 20_000,
    });
    await expect(quick.getByTestId('quick-item')).toContainText(project);
    await pause(main, 1400);
    shot('08-quick-run');
    await humanKey(quick, 'Enter');
    await expect(quick.getByTestId('quick-outcome')).toContainText('Sent to');
    await pause(main, 1000);
    await humanClick(quick, quick.getByRole('button', { name: 'Show in Mesh' }));
    await expect(main).toHaveURL(TAB_URL);
    await expect(main.getByLabel('Job output')).toContainText('proof-42', { timeout: 25_000 });
    await expect(main.getByTestId('job-log').getByText('succeeded')).toBeVisible();
    // The assertion above passes for an off-screen element, so scroll it into view for the camera.
    await humanScrollTo(main, main.getByTestId('job-log'));
    await expect(main.getByLabel('Job output')).toBeInViewport();
    await setCaption(main, '6 × 7 was computed by the node, so the output is real');
    await pause(main, 2600);
    shot('09-job-output');

    /* ── 5 · Quit and relaunch: same window, agent starts by itself ── */
    chapter('restart', 'The window and the agent come back after a restart');
    const wanted = { x: 180, y: 70, width: 1000, height: 660 };
    await setCaption(main, 'Resize and move the window, then quit the app');
    await pause(main, 1200);
    await setMainBounds(run, wanted);
    await pause(main, 1600);
    shot('10-moved-window');
    expect(run.errors, 'errors before restart').toEqual([]);
    allErrors.push(...run.errors);
    const userData = run.userData;
    await run.app.close();
    await new Promise((r) => setTimeout(r, 2200)); // the empty desktop is visible for a moment

    run = await launchApp({ userData });
    await prepare(run);
    main = await mainWindow(run);
    await expect(main.getByTestId('daemon-status')).toContainText('Daemon online');
    expect(await getMainBounds(run)).toEqual(wanted);
    await setCaption(main, 'Relaunched: same size and place; the agent started by itself');
    await humanClick(main, main.getByTestId('open-settings'));
    await humanScrollTo(main, main.getByTestId('desktop-panel'));
    await expect(main.getByTestId('agent-status')).toContainText('running', { timeout: 40_000 });
    await expect(main.getByTestId('roots-list')).toContainText(project);
    await pause(main, 2600);
    shot('11-restored');

    expect(run.errors, 'errors after restart').toEqual([]);
    allErrors.push(...run.errors);
  } catch (error) {
    failure = error;
  } finally {
    if (run) await cleanup(run).catch(() => undefined);
    await recorder.stop();
    rmSync(project, { recursive: true, force: true });
  }

  if (failure !== undefined || allErrors.length > 0) {
    console.error('\nPROOF FAILED for "desktop" — nothing was published.');
    console.error(failure instanceof Error ? (failure.stack ?? failure.message) : String(failure));
    if (allErrors.length) console.error(allErrors.join('\n'));
    process.exitCode = 1;
    return;
  }

  const trim = Math.max(0, (startedAt - recorder.startedAt) / 1000 - 0.3);
  const media = encodeVideo(rawFile, outDir, 'demo', trim, { gif: false });
  // ffmpeg's first captured frame lands a few hundred ms after the process was spawned, so wall
  // clock times map slightly early onto the video. Cut each clip just after its chapter's first
  // caption is on screen rather than on the previous scene.
  const CLIP_SHIFT = 0.45;
  const clips = chapters.map((c, index) => {
    const start = Math.max(0, (c.at - startedAt) / 1000 + CLIP_SHIFT);
    const nextAt = chapters[index + 1]?.at;
    const end =
      nextAt === undefined ? media.durationSeconds : (nextAt - startedAt) / 1000 + CLIP_SHIFT;
    const file = `clip-${String(index + 1).padStart(2, '0')}-${c.slug}.gif`;
    const encoded = encodeGifClip(join(outDir, 'demo.mp4'), join(outDir, file), start, end - start);
    return {
      file,
      title: c.title,
      startSeconds: Number(start.toFixed(1)),
      durationSeconds: Number((end - start).toFixed(1)),
      bytes: encoded.bytes,
      settings: encoded.settings,
    };
  });
  writeFileSync(
    join(outDir, 'manifest.json'),
    `${JSON.stringify(
      {
        slug: 'desktop',
        title: 'Tessera desktop app',
        generatedAt: new Date().toISOString(),
        capture: 'ffmpeg x11grab of an Xvfb screen (no window manager: no title bar or taskbar)',
        video: {
          mp4: 'demo.mp4',
          durationSeconds: Number(media.durationSeconds.toFixed(1)),
          mp4Bytes: media.mp4Bytes,
        },
        clips,
        screenshots: shots,
        errorBudget: 'zero console errors or uncaught exceptions in any app window',
      },
      null,
      2,
    )}\n`,
  );

  console.log('\nPROOF OK: desktop');
  console.log(
    `  demo.mp4  ${(media.mp4Bytes / 1024).toFixed(0)} KB · ${media.durationSeconds.toFixed(1)}s`,
  );
  for (const c of clips) {
    console.log(
      `  ${c.file}  ${(c.bytes / 1048576).toFixed(2)} MB · ${c.durationSeconds}s · ${c.settings}`,
    );
  }
  for (const s of shots) console.log(`  ${s}`);
  if (commit) {
    const target = join(REPO_ROOT, 'docs/features/media/desktop');
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    cpSync(outDir, target, { recursive: true });
    console.log(`  committed media -> ${target}`);
  } else {
    console.log(
      `  (dry run) output in ${outDir}; add --commit to copy into docs/features/media/desktop/`,
    );
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
