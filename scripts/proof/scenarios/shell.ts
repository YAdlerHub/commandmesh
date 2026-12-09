import { expect, type Locator, type Page } from '@playwright/test';
import type { Scenario } from '../types.ts';

const TAB_URL = /\/s\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}$/;
const row = (page: Page, title: string): Locator =>
  page.getByTestId('tab-row').filter({ has: page.getByRole('link', { name: title, exact: true }) });

/**
 * A walkthrough of the Tessera shell as a person would use it: sign in, open views, use the
 * command bar, pin and favorite, make a Space, archive and restore, reload, and survive the
 * daemon going away. Everything runs against the real built daemon and web app.
 */
const scenario: Scenario = {
  slug: 'shell',
  title: 'Tessera shell: Spaces, Favorites / Pinned / Today, command bar, archive, shared layout',
  // The daemon is deliberately killed near the end, so the health and workspace refreshes fail then — and only those.
  allowedErrors: [
    /requestfailed: GET .*\/api\/v1\/(health|workspace)$/,
    /ERR_CONNECTION_REFUSED/,
    /Failed to load resource/,
  ],
  async run(ctx) {
    const { page } = ctx;
    const status = page.getByTestId('daemon-status');

    /* 1 ─ locked, then signed in */
    await page.goto(ctx.baseURL);
    await expect(page.getByTestId('locked')).toBeVisible();
    ctx.start();
    ctx.chapter('sign-in', 'Locked until signed in');
    await ctx.caption('1 · A browser with no owner session sees nothing of your workspace');
    await ctx.pause(2000);
    await ctx.shot('01-locked');
    await ctx.caption('1 · Paste the owner token the daemon printed');
    await ctx.type(page.getByLabel('Owner token'), ctx.ownerToken, 12);
    await ctx.click(page.getByRole('button', { name: 'Unlock' }));

    /* 2 ─ an empty Space tells you what it can open, honestly */
    await expect(page.getByTestId('launcher')).toBeVisible();
    await expect(status).toContainText('Daemon online');
    ctx.chapter('home', 'A Space, its tiers and what can be opened');
    await ctx.caption('2 · Your first Space. Only views that exist can be opened');
    await ctx.pause(2600);
    await ctx.shot('02-space-home');
    await expect(page.getByTestId('launch-mesh')).toBeEnabled();
    await expect(page.getByTestId('launch-settings')).toBeEnabled();
    await ctx.caption('2 · The rest are marked "Not built yet": clicking them does nothing');
    const unbuilt = page.getByTestId('launcher').locator('button:disabled');
    await expect(unbuilt.first()).toBeVisible();
    await ctx.click(unbuilt.first());
    await expect(page).not.toHaveURL(TAB_URL);
    await ctx.pause(1800);
    await ctx.shot('03-not-built-yet');

    /* 3 ─ open views: from the launcher, from the command bar */
    ctx.chapter('tabs', 'Open views as tabs, from the launcher and the command bar');
    await ctx.caption('3 · Open Mesh from the launcher: it becomes a tab under Today');
    await ctx.click(page.getByTestId('launch-mesh'));
    await expect(page).toHaveURL(TAB_URL);
    await expect(row(page, 'Mesh')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pair device' })).toBeVisible();
    await ctx.pause(2000);
    await ctx.shot('04-mesh-tab');

    await ctx.caption('3 · Ctrl+K opens the command bar. Type a few letters, press Enter');
    await ctx.key('Control+k');
    await expect(page.getByTestId('palette-input')).toBeFocused();
    await ctx.pause(900);
    await ctx.shot('05-command-bar');
    await page.keyboard.type('sett', { delay: 90 });
    await expect(page.getByTestId('palette-item').first()).toContainText('Settings');
    await ctx.pause(900);
    await ctx.key('Enter');
    await expect(page.getByTestId('command-palette')).toHaveCount(0);
    await expect(row(page, 'Settings')).toBeVisible();
    await expect(page.getByTestId('shortcuts')).toBeVisible();
    await ctx.pause(1800);
    await ctx.shot('06-settings-tab');

    await ctx.caption('3 · Asking for Mesh again focuses the tab that exists: no duplicates');
    await ctx.key('Control+k');
    await page.keyboard.type('mesh', { delay: 90 });
    await ctx.pause(700);
    await ctx.key('Enter');
    await expect(row(page, 'Mesh')).toHaveCount(1);
    await expect(page).toHaveURL(TAB_URL);
    await ctx.pause(1200);

    /* 4 ─ tiers: pin, favorite */
    ctx.chapter('tiers', 'Pin a tab and add one to Favorites');
    await ctx.caption('4 · Right-click a tab: Pin to Space keeps it; Today tabs are temporary');
    await row(page, 'Mesh').click({ button: 'right' });
    await ctx.pause(900);
    await ctx.shot('07-tab-menu');
    await ctx.click(page.getByRole('menuitem', { name: 'Pin to Space' }));
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    await ctx.pause(1200);

    await ctx.caption('4 · Favorites are global: one click away in every Space');
    await row(page, 'Settings').click({ button: 'right' });
    await ctx.click(page.getByRole('menuitem', { name: 'Add to Favorites' }));
    await expect(
      page.getByTestId('favorites').getByRole('link', { name: 'Settings' }),
    ).toBeVisible();
    await ctx.pause(1800);
    await ctx.shot('08-favorites-and-pinned');

    /* 5 ─ a second Space */
    ctx.chapter('spaces', 'A second Space with its own tabs and accent');
    await ctx.caption('5 · A Space is a project: name, icon and one flat accent colour');
    await ctx.click(page.getByTestId('new-space'));
    const dialog = page.getByTestId('space-dialog');
    await expect(dialog).toBeVisible();
    await ctx.type(dialog.getByLabel('Name'), 'Research', 70);
    await ctx.click(dialog.getByRole('radio', { name: 'flask' }));
    await ctx.click(dialog.getByRole('radio', { name: 'teal' }));
    await ctx.pause(900);
    await ctx.shot('09-new-space');
    await ctx.click(page.getByTestId('save-space'));
    await expect(page.getByTestId('breadcrumb')).toContainText('Research');
    await expect(page.getByTestId('frame')).toHaveCSS('--accent', '#2dd4bf');
    await expect(row(page, 'Mesh')).toHaveCount(0); // Home's pinned tab stays in Home
    await expect(
      page.getByTestId('favorites').getByRole('link', { name: 'Settings' }),
    ).toBeVisible(); // the favorite follows
    await ctx.caption('5 · Home’s pinned tab stays in Home; the Favorite followed you here');
    await ctx.pause(2400);
    await ctx.shot('10-second-space');

    /* 6 ─ archive, in this Space (Home's pinned Mesh does not count here) */
    ctx.chapter('archive', 'Closing archives; the Archive restores');
    await ctx.caption('6 · Open Mesh here, then close it: Today tabs are archived, not lost');
    await ctx.click(page.getByTestId('launch-mesh'));
    await expect(row(page, 'Mesh')).toBeVisible();
    await ctx.pause(1200);
    await ctx.click(row(page, 'Mesh').getByRole('button', { name: 'Close Mesh' }));
    await expect(page.getByTestId('tab-row')).toHaveCount(0);
    await expect(page.getByTestId('archive-count')).toHaveText('1');
    await ctx.pause(1400);
    await ctx.shot('11-archived');
    await ctx.caption('6 · The Archive lists it; Restore brings it back where it was');
    await ctx.click(page.getByTestId('open-archive'));
    await expect(page.getByTestId('archive-dialog').getByTestId('archive-row')).toHaveCount(1);
    await ctx.pause(1500);
    await ctx.shot('12-archive');
    await ctx.click(page.getByTestId('archive-dialog').getByRole('button', { name: 'Restore' }));
    await expect(page.getByTestId('archive-dialog')).toHaveCount(0);
    await expect(row(page, 'Mesh')).toBeVisible();
    await expect(page.getByTestId('archive-count')).toHaveText('0');
    await ctx.pause(1400);

    await ctx.caption('6 · Switch back to Home: each Space keeps its own layout');
    await ctx.click(page.getByRole('button', { name: 'Home', exact: true }));
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    await expect(page.getByTestId('frame')).toHaveCSS('--accent', '#3b82f6');
    await expect(row(page, 'Mesh').getByRole('button', { name: 'Close Mesh' })).toHaveCount(0); // a pinned tab has no close button
    await ctx.pause(2000);
    await ctx.shot('13-home-again');

    /* 7 ─ reload: the daemon holds the layout */
    ctx.chapter('persist', 'The layout lives in the daemon, so it survives a reload');
    await ctx.caption(
      '7 · Reload the page: same Spaces, tiers and tabs, read back from the daemon',
    );
    await page.reload();
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    await expect(
      page.getByTestId('favorites').getByRole('link', { name: 'Settings' }),
    ).toBeVisible();
    await expect(page.getByTestId('space-button')).toHaveCount(2);
    await ctx.pause(2200);
    await ctx.shot('14-after-reload');

    /* 8 ─ the sidebar hides and the daemon can go away */
    ctx.chapter('outage', 'Sidebar toggle, and an honest outage and recovery');
    await ctx.caption('8 · Ctrl+B hides the sidebar for a full-width view');
    await ctx.key('Control+b');
    await expect(page.getByTestId('sidebar')).toHaveCount(0);
    await ctx.pause(1500);
    await ctx.shot('15-sidebar-hidden');
    await ctx.key('Control+b');
    await expect(page.getByTestId('sidebar')).toBeVisible();

    await ctx.caption('8 · Stopping the real daemon process…');
    await ctx.pause(900);
    await ctx.daemon.stop();
    await expect(status).toContainText('Daemon unreachable', { timeout: 12_000 });
    await ctx.caption('8 · …the shell says so, and offers Retry');
    await ctx.pause(1800);
    await ctx.shot('16-daemon-unreachable');
    await ctx.caption('8 · Restart the daemon: the shell reconnects by itself, layout intact');
    await ctx.daemon.start();
    await expect(status).toContainText('Daemon online', { timeout: 15_000 });
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    await ctx.pause(2200);
    await ctx.shot('17-recovered');
  },
};

export default scenario;
