import { type Page } from '@playwright/test';
import { AgentProcess, ownerApi } from './agent.ts';
import { expect, test } from './fixtures.ts';
import { resetWorkspace, saved, send, signIn, uuid, workspace } from './workspace.ts';

// The daemon, and so the workspace, is shared by every spec: these run one at a time from a clean slate.
test.describe.configure({ mode: 'serial' });

test.beforeEach(async () => {
  await resetWorkspace();
});

const row = (page: Page, title: string) =>
  page.getByTestId('tab-row').filter({ has: page.getByRole('link', { name: title, exact: true }) });

/** Opens a view the way a person does: the command bar, type, Enter. */
async function openViaBar(page: Page, text: string): Promise<void> {
  await expect(page.getByTestId('frame')).toBeVisible(); // the shortcut is live once the shell is
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type(text);
  // Enter takes the first option, so wait until it is the one asked for. What can be opened depends
  // on the daemon's answer to the health check, which a slow machine may not have received yet.
  await expect(page.getByTestId('palette-item').first()).toContainText(new RegExp(text, 'i'));
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('command-palette')).toHaveCount(0);
  // The tab row appears a moment before the address changes; act only once the tab is really open.
  await expect(page).toHaveURL(/\/t\/[0-9a-f-]{36}$/);
}

async function spaceId(): Promise<string> {
  const { state } = await workspace();
  return state.spaces[0]?.id ?? '';
}

