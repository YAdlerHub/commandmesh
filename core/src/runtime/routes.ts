import { randomUUID } from 'node:crypto';
import { readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { resolveCommand, runCommand } from '@aetheros/local-runtime';
import { CloudProviderIdSchema } from '@aetheros/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ControlError } from '../control-errors.js';
import { createBootstrap } from './bootstrap.js';
import type { Providers } from './providers.js';
import { scrape } from './scrape.js';
import { registerTerminal } from './terminal.js';

export async function registerRuntime(
  app: FastifyInstance,
  options: {
    providers: Providers;
    workspaceDir: string;
    dataDir: string;
  },
) {
  const file = join(options.dataDir, 'workspace.json');
  const pathSchema = z.object({ path: z.string().trim().min(1).max(1024) });
  let workspaceDir = await realpath(options.workspaceDir);
  try {
    const saved = pathSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    const path = await realpath(saved.path);
    if (isAbsolute(path) && (await stat(path)).isDirectory()) workspaceDir = path;
  } catch {
    /* Use the default if a previous workspace is no longer available. */
  }
  const { providers } = options;
  providers.setWorkspace(workspaceDir);
  const terminalAvailable = registerTerminal(app, () => workspaceDir);
  const bootstrap = createBootstrap(() => workspaceDir);
  app.addHook('onClose', (_instance, done) => {
    bootstrap.close();
    done();
  });

  app.get('/api/v1/runtime/config', async () => ({
    workspaceDir,
    terminalAvailable,
    terminalReason: terminalAvailable ? undefined : 'This build does not have a native PTY.',
    vault: await providers.vaultStatus(),
    options: await bootstrap.options(),
  }));
  app.put('/api/v1/runtime/workspace', async (req) => {
    const input = pathSchema.parse(req.body).path;
    if (!isAbsolute(input))
      throw new ControlError(400, 'workspace_path', 'Enter an absolute path on this computer.');
    const path = await realpath(input).catch(() => undefined);
    if (!path || !(await stat(path)).isDirectory()) {
      throw new ControlError(
        400,
        'workspace_path',
        'That local directory does not exist or cannot be opened.',
      );
    }
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify({ path }), { mode: 0o600, flag: 'wx' });
      await rename(temp, file);
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
    workspaceDir = path;
    providers.setWorkspace(path);
    return { workspaceDir };
  });
  app.post<{ Params: { provider: string } }>('/api/v1/runtime/keys/:provider', async (req) => {
    const id = CloudProviderIdSchema.parse(req.params.provider);
    const { key } = z
      .object({
        key: z
          .string()
          .trim()
          .max(4096)
          .refine(
            (value) =>
              ![...value].some((char) => char.charCodeAt(0) < 33 || char.charCodeAt(0) > 126),
          ),
      })
      .parse(req.body);
    await providers.setKey(id, key);
    return { vault: await providers.vaultStatus() };
  });
  app.get('/api/v1/runtime/diff', async () => {
    const cwd = workspaceDir;
    const cmd = await resolveCommand('git');
    if (!cmd) return { branch: '', status: 'Git is not installed on this PC.', diff: '' };
    const run = (args: string[]) =>
      runCommand(cmd, ['-c', 'core.fsmonitor=false', ...args], {
        cwd,
        timeout: 5000,
        maxBytes: 300_000,
      });
    const root = await run(['rev-parse', '--show-toplevel']).catch(() => undefined);
    const actual = root?.code === 0 ? await realpath(root.stdout.trim()).catch(() => '') : '';
    const normalized = (path: string) =>
      process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
    if (!actual || normalized(actual) !== normalized(cwd)) {
      return {
        branch: '',
        status: 'Choose a Git repository root as the workspace to see changes.',
        diff: '',
      };
    }
    const [branch, status, staged, unstaged] = await Promise.all([
      run(['branch', '--show-current']),
      run(['status', '--short', '--ignore-submodules=all']),
      run(['diff', '--cached', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--']),
      run(['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--']),
    ]).catch(() => {
      throw new ControlError(413, 'diff_bound', 'This Git diff is too large or could not be read.');
    });
    return {
      branch: branch.stdout.trim() || '(detached HEAD)',
      status: status.stdout.trim() || 'No working tree changes.',
      diff: [staged.stdout, unstaged.stdout].filter(Boolean).join('\n').slice(0, 100_000),
    };
  });
  const actionInput = z.object({
    id: z.string().max(40),
    action: z.enum(['install', 'update']),
    confirmed: z.literal(true),
  });
  app.post('/api/v1/runtime/actions', async (req) => {
    const input = actionInput.parse(req.body);
    return { job: await bootstrap.start(input.id, input.action) };
  });
  app.get<{ Params: { id: string } }>('/api/v1/runtime/actions/:id', (req) => ({
    job: bootstrap.get(req.params.id),
  }));
  app.post<{ Params: { id: string } }>('/api/v1/runtime/actions/:id/cancel', (req) => ({
    job: bootstrap.cancel(req.params.id),
  }));
  app.post('/api/v1/runtime/models/pull', async (req) => {
    const input = z
      .object({ name: z.string().trim().min(1).max(200), confirmed: z.literal(true) })
      .parse(req.body);
    return { job: await bootstrap.pull(input.name) };
  });
  app.post('/api/v1/runtime/scrape', (req) =>
    scrape(z.object({ url: z.string().trim().url().max(2048) }).parse(req.body).url),
  );
}
