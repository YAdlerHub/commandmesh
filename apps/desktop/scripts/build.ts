/**
 * Stages the desktop app for Electron/electron-builder. Everything is bundled with esbuild so the
 * packaged app ships no node_modules (avoids pnpm-symlink packaging problems):
 *
 *   dist/app/                       -> app.asar
 *     package.json                 minimal manifest (main: main.mjs)
 *     main.mjs                     Electron main process (ESM)
 *     preload.cjs                  sandboxed preload (must be CommonJS)
 *     renderer/                    quick command bar + startup status pages
 *     assets/                      window/tray icons
 *   dist/resources/               -> resources/ (extraResources, outside the asar)
 *     core/main.mjs                core/src/main.ts bundled as ESM (Fastify, @aetheros/shared, ...)
 *     core/node_modules/node-pty   native PTY package copied verbatim when core depends on it
 *     web/                         apps/web/dist
 *
 * Flags: --target-platform=win32 --target-arch=x64 select which node-pty prebuilds are staged.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type BuildOptions } from 'esbuild';

const desktopDir = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = join(desktopDir, '..', '..');
const stageDir = join(desktopDir, 'dist');
const appDir = join(stageDir, 'app');
const resourcesDir = join(stageDir, 'resources');

function arg(name: string, fallback: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}
const targetPlatform = arg('target-platform', process.platform);
const targetArch = arg('target-arch', process.arch);

const pkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8')) as {
  version: string;
  description: string;
};

/** ESM bundles that inline CommonJS dependencies need require/__dirname shims. */
const ESM_NODE_BANNER = [
  "import { createRequire as __aetherCreateRequire } from 'node:module';",
  "import { fileURLToPath as __aetherFileURLToPath } from 'node:url';",
  "import { dirname as __aetherDirname } from 'node:path';",
  'const require = __aetherCreateRequire(import.meta.url);',
  'const __filename = __aetherFileURLToPath(import.meta.url);',
  'const __dirname = __aetherDirname(__filename);',
].join('\n');

const common: BuildOptions = {
  bundle: true,
  sourcemap: 'linked',
  legalComments: 'linked',
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
};

/** Native packages the core loads at runtime via createRequire; never bundled. */
const CORE_NATIVE_EXTERNALS = ['node-pty'];

function requireFile(path: string, hint: string): void {
  if (!existsSync(path)) {
    throw new Error(`Missing ${relative(repoRoot, path)}. ${hint}`);
  }
}

function stageNodePty(): void {
  const coreRequire = createRequire(join(repoRoot, 'core', 'package.json'));
  let pkgJson: string;
  try {
    pkgJson = coreRequire.resolve('node-pty/package.json');
  } catch {
    console.warn('node-pty is not installed for core; terminal support will report unavailable.');
    return;
  }
  const src = dirname(pkgJson);
  const dest = join(resourcesDir, 'core', 'node_modules', 'node-pty');
  mkdirSync(dest, { recursive: true });
  for (const entry of ['package.json', 'LICENSE', 'lib']) {
    if (existsSync(join(src, entry)))
      cpSync(join(src, entry), join(dest, entry), { recursive: true });
  }
  const prebuild = join(src, 'prebuilds', `${targetPlatform}-${targetArch}`);
  if (existsSync(prebuild)) {
    cpSync(prebuild, join(dest, 'prebuilds', `${targetPlatform}-${targetArch}`), {
      recursive: true,
      // Debug symbols are ~50 MB and not needed at runtime.
      filter: (file) => !file.endsWith('.pdb'),
    });
  }
  // Source builds (e.g. Linux) land in build/Release.
  const release = join(src, 'build', 'Release');
  if (existsSync(release) && targetPlatform === process.platform && targetArch === process.arch) {
    cpSync(release, join(dest, 'build', 'Release'), {
      recursive: true,
      filter: (file) =>
        !/\.(pdb|o|obj|lib|exp|ilk|tlog|d)$/.test(file) && !file.includes('obj.target'),
    });
  }
  const staged = existsSync(join(dest, 'prebuilds')) || existsSync(join(dest, 'build', 'Release'));
  console.warn(
    staged
      ? `staged node-pty for ${targetPlatform}-${targetArch}`
      : `node-pty has no binary for ${targetPlatform}-${targetArch}; terminal will report unavailable`,
  );
}

async function main(): Promise<void> {
  const webDist = join(repoRoot, 'apps', 'web', 'dist');
  requireFile(
    join(webDist, 'index.html'),
    'Build the web UI first: pnpm --filter @aetheros/web build',
  );
  requireFile(
    join(repoRoot, 'packages', 'shared', 'dist', 'index.js'),
    'Build shared first: pnpm --filter @aetheros/shared build',
  );

  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(join(appDir, 'renderer'), { recursive: true });
  mkdirSync(join(resourcesDir, 'core'), { recursive: true });

  await Promise.all([
    build({
      ...common,
      entryPoints: [join(desktopDir, 'src', 'main', 'index.ts')],
      outfile: join(appDir, 'main.mjs'),
      platform: 'node',
      format: 'esm',
      target: 'node24',
      external: ['electron'],
      banner: { js: ESM_NODE_BANNER },
    }),
    build({
      ...common,
      entryPoints: [join(desktopDir, 'src', 'preload', 'index.ts')],
      outfile: join(appDir, 'preload.cjs'),
      platform: 'node',
      format: 'cjs',
      target: 'node24',
      external: ['electron'],
    }),
    build({
      ...common,
      entryPoints: {
        quick: join(desktopDir, 'src', 'renderer', 'quick.ts'),
        status: join(desktopDir, 'src', 'renderer', 'status.ts'),
      },
      outdir: join(appDir, 'renderer'),
      platform: 'browser',
      format: 'iife',
      target: 'chrome140',
    }),
    build({
      ...common,
      entryPoints: [join(repoRoot, 'core', 'src', 'main.ts')],
      outfile: join(resourcesDir, 'core', 'main.mjs'),
      platform: 'node',
      format: 'esm',
      target: 'node22',
      external: CORE_NATIVE_EXTERNALS,
      banner: { js: ESM_NODE_BANNER },
    }),
  ]);

  for (const file of readdirSync(join(desktopDir, 'src', 'renderer'))) {
    if (file.endsWith('.html') || file.endsWith('.css')) {
      cpSync(join(desktopDir, 'src', 'renderer', file), join(appDir, 'renderer', file));
    }
  }
  cpSync(join(desktopDir, 'assets'), join(appDir, 'assets'), { recursive: true });
  cpSync(webDist, join(resourcesDir, 'web'), {
    recursive: true,
    filter: (file) => !file.endsWith('.map'),
  });
  // The core bundle is ESM regardless of the nearest package.json, but be explicit.
  writeFileSync(join(resourcesDir, 'core', 'package.json'), JSON.stringify({ type: 'module' }));
  stageNodePty();

  writeFileSync(
    join(appDir, 'package.json'),
    JSON.stringify(
      {
        name: 'aetheros-desktop',
        productName: 'AetherOS',
        version: pkg.version,
        description: pkg.description,
        author: 'AetherOS',
        license: 'UNLICENSED',
        type: 'module',
        main: 'main.mjs',
      },
      null,
      2,
    ),
  );
  console.warn(`staged desktop app ${pkg.version} in ${relative(repoRoot, stageDir)}`);
}

await main();
