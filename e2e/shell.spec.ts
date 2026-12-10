import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { resetWorkspace, signIn } from './workspace.ts';

const VIEW_IDS = ['hub', 'workflows', 'tasks', 'memory', 'mesh', 'utilities'] as const;
const BUILT = ['hub', 'mesh', 'settings'];

test.beforeEach(async () => {
  await resetWorkspace();
});

test.describe('app shell', () => {
  test('opens into a Space and shows real daemon status from the live API', async ({ page }) => {
    await signIn(page);
    await expect(page.getByTestId('frame')).toBeVisible();
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
    await expect(page.getByTestId('daemon-status')).toContainText(/v\d+\.\d+\.\d+/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });

  test('the Settings tab shows live daemon facts, and uptime moves', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('open-settings').click();
    const panel = page.getByRole('region', { name: 'Daemon' });
    await expect(panel).toContainText(/linux|win32|darwin/);
    await expect(panel).toContainText(process.versions.node.split('.')[0] ?? '');
    await expect(panel).toContainText('mesh');
    const uptime = panel
      .locator('dt', { hasText: 'Uptime' })
      .locator('xpath=following-sibling::dd[1]');
    const before = await uptime.innerText();
    await expect.poll(async () => uptime.innerText(), { timeout: 5_000 }).not.toBe(before);
  });

  test('the Space home lists every view; only built ones can be opened', async ({ page }) => {
    await signIn(page);
    const launcher = page.getByTestId('launcher');
    for (const id of [...VIEW_IDS, 'settings']) {
      const tile = launcher.getByTestId(`launch-${id}`);
      if (BUILT.includes(id)) {
        await expect(tile).toBeEnabled();
        continue;
      }
      await expect(tile).toBeDisabled();
      await expect(tile).toHaveAttribute('title', 'Not implemented yet');
      await expect(tile).toContainText('Not built yet');
    }
  });

  test('clicking an unbuilt view does nothing, and a deep link explains instead of stubbing', async ({
    page,
  }) => {
    await signIn(page);
    await page.getByTestId('launch-workflows').click({ force: true });
    await expect(page.getByTestId('today')).not.toContainText('Workflows');
    await expect(page.getByTestId('tab-row')).toHaveCount(0);

    await page.goto('/open/workflows');
    await expect(page.getByTestId('tab-notice')).toContainText('Workflows');
    await expect(page.getByTestId('tab-notice')).toContainText('Not implemented yet');
    await expect(page.getByTestId('tab-row')).toHaveCount(0); // no tab was created for it

    await page.goto('/open/nonsense');
    await expect(page.getByTestId('tab-notice')).toContainText('no view called');
  });

  test('old /mesh links still work and open the Mesh tab', async ({ page }) => {
    await signIn(page, '/mesh');
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('tab-row')).toHaveCount(1);
    await expect(page.getByTestId('tab-row')).toContainText('Mesh');
    await expect(page.getByRole('button', { name: 'Pair device' })).toBeVisible();
  });

  test('unknown routes land back in a Space instead of a dead end', async ({ page }) => {
    await signIn(page, '/definitely/not/a/page');
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('space-home')).toBeVisible();
  });

  test('a link to a tab that does not exist says so', async ({ page }) => {
    await signIn(page);
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}$/);
    const home = page.url();
    await page.goto(`${home}/t/00000000-0000-4000-8000-000000000999`);
    await expect(page.getByTestId('tab-notice')).toContainText('no longer exists');
  });

  test('reports an unreachable daemon and recovers on Retry', async ({ page, budget }) => {
    budget.allow(/api\/v1\/workspace/);
    budget.allow(/Failed to load resource/);
    await signIn(page);
    await expect(page.getByTestId('frame')).toBeVisible();

    await page.route('**/api/v1/workspace', (route) => route.abort('connectionrefused'));
    await page.reload();
    await expect(page.getByTestId('daemon-error')).toBeVisible();

    await page.unroute('**/api/v1/workspace');
    await page.getByTestId('retry').click();
    await expect(page.getByTestId('frame')).toBeVisible();
    await expect(page.getByTestId('daemon-error')).toHaveCount(0);
  });

  test('is locked, with no controls behind the lock, until the owner signs in', async ({
    page,
  }) => {
    // Being signed out is a normal state: it must not cost a failed request or a console error.
    await page.goto('/');
    await expect(page.getByTestId('locked')).toBeVisible();
    await expect(page.getByTestId('sidebar')).toHaveCount(0);

    await page.getByLabel('Owner token').fill('definitely-wrong');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByTestId('locked')).toBeVisible();
    await expect(page.getByTestId('token-rejected')).toBeVisible();
  });

  test('applies the design tokens (Obsidian frame, Gunmetal card, 1px borders)', async ({
    page,
  }) => {
    await signIn(page);
    await expect(page.getByTestId('frame')).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
      'rgb(11, 15, 20)',
    );
    const card = page.getByRole('main');
    expect(await card.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      'rgb(20, 25, 33)',
    );
    expect(await card.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');
    expect(await card.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(
      'rgb(30, 37, 48)',
    );
    // No gradients anywhere in the frame (AGENTS.md).
    const gradients = await page.evaluate(
      () =>
        [...document.querySelectorAll('*')].filter((el) =>
          getComputedStyle(el).backgroundImage.includes('gradient'),
        ).length,
    );
    expect(gradients).toBe(0);
  });

  for (const width of [1024, 1280, 1920]) {
    test(`no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await signIn(page);
      await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

test.describe('accessibility', () => {
  async function axe(page: Page): Promise<string[]> {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    return results.violations.map(
      (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    );
  }

  test('Space home has no axe violations (WCAG 2.1 A/AA)', async ({ page }) => {
    await signIn(page);
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
    expect(await axe(page)).toEqual([]);
  });

  test('Settings, the command bar and the Space dialog have none either', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings')).toBeVisible();
    expect(await axe(page), 'settings').toEqual([]);

    await page.getByTestId('command-trigger').click();
    await expect(page.getByTestId('palette-input')).toBeFocused();
    expect(await axe(page), 'command bar').toEqual([]);
    await page.keyboard.press('Escape');

    await page.getByTestId('new-space').click();
    await expect(page.getByTestId('space-dialog')).toBeVisible();
    expect(await axe(page), 'space dialog').toEqual([]);
  });

  test('the locked and unreachable states have none', async ({ page, budget }) => {
    budget.allow(/api\/v1\/workspace/);
    budget.allow(/Failed to load resource/);
    await page.goto('/');
    await expect(page.getByTestId('locked')).toBeVisible();
    expect(await axe(page), 'locked').toEqual([]);

    await signIn(page);
    await expect(page.getByTestId('frame')).toBeVisible();
    await page.route('**/api/v1/workspace', (route) => route.abort('connectionrefused'));
    await page.reload();
    await expect(page.getByTestId('daemon-error')).toBeVisible();
    expect(await axe(page), 'unreachable').toEqual([]);
  });
});
