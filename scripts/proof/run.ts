/**
 * Proof runner. `pnpm proof <slug> [--commit]`
 *
 * Runs a scripted, human-paced walkthrough of the REAL built app (real daemon process, real
 * browser, real mouse/keyboard events) with live assertions. If any assertion or the zero-error
 * budget fails, nothing is published: a recording can never show a broken flow.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createDaemon } from './lib/daemon.ts';
import { encodeVideo, optimisePng } from './lib/encode.ts';
import { humanClick, humanKey, humanType, pause } from './lib/human.ts';
import { installOverlay, setCaption } from './lib/overlay.ts';
import type { ProofContext, Scenario } from './types.ts';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const VIDEO_SIZE = { width: 1280, height: 800 };
const PROOF_PORT = 4399;

async function main(): Promise<void> {
  const [slug, ...flags] = process.argv.slice(2);
  if (!slug) throw new Error('usage: pnpm proof <slug> [--commit]');
  const commit = flags.includes('--commit');

  const scenarioFile = join(REPO_ROOT, 'scripts/proof/scenarios', `${slug}.ts`);
  if (!existsSync(scenarioFile)) throw new Error(`no scenario at ${scenarioFile}`);
  if (!existsSync(join(REPO_ROOT, 'core/dist/main.js'))) {
    throw new Error('core is not built; run `pnpm build` first');
  }
  const scenario = ((await import(scenarioFile)) as { default: Scenario }).default;

  const workDir = join(REPO_ROOT, '.proof-tmp', slug);
  rmSync(workDir, { recursive: true, force: true });
  const rawDir = join(workDir, 'raw');
  const outDir = join(workDir, 'out');
  mkdirSync(rawDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  const daemon = createDaemon({
    port: PROOF_PORT,
    env: {
      AETHEROS_DATA_DIR: join(workDir, 'data'),
      AETHEROS_WORKSPACE_DIR: join(workDir, 'workspace'),
      AETHEROS_CONTROL: slug === 'shell' ? 'shell' : 'active',
      ...scenario.daemonEnv,
    },
  });
  await daemon.start();

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: VIDEO_SIZE,
    deviceScaleFactor: 2,
    recordVideo: { dir: rawDir, size: VIDEO_SIZE },
  });
  const contextCreatedAt = Date.now();
  await installOverlay(context);
  const page = await context.newPage();

  const recorded: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') recorded.push(`console.error: ${m.text()}`);
  });
  page.on('pageerror', (e) => recorded.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => recorded.push(`requestfailed: ${r.method()} ${r.url()}`));
  page.on('response', (r) => {
    if (r.status() >= 400) recorded.push(`http ${r.status()}: ${r.url()}`);
  });

  let startedAt = contextCreatedAt;
  const shots: string[] = [];
  const ctx: ProofContext = {
    page,
    baseURL: daemon.baseURL,
    daemon,
    caption: (text) => setCaption(page, text),
    click: (target) => humanClick(page, target),
    type: (target, text) => humanType(page, target, text),
    key: (name) => humanKey(page, name),
    pause: (ms) => pause(page, ms),
    async shot(name) {
      const file = `${name}.png`;
      await page.screenshot({ path: join(outDir, file), type: 'png' });
      optimisePng(join(outDir, file));
      shots.push(file);
      return file;
    },
    start() {
      startedAt = Date.now();
    },
  };

  let failure: unknown;
  try {
    await scenario.run(ctx);
    await pause(page, 900);
    const allowed = scenario.allowedErrors ?? [];
    const unexpected = recorded.filter((line) => !allowed.some((p) => p.test(line)));
    if (unexpected.length > 0) {
      throw new Error(`zero-error budget violated:\n  ${unexpected.join('\n  ')}`);
    }
  } catch (error) {
    failure = error;
  } finally {
    await page.close();
    await context.close();
    await browser.close();
    await daemon.stop();
  }

  const webm = readdirSync(rawDir).find((f) => f.endsWith('.webm'));
  if (failure !== undefined || !webm) {
    const failedDir = join(workDir, 'failed');
    mkdirSync(failedDir, { recursive: true });
    if (webm) renameSync(join(rawDir, webm), join(failedDir, webm));
    console.error(`\nPROOF FAILED for "${slug}" — nothing was published.`);
    console.error(failure instanceof Error ? (failure.stack ?? failure.message) : String(failure));
    process.exitCode = 1;
    return;
  }

  const trim = Math.max(0, (startedAt - contextCreatedAt) / 1000 - 0.2);
  const media = encodeVideo(join(rawDir, webm), outDir, 'demo', trim);
  const manifest = {
    slug,
    title: scenario.title,
    generatedAt: new Date().toISOString(),
    video: {
      mp4: 'demo.mp4',
      gif: 'demo.gif',
      durationSeconds: Number(media.durationSeconds.toFixed(1)),
      mp4Bytes: media.mp4Bytes,
      gifBytes: media.gifBytes,
      gifSettings: media.gifSettings,
    },
    screenshots: shots,
    errorBudget: 'zero unexpected console/page/network errors',
  };
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  console.log(`\nPROOF OK: ${slug}`);
  console.log(
    `  demo.mp4  ${(media.mp4Bytes / 1024).toFixed(0)} KB · demo.gif ${(media.gifBytes / 1048576).toFixed(2)} MB (${media.gifSettings}) · ${manifest.video.durationSeconds}s`,
  );
  for (const s of shots) console.log(`  ${s}`);

  if (commit) {
    const target = join(REPO_ROOT, 'docs/features/media', slug);
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    cpSync(outDir, target, { recursive: true });
    console.log(`  committed media -> ${target}`);
  } else {
    console.log(
      `  (dry run) output in ${outDir}; add --commit to copy into docs/features/media/${slug}/`,
    );
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
