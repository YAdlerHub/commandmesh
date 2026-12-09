/**
 * Builds the self-contained app folder `app/` that Electron runs and electron-builder packages:
 *   main.js       the desktop shell (ESM)
 *   preload.cjs   the sandboxed bridge (CommonJS)
 *   daemon.mjs    the control-plane daemon, bundled with its dependencies
 *   agent.mjs     the node agent, bundled with its dependencies
 *   web/          the built web UI
 * Nothing in `app/` needs node_modules, which keeps the installer small and avoids pnpm symlinks.
 */
import { build, type BuildOptions } from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const repo = resolve(root, '..', '..');
const out = join(root, 'app');

const webDist = join(repo, 'apps', 'web', 'dist');
if (!existsSync(join(webDist, 'index.html'))) {
  throw new Error(
    'apps/web/dist is missing. Build the web app first (pnpm --filter @aetheros/web build).',
  );
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Bundled CommonJS dependencies (fastify, ws) call require(); give the ESM output one.
const requireShim = `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);`;

const common: BuildOptions = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
};

await Promise.all([
  build({
    ...common,
    entryPoints: [join(root, 'src', 'main.ts')],
    outfile: join(out, 'main.js'),
    format: 'esm',
    external: ['electron'],
    banner: { js: requireShim },
  }),
  build({
    ...common,
    entryPoints: [join(root, 'src', 'preload.cts')],
    outfile: join(out, 'preload.cjs'),
    format: 'cjs',
    external: ['electron'],
  }),
  build({
    ...common,
    entryPoints: [join(repo, 'core', 'src', 'main.ts')],
    outfile: join(out, 'daemon.mjs'),
    format: 'esm',
    banner: { js: requireShim },
  }),
  build({
    ...common,
    entryPoints: [join(repo, 'node-agent', 'src', 'cli.ts')],
    outfile: join(out, 'agent.mjs'),
    format: 'esm',
    banner: { js: requireShim },
  }),
]);

cpSync(webDist, join(out, 'web'), { recursive: true });
mkdirSync(join(out, 'icons'), { recursive: true });
cpSync(join(root, 'build', 'tray.png'), join(out, 'icons', 'tray.png'));
cpSync(join(root, 'build', 'tray@2x.png'), join(out, 'icons', 'tray@2x.png'));

// electron-builder reads the app's own package.json (name, version, main) from here.
writeFileSync(
  join(out, 'package.json'),
  `${JSON.stringify(
    {
      name: 'aetheros',
      productName: 'AetherOS',
      version: process.env['AETHEROS_VERSION'] ?? '0.1.0',
      description: 'Local-first personal AI control plane and distributed execution mesh.',
      author: 'AetherOS',
      main: 'main.js',
      type: 'module',
    },
    null,
    2,
  )}\n`,
);

process.stdout.write(`desktop app bundled -> ${out}\n`);
