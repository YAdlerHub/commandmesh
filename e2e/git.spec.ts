import type { Page } from '@playwright/test';
import { GIT_API, type GitInfo } from '@aetheros/shared';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownerApi, tempDir } from './agent.ts';
import { expect, test } from './fixtures.ts';
import { resetWorkspace, signIn } from './workspace.ts';

const EMPTY_CONFIG = join(mkdtempSync(join(tmpdir(), 'tessera-gitcfg-')), 'config');
writeFileSync(EMPTY_CONFIG, '');
test.describe.configure({ mode: 'serial' });
test.beforeEach(async () => resetWorkspace());

const run = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: EMPTY_CONFIG, GIT_CONFIG_NOSYSTEM: '1' },
  });

/** A repository with one commit, a modified file, a new file and a file staged already. */
function makeRepo(): string {
  const dir = tempDir('aeos-git-');
  run(dir, 'init', '-q', '-b', 'main');
  run(dir, 'config', 'user.email', 'e2e@example.test');
  run(dir, 'config', 'user.name', 'E2E');
  run(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'notes.txt'), 'alpha\nbeta\ngamma\n');
  writeFileSync(join(dir, 'keep.txt'), 'keep\n');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1;\n');
  run(dir, 'add', '.');
  run(dir, 'commit', '-q', '-m', 'first');
  writeFileSync(join(dir, 'notes.txt'), 'alpha\nBETA\ngamma\ndelta\n');
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 2;\n');
  run(dir, 'add', 'src/app.ts');
  writeFileSync(join(dir, 'fresh.txt'), 'brand new\n');
  return dir;
}

async function openGitTab(page: Page, folder: string): Promise<void> {
  await expect(page.getByTestId('frame')).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type('git changes');
  await expect(page.getByTestId('palette-item').first()).toContainText(/Git changes/);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('git-start')).toBeVisible();
  await page.getByLabel(/^Folder/).fill(folder);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByTestId('git-screen')).toBeVisible();
}

