import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import {
  GIT_LIMITS,
  type ChangeKind,
  type DiffArea,
  type FileChange,
  type GitBranches,
  type GitCommitResult,
  type GitDiff,
  type GitInfo,
  type GitStatus,
} from '@aetheros/shared';
import { withoutDaemonSettings } from '../child-env.js';
import { FolderError, resolveFolder } from '../folder.js';

/** A git request that could not be done, with wording a person can act on. */
export class GitError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface Ran {
  code: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export interface GitServiceOptions {
  /** The program to run for git and the GitHub CLI (tests point these at stand-ins). */
  gitCommand?: string;
  ghCommand?: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

const STATUS_LETTER: Record<string, ChangeKind> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  T: 'type-changed',
};

/**
 * Runs git (and `gh`) for a working folder. Every call is an argument list handed to the program,
 * never a shell line, and every path comes after `--`, so nothing a person types is read as an
 * option. Git never asks a question: prompts are off, so a push without credentials fails with git's
 * own words instead of hanging.
 */
export class GitService {
  private readonly gitCommand: string;
  private readonly ghCommand: string;
  private readonly home: string;
  private readonly timeoutMs: number;
  private readonly env: Record<string, string>;

  constructor(options: GitServiceOptions = {}) {
    this.gitCommand = options.gitCommand ?? 'git';
    this.ghCommand = options.ghCommand ?? 'gh';
    this.home = options.home ?? homedir();
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.env = {
      ...withoutDaemonSettings(options.env ?? process.env),
      GIT_TERMINAL_PROMPT: '0',
      GIT_OPTIONAL_LOCKS: '0',
      GCM_INTERACTIVE: 'never',
      LC_ALL: 'C',
      GH_PROMPT_DISABLED: '1',
    };
  }

  private run(
    command: string,
    args: readonly string[],
    cwd: string,
    maxBytes = 8_000_000,
  ): Promise<Ran> {
    return new Promise((resolve, reject) => {
      execFile(
        command,
        [...args],
        { cwd, env: this.env, timeout: this.timeoutMs, maxBuffer: maxBytes, windowsHide: true },
        (error, stdout, stderr) => {
          const e = error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
          if (e && e.code === 'ENOENT') return reject(e);
          const overflow = e?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
          if (e?.killed && !overflow) {
            return reject(new GitError(504, 'timeout', 'git took too long and was stopped.'));
          }
          const code = e ? (typeof e.code === 'number' ? e.code : overflow ? 0 : 1) : 0;
          resolve({ code, stdout: String(stdout), stderr: String(stderr), truncated: overflow });
        },
      );
    });
  }

  private async git(args: readonly string[], cwd: string, maxBytes?: number): Promise<Ran> {
    try {
      return await this.run(this.gitCommand, args, cwd, maxBytes);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new GitError(503, 'git_missing', 'git was not found on this machine.');
      }
      throw error;
    }
  }

  private fail(ran: Ran, fallback: string): GitError {
    const text = (ran.stderr || ran.stdout).trim().split('\n').slice(-4).join('\n');
    return new GitError(422, 'git_failed', text || fallback);
  }

  /** The repository's top folder for a folder a person gave. */
  async root(requested: string): Promise<string> {
    let folder: string;
    try {
      folder = resolveFolder(requested, this.home);
    } catch (error) {
      if (error instanceof FolderError) throw new GitError(400, 'bad_folder', error.message);
      throw error;
    }
    const ran = await this.git(['rev-parse', '--show-toplevel'], folder);
    if (ran.code !== 0) {
      throw new GitError(422, 'not_a_repo', `${folder} is not inside a git repository.`);
    }
    const top = ran.stdout.trim();
    try {
      return realpathSync(top);
    } catch {
      return top;
    }
  }

  async info(): Promise<GitInfo> {
    const version = async (command: string): Promise<string | null> => {
      try {
        const ran = await this.run(command, ['--version'], this.home, 100_000);
        return ran.code === 0 ? (ran.stdout.split('\n')[0] ?? '').trim() : null;
      } catch {
        return null;
      }
    };
    const [git, gh] = await Promise.all([version(this.gitCommand), version(this.ghCommand)]);
    return {
      git: { available: git !== null, version: git },
      gh: { available: gh !== null, version: gh },
    };
  }

