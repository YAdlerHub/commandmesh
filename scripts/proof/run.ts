/**
 * Proof runner. `pnpm proof <slug> [--commit]`
 *
 * Runs a scripted, human-paced walkthrough of the REAL built app (real daemon process, real
 * browser, real mouse/keyboard events) with live assertions. If any assertion or the zero-error
 * budget fails, nothing is published: a recording can never show a broken flow.
 */
import { randomBytes } from 'node:crypto';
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
import { encodeGifClip, encodeVideo, optimisePng } from './lib/encode.ts';
import { humanClick, humanKey, humanScrollTo, humanType, pause } from './lib/human.ts';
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

  // A throwaway daemon: random owner token, its own data directory, loopback only.
  const ownerToken = randomBytes(24).toString('base64url');
  const dataDir = join(workDir, 'daemon-data');
  mkdirSync(dataDir, { recursive: true });
  const daemon = createDaemon({
    port: PROOF_PORT,
    env: { AETHEROS_OWNER_TOKEN: ownerToken, AETHEROS_DATA_DIR: dataDir },
  });
  await daemon.start();
  const cleanups: (() => Promise<void> | void)[] = [];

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
  page.on('requestfailed', (r) => {
    // The page cancels two kinds of request on purpose (the event stream of a conversation or agent
    // session it is leaving, a model list nobody waits for any more); the browser reports both as aborted.
    // Same exemption, and no wider, as the browser e2e fixture.
    const deliberate =
      r.failure()?.errorText === 'net::ERR_ABORTED' &&
      /\/api\/v1\/(hub\/(sessions\/[0-9a-f-]{36}\/events\?|providers\/[a-z]+\/models$)|agent\/sessions\/[0-9a-f-]{36}\/events\?)/.test(
        r.url(),
      );
    if (!deliberate) recorded.push(`requestfailed: ${r.method()} ${r.url()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) recorded.push(`http ${r.status()}: ${r.url()}`);
  });

  let startedAt = contextCreatedAt;
  const shots: string[] = [];
  const chapters: { slug: string; title: string; at: number }[] = [];
  const ctx: ProofContext = {
    page,
    baseURL: daemon.baseURL,
    daemon,
    ownerToken,
    onCleanup: (fn) => void cleanups.push(fn),
    scrollTo: (target) => humanScrollTo(page, target),
    caption: (text) => setCaption(page, text),
    click: (target) => humanClick(page, target),
    type: (target, text, delayMs) => humanType(page, target, text, delayMs),
    key: (name) => humanKey(page, name),
    pause: (ms) => pause(page, ms),
    async shot(name) {
      const file = `${name}.png`;
      await page.screenshot({ path: join(outDir, file), type: 'png' });
      optimisePng(join(outDir, file));
      shots.push(file);
      return file;
    },
    chapter(chapterSlug, title) {
      chapters.push({ slug: chapterSlug, title, at: Date.now() });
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
    for (const fn of cleanups.reverse()) await Promise.resolve(fn()).catch(() => undefined);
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
  const media = encodeVideo(join(rawDir, webm), outDir, 'demo', trim, {
    gif: chapters.length === 0,
  });

  // One short GIF per chapter, cut from the finished MP4 so timing matches exactly.
  const clips: {
    file: string;
    title: string;
    startSeconds: number;
    durationSeconds: number;
    bytes: number;
    settings: string;
  }[] = [];
  chapters.forEach((chapter, index) => {
    const start = Math.max(0, (chapter.at - startedAt) / 1000);
    const nextAt = chapters[index + 1]?.at;
    const end = nextAt === undefined ? media.durationSeconds : (nextAt - startedAt) / 1000;
    const file = `clip-${String(index + 1).padStart(2, '0')}-${chapter.slug}.gif`;
    const encoded = encodeGifClip(join(outDir, 'demo.mp4'), join(outDir, file), start, end - start);
    clips.push({
      file,
      title: chapter.title,
      startSeconds: Number(start.toFixed(1)),
      durationSeconds: Number((end - start).toFixed(1)),
      bytes: encoded.bytes,
      settings: encoded.settings,
    });
  });

  const manifest = {
    slug,
    title: scenario.title,
    generatedAt: new Date().toISOString(),
    video: {
      mp4: 'demo.mp4',
      ...(media.gif
        ? { gif: 'demo.gif', gifBytes: media.gifBytes, gifSettings: media.gifSettings }
        : {}),
      durationSeconds: Number(media.durationSeconds.toFixed(1)),
      mp4Bytes: media.mp4Bytes,
    },
    clips,
    screenshots: shots,
    errorBudget: 'zero unexpected console/page/network errors',
  };
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  console.log(`\nPROOF OK: ${slug}`);
  console.log(
    `  demo.mp4  ${(media.mp4Bytes / 1024).toFixed(0)} KB · ${manifest.video.durationSeconds}s` +
      (media.gif
        ? ` · demo.gif ${(media.gifBytes / 1048576).toFixed(2)} MB (${media.gifSettings})`
        : ''),
  );
  for (const c of clips) {
    console.log(
      `  ${c.file}  ${(c.bytes / 1048576).toFixed(2)} MB · ${c.durationSeconds}s · ${c.settings}`,
    );
  }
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
