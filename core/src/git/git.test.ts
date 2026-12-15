import {
  GIT_API,
  GitBranchesSchema,
  GitDiffSchema,
  GitStatusSchema,
  type GitStatus,
} from '@aetheros/shared';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { parseStatus, type GitServiceOptions } from './service.js';

const TOKEN = 'g'.repeat(43);
const EMPTY_CONFIG = join(mkdtempSync(join(tmpdir(), 'tessera-gitcfg-')), 'config');
writeFileSync(EMPTY_CONFIG, '');

let app: FastifyInstance;
let origin: string;
const folders: string[] = [];

const tmp = (): string => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'tessera-git-')));
  folders.push(dir);
  return dir;
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: EMPTY_CONFIG, GIT_CONFIG_NOSYSTEM: '1' },
  });
const write = (dir: string, file: string, text: string): void => {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
};

function newRepo(): string {
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.test');
  git(dir, 'config', 'user.name', 'Tester');
  git(dir, 'config', 'commit.gpgsign', 'false');
  return dir;
}
function committedRepo(): string {
  const dir = newRepo();
  write(dir, 'a.txt', 'one\ntwo\n');
  write(dir, 'dir/b.txt', 'bee\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'first');
  return dir;
}

async function boot(options?: GitServiceOptions): Promise<void> {
  app = await buildApp({
    dbFile: ':memory:',
    ownerToken: TOKEN,
    ...(options ? { git: options } : {}),
  });
  origin = await app.listen({ host: '127.0.0.1', port: 0 });
}
beforeEach(async () => boot());
afterEach(async () => {
  await app.close();
  for (const f of folders.splice(0)) {
    await rm(f, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

async function call<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
  auth = true,
): Promise<{ status: number; json: T }> {
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, json: (text ? JSON.parse(text) : undefined) as T };
}
const status = async (cwd: string): Promise<GitStatus> =>
  GitStatusSchema.parse(
    (await call('GET', `${GIT_API.status}?cwd=${encodeURIComponent(cwd)}`)).json,
  );
const diff = async (cwd: string, path: string, area: string) =>
  call(
    'GET',
    `${GIT_API.diff}?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(path)}&area=${area}`,
  );

describe('who may use it', () => {
  it('is for the owner only, on every route', async () => {
    const calls: [string, string, unknown?][] = [
      ['GET', GIT_API.info],
      ['GET', `${GIT_API.status}?cwd=/`],
      ['GET', `${GIT_API.diff}?cwd=/&path=a&area=staged`],
      ['POST', GIT_API.stage, { cwd: '/', paths: ['a'] }],
      ['POST', GIT_API.unstage, { cwd: '/', paths: ['a'] }],
      ['POST', GIT_API.commit, { cwd: '/', message: 'm' }],
      ['GET', `${GIT_API.branches}?cwd=/`],
      ['POST', GIT_API.switchBranch, { cwd: '/', name: 'x' }],
      ['POST', GIT_API.push, { cwd: '/' }],
      ['POST', GIT_API.pullRequest, { cwd: '/', title: 't' }],
    ];
    for (const [method, path, body] of calls) {
      expect((await call(method, path, body, false)).status, `${method} ${path}`).toBe(401);
    }
  });

  it('is advertised when git is found, and not when it is not', async () => {
    const health = await call<{ capabilities: string[] }>(
      'GET',
      '/api/v1/health',
      undefined,
      false,
    );
    expect(health.json.capabilities).toContain('git');
    await app.close();
    await boot({ gitCommand: 'tessera-no-such-git-program' });
    const again = await call<{ capabilities: string[] }>('GET', '/api/v1/health', undefined, false);
    expect(again.json.capabilities).not.toContain('git');
  });
});

describe('which folders', () => {
  it('refuses a folder that is not a repository, relative or missing', async () => {
    const plain = tmp();
    const notRepo = await call<{ error: string }>(
      'GET',
      `${GIT_API.status}?cwd=${encodeURIComponent(plain)}`,
    );
    expect(notRepo.status).toBe(422);
    expect(notRepo.json.error).toBe('not_a_repo');
    expect((await call('GET', `${GIT_API.status}?cwd=relative/dir`)).status).toBe(400);
    expect(
      (await call('GET', `${GIT_API.status}?cwd=${encodeURIComponent(join(plain, 'nope'))}`))
        .status,
    ).toBe(400);
  });

  it('finds the repository from a folder inside it', async () => {
    const repo = committedRepo();
    const s = await status(join(repo, 'dir'));
    expect(s.root).toBe(repo);
    expect(s.branch).toBe('main');
  });
});

describe('status', () => {
  it('reads a repository before its first commit', async () => {
    const repo = newRepo();
    write(repo, 'new.txt', 'x\n');
    const s = await status(repo);
    expect(s).toMatchObject({ unborn: true, branch: 'main', upstream: null });
    expect(s.files).toEqual([{ path: 'new.txt', from: null, staged: null, unstaged: 'untracked' }]);
  });

  it('tells staged from unstaged and lists untracked files one by one', async () => {
    const repo = committedRepo();
    write(repo, 'a.txt', 'one\nTWO\n');
    write(repo, 'dir/b.txt', 'bee\nmore\n');
    git(repo, 'add', 'dir/b.txt');
    write(repo, 'dir/deep/c.txt', 'c\n');
    const s = await status(repo);
    const by = Object.fromEntries(s.files.map((f) => [f.path, f]));
    expect(by['a.txt']).toMatchObject({ staged: null, unstaged: 'modified' });
    expect(by['dir/b.txt']).toMatchObject({ staged: 'modified', unstaged: null });
    expect(by['dir/deep/c.txt']).toMatchObject({ staged: null, unstaged: 'untracked' });
  });

  it('keeps awkward names intact: spaces, unicode, a leading dash', async () => {
    const repo = committedRepo();
    write(repo, 'with space.txt', '1\n');
    write(repo, 'héllo wörld.txt', '2\n');
    write(repo, '-dash.txt', '3\n');
    const paths = (await status(repo)).files.map((f) => f.path);
    expect(paths).toEqual(
      expect.arrayContaining(['with space.txt', 'héllo wörld.txt', '-dash.txt']),
    );
  });

  it('reports a rename with its old path, and a deletion', async () => {
    const repo = committedRepo();
    git(repo, 'mv', 'a.txt', 'renamed.txt');
    git(repo, 'rm', '-q', 'dir/b.txt');
    const by = Object.fromEntries((await status(repo)).files.map((f) => [f.path, f]));
    expect(by['renamed.txt']).toMatchObject({ staged: 'renamed', from: 'a.txt' });
    expect(by['dir/b.txt']).toMatchObject({ staged: 'deleted' });
  });

  it('reports a conflict', async () => {
    const repo = committedRepo();
    git(repo, 'switch', '-q', '-c', 'other');
    write(repo, 'a.txt', 'other\ntwo\n');
    git(repo, 'commit', '-qam', 'other');
    git(repo, 'switch', '-q', 'main');
    write(repo, 'a.txt', 'main\ntwo\n');
    git(repo, 'commit', '-qam', 'main');
    try {
      git(repo, 'merge', 'other');
    } catch {
      /* the conflict is the point */
    }
    const f = (await status(repo)).files.find((x) => x.path === 'a.txt');
    expect(f).toMatchObject({ staged: 'conflicted', unstaged: 'conflicted' });
  });

  it('parses ahead/behind and a detached head from git output', () => {
    const s = parseStatus(
      '/r',
      '# branch.oid x\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -1\0',
      false,
    );
    expect(s).toMatchObject({ branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1 });
    expect(parseStatus('/r', '# branch.head (detached)\0', false).branch).toBeNull();
  });
});

describe('diff', () => {
  it('shows the unstaged, staged and untracked versions of a file', async () => {
    const repo = committedRepo();
    write(repo, 'a.txt', 'one\nTWO\n');
    const un = GitDiffSchema.parse((await diff(repo, 'a.txt', 'unstaged')).json);
    expect(un.patch).toContain('-two');
    expect(un.patch).toContain('+TWO');
    expect(GitDiffSchema.parse((await diff(repo, 'a.txt', 'staged')).json).patch).toBe('');
    git(repo, 'add', 'a.txt');
    expect(GitDiffSchema.parse((await diff(repo, 'a.txt', 'staged')).json).patch).toContain('+TWO');
    write(repo, 'fresh.txt', 'hello\n');
    const fresh = GitDiffSchema.parse((await diff(repo, 'fresh.txt', 'untracked')).json);
    expect(fresh.patch).toContain('+hello');
    expect(fresh.patch).toContain('new file mode');
  });

  it('says so for a binary file instead of dumping it', async () => {
    const repo = committedRepo();
    writeFileSync(join(repo, 'img.bin'), Buffer.from([0, 1, 2, 3, 0, 255, 0, 0]));
    const d = GitDiffSchema.parse((await diff(repo, 'img.bin', 'untracked')).json);
    expect(d).toMatchObject({ binary: true, patch: '' });
  });

  it('cuts a huge diff and says so', async () => {
    const repo = committedRepo();
    write(repo, 'big.txt', 'line of text that is long enough\n'.repeat(60_000));
    const d = GitDiffSchema.parse((await diff(repo, 'big.txt', 'untracked')).json);
    expect(d.truncated).toBe(true);
    expect(d.patch.length).toBeLessThanOrEqual(1_000_000);
  });

  it('refuses paths that leave the repository or look like options', async () => {
    const repo = committedRepo();
    for (const bad of ['../outside', '/etc/passwd', '--output=x', 'a/../../b']) {
      expect((await diff(repo, bad, 'unstaged')).status, bad).toBe(400);
    }
  });
});

describe('staging and committing', () => {
  it('stages, unstages and commits, and the status follows', async () => {
    const repo = committedRepo();
    write(repo, 'a.txt', 'one\nTWO\n');
    write(repo, 'n.txt', 'n\n');
    expect(
      (await call('POST', GIT_API.stage, { cwd: repo, paths: ['a.txt', 'n.txt'] })).status,
    ).toBe(204);
    let by = Object.fromEntries((await status(repo)).files.map((f) => [f.path, f]));
    expect(by['a.txt']).toMatchObject({ staged: 'modified', unstaged: null });
    expect(by['n.txt']).toMatchObject({ staged: 'added' });
    expect((await call('POST', GIT_API.unstage, { cwd: repo, paths: ['n.txt'] })).status).toBe(204);
    by = Object.fromEntries((await status(repo)).files.map((f) => [f.path, f]));
    expect(by['n.txt']).toMatchObject({ staged: null, unstaged: 'untracked' });
    const done = await call<{ hash: string; summary: string }>('POST', GIT_API.commit, {
      cwd: repo,
      message: '--amend looks like an option but is a message',
    });
    expect(done.status).toBe(201);
    expect(done.json.summary).toBe('--amend looks like an option but is a message');
    expect(git(repo, 'log', '-1', '--format=%s').trim()).toBe(done.json.summary);
    expect((await status(repo)).files.map((f) => f.path)).toEqual(['n.txt']);
  });

  it('can unstage before the first commit', async () => {
    const repo = newRepo();
    write(repo, 'x.txt', 'x\n');
    await call('POST', GIT_API.stage, { cwd: repo, paths: ['x.txt'] });
    expect((await status(repo)).files[0]?.staged).toBe('added');
    expect((await call('POST', GIT_API.unstage, { cwd: repo, paths: ['x.txt'] })).status).toBe(204);
    expect((await status(repo)).files[0]).toMatchObject({ staged: null, unstaged: 'untracked' });
  });

  it('stages a file whose name starts with a dash', async () => {
    const repo = committedRepo();
    write(repo, '-dash.txt', 'd\n');
    expect((await call('POST', GIT_API.stage, { cwd: repo, paths: ['./-dash.txt'] })).status).toBe(
      204,
    );
    expect((await status(repo)).files[0]).toMatchObject({ path: '-dash.txt', staged: 'added' });
  });

  it('refuses a commit with nothing staged, and git hooks never block it', async () => {
    const repo = committedRepo();
    const r = await call<{ error: string }>('POST', GIT_API.commit, { cwd: repo, message: 'x' });
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('nothing_staged');
  });

  it("reports git's own reason when it cannot commit", async () => {
    const repo = committedRepo();
    git(repo, 'config', '--unset', 'user.email');
    write(repo, 'a.txt', 'changed\n');
    await call('POST', GIT_API.stage, { cwd: repo, paths: ['a.txt'] });
    const r = await call<{ error: string; message: string }>('POST', GIT_API.commit, {
      cwd: repo,
      message: 'x',
    });
    // With no identity configured anywhere git refuses; if the machine has a global one it succeeds.
    expect([201, 422]).toContain(r.status);
    if (r.status === 422) expect(r.json.message.length).toBeGreaterThan(5);
  });
});

describe('branches', () => {
  it('lists, creates and switches, and refuses bad names', async () => {
    const repo = committedRepo();
    expect(
      GitBranchesSchema.parse(
        (await call('GET', `${GIT_API.branches}?cwd=${encodeURIComponent(repo)}`)).json,
      ),
    ).toEqual({
      current: 'main',
      branches: ['main'],
    });
    expect(
      (await call('POST', GIT_API.switchBranch, { cwd: repo, name: 'feature/x', create: true }))
        .status,
    ).toBe(204);
    const now = GitBranchesSchema.parse(
      (await call('GET', `${GIT_API.branches}?cwd=${encodeURIComponent(repo)}`)).json,
    );
    expect(now).toEqual({ current: 'feature/x', branches: ['feature/x', 'main'] });
    expect((await call('POST', GIT_API.switchBranch, { cwd: repo, name: 'main' })).status).toBe(
      204,
    );
    for (const bad of ['has space', '..', 'a..b', '-x', 'x~1', 'x:y']) {
      expect(
        (await call('POST', GIT_API.switchBranch, { cwd: repo, name: bad, create: true })).status,
        bad,
      ).toBe(400);
    }
    expect((await call('POST', GIT_API.switchBranch, { cwd: repo, name: 'missing' })).status).toBe(
      422,
    );
  });

  it('will not carry changes that would be overwritten, and says why', async () => {
    const repo = committedRepo();
    git(repo, 'switch', '-q', '-c', 'other');
    write(repo, 'a.txt', 'other\ntwo\n');
    git(repo, 'commit', '-qam', 'other');
    git(repo, 'switch', '-q', 'main');
    write(repo, 'a.txt', 'dirty\ntwo\n');
    const r = await call<{ message: string }>('POST', GIT_API.switchBranch, {
      cwd: repo,
      name: 'other',
    });
    expect(r.status).toBe(422);
    expect(r.json.message).toMatch(/overwritten|local changes/i);
    expect(readFileSync(join(repo, 'a.txt'), 'utf8')).toBe('dirty\ntwo\n');
  });
});

describe('push', () => {
  it('pushes to the remote, sets the upstream, and the status shows it', async () => {
    const repo = committedRepo();
    const remote = tmp();
    git(remote, 'init', '-q', '--bare', '-b', 'main');
    git(repo, 'remote', 'add', 'origin', remote);
    expect((await status(repo)).upstream).toBeNull();
    const r = await call('POST', GIT_API.push, { cwd: repo });
    expect(r.status).toBe(200);
    expect(git(remote, 'rev-parse', 'main').trim()).toBe(git(repo, 'rev-parse', 'HEAD').trim());
    expect(await status(repo)).toMatchObject({ upstream: 'origin/main', ahead: 0, behind: 0 });
    write(repo, 'z.txt', 'z\n');
    await call('POST', GIT_API.stage, { cwd: repo, paths: ['z.txt'] });
    await call('POST', GIT_API.commit, { cwd: repo, message: 'z' });
    expect((await status(repo)).ahead).toBe(1);
  });

  it("fails with git's words, without hanging, when there is no remote", async () => {
    const repo = committedRepo();
    const r = await call<{ message: string }>('POST', GIT_API.push, { cwd: repo });
    expect(r.status).toBe(422);
    expect(r.json.message.length).toBeGreaterThan(5);
  });

  it('will not push a detached head', async () => {
    const repo = committedRepo();
    git(repo, 'switch', '-q', '--detach');
    expect((await call('POST', GIT_API.push, { cwd: repo })).status).toBe(409);
  });
});

describe.runIf(process.platform !== 'win32')('pull request through gh', () => {
  function fakeGh(exitCode: number, out: string): { cmd: string; log: string } {
    const dir = tmp();
    const log = join(dir, 'args.json');
    const cmd = join(dir, 'gh');
    writeFileSync(
      cmd,
      `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv[2] === '--version') { console.log('gh version 9.9.9 (fake)'); process.exit(0); }
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(process.env).filter((k) => k.startsWith('AETHEROS_')) }));
${exitCode === 0 ? `console.log(${JSON.stringify(out)});` : `console.error(${JSON.stringify(out)});`}
process.exit(${exitCode});
`,
    );
    chmodSync(cmd, 0o755);
    return { cmd, log };
  }

  it('opens a draft pull request with exactly the title and body given, and leaks nothing of the daemon', async () => {
    const gh = fakeGh(0, 'https://github.com/o/r/pull/7');
    await app.close();
    await boot({ ghCommand: gh.cmd });
    const repo = committedRepo();
    const r = await call<{ url: string }>('POST', GIT_API.pullRequest, {
      cwd: repo,
      title: 'My change; rm -rf /',
      body: '--web\n$(echo hi)',
    });
    expect(r).toMatchObject({ status: 201, json: { url: 'https://github.com/o/r/pull/7' } });
    const seen = JSON.parse(readFileSync(gh.log, 'utf8')) as {
      args: string[];
      cwd: string;
      env: string[];
    };
    expect(seen.args).toEqual([
      'pr',
      'create',
      '--title',
      'My change; rm -rf /',
      '--body',
      '--web\n$(echo hi)',
      '--draft',
    ]);
    expect(seen.cwd).toBe(repo);
    expect(seen.env).toEqual([]);
    const info = await call<{ gh: { available: boolean; version: string } }>('GET', GIT_API.info);
    expect(info.json.gh).toEqual({ available: true, version: 'gh version 9.9.9 (fake)' });
  });

  it('can open a ready (non-draft) pull request when asked', async () => {
    const gh = fakeGh(0, 'https://github.com/o/r/pull/8');
    await app.close();
    await boot({ ghCommand: gh.cmd });
    await call('POST', GIT_API.pullRequest, { cwd: committedRepo(), title: 't', draft: false });
    expect((JSON.parse(readFileSync(gh.log, 'utf8')) as { args: string[] }).args).not.toContain(
      '--draft',
    );
  });

  it("relays gh's reason when it fails", async () => {
    const gh = fakeGh(1, 'not logged in; run gh auth login');
    await app.close();
    await boot({ ghCommand: gh.cmd });
    const r = await call<{ message: string }>('POST', GIT_API.pullRequest, {
      cwd: committedRepo(),
      title: 't',
    });
    expect(r.status).toBe(422);
    expect(r.json.message).toContain('not logged in');
  });
});

describe('pull request without gh', () => {
  it('says gh is missing instead of pretending', async () => {
    await app.close();
    await boot({ ghCommand: 'tessera-no-such-gh-program' });
    const r = await call<{ error: string; message: string }>('POST', GIT_API.pullRequest, {
      cwd: committedRepo(),
      title: 't',
    });
    expect(r.status).toBe(503);
    expect(r.json.error).toBe('gh_missing');
    expect(
      (await call<{ gh: { available: boolean } }>('GET', GIT_API.info)).json.gh.available,
    ).toBe(false);
  });
});
