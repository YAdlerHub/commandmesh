import { mkdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { probe, type Probe } from '../discovery/exec.js';
import { assertSafeRef, isInside, SandboxError } from './sandbox.js';

export interface Worktree {
  path: string;
  /** Working directory inside the worktree that mirrors the requested cwd inside the repo. */
  cwd: string;
  repoTop: string;
}

const git = (run: Probe, repo: string, args: readonly string[]) =>
  run('git', ['-C', repo, ...args], 60_000);

/**
 * Creates a throwaway, detached worktree INSIDE the allowed root that contains the repo, so the job
 * can modify files without touching the user's working copy.
 */
export async function createWorktree(options: {
  repo: string;
  cwd: string;
  ref?: string;
  root: string;
  jobId: string;
  run?: Probe;
}): Promise<Worktree> {
  const run = options.run ?? probe;
  if (options.ref !== undefined) assertSafeRef(options.ref);

  const top = await git(run, options.repo, ['rev-parse', '--show-toplevel']);
  if (!top.ok) throw new SandboxError('not_found', `"${options.repo}" is not a Git repository.`);
  const repoTop = realpathSync(top.stdout.trim());
  if (!isInside(options.root, repoTop)) {
    throw new SandboxError(
      'outside_roots',
      "The repository root is outside this node's allowed directories.",
    );
  }

  const base = join(options.root, '.aetheros-worktrees');
  mkdirSync(base, { recursive: true });
  const path = join(base, options.jobId);
  const added = await git(run, repoTop, [
    'worktree',
    'add',
    '--detach',
    path,
    options.ref ?? 'HEAD',
  ]);
  if (!added.ok)
    throw new Error(`git worktree add failed: ${added.stderr.trim() || added.stdout.trim()}`);

  const sub = isInside(repoTop, options.cwd) ? relative(repoTop, options.cwd) : '';
  return { path, cwd: sub ? join(path, sub) : path, repoTop };
}

/** Removes a clean worktree; keeps (and describes) one that has uncommitted work. */
export async function settleWorktree(
  wt: Worktree,
  run: Probe = probe,
): Promise<{ kept: boolean; summary: string }> {
  const status = await git(run, wt.path, ['status', '--porcelain']);
  const dirty = status.ok && status.stdout.trim().length > 0;
  if (dirty) {
    return {
      kept: true,
      summary: `Worktree kept at ${wt.path} (uncommitted changes):\n${status.stdout.trim()}`,
    };
  }
  await git(run, wt.repoTop, ['worktree', 'remove', '--force', wt.path]);
  await git(run, wt.repoTop, ['worktree', 'prune']);
  return { kept: false, summary: 'Worktree was clean and has been removed.' };
}
