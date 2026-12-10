import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobEvent, JobSpec, NodeToCore } from '@aetheros/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { ToolDef } from '../registry.js';
import { JobRunner, type RunnerDeps } from './runner.js';
import { assertSafeRef, resolveInsideRoots, resolveRoots, SandboxError } from './sandbox.js';

const NODE = process.execPath;
const tmp = (p: string) => realpathSync.native(mkdtempSync(join(tmpdir(), p)));

async function until(cond: () => boolean, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

function harness(root: string | string[], extra: Partial<RunnerDeps> = {}) {
  const sent: NodeToCore[] = [];
  const runner = new JobRunner({
    roots: Array.isArray(root) ? root : [root],
    send: (m) => sent.push(m),
    ...extra,
  });
  const events = (jobId: string): JobEvent[] =>
    sent.flatMap((m) => (m.type === 'job.event' && m.event.jobId === jobId ? [m.event] : []));
  const text = (jobId: string, stream?: JobEvent['stream']): string =>
    events(jobId)
      .filter((e) => !stream || e.stream === stream)
      .map((e) => e.data)
      .join('');
  const finished = (jobId: string) =>
    sent.find(
      (m): m is Extract<NodeToCore, { type: 'job.finished' }> =>
        m.type === 'job.finished' && m.jobId === jobId,
    );
  const exec = (command: string, args: string[], cwd: string, more: object = {}): JobSpec => ({
    kind: 'exec',
    command,
    args,
    cwd,
    ...more,
  });
  return { runner, sent, events, text, finished, exec };
}

describe('sandbox', () => {
  const root = tmp('sbx-root-');
  const outside = tmp('sbx-out-');
  mkdirSync(join(root, 'sub'));
  const roots = resolveRoots([root]);

  it('accepts directories inside a root, including the root itself', () => {
    expect(resolveInsideRoots(root, roots)).toBe(root);
    expect(resolveInsideRoots(join(root, 'sub'), roots)).toBe(join(root, 'sub'));
  });

  it('rejects outside, traversal, prefix-sibling, relative, missing and non-directory targets', () => {
    const sibling = `${root}-evil`;
    mkdirSync(sibling);
    writeFileSync(join(root, 'file.txt'), 'x');
    const code = (t: string): string | undefined => {
      try {
        resolveInsideRoots(t, roots);
        return undefined;
      } catch (e) {
        return e instanceof SandboxError ? e.code : 'other';
      }
    };
    expect(code(outside)).toBe('outside_roots');
    expect(code(join(root, '..', 'etc'))).toMatch(/outside_roots|not_found/);
    expect(code(join(root, 'sub', '..', '..'))).toBe('outside_roots');
    expect(code(sibling)).toBe('outside_roots'); // "/x/root-evil" must not match root "/x/root"
    expect(code('relative/path')).toBe('not_absolute');
    expect(code(join(root, 'nope'))).toBe('not_found');
    expect(code(join(root, 'file.txt'))).toBe('not_directory');
  });

  it('defeats symlink escapes (a link inside the root pointing outside)', () => {
    const link = join(root, 'escape');
    try {
      symlinkSync(outside, link, 'dir');
    } catch {
      return; // symlinks need privileges on some Windows setups
    }
    expect(() => resolveInsideRoots(link, roots)).toThrow(/outside this node's allowed/);
  });

  it('refuses everything when no roots are configured', () => {
    expect(() => resolveInsideRoots(root, [])).toThrow(/no allowed directories/);
    expect(resolveRoots([join(root, 'does-not-exist')])).toEqual([]);
  });

  it('rejects git refs that could be parsed as options', () => {
    for (const bad of ['--upload-pack=x', '-f', 'a b', 'a;rm', ''])
      expect(() => assertSafeRef(bad), bad).toThrow();
    for (const ok of ['HEAD', 'main', 'feature/x-1', 'v1.2.3', 'HEAD~2', 'abc123'])
      expect(() => assertSafeRef(ok)).not.toThrow();
  });
});

describe('job runner (real processes)', () => {
  const cleanup: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    for (const fn of cleanup.splice(0)) await fn();
  });

  it('streams stdout/stderr with monotonic seq and reports success', async () => {
    const root = tmp('run-');
    const h = harness(root);
    h.runner.start('j1', h.exec(NODE, ['-e', "console.log('out'); console.error('err')"], root));
    await until(() => !!h.finished('j1'), 'finish');
    expect(h.finished('j1')).toMatchObject({ status: 'succeeded', exitCode: 0 });
    expect(h.text('j1', 'stdout')).toContain('out');
    expect(h.text('j1', 'stderr')).toContain('err');
    const seqs = h.events('j1').map((e) => e.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1));
    expect(h.sent[0]).toMatchObject({ type: 'job.started', jobId: 'j1' });
  });

  it('keeps its own status lines on their own lines, never glued to program output', async () => {
    const root = tmp('run-');
    const h = harness(root);
    h.runner.start(
      'j',
      h.exec(NODE, ['-e', "process.stdout.write('no trailing newline')"], root, {
        timeoutSeconds: 30,
      }),
    );
    h.runner.start('k', h.exec(NODE, ['-e', '1'], tmp('elsewhere-')));
    await until(() => !!h.finished('j') && !!h.finished('k'), 'finish');
    for (const id of ['j', 'k']) {
      for (const e of h.events(id).filter((x) => x.stream === 'system'))
        expect(e.data.endsWith('\n')).toBe(true);
    }
    expect(h.text('j', 'stdout')).toBe('no trailing newline');
  });

  it('reports a non-zero exit as failed with the exit code', async () => {
    const root = tmp('run-');
    const h = harness(root);
    h.runner.start('j', h.exec(NODE, ['-e', 'process.exit(3)'], root));
    await until(() => !!h.finished('j'), 'finish');
    expect(h.finished('j')).toMatchObject({ status: 'failed', exitCode: 3 });
  });

  it('NEVER spawns when cwd is outside the allowed roots (proved by a marker file)', async () => {
    const root = tmp('run-');
    const outside = tmp('out-');
    const marker = join(outside, 'marker');
    const h = harness(root);
    h.runner.start(
      'j',
      h.exec(
        NODE,
        ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`],
        outside,
      ),
    );
    await until(() => !!h.finished('j'), 'finish');
    expect(h.finished('j')?.status).toBe('failed');
    expect(h.text('j', 'system')).toMatch(/outside this node's allowed directories/);
    await new Promise((r) => setTimeout(r, 300));
    expect(existsSync(marker)).toBe(false);
  });

  it('refuses all work when the node has no allowed directories', async () => {
    const dir = tmp('run-');
    const h = harness([]);
    h.runner.start('j', h.exec(NODE, ['-e', '1'], dir));
    await until(() => !!h.finished('j'), 'finish');
    expect(h.text('j', 'system')).toMatch(/no allowed directories/);
  });

  it('does not use a shell: metacharacters in arguments are inert', async () => {
    const root = tmp('run-');
    const marker = join(root, 'pwned');
    const h = harness(root);
    h.runner.start(
      'j',
      h.exec(
        NODE,
        ['-e', 'console.log(process.argv[1])', `; touch ${marker} #`, '$(touch ' + marker + ')'],
        root,
      ),
    );
    await until(() => !!h.finished('j'), 'finish');
    expect(existsSync(marker)).toBe(false);
    expect(h.text('j', 'stdout')).toContain('touch');
  });

  it('fails cleanly when the command does not exist', async () => {
    const root = tmp('run-');
    const h = harness(root);
    h.runner.start('j', h.exec('definitely-not-a-command-xyz', [], root));
    await until(() => !!h.finished('j'), 'finish');
    expect(h.finished('j')?.status).toBe('failed');
    expect(h.text('j', 'system')).toMatch(/not found/i);
  });

  it('cancel kills the WHOLE process tree, grandchildren included', async () => {
    const root = tmp('run-');
    const h = harness(root);
    const script = `
      const { spawn } = require('child_process');
      const g = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
      console.log('GRANDCHILD=' + g.pid);
      setInterval(()=>{},1000);`;
    h.runner.start('j', h.exec(NODE, ['-e', script], root));
    await until(() => /GRANDCHILD=\d+/.test(h.text('j', 'stdout')), 'grandchild pid');
    const grandchild = Number(/GRANDCHILD=(\d+)/.exec(h.text('j', 'stdout'))![1]);
    const alive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive(grandchild)).toBe(true);
    h.runner.cancel('j');
    await until(() => !!h.finished('j'), 'cancelled finish');
    expect(h.finished('j')?.status).toBe('cancelled');
    await until(() => !alive(grandchild), 'grandchild dead', 6000);
  });

  it('a cancel that arrives before the process exists is honoured: nothing is ever spawned', async () => {
    const root = tmp('run-');
    const marker = join(root, 'ran');
    const h = harness(root);
    // "node" is not an absolute path, so the runner must resolve it first (an async step).
    h.runner.start(
      'j',
      h.exec(
        'node',
        [
          '-e',
          `setTimeout(() => require('fs').writeFileSync(${JSON.stringify(marker)}, 'x'), 200)`,
        ],
        root,
      ),
    );
    h.runner.cancel('j'); // lands while the command is still being resolved
    await until(() => !!h.finished('j'), 'finish');
    expect(h.finished('j')?.status).toBe('cancelled');
    await new Promise((r) => setTimeout(r, 800));
    expect(existsSync(marker)).toBe(false);
  });

  it('enforces timeoutSeconds', async () => {
    const root = tmp('run-');
    const h = harness(root);
    h.runner.start(
      'j',
      h.exec(NODE, ['-e', 'setInterval(()=>{},1000)'], root, { timeoutSeconds: 1 }),
    );
    await until(() => !!h.finished('j'), 'timeout finish', 10000);
    expect(h.finished('j')?.status).toBe('failed');
    expect(h.text('j', 'system')).toMatch(/Timed out after 1s/);
  });

  it('ignores a re-sent dispatch for a job it already holds', async () => {
    const root = tmp('run-');
    const h = harness(root);
    const spec = h.exec(NODE, ['-e', "console.log('once')"], root);
    h.runner.start('j', spec);
    h.runner.start('j', spec);
    await until(() => !!h.finished('j'), 'finish');
    expect(h.text('j', 'stdout').match(/once/g)).toHaveLength(1);
    expect(h.sent.filter((m) => m.type === 'job.finished')).toHaveLength(1);
  });

  it('caps runaway output and says so', async () => {
    const root = tmp('run-');
    const h = harness(root, { maxOutputBytes: 2048 });
    h.runner.start('j', h.exec(NODE, ['-e', "process.stdout.write('x'.repeat(100000))"], root));
    await until(() => !!h.finished('j'), 'finish');
    expect(h.text('j', 'stdout').length).toBeLessThanOrEqual(2048 + 16000);
    expect(h.text('j', 'system')).toMatch(/Output exceeded/);
  });

  it('replays only the gap on reconcile, resends results, and drops jobs the core does not know', async () => {
    const root = tmp('run-');
    const h = harness(root, { isConnected: () => false });
    // Writes are spaced out so every OS delivers them as separate chunks (pipe coalescing differs).
    const spaced =
      "process.stdout.write('a\\n'); setTimeout(() => process.stdout.write('b\\n'), 150); setTimeout(() => process.stdout.write('c\\n'), 300)";
    h.runner.start('known', h.exec(NODE, ['-e', spaced], root));
    h.runner.start('unknown', h.exec(NODE, ['-e', '1'], root));
    await until(() => !!h.finished('known') && !!h.finished('unknown'), 'both finished');
    const total = h.events('known').length;
    expect(total).toBeGreaterThanOrEqual(3); // precondition: there is a gap to replay
    h.sent.length = 0; // simulate: everything above was lost while offline
    h.runner.reconcile({ known: 1 }); // core holds only seq 1 of "known"; has never heard of "unknown"
    const replayed = h.sent
      .filter((m) => m.type === 'job.event')
      .map((m) => (m as { event: JobEvent }).event.seq);
    expect(replayed).toEqual(Array.from({ length: total - 1 }, (_, i) => i + 2));
    expect(h.sent.some((m) => m.type === 'job.finished' && m.jobId === 'known')).toBe(true);
    expect(h.runner.resumeInfo().map((r) => r.jobId)).toEqual(['known']);
  });
});

