import { type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { resetWorkspace, send, signIn, uuid, workspace } from './workspace.ts';

// The daemon, and so the workspace, is shared by every spec: these run one at a time from a clean slate.
test.describe.configure({ mode: 'serial' });

test.beforeEach(async () => {
  await resetWorkspace();
});

const row = (page: Page, title: string) =>
  page.getByTestId('tab-row').filter({ has: page.getByRole('link', { name: title, exact: true }) });

const panes = (page: Page) => page.getByTestId('split-pane');
const pane = (page: Page, title: string) => page.getByRole('region', { name: title, exact: true });

async function homeSpace(): Promise<string> {
  const { state } = await workspace();
  return state.spaces[0]?.id ?? '';
}

/** Opens `titles` as Today tabs of kind `kind` and returns their ids, in the order given. */
async function openTabs(
  kind: 'mesh' | 'settings',
  titles: string[],
): Promise<{ spaceId: string; ids: string[] }> {
  const spaceId = await homeSpace();
  const ids = titles.map(() => uuid());
  await send(
    ...titles.map((title, i) => ({
      type: 'tab.open' as const,
      id: ids[i] ?? '',
      spaceId,
      kind,
      title,
    })),
  );
  return { spaceId, ids };
}

async function openViaBar(page: Page, text: string): Promise<void> {
  await expect(page.getByTestId('frame')).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type(text);
}

test.describe('split view', () => {
  test('opens two different views side by side from the tab menu', async ({ page }) => {
    const spaceId = await homeSpace();
    const mesh = uuid();
    const settings = uuid();
    await send(
      { type: 'tab.open', id: mesh, spaceId, kind: 'mesh', title: 'Mesh' },
      { type: 'tab.open', id: settings, spaceId, kind: 'settings', title: 'Settings' },
    );
    await signIn(page, `/s/${spaceId}/t/${mesh}`);
    await expect(page.getByRole('button', { name: 'Pair device' })).toBeVisible();
    await expect(page.getByTestId('split-view')).toHaveCount(0);

    await row(page, 'Settings').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open in split view' }).click();

    await expect(page.getByTestId('split-view')).toBeVisible();
    await expect(panes(page)).toHaveCount(2);
    await expect(page).toHaveURL(new RegExp(`/t/${settings}\\?split=${mesh},${settings}$`));
    // Both views are alive, each in its own pane.
    await expect(pane(page, 'Mesh').getByRole('button', { name: 'Pair device' })).toBeVisible();
    await expect(pane(page, 'Settings').getByTestId('shortcuts')).toBeVisible();
    await expect(page.getByTestId('breadcrumb')).toContainText('Mesh + Settings');
    // The newly added tab has focus.
    await expect(pane(page, 'Settings')).toHaveAttribute('data-focused', 'true');
    await expect(pane(page, 'Mesh')).toHaveAttribute('data-focused', 'false');
  });

  test('offers the menu entry only where it makes sense', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    // The tab in view cannot be split with itself.
    await row(page, 'One').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Open in split view' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // Another tab can; once it is a pane it offers to leave instead.
    await row(page, 'Two').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open in split view' }).click();
    await expect(panes(page)).toHaveCount(2);
    await row(page, 'Two').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Open in split view' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Remove from split view' }).click();
    await expect(page.getByTestId('split-view')).toHaveCount(0);
  });

  test('the command bar splits with a tab and closes the split', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['Alpha', 'Beta']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect(page.getByTestId('close-split')).toHaveCount(0);

    await openViaBar(page, 'split with');
    await expect(page.getByTestId('palette-item').first()).toContainText('Split with Beta');
    await page.keyboard.press('Enter');
    await expect(panes(page)).toHaveCount(2);
    await expect(page.getByTestId('close-split')).toBeVisible();

    await openViaBar(page, 'close split');
    await expect(page.getByTestId('palette-item').first()).toContainText('Close split view');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('split-view')).toHaveCount(0);
    await expect(page.getByTestId('close-split')).toHaveCount(0);
  });

  test('the Close split button ends the split and keeps the tab in view', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['Alpha', 'Beta']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}?split=${ids[0]},${ids[1]}`);
    await expect(panes(page)).toHaveCount(2);
    await page.getByTestId('close-split').click();
    await expect(page.getByTestId('split-view')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/t/${ids[0]}$`));
    await expect(page.getByTestId('breadcrumb')).toContainText('Alpha');
  });

  test('clicking another pane moves focus there without changing the arrangement', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['Alpha', 'Beta']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}?split=${ids[0]},${ids[1]}`);
    await expect(pane(page, 'Alpha')).toHaveAttribute('data-focused', 'true');

    await pane(page, 'Beta').getByTestId('shortcuts').click();
    await expect(pane(page, 'Beta')).toHaveAttribute('data-focused', 'true');
    await expect(pane(page, 'Alpha')).toHaveAttribute('data-focused', 'false');
    await expect(page).toHaveURL(new RegExp(`/t/${ids[1]}\\?split=${ids[0]},${ids[1]}$`));
    // Same order on screen: Alpha is still the left pane.
    await expect(panes(page).first()).toHaveAccessibleName('Alpha');
    await expect(row(page, 'Beta').getByRole('link')).toHaveAttribute('aria-current', 'page');
  });

  test('closing a pane ends a two-pane split; with three it leaves two', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['Alpha', 'Beta', 'Gamma']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}?split=${ids.join(',')}`);
    await expect(panes(page)).toHaveCount(3);

    await pane(page, 'Beta').getByTestId('close-pane').click();
    await expect(panes(page)).toHaveCount(2);
    await expect(page).toHaveURL(new RegExp(`\\?split=${ids[0]},${ids[2]}$`));

    await pane(page, 'Gamma').getByTestId('close-pane').click();
    await expect(page.getByTestId('split-view')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/t/${ids[0]}$`));
    // Closing a pane never closes the tab.
    expect((await workspace()).state.tabs.filter((t) => t.tier === 'today')).toHaveLength(3);
  });

  test('a split in the address survives a reload, and pane sizes are remembered', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['Alpha', 'Beta']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}?split=${ids[0]},${ids[1]}`);
    const separator = page.getByTestId('split-separator');
    await expect(separator).toHaveAttribute('role', 'separator');
    const start = Number(await separator.getAttribute('aria-valuenow'));

    // The separator is keyboard-operable: focus it and press an arrow.
    await separator.focus();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
    await expect
      .poll(async () => Number(await separator.getAttribute('aria-valuenow')))
      .toBeGreaterThan(start);
    const moved = Number(await separator.getAttribute('aria-valuenow'));

    await page.reload();
    await expect(panes(page)).toHaveCount(2);
    await expect
      .poll(async () =>
        Number(await page.getByTestId('split-separator').getAttribute('aria-valuenow')),
      )
      .toBeCloseTo(moved, 0);
  });

  test('each view lays itself out by its own pane, not by the window', async ({ page }) => {
    const spaceId = await homeSpace();
    const mesh = uuid();
    const settings = uuid();
    const again = uuid();
    await send(
      { type: 'tab.open', id: mesh, spaceId, kind: 'mesh', title: 'Mesh' },
      { type: 'tab.open', id: settings, spaceId, kind: 'settings', title: 'Settings' },
      { type: 'tab.open', id: again, spaceId, kind: 'settings', title: 'Settings 2' },
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, `/s/${spaceId}/t/${mesh}?split=${mesh},${settings},${again}`);
    await expect(panes(page)).toHaveCount(3);
    await expect(pane(page, 'Settings').getByTestId('shortcuts')).toBeVisible();
    // Three narrow panes: nothing may spill sideways, and Settings falls back to one column.
    const overflow = await page
      .getByTestId('pane-body')
      .evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
    expect(overflow).toEqual([0, 0, 0]);
    const columns = await pane(page, 'Settings')
      .getByTestId('shortcuts')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(1);
    // The same view in a window of its own has the room, so it uses it.
    await page.goto(`/s/${spaceId}/t/${settings}`);
    await expect(page.getByTestId('shortcuts')).toBeVisible();
    const wide = await page
      .getByTestId('shortcuts')
      .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    expect(wide).toBe(2);
  });

  test('a stale pane in a link is dropped quietly, never an error', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['Alpha', 'Beta']);
    const gone = uuid();
    await signIn(page, `/s/${spaceId}/t/${ids[0]}?split=${ids[0]},${gone},${ids[1]}`);
    await expect(panes(page)).toHaveCount(2);
    await expect(page.getByTestId('tab-notice')).toHaveCount(0);

    // Down to one real pane: it is just a tab.
    await page.goto(`/s/${spaceId}/t/${ids[0]}?split=${ids[0]},${gone}`);
    await expect(page.getByTestId('split-view')).toHaveCount(0);
    await expect(page.getByTestId('shortcuts')).toBeVisible();
    // A split that does not include the tab in view is not a split either.
    await page.goto(`/s/${spaceId}/t/${ids[0]}?split=${ids[1]},${gone}`);
    await expect(page.getByTestId('split-view')).toHaveCount(0);
    // Rubbish in the parameter is ignored.
    await page.goto(`/s/${spaceId}/t/${ids[0]}?split=not-an-id,,`);
    await expect(page.getByTestId('shortcuts')).toBeVisible();
  });

  test('a split holds four tabs and says so rather than dropping one', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['A1', 'B2', 'C3', 'D4', 'E5']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    for (const title of ['B2', 'C3', 'D4']) {
      await row(page, title).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Open in split view' }).click();
    }
    await expect(panes(page)).toHaveCount(4);

    await row(page, 'E5').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open in split view' }).click();
    await expect(page.getByTestId('workspace-notice')).toContainText('at most 4 tabs');
    await expect(panes(page)).toHaveCount(4);
    // The command bar does not offer a fifth either.
    await openViaBar(page, 'split with');
    await expect(page.getByTestId('palette-notice')).toBeVisible();
  });

  test('archiving a tab that is a pane takes its pane away', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['Alpha', 'Beta', 'Gamma']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}?split=${ids.join(',')}`);
    await expect(panes(page)).toHaveCount(3);

    await page.getByRole('button', { name: 'Close Gamma' }).click({ force: true });
    await expect(panes(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Close Beta' }).click({ force: true });
    await expect(page.getByTestId('split-view')).toHaveCount(0);
    await expect(page.getByTestId('shortcuts')).toBeVisible();
  });

  test('closing the focused tab hands focus to a neighbouring pane and keeps the split', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['Alpha', 'Beta', 'Gamma']);
    await signIn(page, `/s/${spaceId}/t/${ids[1]}?split=${ids.join(',')}`);
    await expect(pane(page, 'Beta')).toHaveAttribute('data-focused', 'true');
    await page.getByRole('button', { name: 'Close Beta' }).click({ force: true });
    await expect(panes(page)).toHaveCount(2);
    await expect(page.getByTestId('breadcrumb')).toContainText('Alpha + Gamma');
    await expect(page).toHaveURL(new RegExp(`\\?split=${ids[0]},${ids[2]}$`));
  });

  test('has no accessibility violations (WCAG 2.1 A/AA)', async ({ page }) => {
    const spaceId = await homeSpace();
    const mesh = uuid();
    const settings = uuid();
    await send(
      { type: 'tab.open', id: mesh, spaceId, kind: 'mesh', title: 'Mesh' },
      { type: 'tab.open', id: settings, spaceId, kind: 'settings', title: 'Settings' },
    );
    await signIn(page, `/s/${spaceId}/t/${mesh}?split=${mesh},${settings}`);
    await expect(panes(page)).toHaveCount(2);
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
});