test.describe('Git changes tab', () => {
  test('lists staged, unstaged and untracked files and shows the diff of the chosen one', async ({
    page,
  }) => {
    const repo = makeRepo();
    await signIn(page);
    await openGitTab(page, repo);

    const staged = page.getByTestId('git-staged');
    await expect(staged).toContainText('src/app.ts');
    await expect(page.getByTestId('git-changes')).toContainText('notes.txt');
    await expect(page.getByTestId('git-untracked')).toContainText('fresh.txt');
    // The first change is shown at once: the staged file.
    await expect(page.getByTestId('git-diff')).toContainText('src/app.ts');
    await expect(page.getByTestId('git-patch').locator('[data-line="add"]')).toContainText(
      'export const a = 2;',
    );
    await expect(page.getByTestId('git-patch').locator('[data-line="del"]')).toContainText(
      'export const a = 1;',
    );

    await page
      .getByTestId('git-changes')
      .getByRole('button', { name: /notes\.txt/ })
      .first()
      .click();
    const patch = page.getByTestId('git-patch');
    await expect(patch.locator('[data-line="del"]')).toHaveText(/beta/);
    await expect(patch.locator('[data-line="add"]')).toHaveCount(2);
    await expect(page.getByTestId('git-diff')).toContainText('+2');

    await page
      .getByTestId('git-untracked')
      .getByRole('button', { name: /fresh\.txt/ })
      .first()
      .click();
    await expect(patch.locator('[data-line="add"]')).toContainText('brand new');
  });

  test('stages and unstages with the buttons, and the lists follow', async ({ page }) => {
    const repo = makeRepo();
    await signIn(page);
    await openGitTab(page, repo);

    await page.getByRole('button', { name: 'Stage fresh.txt' }).click();
    await expect(page.getByTestId('git-untracked')).toHaveCount(0);
    await expect(page.getByTestId('git-staged')).toContainText('fresh.txt');
    expect(run(repo, 'diff', '--cached', '--name-only').split('\n')).toContain('fresh.txt');

    await page.getByRole('button', { name: 'Unstage fresh.txt' }).click();
    await expect(page.getByTestId('git-untracked')).toContainText('fresh.txt');
    expect(run(repo, 'diff', '--cached', '--name-only').split('\n')).not.toContain('fresh.txt');

    await page.getByRole('button', { name: 'Stage all in Changes' }).click();
    await expect(page.getByTestId('git-changes')).toHaveCount(0);
    await expect(page.getByTestId('git-staged')).toContainText('notes.txt');
  });

  test('commits what is staged; an empty message or nothing staged cannot be sent', async ({
    page,
  }) => {
    const repo = makeRepo();
    await signIn(page);
    await openGitTab(page, repo);
    const commit = page.getByRole('button', { name: /^Commit/ });
    await expect(commit).toContainText('1 staged');
    await expect(commit).toBeDisabled(); // no message yet
    await page.getByLabel('Commit message').fill('   ');
    await expect(commit).toBeDisabled();
    await page.getByLabel('Commit message').fill('Bump a to 2');
    await expect(commit).toBeEnabled();
    await commit.click();
    await expect(page.getByTestId('git-notice')).toContainText('Bump a to 2');
    expect(run(repo, 'log', '-1', '--format=%s').trim()).toBe('Bump a to 2');
    await expect(page.getByTestId('git-staged')).toHaveCount(0);
    await expect(commit).toBeDisabled();
    await expect(page.getByText('Stage a change first.')).toBeVisible();
  });

  test('creates and switches branches, and says why a switch fails', async ({ page, budget }) => {
    budget.allow(/http 400: .*\/api\/v1\/git\//);
    budget.allow(/Failed to load resource: the server responded with a status of 400/);
    const repo = makeRepo();
    await signIn(page);
    await openGitTab(page, repo);
    await page.getByRole('button', { name: 'New branch' }).click();
    await expect(page.getByLabel('New branch name')).toBeFocused();
    await page.keyboard.type('feature/diff');
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Branch')).toHaveValue('feature/diff');
    expect(run(repo, 'branch', '--show-current').trim()).toBe('feature/diff');

    await page.getByRole('button', { name: 'New branch' }).click();
    await page.keyboard.type('bad name');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('git-error')).toContainText('not a usable branch name');
    await expect(page.getByLabel('Branch')).toHaveValue('feature/diff');
  });

  test('push says what git said when there is nowhere to push to', async ({ page, budget }) => {
    budget.allow(/http 422: .*\/api\/v1\/git\//);
    budget.allow(/Failed to load resource: the server responded with a status of 422/);
    const repo = makeRepo();
    await signIn(page);
    await openGitTab(page, repo);
    await page.getByRole('button', { name: 'Push', exact: true }).click();
    await expect(page.getByTestId('git-error')).toBeVisible();
    await expect(page.getByTestId('git-sync')).toHaveCount(0);
  });

  test('the pull request button follows whether the GitHub CLI is installed', async ({ page }) => {
    const repo = makeRepo();
    const info = await ownerApi<GitInfo>(GIT_API.info);
    await signIn(page);
    await openGitTab(page, repo);
    const button = page.getByRole('button', { name: 'Pull request' });
    if (info.body.gh.available) {
      await expect(button).toBeEnabled();
      await button.click();
      await expect(page.getByTestId('git-pr')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Open pull request' })).toBeDisabled();
      await page.getByLabel('Title').fill('A title');
      await expect(page.getByRole('button', { name: 'Open pull request' })).toBeEnabled();
      await expect(page.getByLabel('Open as a draft')).toBeChecked();
    } else {
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute('title', /not installed/);
    }
  });

  test('picks up changes made outside the page, and says when nothing has changed', async ({
    page,
  }) => {
    const repo = makeRepo();
    await signIn(page);
    await openGitTab(page, repo);
    run(repo, 'add', '-A');
    run(repo, 'commit', '-q', '-m', 'everything');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('git-clean')).toBeVisible();
    await expect(page.getByTestId('git-diff')).toContainText('Choose a file');
    writeFileSync(join(repo, 'later.txt'), 'later\n');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByTestId('git-untracked')).toContainText('later.txt');
  });

  test('a reload keeps the tab on the same repository', async ({ page }) => {
    const repo = makeRepo();
    await signIn(page);
    await openGitTab(page, repo);
    await page.reload();
    await expect(page.getByTestId('git-screen')).toBeVisible();
    await expect(page.getByTestId('git-changes')).toContainText('notes.txt');
  });

  test('a folder that is not a repository is explained, and nothing opens', async ({
    page,
    budget,
  }) => {
    budget.allow(/http 422: .*\/api\/v1\/git\//);
    budget.allow(/Failed to load resource: the server responded with a status of 422/);
    await signIn(page);
    await expect(page.getByTestId('frame')).toBeVisible();
    await page.keyboard.press('Control+k');
    await page.keyboard.type('git changes');
    await page.keyboard.press('Enter');
    await page.getByLabel(/^Folder/).fill(tempDir('aeos-notgit-'));
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('not inside a git repository');
    await expect(page.getByTestId('git-screen')).toHaveCount(0);
  });

  test('has no accessibility violations on the start form and the changes view', async ({
    page,
  }) => {
    const repo = makeRepo();
    const axe = async (): Promise<string[]> => {
      const { default: AxeBuilder } = await import('@axe-core/playwright');
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      return results.violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
      );
    };
    await signIn(page);
    await expect(page.getByTestId('frame')).toBeVisible();
    await page.keyboard.press('Control+k');
    await page.keyboard.type('git changes');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('git-start')).toBeVisible();
    expect(await axe(), 'start form').toEqual([]);
    await page.getByLabel(/^Folder/).fill(repo);
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByTestId('git-patch')).toBeVisible();
    expect(await axe(), 'changes view').toEqual([]);
  });
});