  async status(cwd: string): Promise<GitStatus> {
    const root = await this.root(cwd);
    const ran = await this.git(
      ['status', '--porcelain=v2', '--branch', '--untracked-files=all', '-z'],
      root,
    );
    if (ran.code !== 0) throw this.fail(ran, 'git status failed.');
    const head = await this.git(['rev-parse', '--verify', '--quiet', 'HEAD'], root);
    return parseStatus(root, ran.stdout, head.code !== 0);
  }

  async diff(cwd: string, path: string, area: DiffArea): Promise<GitDiff> {
    const root = await this.root(cwd);
    const common = ['--no-color', '--no-ext-diff', '--no-textconv'];
    const args =
      area === 'staged'
        ? ['diff', '--cached', ...common, '--', path]
        : area === 'unstaged'
          ? ['diff', ...common, '--', path]
          : ['diff', '--no-index', ...common, '--', nullDevice(), path];
    const ran = await this.git(args, root, GIT_LIMITS.diffBytes);
    // `git diff --no-index` exits 1 when the files differ, which is the normal case.
    if (ran.code > 1 || (ran.code === 1 && area !== 'untracked')) {
      throw this.fail(ran, 'git diff failed.');
    }
    const binary =
      /^Binary files .* differ$/m.test(ran.stdout) || /^GIT binary patch/m.test(ran.stdout);
    const cut = ran.truncated || ran.stdout.length > GIT_LIMITS.diffBytes;
    return {
      path,
      area,
      patch: binary ? '' : cut ? ran.stdout.slice(0, GIT_LIMITS.diffBytes) : ran.stdout,
      truncated: cut,
      binary,
    };
  }

  async stage(cwd: string, paths: readonly string[]): Promise<void> {
    const root = await this.root(cwd);
    const ran = await this.git(['add', '--', ...paths], root);
    if (ran.code !== 0) throw this.fail(ran, 'git add failed.');
  }

  async unstage(cwd: string, paths: readonly string[]): Promise<void> {
    const root = await this.root(cwd);
    const head = await this.git(['rev-parse', '--verify', '--quiet', 'HEAD'], root);
    const ran =
      head.code === 0
        ? await this.git(['restore', '--staged', '--', ...paths], root)
        : await this.git(['rm', '--cached', '-r', '-q', '--', ...paths], root);
    if (ran.code !== 0) throw this.fail(ran, 'git could not unstage that.');
  }

  async commit(cwd: string, message: string): Promise<GitCommitResult> {
    const root = await this.root(cwd);
    const staged = await this.git(['diff', '--cached', '--quiet'], root);
    if (staged.code === 0) {
      throw new GitError(409, 'nothing_staged', 'Nothing is staged. Stage a change first.');
    }
    const ran = await this.git(['commit', '--no-verify', '-m', message], root);
    if (ran.code !== 0) throw this.fail(ran, 'git commit failed.');
    const log = await this.git(['log', '-1', '--format=%H%n%s'], root);
    const [hash = '', summary = ''] = log.stdout.trim().split('\n');
    return { hash, summary };
  }

  async branches(cwd: string): Promise<GitBranches> {
    const root = await this.root(cwd);
    const ran = await this.git(
      ['for-each-ref', '--format=%(HEAD)\t%(refname:short)', 'refs/heads'],
      root,
    );
    if (ran.code !== 0) throw this.fail(ran, 'git could not list branches.');
    let current: string | null = null;
    const branches: string[] = [];
    for (const line of ran.stdout.split('\n')) {
      if (!line) continue;
      const [mark, name = ''] = line.split('\t');
      branches.push(name);
      if (mark === '*') current = name;
    }
    if (current === null) {
      const head = await this.git(['symbolic-ref', '--short', '-q', 'HEAD'], root);
      if (head.code === 0) current = head.stdout.trim() || null;
    }
    return { current, branches: branches.sort() };
  }

