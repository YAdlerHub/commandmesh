import { expect, test } from './fixtures.ts';

const VIEW_IDS = ['hub', 'workflows', 'tasks', 'memory', 'mesh', 'utilities'] as const;

test.describe('app shell', () => {
  test('shows real daemon status from the live API', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
    await expect(page.getByTestId('daemon-status')).toContainText(/v\d+\.\d+\.\d+/);

    const panel = page.getByRole('region', { name: 'Daemon' });
    await expect(panel).toContainText(/linux|win32|darwin/);
    await expect(panel).toContainText(process.versions.node.split('.')[0] ?? '');
    await expect(panel.getByText(/^\d+(s|m \d\ds|h \d\dm \d\ds)/)).toBeVisible();
  });

  test('uptime is live, not a static string', async ({ page }) => {
    await page.goto('/');
    const uptime = page
      .locator('dt', { hasText: 'Uptime' })
      .locator('xpath=following-sibling::dd[1]');
    const before = await uptime.innerText();
    await expect.poll(async () => uptime.innerText(), { timeout: 5_000 }).not.toBe(before);
  });

  test('only built views are enabled; the rest are honestly disabled', async ({ page }) => {
    await page.goto('/');
    const BUILT = ['mesh'];
    for (const id of VIEW_IDS) {
      const item = page.getByTestId(`nav-${id}`);
      if (BUILT.includes(id)) {
        await expect(item).toHaveAttribute('href', `/${id}`);
        await expect(item).not.toHaveAttribute('aria-disabled', 'true');
        continue;
      }
      await expect(item).toHaveAttribute('aria-disabled', 'true');
      await expect(item).toHaveAttribute('title', 'Not implemented yet');
      await expect(item).toContainText('Not built');
    }
    const list = page.getByTestId('view-status-list');
    await expect(list.getByText('Not implemented yet')).toHaveCount(VIEW_IDS.length - BUILT.length);
    await expect(list.getByText('Available', { exact: true })).toHaveCount(BUILT.length);
  });

  test('clicking a disabled view does nothing and cannot navigate', async ({ page }) => {
    await page.goto('/');
    // Playwright refuses to click aria-disabled controls; a real user can, so force a real click.
    await page.getByTestId('nav-hub').click({ force: true });
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('not-implemented')).toHaveCount(0);
    await page.getByTestId('nav-hub').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/$/);
  });

  test('deep-linking to an unbuilt view explains why instead of rendering a stub', async ({
    page,
  }) => {
    await page.goto('/hub');
    const panel = page.getByTestId('not-implemented');
    await expect(panel).toContainText('AI & CLI Hub');
    await expect(panel).toContainText('Not implemented yet. It is intentionally disabled');
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await panel.getByRole('link', { name: 'Back to overview' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('region', { name: 'Daemon' })).toBeVisible();
  });

  test('unknown routes show a not-found page', async ({ page }) => {
    await page.goto('/definitely/not/a/page');
    await expect(page.getByTestId('not-found')).toBeVisible();
  });

  test('reports an unreachable daemon and recovers on Retry', async ({ page, budget }) => {
    budget.allow(/api\/v1\/health/);
    budget.allow(/Failed to load resource/);
    await page.goto('/');
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');

    await page.route('**/api/v1/health', (route) => route.abort('connectionrefused'));
    await page
      .getByRole('button', { name: 'Retry' })
      .or(page.getByTestId('daemon-status'))
      .first()
      .waitFor();
    // The poller notices within one interval; trigger it deterministically via a reload.
    await page.reload();
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon unreachable');
    await expect(page.getByTestId('daemon-error')).toBeVisible();

    await page.unroute('**/api/v1/health');
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
    await expect(page.getByTestId('daemon-error')).toHaveCount(0);
  });

  test('applies the design tokens (Obsidian bg, Gunmetal panels, 1px borders)', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
    const body = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(body).toBe('rgb(11, 15, 20)');
    const panel = page.getByRole('region', { name: 'Daemon' });
    expect(await panel.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      'rgb(20, 25, 33)',
    );
    expect(await panel.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');
    expect(await panel.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(
      'rgb(30, 37, 48)',
    );
  });

  for (const width of [1024, 1280, 1920]) {
    test(`no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/');
      await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

test.describe('accessibility', () => {
  test('overview has no axe violations (WCAG 2.1 A/AA)', async ({ page }) => {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    await page.goto('/');
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const summary = results.violations.map(
      (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    );
    expect(summary, `axe violations:\n${summary.join('\n')}`).toEqual([]);
  });

  test('error state has no axe violations either', async ({ page, budget }) => {
    budget.allow(/api\/v1\/health/);
    budget.allow(/Failed to load resource/);
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    await page.route('**/api/v1/health', (route) => route.abort('connectionrefused'));
    await page.goto('/');
    await expect(page.getByTestId('daemon-error')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const summary = results.violations.map(
      (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    );
    expect(summary, `axe violations:\n${summary.join('\n')}`).toEqual([]);
  });
});
