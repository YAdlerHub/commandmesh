import { describe, expect, it } from 'vitest';
import {
  CommitBodySchema,
  PathsBodySchema,
  PullRequestBodySchema,
  RepoPathSchema,
  SwitchBodySchema,
} from './git.js';

describe('repository paths', () => {
  it.each(['a.txt', 'src/app/main.ts', 'dir with space/f.md'])('accepts %s', (p) => {
    expect(RepoPathSchema.safeParse(p).success).toBe(true);
  });
  it.each([
    '',
    '-rf',
    '--force',
    '/etc/passwd',
    '../x',
    'a/../../x',
    'C:\\x',
    '\\\\srv\\x',
    'a\0b',
  ])('refuses %j', (p) => {
    expect(RepoPathSchema.safeParse(p).success).toBe(false);
  });
});

describe('request bodies', () => {
  it('needs at least one path and a bounded list', () => {
    expect(PathsBodySchema.safeParse({ cwd: '/r', paths: [] }).success).toBe(false);
    expect(PathsBodySchema.safeParse({ cwd: '/r', paths: ['a'] }).success).toBe(true);
    expect(
      PathsBodySchema.safeParse({ cwd: '/r', paths: Array.from({ length: 501 }, () => 'a') })
        .success,
    ).toBe(false);
  });
  it('trims and requires a commit message', () => {
    expect(CommitBodySchema.safeParse({ cwd: '/r', message: '   ' }).success).toBe(false);
    expect(CommitBodySchema.parse({ cwd: '/r', message: ' fix ' }).message).toBe('fix');
  });
  it('opens pull requests as drafts by default and switches without creating by default', () => {
    expect(PullRequestBodySchema.parse({ cwd: '/r', title: 't' })).toMatchObject({
      draft: true,
      body: '',
    });
    expect(SwitchBodySchema.parse({ cwd: '/r', name: 'x' }).create).toBe(false);
  });
});