describe('git worktrees', () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
      cwd,
      encoding: 'utf8',
    });
  const makeRepo = () => {
    const root = tmp('wt-');
    const repo = join(root, 'repo');
    mkdirSync(join(repo, 'pkg'), { recursive: true });
    git(root, 'init', '-q', repo);
    writeFileSync(join(repo, 'pkg', 'a.txt'), 'hello');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'init');
    return { root, repo };
  };

  it('runs in an isolated worktree that mirrors the subdirectory, and removes it when clean', async () => {
    const { root, repo } = makeRepo();
    const h = harness(root);
    h.runner.start(
      'wt1',
      h.exec(NODE, ['-e', 'console.log(process.cwd())'], join(repo, 'pkg'), { worktree: { repo } }),
    );
    await until(() => !!h.finished('wt1'), 'finish', 15000);
    const printed = h.text('wt1', 'stdout').trim();
    expect(h.finished('wt1')?.status, h.text('wt1', 'system')).toBe('succeeded');
    expect(printed).toContain(join('.aetheros-worktrees', 'wt1'));
    expect(printed.endsWith('pkg')).toBe(true);
    expect(printed.startsWith(repo)).toBe(false); // not the user's working copy
    expect(existsSync(join(root, '.aetheros-worktrees', 'wt1'))).toBe(false);
    expect(h.text('wt1', 'system')).toMatch(/clean and has been removed/);
    expect(git(repo, 'status', '--porcelain').trim()).toBe(''); // original untouched
  });

  it('keeps a dirty worktree and lists the changes; the original working copy stays untouched', async () => {
    const { root, repo } = makeRepo();
    const h = harness(root);
    h.runner.start(
      'wt2',
      h.exec(NODE, ['-e', "require('fs').writeFileSync('new.txt','agent output')"], repo, {
        worktree: { repo },
      }),
    );
    await until(() => !!h.finished('wt2'), 'finish', 15000);
    expect(h.finished('wt2')?.status, h.text('wt2', 'system')).toBe('succeeded');
    const kept = join(root, '.aetheros-worktrees', 'wt2');
    expect(readFileSync(join(kept, 'new.txt'), 'utf8')).toBe('agent output');
    expect(h.text('wt2', 'system')).toMatch(/Worktree kept.*new\.txt/s);
    expect(existsSync(join(repo, 'new.txt'))).toBe(false);
  });

  it('refuses a worktree request whose repo is outside the roots or not a repository', async () => {
    const { root } = makeRepo();
    const other = tmp('other-');
    const h = harness(root);
    h.runner.start('a', h.exec(NODE, ['-e', '1'], root, { worktree: { repo: other } }));
    h.runner.start('b', h.exec(NODE, ['-e', '1'], root, { worktree: { repo: root } }));
    await until(() => !!h.finished('a') && !!h.finished('b'), 'finish', 15000);
    expect(h.finished('a')?.status).toBe('failed');
    expect(h.text('a', 'system')).toMatch(/outside/);
    expect(h.finished('b')?.status).toBe('failed');
    expect(h.text('b', 'system')).toMatch(/not a Git repository/);
  });

  it('rejects option-like refs before git ever sees them', async () => {
    const { root, repo } = makeRepo();
    const h = harness(root);
    h.runner.start(
      'r',
      h.exec(NODE, ['-e', '1'], repo, { worktree: { repo, ref: '--upload-pack=evil' } }),
    );
    await until(() => !!h.finished('r'), 'finish');
    expect(h.text('r', 'system')).toMatch(/not an acceptable git ref/);
  });
});

