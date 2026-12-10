import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { Scenario } from '../types.ts';

/**
 * Git changes tabs, as a person uses them: open a repository from the command bar, read what is
 * staged, changed and new, see a line diff of each file, stage and unstage, write a commit message
 * and commit, create a branch (and see a bad name refused with git's reason), push to a remote and
 * see the branch track it, and open the pull request form. Real mouse and key events against the
 * built daemon, which runs the real `git` on this machine.
 *
 * What it does not show: a real pull request being opened (that needs a GitHub account and the
 * GitHub CLI signed in; the daemon's tests use a stand-in `gh` and check the exact arguments), a push
 * to GitHub (the remote here is a local bare repository), or Windows, which only CI exercises.
 */
const scenario: Scenario = {
  slug: 'git',
  title: 'Tessera Git changes: read, stage, commit, branch, push',
  allowedErrors: [/\b400\b.*git\/switch/, /status of 400/],
  async run(ctx) {
    const { page } = ctx;
    const git = (cwd: string, ...args: string[]): string =>
      execFileSync('git', args, {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1' },
      });

    const emptyConfig = join(mkdtempSync(join(tmpdir(), 'tessera-gitcfg-')), 'config');
    writeFileSync(emptyConfig, '');

    /* Setup (not recorded): a small project with history, some edits, and a local remote. */
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'tessera-git-demo-')));
    ctx.onCleanup(() => rmSync(parent, { recursive: true, force: true }));
    const remote = join(parent, 'remote.git');
    const repo = join(parent, 'orbit');
    mkdirSync(remote);
    git(remote, 'init', '-q', '--bare', '-b', 'main');
    mkdirSync(join(repo, 'src'), { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.email', 'demo@example.test');
    git(repo, 'config', 'user.name', 'Demo');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'remote', 'add', 'origin', remote);
    writeFileSync(join(repo, 'README.md'), '# Orbit\n\nA tiny demo project.\n');
    writeFileSync(
      join(repo, 'src', 'greet.ts'),
      'export function greet(name: string): string {\n  return "Hello, " + name;\n}\n',
    );
    writeFileSync(join(repo, 'notes.txt'), 'todo: write docs\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'Start the project');
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    writeFileSync(
      join(repo, 'src', 'greet.ts'),
      'export function greet(name: string): string {\n  return `Hello, ${name}!`;\n}\n\nexport const VERSION = 2;\n',
    );
    git(repo, 'add', 'src/greet.ts');
    writeFileSync(
      join(repo, 'README.md'),
      '# Orbit\n\nA tiny demo project.\n\nRun it with node.\n',
    );
    writeFileSync(
      join(repo, 'CHANGELOG.md'),
      '# Changelog\n\n- greet now says hello with an exclamation mark\n',
    );

    await page.goto(`${ctx.baseURL}/?token=${ctx.ownerToken}`);
    await expect(page.getByTestId('frame')).toBeVisible();
    ctx.start();

    /* 1 ─ open */
    ctx.chapter('open', 'Open a repository');
    await ctx.caption('1 · Ctrl+K, type “git”: a new Git tab');
    await ctx.key('Control+k');
    await expect(page.getByTestId('palette-input')).toBeFocused();
    await page.keyboard.type('git changes', { delay: 90 });
    await expect(page.getByTestId('palette-item').first()).toContainText(/Git changes/);
    await ctx.pause(500);
    await ctx.key('Enter');
    await expect(page.getByTestId('git-start')).toBeVisible();
    await ctx.caption('1 · Any folder inside the repository. Git runs on this machine, as you');
    await ctx.pause(1000);
    await ctx.shot('01-start');
    await ctx.click(page.getByLabel(/^Folder/));
    await page.keyboard.type(join(repo, 'src'), { delay: 14 });
    await ctx.pause(600);
    await ctx.click(page.getByRole('button', { name: 'Open', exact: true }));
    await expect(page.getByTestId('git-screen')).toBeVisible();
    await expect(page.getByTestId('git-staged')).toContainText('src/greet.ts');
    await ctx.caption(
      '1 · Staged, changed and new files, grouped; the tab found the repository root',
    );
    await ctx.pause(1800);
    await ctx.shot('02-changes');

    /* 2 ─ diffs */
    ctx.chapter('diff', 'See exactly what changed');
    await ctx.caption('2 · The first change is shown at once: what is staged for the next commit');
    await ctx.pause(2200);
    await ctx.shot('03-diff-staged');
    await ctx.caption('2 · Click another file: a line diff with old and new line numbers');
    await ctx.click(
      page
        .getByTestId('git-changes')
        .getByRole('button', { name: /README\.md/ })
        .first(),
    );
    await expect(
      page
        .getByTestId('git-patch')
        .locator('[data-line="add"]')
        .filter({ hasText: 'Run it with node.' }),
    ).toBeVisible();
    await ctx.pause(2000);
    await ctx.caption('2 · A new file has no old version, so every line is an addition');
    await ctx.click(
      page
        .getByTestId('git-untracked')
        .getByRole('button', { name: /CHANGELOG\.md/ })
        .first(),
    );
    await expect(page.getByTestId('git-patch').locator('[data-line="add"]').first()).toContainText(
      '# Changelog',
    );
    await ctx.pause(2000);
    await ctx.shot('04-diff-new');

    /* 3 ─ stage and commit */
    ctx.chapter('commit', 'Stage and commit');
    await ctx.caption('3 · Stage the new file, then the changed one. Each button names its file');
    await ctx.click(page.getByRole('button', { name: 'Stage CHANGELOG.md' }));
    await expect(page.getByTestId('git-untracked')).toHaveCount(0);
    await ctx.pause(900);
    await ctx.click(page.getByRole('button', { name: 'Stage README.md' }));
    await expect(page.getByTestId('git-changes')).toHaveCount(0);
    await ctx.pause(900);
    await ctx.caption('3 · Changed your mind? Unstage puts it back, nothing is lost');
    await ctx.click(page.getByRole('button', { name: 'Unstage CHANGELOG.md' }));
    await expect(page.getByTestId('git-untracked')).toContainText('CHANGELOG.md');
    await ctx.pause(900);
    await ctx.click(page.getByRole('button', { name: 'Stage CHANGELOG.md' }));
    await expect(page.getByTestId('git-staged')).toContainText('CHANGELOG.md');
    await ctx.shot('05-staged');
    await ctx.caption(
      '3 · A commit needs a message and something staged; the button says how many',
    );
    await ctx.click(page.getByLabel('Commit message'));
    await page.keyboard.type('Greet with an exclamation mark, add a changelog', { delay: 40 });
    await ctx.pause(700);
    await ctx.click(page.getByRole('button', { name: /^Commit/ }));
    await expect(page.getByTestId('git-notice')).toContainText('Greet with an exclamation mark');
    await expect(page.getByTestId('git-clean')).toBeVisible();
    await ctx.pause(1800);
    await ctx.shot('06-committed');

    /* 4 ─ branches */
    ctx.chapter('branch', 'Branches');
    await ctx.caption('4 · New branch: type a name. A bad one is refused with git’s reason');
    await ctx.click(page.getByRole('button', { name: 'New branch' }));
    await expect(page.getByLabel('New branch name')).toBeFocused();
    await page.keyboard.type('bad name', { delay: 70 });
    await ctx.key('Enter');
    await expect(page.getByTestId('git-error')).toContainText('not a usable branch name');
    await ctx.pause(1500);
    await ctx.shot('07-bad-branch');
    await ctx.click(page.getByRole('button', { name: 'New branch' }));
    await page.keyboard.type('feature/greeting', { delay: 60 });
    await ctx.key('Enter');
    await expect(page.getByLabel('Branch')).toHaveValue('feature/greeting');
    await ctx.pause(1500);
    await ctx.shot('08-branch');

    /* 5 ─ push and pull request */
    ctx.chapter('push', 'Push and pull request');
    await ctx.caption('5 · Push sets the upstream, and the header shows where the branch stands');
    await ctx.click(page.getByRole('button', { name: 'Push', exact: true }));
    await expect(page.getByTestId('git-sync')).toContainText('origin/feature/greeting');
    await ctx.pause(1800);
    await ctx.shot('09-pushed');
    const pr = page.getByRole('button', { name: 'Pull request' });
    if (await pr.isEnabled()) {
      await ctx.caption(
        '5 · Pull request opens a form (drafts by default); it needs the GitHub CLI',
      );
      await ctx.click(pr);
      await expect(page.getByTestId('git-pr')).toBeVisible();
      await ctx.pause(2200);
      await ctx.shot('10-pr-form');
    } else {
      await ctx.caption(
        '5 · Pull request is disabled, and says why: the GitHub CLI is not installed',
      );
      await ctx.pause(2200);
      await ctx.shot('10-pr-disabled');
    }
  },
};

export default scenario;
