/**
 * Builds the self-contained app folder `app/` that Electron runs and electron-builder packages:
 *   main.js       the desktop shell (ESM)
 *   preload.cjs   the sandboxed bridge (CommonJS)
 *   daemon.mjs    the control-plane daemon, bundled with its dependencies
 *   agent.mjs     the node agent, bundled with its dependencies
 *   web/          the built web UI
 *   node_modules/ only the pseudo-terminal library, which is a native module and cannot be bundled
 * Nothing else in `app/` needs node_modules, which keeps the installer small and avoids pnpm symlinks.
 */
import { build, type BuildOptions } from 'esbuild';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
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
    // A native module: loaded from `node_modules/` next to the bundle, see `shipPty` below.
    external: ['@lydell/node-pty'],
  }),
  build({
    ...common,
    entryPoints: [join(repo, 'node-agent', 'src', 'cli.ts')],
    outfile: join(out, 'agent.mjs'),
    format: 'esm',
    banner: { js: requireShim },
  }),
]);

/** The exact version the daemon was built and tested with (core pins it). */
const PTY_VERSION = (
  JSON.parse(readFileSync(join(repo, 'core', 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  }
).dependencies['@lydell/node-pty'];

/**
 * Copies the pseudo-terminal library and the prebuilt binary for the machine this is built on into
 * `app/node_modules/@lydell/`. The daemon loads it on demand; if it is missing the daemon simply
 * does not offer terminals. Returns the packages copied, so the build says what it shipped.
 *
 * pnpm installs only the binary for the build machine (the others are optional dependencies that
 * do not match its os and cpu), so an installer built on Windows carries the Windows binary.
 */
function shipPty(): string[] {
  const requireFromCore = createRequire(join(repo, 'core', 'package.json'));
  let library: string;
  try {
    // The package only exports its entry point, so find the folder from that.
    library = realpathSync(dirname(requireFromCore.resolve('@lydell/node-pty')));
  } catch {
    return [];
  }
  const scope = dirname(library); // the folder holding @lydell/node-pty and its platform siblings
  const shipped: string[] = [];
  for (const name of readdirSync(scope)) {
    if (name !== 'node-pty' && !name.startsWith('node-pty-')) continue;
    cpSync(join(scope, name), join(out, 'node_modules', '@lydell', name), {
      recursive: true,
      dereference: true,
    });
    shipped.push(`@lydell/${name}`);
  }
  return shipped;
}

const pty = shipPty();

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
      productName: 'Tessera',
      version: process.env['AETHEROS_VERSION'] ?? '0.1.0',
      description: 'Local-first personal AI control plane and distributed execution mesh.',
      author: 'Tessera',
      main: 'main.js',
      type: 'module',
      // electron-builder packs only the node_modules it finds through this list, so the one native
      // module the daemon loads at run time has to be named here (it is copied in by `shipPty`).
      ...(pty.length > 0 ? { dependencies: { '@lydell/node-pty': PTY_VERSION } } : {}),
    },
    null,
    2,
  )}\n`,
);

process.stdout.write(`desktop app bundled -> ${out}\n`);
process.stdout.write(
  pty.length > 0
    ? `terminals: shipping ${pty.join(', ')}\n`
    : 'terminals: the pseudo-terminal library is not installed; this build will not offer terminals\n',
);