describe('bootstrap jobs', () => {
  const nodeCatalog = (argv: string[]): ToolDef[] => [
    {
      id: 'fake',
      name: 'Fake',
      category: 'runtime',
      bins: ['fake'],
      versionArgs: [],
      methods: () => [
        { id: 'm', label: 'm', command: argv.join(' '), requiresElevation: false, argv },
      ],
    },
  ];

  it('runs only a method the node itself defines, then triggers a rescan', async () => {
    let rescans = 0;
    const h = harness(tmp('b-'), {
      catalog: nodeCatalog([NODE, '-e', "console.log('installing')"]),
      onToolsChanged: () => void rescans++,
    });
    h.runner.start('i', { kind: 'bootstrap.install', toolId: 'fake', methodId: 'm' });
    await until(() => !!h.finished('i'), 'finish');
    expect(h.finished('i')?.status).toBe('succeeded');
    expect(h.text('i', 'stdout')).toContain('installing');
    expect(rescans).toBe(1);
  });

  it('refuses unknown tools/methods and never rescans after a failed install', async () => {
    let rescans = 0;
    const h = harness(tmp('b-'), {
      catalog: nodeCatalog([NODE, '-e', 'process.exit(1)']),
      onToolsChanged: () => void rescans++,
    });
    h.runner.start('unknown', { kind: 'bootstrap.install', toolId: 'rm-rf', methodId: 'm' });
    h.runner.start('failing', { kind: 'bootstrap.install', toolId: 'fake', methodId: 'm' });
    await until(() => !!h.finished('unknown') && !!h.finished('failing'), 'finish');
    expect(h.finished('unknown')?.status).toBe('failed');
    expect(h.text('unknown', 'system')).toMatch(/No install method/);
    expect(h.finished('failing')?.status).toBe('failed');
    expect(rescans).toBe(0);
  });

  describe('ollama pull', () => {
    let server: Server | undefined;
    afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));
    const fakeOllama = async (lines: (string | number)[]): Promise<string> => {
      server = createServer((req, res) => {
        if (req.url !== '/api/pull') return void res.writeHead(404).end();
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        void (async () => {
          for (const l of lines) {
            if (typeof l === 'number') await new Promise((r) => setTimeout(r, l));
            else res.write(`${l}\n`);
          }
          res.end();
        })();
      });
      await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    };

    it('streams progress and succeeds', async () => {
      const url = await fakeOllama([
        JSON.stringify({ status: 'pulling manifest' }),
        JSON.stringify({ status: 'downloading', completed: 50, total: 100 }),
        JSON.stringify({ status: 'downloading', completed: 100, total: 100 }),
        JSON.stringify({ status: 'success' }),
      ]);
      let changed = 0;
      const h = harness(tmp('p-'), { ollamaUrl: url, onToolsChanged: () => void changed++ });
      h.runner.start('p', { kind: 'bootstrap.pullModel', model: 'llama3:8b' });
      await until(() => !!h.finished('p'), 'finish');
      expect(h.finished('p')).toMatchObject({ status: 'succeeded', exitCode: 0 });
      expect(h.text('p', 'stdout')).toMatch(/pulling manifest/);
      expect(h.text('p', 'stdout')).toMatch(/downloading 100%/);
      expect(changed).toBe(1);
    });

    it('surfaces an Ollama error, an unreachable server, and a bad model name', async () => {
      const url = await fakeOllama([
        JSON.stringify({ error: 'pull model manifest: file does not exist' }),
      ]);
      const h = harness(tmp('p-'), { ollamaUrl: url });
      h.runner.start('err', { kind: 'bootstrap.pullModel', model: 'nope' });
      h.runner.start('bad', { kind: 'bootstrap.pullModel', model: 'x; rm -rf /' });
      h.runner.start('down', { kind: 'bootstrap.pullModel', model: 'ok' });
      const down = harness(tmp('p-'), { ollamaUrl: 'http://127.0.0.1:1' });
      down.runner.start('down', { kind: 'bootstrap.pullModel', model: 'ok' });
      await until(
        () => !!h.finished('err') && !!h.finished('bad') && !!down.finished('down'),
        'finish',
      );
      expect(h.text('err', 'system')).toMatch(/file does not exist/);
      expect(h.text('bad', 'system')).toMatch(/not a valid model name/);
      expect(down.text('down', 'system')).toMatch(/not reachable/);
    });

    it('can be cancelled mid-download', async () => {
      const url = await fakeOllama([
        JSON.stringify({ status: 'downloading', completed: 1, total: 100 }),
        5000,
      ]);
      const h = harness(tmp('p-'), { ollamaUrl: url });
      h.runner.start('c', { kind: 'bootstrap.pullModel', model: 'big' });
      await until(() => /downloading/.test(h.text('c', 'stdout')), 'first progress');
      h.runner.cancel('c');
      await until(() => !!h.finished('c'), 'cancel finish');
      expect(h.finished('c')?.status).toBe('cancelled');
    });
  });
});