  async switchBranch(cwd: string, name: string, create: boolean): Promise<void> {
    const root = await this.root(cwd);
    const valid = await this.git(['check-ref-format', '--branch', name], root);
    if (valid.code !== 0 || name.startsWith('-')) {
      throw new GitError(400, 'bad_branch_name', `"${name}" is not a usable branch name.`);
    }
    const ran = await this.git(create ? ['switch', '-c', name] : ['switch', name], root);
    if (ran.code !== 0) throw this.fail(ran, 'git could not switch branches.');
  }

  async push(cwd: string): Promise<string> {
    const root = await this.root(cwd);
    const branch = (await this.status(cwd)).branch;
    if (!branch) throw new GitError(409, 'detached', 'HEAD is detached; switch to a branch first.');
    const ran = await this.git(['push', '--set-upstream', 'origin', branch], root);
    if (ran.code !== 0) throw this.fail(ran, 'git push failed.');
    return (ran.stderr || ran.stdout).trim();
  }

  async pullRequest(
    cwd: string,
    input: { title: string; body: string; draft: boolean },
  ): Promise<string> {
    const root = await this.root(cwd);
    const args = ['pr', 'create', '--title', input.title, '--body', input.body];
    if (input.draft) args.push('--draft');
    let ran: Ran;
    try {
      ran = await this.run(this.ghCommand, args, root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new GitError(
          503,
          'gh_missing',
          'The GitHub CLI (gh) is not installed here, so a pull request cannot be opened. Install it and run "gh auth login".',
        );
      }
      throw error;
    }
    if (ran.code !== 0) throw this.fail(ran, 'gh could not open the pull request.');
    const url = ran.stdout.trim().split('\n').filter(Boolean).at(-1) ?? '';
    if (!/^https?:\/\//.test(url)) throw this.fail(ran, 'gh did not report a pull request URL.');
    return url;
  }
}

const nullDevice = (): string => (process.platform === 'win32' ? 'NUL' : '/dev/null');

function kindOf(letter: string | undefined): ChangeKind | null {
  if (!letter || letter === '.') return null;
  return STATUS_LETTER[letter] ?? 'modified';
}

/** Reads `git status --porcelain=v2 --branch -z` (NUL-separated, so no path is ever quoted). */
export function parseStatus(root: string, text: string, unborn: boolean): GitStatus {
  const fields = text.split('\0');
  let branch: string | null = null;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  const files: FileChange[] = [];
  let omitted = 0;
  const add = (file: FileChange): void => {
    if (files.length < GIT_LIMITS.maxFiles) files.push(file);
    else omitted += 1;
  };
  for (let i = 0; i < fields.length; i += 1) {
    const line = fields[i] ?? '';
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length);
      branch = head === '(detached)' ? null : head;
    } else if (line.startsWith('# branch.upstream ')) {
      upstream = line.slice('# branch.upstream '.length);
    } else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) {
        ahead = Number(m[1]);
        behind = Number(m[2]);
      }
    } else if (line.startsWith('1 ')) {
      const parts = line.split(' ');
      const xy = parts[1] ?? '..';
      add({
        path: parts.slice(8).join(' '),
        from: null,
        staged: kindOf(xy[0]),
        unstaged: kindOf(xy[1]),
      });
    } else if (line.startsWith('2 ')) {
      const parts = line.split(' ');
      const xy = parts[1] ?? '..';
      const from = fields[i + 1] ?? null;
      i += 1;
      add({
        path: parts.slice(9).join(' '),
        from,
        staged: kindOf(xy[0]),
        unstaged: kindOf(xy[1]),
      });
    } else if (line.startsWith('u ')) {
      const parts = line.split(' ');
      add({
        path: parts.slice(10).join(' '),
        from: null,
        staged: 'conflicted',
        unstaged: 'conflicted',
      });
    } else if (line.startsWith('? ')) {
      add({ path: line.slice(2), from: null, staged: null, unstaged: 'untracked' });
    }
  }
  return { root, branch, upstream, ahead, behind, unborn, files, omitted };
}