test.describe('Spaces', () => {
  test('creates a Space with a name, icon and accent, and keeps it after a reload', async ({
    page,
  }) => {
    await signIn(page);
    await page.getByTestId('new-space').click();
    const dialog = page.getByTestId('space-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('save-space')).toBeDisabled(); // a name is required
    await dialog.getByLabel('Name').fill('Research');
    await dialog.getByRole('radio', { name: 'flask' }).click();
    await dialog.getByRole('radio', { name: 'teal' }).click();
    await page.getByTestId('save-space').click();

    await expect(page.getByTestId('space-dialog')).toHaveCount(0);
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId('breadcrumb')).toContainText('Research');
    await expect(page.getByTestId('space-button')).toHaveCount(2);
    await expect(page.getByTestId('frame')).toHaveCSS('--accent', '#2dd4bf');

    await saved(page);
    await page.reload();
    await expect(page.getByTestId('breadcrumb')).toContainText('Research');
    const { state } = await workspace();
    expect(state.spaces.map((s) => [s.name, s.icon, s.accent])).toEqual([
      ['Home', 'home', 'cobalt'],
      ['Research', 'flask', 'teal'],
    ]);
  });

  test('each Space keeps its own tabs; Favorites follow you everywhere', async ({ page }) => {
    const home = await spaceId();
    const lab = uuid();
    await send(
      { type: 'space.create', id: lab, name: 'Lab', icon: 'flask', accent: 'amber' },
      { type: 'tab.open', id: uuid(), spaceId: home, kind: 'mesh', title: 'Home mesh' },
      { type: 'tab.open', id: uuid(), spaceId: lab, kind: 'settings', title: 'Lab settings' },
    );
    const fav = uuid();
    await send(
      { type: 'tab.open', id: fav, spaceId: home, kind: 'settings', title: 'Always here' },
      { type: 'tab.move', id: fav, tier: 'favorite' },
    );

    await signIn(page, `/s/${home}`);
    await expect(row(page, 'Home mesh')).toBeVisible();
    await expect(row(page, 'Lab settings')).toHaveCount(0);
    await expect(
      page.getByTestId('favorites').getByRole('link', { name: 'Always here' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Lab', exact: true }).click();
    await expect(page.getByTestId('frame')).toHaveCSS('--accent', '#d29922');
    await expect(row(page, 'Lab settings')).toBeVisible();
    await expect(row(page, 'Home mesh')).toHaveCount(0);
    await expect(
      page.getByTestId('favorites').getByRole('link', { name: 'Always here' }),
    ).toBeVisible();
  });

  test('edits a Space, and deleting one needs confirmation and removes only its tabs', async ({
    page,
  }) => {
    const home = await spaceId();
    const lab = uuid();
    const fav = uuid();
    await send(
      { type: 'space.create', id: lab, name: 'Lab', icon: 'flask', accent: 'amber' },
      { type: 'tab.open', id: uuid(), spaceId: lab, kind: 'settings', title: 'Doomed' },
      { type: 'tab.open', id: fav, spaceId: lab, kind: 'settings', title: 'Survivor' },
      { type: 'tab.move', id: fav, tier: 'favorite' },
    );
    await signIn(page, `/s/${lab}`);
    await expect(row(page, 'Doomed')).toBeVisible();

    // The active Space's button opens its editor.
    await page.getByRole('button', { name: 'Lab', exact: true }).click();
    const dialog = page.getByTestId('space-dialog');
    await dialog.getByLabel('Name').fill('Lab 2');
    await page.getByTestId('save-space').click();
    await expect(page.getByTestId('breadcrumb')).toContainText('Lab 2');

    await page.getByRole('button', { name: 'Lab 2', exact: true }).click();
    await page.getByTestId('delete-space').click();
    await expect(dialog).toContainText('and its 1 tab');
    await expect(page.getByTestId('confirm-delete-space')).toBeVisible();
    await page.getByRole('button', { name: 'Keep it' }).click();
    expect((await workspace()).state.spaces).toHaveLength(2); // nothing happened yet

    await page.getByTestId('delete-space').click();
    await page.getByTestId('confirm-delete-space').click();
    await expect(page).toHaveURL(new RegExp(`/s/${home}$`));
    await expect
      .poll(async () => (await workspace()).state.spaces.map((s) => s.name))
      .toEqual(['Home']);
    // favorites belong to no Space, so this one survives
    await expect
      .poll(async () => (await workspace()).state.tabs.map((t) => t.title))
      .toEqual(['Survivor']);
  });

  test('the last Space cannot be deleted', async ({ page }) => {
    await signIn(page);
    await page.getByRole('button', { name: 'Home', exact: true }).click();
    await expect(page.getByTestId('space-dialog')).toBeVisible();
    await expect(page.getByTestId('delete-space')).toHaveCount(0);
  });
});

test.describe('tabs and the command bar', () => {
  test('opens a view from the command bar, and the same view is reused, not duplicated', async ({
    page,
  }) => {
    await signIn(page);
    await openViaBar(page, 'mesh');
    await expect(page).toHaveURL(/\/t\/[0-9a-f-]{36}$/);
    await expect(row(page, 'Mesh')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Pair device' })).toBeVisible();

    // Asking for Mesh again focuses the existing tab.
    await openViaBar(page, 'mesh');
    await expect(row(page, 'Mesh')).toHaveCount(1);

    await page.goto(page.url().replace(/\/t\/.*$/, ''));
    await page.getByTestId('launch-mesh').click();
    await expect(row(page, 'Mesh')).toHaveCount(1);
    await expect.poll(async () => (await workspace()).state.tabs).toHaveLength(1);
  });

  test('the command bar finds tabs, Spaces and actions, and says when nothing matches', async ({
    page,
  }) => {
    const home = await spaceId();
    await send(
      { type: 'space.create', id: uuid(), name: 'Lab', icon: 'flask', accent: 'amber' },
      { type: 'tab.open', id: uuid(), spaceId: home, kind: 'mesh', title: 'Build box' },
    );
    await signIn(page, `/s/${home}`);
    await page.getByTestId('command-trigger').click();
    const items = page.getByTestId('palette-item');
    await expect(items.first()).toContainText('Switch to Build box');
    await page.keyboard.type('lab');
    await expect(items.first()).toContainText('Go to Space Lab');
    await page.getByTestId('palette-input').fill('zzzz');
    await expect(page.getByTestId('palette-notice')).toContainText('Nothing matches “zzzz”');

    await page.getByTestId('palette-input').fill('new space');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('space-dialog')).toBeVisible();
  });

  test('Escape closes the command bar and puts focus back where it was', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('command-trigger').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('palette-input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('command-palette')).toHaveCount(0);
    await expect(page.getByTestId('command-trigger')).toBeFocused();
  });

  test('pin, favorite and unpin through the tab menu; the layout survives a reload', async ({
    page,
  }) => {
    const home = await spaceId();
    const lab = uuid();
    await send({ type: 'space.create', id: lab, name: 'Lab', icon: 'flask', accent: 'amber' });
    await signIn(page, `/s/${home}`);
    await openViaBar(page, 'mesh');

    await row(page, 'Mesh').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin to Space' }).click();
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    await expect(page.getByTestId('today').getByTestId('tab-row')).toHaveCount(0);
    await expect(page.getByTestId('pinned-empty')).toHaveCount(0);

    await saved(page);
    await page.reload();
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    expect((await workspace()).state.tabs[0]?.tier).toBe('pinned');

    await row(page, 'Mesh').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add to Favorites' }).click();
    await expect(page.getByTestId('favorites').getByRole('link', { name: 'Mesh' })).toBeVisible();
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(0);

    // A favorite shows in every Space; removing it there pins it in that Space.
    await page.getByRole('button', { name: 'Lab', exact: true }).click();
    const tile = page.getByTestId('favorites').getByRole('link', { name: 'Mesh' });
    await expect(tile).toBeVisible();
    await tile.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove from Favorites' }).click();
    await expect(page.getByTestId('favorites')).toHaveCount(0);
    await expect(page.getByTestId('favorites-empty')).toBeVisible(); // the area stays, as a drop target
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    await expect
      .poll(async () => (await workspace()).state.tabs[0])
      .toMatchObject({ tier: 'pinned', spaceId: lab });

    await row(page, 'Mesh').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Unpin' }).click();
    await expect(page.getByTestId('today').getByTestId('tab-row')).toHaveCount(1);
  });

  test('the tab menu works from the keyboard and returns focus', async ({ page }) => {
    await signIn(page);
    await openViaBar(page, 'mesh');
    const trigger = page.getByRole('button', { name: 'Actions for Mesh' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Mesh actions' });
    await expect(menu).toBeVisible();
    const items = menu.getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('End');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('renames a tab: Enter keeps it, Escape and an empty name do not', async ({ page }) => {
    await signIn(page);
    await openViaBar(page, 'mesh');
    const start = async (): Promise<void> => {
      await row(page, 'Mesh').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rename…' }).click();
    };
    await start();
    const box = page.getByTestId('tab-rename');
    await expect(box).toBeFocused();
    await box.fill('Build farm');
    await page.keyboard.press('Escape');
    await expect(row(page, 'Mesh')).toBeVisible(); // unchanged

    await start();
    await page.getByTestId('tab-rename').fill('   ');
    await page.keyboard.press('Enter');
    await expect(row(page, 'Mesh')).toBeVisible();

    await start();
    await page.getByTestId('tab-rename').fill('Build farm');
    await page.keyboard.press('Enter');
    await expect(row(page, 'Build farm')).toBeVisible();
    await expect(page.getByTestId('breadcrumb')).toContainText('Build farm');
    await expect.poll(async () => (await workspace()).state.tabs[0]?.title).toBe('Build farm');
  });

  test('moves a tab to another Space', async ({ page }) => {
    const home = await spaceId();
    const lab = uuid();
    await send({ type: 'space.create', id: lab, name: 'Lab', icon: 'flask', accent: 'amber' });
    await signIn(page, `/s/${home}`);
    await openViaBar(page, 'mesh');
    await row(page, 'Mesh').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to Lab' }).click();
    await expect(row(page, 'Mesh')).toHaveCount(0);
    await expect
      .poll(async () => (await workspace()).state.tabs[0])
      .toMatchObject({ spaceId: lab, tier: 'today' });
  });
});

test.describe('archive', () => {
  test('closing a tab archives it, and the Archive restores or deletes it', async ({ page }) => {
    await signIn(page);
    await openViaBar(page, 'mesh');
    await page.getByRole('button', { name: 'Close Mesh' }).click({ force: true });
    await expect(page.getByTestId('tab-row')).toHaveCount(0);
    await expect(page.getByTestId('today-empty')).toBeVisible();
    await expect(page.getByTestId('archive-count')).toHaveText('1');
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}$/); // closed the one in view: back to the Space

    await page.getByTestId('open-archive').click();
    const dialog = page.getByTestId('archive-dialog');
    await expect(dialog.getByTestId('archive-row')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByTestId('archive-dialog')).toHaveCount(0);
    await expect(row(page, 'Mesh')).toBeVisible();
    await expect(page.getByTestId('archive-count')).toHaveText('0');

    await page.getByRole('button', { name: 'Close Mesh' }).click({ force: true });
    await page.getByTestId('open-archive').click();
    await dialog.getByRole('button', { name: 'Delete Mesh permanently' }).click();
    await expect(page.getByTestId('archive-empty')).toBeVisible();
    await expect.poll(async () => (await workspace()).state.tabs).toEqual([]);
  });

  test('Clear archives Today but leaves pinned tabs alone', async ({ page }) => {
    const home = await spaceId();
    const pinned = uuid();
    await send(
      {
        type: 'tab.open',
        id: pinned,
        spaceId: home,
        kind: 'settings',
        title: 'Keep me',
        tier: 'pinned',
      },
      { type: 'tab.open', id: uuid(), spaceId: home, kind: 'mesh', title: 'One' },
      { type: 'tab.open', id: uuid(), spaceId: home, kind: 'mesh', title: 'Two' },
    );
    await signIn(page, `/s/${home}`);
    await expect(page.getByTestId('today').getByTestId('tab-row')).toHaveCount(2);
    await page.getByTestId('clear-today').click();
    await expect(page.getByTestId('today').getByTestId('tab-row')).toHaveCount(0);
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    await expect(page.getByTestId('archive-count')).toHaveText('2');
  });

  test('an archived tab opened by link offers to restore itself', async ({ page }) => {
    const home = await spaceId();
    const id = uuid();
    await send(
      { type: 'tab.open', id, spaceId: home, kind: 'mesh', title: 'Old one' },
      { type: 'tab.close', id },
    );
    await signIn(page, `/s/${home}/t/${id}`);
    await expect(page.getByTestId('tab-notice')).toContainText('is archived');
    await page.getByTestId('restore-tab').click();
    await expect(page.getByRole('button', { name: 'Pair device' })).toBeVisible();
    await expect.poll(async () => (await workspace()).state.tabs[0]?.tier).toBe('today');
  });

  test('the archive window is a setting that sticks', async ({ page }) => {
    await signIn(page);
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('archive-after-12')).toBeChecked();
    await page.getByTestId('archive-after-168').check();
    await expect.poll(async () => (await workspace()).state.settings.archiveAfterHours).toBe(168);
    await saved(page);
    await page.reload();
    await expect(page.getByTestId('archive-after-168')).toBeChecked();
    await page.getByTestId('archive-after-never').check();
    await expect.poll(async () => (await workspace()).state.settings.archiveAfterHours).toBeNull();
  });
});

test.describe('shared layout', () => {
  test('two windows stay in step', async ({ page, context }) => {
    await signIn(page);
    const other = await context.newPage();
    await other.goto('/');
    await expect(other.getByTestId('frame')).toBeVisible();

    await openViaBar(page, 'mesh');
    await expect(row(page, 'Mesh')).toBeVisible();
    // The other window notices on its next refresh, with no reload.
    await expect(row(other, 'Mesh')).toBeVisible({ timeout: 15_000 });
    await expect(other.getByTestId('breadcrumb')).not.toContainText('Mesh'); // but it keeps its own view
  });

  test('a refused change is explained and the layout goes back', async ({ page, budget }) => {
    budget.allow(/http 409/);
    budget.allow(/Failed to load resource/);
    const home = await spaceId();
    await send({ type: 'tab.open', id: uuid(), spaceId: home, kind: 'mesh', title: 'Stays put' });
    await signIn(page, `/s/${home}`);
    await expect(row(page, 'Stays put')).toBeVisible();

    await page.route('**/api/v1/workspace/commands', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'limit_reached', message: 'At most 12 favorites.' }),
      }),
    );
    await row(page, 'Stays put').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin to Space' }).click();
    await expect(page.getByTestId('workspace-notice')).toContainText('not saved');
    await expect(page.getByTestId('workspace-notice')).toContainText('At most 12 favorites.');
    await expect(page.getByTestId('today').getByTestId('tab-row')).toHaveCount(1); // back in Today
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByTestId('workspace-notice')).toHaveCount(0);
  });

  test('the sidebar hides and shows from the button and the keyboard, and is remembered', async ({
    page,
  }) => {
    await signIn(page);
    await expect(page.getByTestId('sidebar')).toBeVisible();
    await page.getByTestId('hide-sidebar').click();
    await expect(page.getByTestId('sidebar')).toHaveCount(0);
    await saved(page);
    await page.reload();
    await expect(page.getByTestId('show-sidebar')).toBeVisible(); // the shell is up, sidebar still hidden
    await expect(page.getByTestId('sidebar')).toHaveCount(0); // remembered
    await page.keyboard.press('Control+b');
    await expect(page.getByTestId('sidebar')).toBeVisible();
    await page.keyboard.press('Control+b');
    await expect(page.getByTestId('show-sidebar')).toBeVisible();
    await page.getByTestId('show-sidebar').click();
    await expect(page.getByTestId('sidebar')).toBeVisible();
  });
});

