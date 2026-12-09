import { expect } from '@playwright/test';
import type { Scenario } from '../types.ts';

const scenario: Scenario = {
  slug: 'shell',
  title: 'App shell: live daemon status, honest disabled views, real outage and recovery',
  // The daemon is deliberately killed in step 4, so health-poll failures are expected — and only those.
  allowedErrors: [/api\/v1\/health/, /ERR_CONNECTION_REFUSED/, /Failed to load resource/],
  async run(ctx) {
    const { page } = ctx;
    const status = page.getByTestId('daemon-status');

    await page.goto(ctx.baseURL);
    await expect(status).toContainText('Daemon online');
    ctx.start();

    await ctx.caption('1 · Overview shows the real local daemon: version, platform, live uptime');
    await ctx.pause(3200);
    await ctx.shot('01-overview');

    await ctx.caption('2 · Views that are not built are disabled. Clicking them does nothing');
    for (const id of ['hub', 'tasks', 'utilities']) {
      await ctx.click(page.getByTestId(`nav-${id}`));
      await expect(page).toHaveURL(`${ctx.baseURL}/`);
    }
    await expect(page.getByTestId('view-status-list').getByText('Not implemented yet')).toHaveCount(
      5,
    );
    await expect(
      page.getByTestId('view-status-list').getByText('Available', { exact: true }),
    ).toHaveCount(1);
    await ctx.shot('02-disabled-views');

    await ctx.caption('3 · Opening an unbuilt view by URL explains why, instead of showing a stub');
    await page.goto(`${ctx.baseURL}/hub`);
    await expect(page.getByTestId('not-implemented')).toContainText('Not implemented yet');
    await ctx.pause(1800);
    await ctx.shot('03-not-implemented');
    await ctx.click(page.getByRole('link', { name: 'Back to overview' }));
    await expect(page).toHaveURL(`${ctx.baseURL}/`);
    await expect(status).toContainText('Daemon online');

    await ctx.caption('4 · Stopping the real daemon process…');
    await ctx.pause(900);
    await ctx.daemon.stop();
    await expect(status).toContainText('Daemon unreachable', { timeout: 12_000 });
    await expect(page.getByTestId('daemon-error')).toBeVisible();
    await ctx.caption('4 · …the UI reports it honestly and offers Retry');
    await ctx.pause(1600);
    await ctx.shot('04-daemon-unreachable');

    await ctx.caption('5 · Restarting the daemon, then clicking Retry');
    await ctx.daemon.start();
    await ctx.click(page.getByRole('button', { name: 'Retry' }));
    await expect(status).toContainText('Daemon online');
    await expect(page.getByTestId('daemon-error')).toHaveCount(0);
    await ctx.pause(2200);
    await ctx.shot('05-recovered');

    await ctx.caption(
      '6 · Fully keyboard-navigable: Tab moves a visible focus ring through the nav',
    );
    for (let i = 0; i < 4; i += 1) await ctx.key('Tab');
    await ctx.shot('06-keyboard-focus');
    await ctx.pause(900);
  },
};

export default scenario;