test.describe('running a command from the command bar', () => {
  const agents: AgentProcess[] = [];
  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      for (const a of agents) {
        await testInfo.attach(`agent-${a.name}.log`, {
          body: a.output.join('') || '(no output)',
          contentType: 'text/plain',
        });
      }
    }
    for (const agent of agents.splice(0)) await agent.stop();
    const { body } = await ownerApi<{ id: string }[]>('/api/v1/mesh/devices');
    for (const d of body) await ownerApi(`/api/v1/mesh/devices/${d.id}`, { method: 'DELETE' });
  });

  test('sends a real job to a node and opens Mesh on its output', async ({ page }) => {
    const agent = new AgentProcess('bar-node');
    agents.push(agent);
    const { body } = await ownerApi<{ code: string }>('/api/v1/mesh/pairing', {
      method: 'POST',
      body: {},
    });
    await agent.pair(body.code);
    agent.run();
    await expect
      .poll(
        async () => {
          const list = await ownerApi<{ name: string; online: boolean }[]>('/api/v1/mesh/devices');
          return list.body.some((d) => d.name === 'bar-node' && d.online);
        },
        { timeout: 25_000 },
      )
      .toBe(true);

    await signIn(page);
    await expect(page.getByTestId('frame')).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('palette-input')).toBeFocused();
    await page.keyboard.type(`> node -e "console.log('bar-' + 6 * 7)"`);
    await expect(page.getByTestId('palette-item')).toHaveCount(1);
    await expect(page.getByTestId('palette-item')).toContainText('Run on bar-node');
    await page.keyboard.press('Enter');

    await expect(page.getByTestId('command-palette')).toHaveCount(0);
    await expect(row(page, 'Mesh')).toBeVisible();
    // 6 * 7 is computed by the node, so this text can only come from a command that really ran.
    await expect(page.getByLabel('Job output')).toContainText('bar-42', { timeout: 20_000 });
  });
});
