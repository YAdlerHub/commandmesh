import { type Locator, type Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { resetWorkspace, saved, send, signIn, uuid, workspace } from './workspace.ts';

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

    await saved(page);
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

/** The tabs of one tier in a Space that are in no folder, as the daemon holds them, in order. */
async function titles(tier: 'favorite' | 'pinned' | 'today', spaceId?: string): Promise<string[]> {
  const { state } = await workspace();
  return state.tabs
    .filter(
      (t) =>
        t.tier === tier && t.folderId === null && (tier === 'favorite' || t.spaceId === spaceId),
    )
    .map((t) => t.title);
}

type Where = 'middle' | 'upper' | 'lower' | 'left' | 'right';

/**
 * A real drag: press, move in small steps past the activation distance, move to the target, and
 * (unless told to hold) release. `at` picks the part of the target to release over.
 */
async function drag(
  page: Page,
  source: Locator,
  target: Locator,
  { at = 'middle', release = true }: { at?: Where; release?: boolean } = {},
): Promise<void> {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('cannot drag: an end of the drag is not on screen');
  const x = {
    left: to.x + 4,
    right: to.x + to.width - 4,
    middle: to.x + to.width / 2,
    upper: to.x + to.width / 2,
    lower: to.x + to.width / 2,
  }[at];
  const y = {
    upper: to.y + 3,
    lower: to.y + to.height - 3,
    middle: to.y + to.height / 2,
    left: to.y + to.height / 2,
    right: to.y + to.height / 2,
  }[at];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 9, from.y + from.height / 2 + 9, { steps: 4 });
  await page.mouse.move(x, y, { steps: 14 });
  if (release) {
    await page.mouse.up();
    // dnd-kit swallows clicks for 50 ms after a drag ends (so releasing over a button is not also a
    // click on it). A person cannot click that fast; the test must not either, or it fails by chance.
    await page.waitForTimeout(100);
  }
}

const link = (page: Page, title: string) => page.getByRole('link', { name: title, exact: true });
const zone = (page: Page, name: 'favorites' | 'pinned' | 'today') =>
  page.getByTestId(`${name}-zone`);

test.describe('drag and drop', () => {
  test('dragging a tab over another reorders the list, and the daemon keeps the order', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    // Tabs open at the top of Today, so the list reads Three, Two, One.
    await expect.poll(() => titles('today', spaceId)).toEqual(['Three', 'Two', 'One']);
    const before = page.url();

    await drag(page, row(page, 'One'), row(page, 'Three'));
    await expect(page.getByTestId('tab-row').locator('a')).toHaveText(['One', 'Three', 'Two']);
    await expect.poll(() => titles('today', spaceId)).toEqual(['One', 'Three', 'Two']);
    // A drag is not a click: nothing was opened.
    expect(page.url()).toBe(before);

    await saved(page);
    await page.reload();
    await expect(page.getByTestId('tab-row').locator('a')).toHaveText(['One', 'Three', 'Two']);
  });

  test('a drag shows where the tab would land before it is released, and Escape cancels it', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await row(page, 'One').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin to Space' }).click();
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);

    await drag(page, row(page, 'Two'), row(page, 'One'), { at: 'upper', release: false });
    await expect(page.getByTestId('drop-line')).toHaveCount(1);
    await expect(zone(page, 'pinned')).toHaveAttribute('data-drop-target', 'true');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.getByTestId('drop-line')).toHaveCount(0);
    await saved(page);
    await expect.poll(() => titles('pinned', spaceId)).toEqual(['One']);
    await expect.poll(() => titles('today', spaceId)).toEqual(['Three', 'Two']);
  });

  test('Today to Pinned and back pins and unpins, at the place it is released', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    await send(
      { type: 'tab.move', id: ids[0] ?? '', tier: 'pinned' },
      { type: 'tab.move', id: ids[1] ?? '', tier: 'pinned' },
    );
    await signIn(page, `/s/${spaceId}/t/${ids[2]}`);
    await expect.poll(() => titles('pinned', spaceId)).toEqual(['One', 'Two']);

    // Drop Three on the lower half of One: pinned between One and Two.
    await drag(page, row(page, 'Three'), row(page, 'One'), { at: 'lower' });
    await expect.poll(() => titles('pinned', spaceId)).toEqual(['One', 'Three', 'Two']);
    await expect.poll(() => titles('today', spaceId)).toEqual([]);
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(3);

    // And out again, onto the empty Today area.
    await drag(page, row(page, 'Two'), zone(page, 'today'));
    await expect.poll(() => titles('today', spaceId)).toEqual(['Two']);
    await expect.poll(() => titles('pinned', spaceId)).toEqual(['One', 'Three']);
  });

  test('dropping a tab on Favorites makes it a Favorite that every Space shows', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect(page.getByTestId('favorites-empty')).toBeVisible();

    await drag(page, row(page, 'Two'), zone(page, 'favorites'));
    await expect(page.getByTestId('favorite-tile')).toHaveCount(1);
    await expect(page.getByTestId('favorites-empty')).toHaveCount(0);
    await expect.poll(() => titles('favorite')).toEqual(['Two']);
    await expect.poll(() => titles('today', spaceId)).toEqual(['One']);

    // A second one joins after the first, and tiles can be reordered by dragging.
    await drag(page, row(page, 'One'), page.getByTestId('favorite-tile').first(), { at: 'right' });
    await expect.poll(() => titles('favorite')).toEqual(['Two', 'One']);
    await drag(
      page,
      page.getByTestId('favorite-tile').nth(1),
      page.getByTestId('favorite-tile').first(),
    );
    await expect.poll(() => titles('favorite')).toEqual(['One', 'Two']);
    await expect(page.getByTestId('favorite-tile').first().getByRole('link')).toHaveAttribute(
      'aria-label',
      'One',
    );
  });

  test('dropping a tab on another Space sends it there; dragging Spaces reorders them', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    const lab = uuid();
    await send({ type: 'space.create', id: lab, name: 'Lab', icon: 'flask', accent: 'amber' });
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);

    await drag(page, row(page, 'Two'), page.getByRole('button', { name: 'Lab', exact: true }));
    await expect(row(page, 'Two')).toHaveCount(0);
    await expect.poll(() => titles('today', lab)).toEqual(['Two']);
    await expect.poll(() => titles('today', spaceId)).toEqual(['One']);

    const home = page.getByRole('button', { name: 'Home', exact: true });
    await drag(page, home, page.getByRole('button', { name: 'Lab', exact: true }));
    await expect
      .poll(async () => (await workspace()).state.spaces.map((s) => s.name))
      .toEqual(['Lab', 'Home']);
    await expect(page.getByTestId('space-button').first()).toHaveAttribute('aria-label', 'Lab');
    // Reordering Spaces did not change which one is open.
    await expect(page.getByTestId('breadcrumb')).toContainText('Home');
  });

  test('a drop the rules refuse says why and changes nothing', async ({ page, budget }) => {
    // The daemon's refusal is the expected 409 here, and the browser logs it.
    budget.allow(/http 409/);
    budget.allow(/Failed to load resource/);
    const spaceId = await homeSpace();
    const many = Array.from({ length: 12 }, () => uuid());
    const extra = uuid();
    await send(
      ...many.map((id, i) => ({
        type: 'tab.open' as const,
        id,
        spaceId,
        kind: 'settings',
        title: `Fav ${i + 1}`,
      })),
      { type: 'tab.open', id: extra, spaceId, kind: 'settings', title: 'Extra' },
    );
    // A request carries at most 20 commands.
    await send(...many.map((id) => ({ type: 'tab.move' as const, id, tier: 'favorite' as const })));
    await signIn(page, `/s/${spaceId}/t/${extra}`);
    await expect(page.getByTestId('favorite-tile')).toHaveCount(12);

    await drag(page, row(page, 'Extra'), zone(page, 'favorites'));
    await expect(page.getByTestId('workspace-notice')).toContainText('At most 12 favorites');
    await expect(page.getByTestId('favorite-tile')).toHaveCount(12);
    await expect(row(page, 'Extra')).toHaveCount(1);
    await expect.poll(() => titles('today', spaceId)).toEqual(['Extra']);
  });

  test('a small movement is still a click: the tab opens, nothing is dragged', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    const target = link(page, 'Two');
    const box = await target.boundingBox();
    if (!box) throw new Error('no box');
    await page.mouse.move(box.x + 20, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 23, box.y + 12, { steps: 3 }); // under the 6 px threshold
    await page.mouse.up();
    await expect(page).toHaveURL(new RegExp(`/t/${ids[1]}$`));
    await expect.poll(() => titles('today', spaceId)).toEqual(['Two', 'One']);
  });

  test('Ctrl+Shift+Up/Down moves the focused tab and keeps focus on it', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect(page.getByTestId('frame')).toBeVisible();
    const two = link(page, 'Two');
    await two.focus();
    await expect(two).toHaveAttribute('href', /.+/);

    await page.keyboard.press('Control+Shift+ArrowDown');
    await expect.poll(() => titles('today', spaceId)).toEqual(['Three', 'One', 'Two']);
    await expect(two).toBeFocused();
    await expect(page.getByTestId('sidebar-announce')).toHaveText('Two moved to position 3 of 3.');

    await page.keyboard.press('Control+Shift+ArrowUp');
    await page.keyboard.press('Control+Shift+ArrowUp');
    await expect.poll(() => titles('today', spaceId)).toEqual(['Two', 'Three', 'One']);
    await expect(two).toBeFocused();
    // At the top there is nowhere to go: nothing changes and nothing is announced anew.
    await page.keyboard.press('Control+Shift+ArrowUp');
    await expect.poll(() => titles('today', spaceId)).toEqual(['Two', 'Three', 'One']);
    // Rows know their place for assistive technology.
    await expect(row(page, 'Two')).toHaveAttribute('aria-posinset', '1');
    await expect(row(page, 'Two')).toHaveAttribute('aria-setsize', '3');
  });

  test('the sidebar has no accessibility violations while a tab is held over a list', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await drag(page, row(page, 'Two'), zone(page, 'favorites'), { release: false });
    await expect(zone(page, 'favorites')).toHaveAttribute('data-drop-target', 'true');
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    const results = await new AxeBuilder({ page })
      .include('[data-testid="sidebar"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    await page.mouse.up();
  });
});

/** Folders of a Space as the daemon holds them: name, collapsed, and the titles inside, in order. */
async function folders(spaceId: string) {
  const { state } = await workspace();
  return state.folders
    .filter((f) => f.spaceId === spaceId)
    .map((f) => ({
      name: f.name,
      collapsed: f.collapsed,
      tabs: state.tabs.filter((t) => t.folderId === f.id).map((t) => t.title),
    }));
}

const folder = (page: Page, name: string) => page.getByRole('group', { name, exact: true });

/** Makes a folder through the sidebar the way a person does: the button, type a name, Enter. */
async function newFolder(page: Page, name: string): Promise<void> {
  const before = await page.getByTestId('folder').count();
  await page.getByTestId('new-folder').click();
  await expect(page.getByTestId('folder')).toHaveCount(before + 1);
  const box = page.getByTestId('folder-rename');
  await expect(box).toBeFocused();
  await box.fill(name);
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
}

test.describe('pinned folders', () => {
  test('makes a folder, names it, and keeps it after a reload', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect(page.getByTestId('folder')).toHaveCount(0);

    await newFolder(page, 'Docs');
    await expect(folder(page, 'Docs').getByTestId('folder-name')).toHaveText('Docs');
    await expect(folder(page, 'Docs').getByTestId('folder-empty')).toBeVisible();
    await expect
      .poll(() => folders(spaceId))
      .toEqual([{ name: 'Docs', collapsed: false, tabs: [] }]);

    await saved(page);
    await page.reload();
    await expect(folder(page, 'Docs')).toBeVisible();
    // Pinned still offers a place for loose tabs, and says what it is for.
    await expect(page.getByTestId('pinned-loose-empty')).toBeVisible();
  });

  test('Escape keeps the default name, and a folder can be renamed from its menu', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await page.getByTestId('new-folder').click();
    await expect(page.getByTestId('folder-rename')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(folder(page, 'New folder')).toBeVisible();

    await folder(page, 'New folder').getByTestId('folder-toggle').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename folder…' }).click();
    await page.getByTestId('folder-rename').fill('Reading list');
    await page.keyboard.press('Enter');
    await expect(folder(page, 'Reading list')).toBeVisible();
    await expect
      .poll(() => folders(spaceId))
      .toEqual([{ name: 'Reading list', collapsed: false, tabs: [] }]);
  });

  test('a tab dragged onto a folder goes into it; the folder opens and closes', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await newFolder(page, 'Docs');

    await drag(page, row(page, 'Two'), folder(page, 'Docs').getByTestId('folder-toggle'));
    await expect
      .poll(() => folders(spaceId))
      .toEqual([{ name: 'Docs', collapsed: false, tabs: ['Two'] }]);
    await expect(folder(page, 'Docs').getByTestId('tab-row')).toHaveCount(1);
    await expect.poll(() => titles('today', spaceId)).toEqual(['Three', 'One']);

    await drag(page, row(page, 'Three'), row(page, 'Two'), { at: 'lower' });
    await expect
      .poll(() => folders(spaceId))
      .toEqual([{ name: 'Docs', collapsed: false, tabs: ['Two', 'Three'] }]);

    // Closing it hides the tabs but keeps count, and survives a reload; the open tab stays visible.
    await folder(page, 'Docs').getByTestId('folder-toggle').click();
    await expect(folder(page, 'Docs').getByTestId('folder-count')).toHaveText('2');
    await expect(folder(page, 'Docs').getByTestId('tab-row')).toHaveCount(0);
    await expect.poll(() => folders(spaceId).then((f) => f[0]?.collapsed)).toBe(true);
    await saved(page);
    await page.reload();
    await expect(folder(page, 'Docs').getByTestId('folder-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await link(page, 'One').click();
    await folder(page, 'Docs').getByTestId('folder-toggle').click();
    await expect(folder(page, 'Docs').getByTestId('tab-row')).toHaveCount(2);
  });

  test('a collapsed folder still shows the tab you are on, and takes drops', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    const dir = uuid();
    await send(
      { type: 'folder.create', id: dir, spaceId, name: 'Docs' },
      { type: 'tab.move', id: ids[1] ?? '', tier: 'pinned', folderId: dir },
      { type: 'folder.update', id: dir, collapsed: true },
    );
    await signIn(page, `/s/${spaceId}/t/${ids[1]}`);
    // Two is open, so it stays visible inside the closed folder.
    await expect(folder(page, 'Docs').getByTestId('tab-row')).toHaveCount(1);
    await expect(row(page, 'Two').getByRole('link')).toHaveAttribute('aria-current', 'page');

    await drag(page, row(page, 'One'), folder(page, 'Docs').getByTestId('folder-toggle'));
    await expect
      .poll(() => folders(spaceId))
      .toEqual([{ name: 'Docs', collapsed: true, tabs: ['Two', 'One'] }]);
    await expect(folder(page, 'Docs').getByTestId('folder-count')).toHaveText('2');
  });

  test('the tab menu pins into a folder and takes a tab out again', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    const dir = uuid();
    await send({ type: 'folder.create', id: dir, spaceId, name: 'Docs' });
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);

    await row(page, 'Two').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Pin to folder “Docs”' }).click();
    await expect
      .poll(() => folders(spaceId))
      .toEqual([{ name: 'Docs', collapsed: false, tabs: ['Two'] }]);

    await row(page, 'Two').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: /Move to folder/ })).toHaveCount(0); // already in it
    await page.getByRole('menuitem', { name: 'Remove from folder' }).click();
    await expect
      .poll(() => folders(spaceId))
      .toEqual([{ name: 'Docs', collapsed: false, tabs: [] }]);
    await expect.poll(() => titles('pinned', spaceId)).toEqual(['Two']); // still pinned, now loose
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
  });

  test('dragging a tab out of a folder puts it in loose Pinned, Today or another folder', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    const docs = uuid();
    const build = uuid();
    await send(
      { type: 'folder.create', id: docs, spaceId, name: 'Docs' },
      { type: 'folder.create', id: build, spaceId, name: 'Build' },
      ...ids.map((id) => ({
        type: 'tab.move' as const,
        id,
        tier: 'pinned' as const,
        folderId: docs,
      })),
    );
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect
      .poll(() => folders(spaceId))
      .toEqual([
        { name: 'Docs', collapsed: false, tabs: ['One', 'Two', 'Three'] },
        { name: 'Build', collapsed: false, tabs: [] },
      ]);

    await drag(page, row(page, 'One'), folder(page, 'Build').getByTestId('folder-toggle'));
    await expect
      .poll(() => folders(spaceId).then((f) => f.map((x) => x.tabs)))
      .toEqual([['Two', 'Three'], ['One']]);

    await drag(page, row(page, 'Two'), zone(page, 'pinned'));
    await expect.poll(() => titles('pinned', spaceId)).toEqual(['Two']);
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);

    await drag(page, row(page, 'Three'), zone(page, 'today'));
    await expect.poll(() => titles('today', spaceId)).toEqual(['Three']);
    await expect
      .poll(async () => (await folders(spaceId)).map((f) => f.tabs))
      .toEqual([[], ['One']]);
  });

  test('Ctrl+Shift+Up/Down reorders inside a folder', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    const dir = uuid();
    await send(
      { type: 'folder.create', id: dir, spaceId, name: 'Docs' },
      ...[...ids].reverse().map((id) => ({
        type: 'tab.move' as const,
        id,
        tier: 'pinned' as const,
        folderId: dir,
      })),
    );
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect
      .poll(async () => (await folders(spaceId))[0]?.tabs)
      .toEqual(['Three', 'Two', 'One']);
    const two = folder(page, 'Docs').getByRole('link', { name: 'Two', exact: true });
    await two.focus();
    await page.keyboard.press('Control+Shift+ArrowDown');
    await expect
      .poll(() => folders(spaceId).then((f) => f[0]?.tabs))
      .toEqual(['Three', 'One', 'Two']);
    await expect(two).toBeFocused();
    await page.keyboard.press('Control+Shift+ArrowUp');
    await page.keyboard.press('Control+Shift+ArrowUp');
    await expect
      .poll(() => folders(spaceId).then((f) => f[0]?.tabs))
      .toEqual(['Two', 'Three', 'One']);
  });

  test('deleting a folder keeps its tabs, pinned and loose', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    const dir = uuid();
    await send(
      { type: 'folder.create', id: dir, spaceId, name: 'Docs' },
      ...ids.map((id) => ({
        type: 'tab.move' as const,
        id,
        tier: 'pinned' as const,
        folderId: dir,
      })),
    );
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await folder(page, 'Docs').getByTestId('folder-toggle').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete folder (keeps its tabs)' }).click();
    await expect(page.getByTestId('folder')).toHaveCount(0);
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(2);
    await expect.poll(() => folders(spaceId)).toEqual([]);
    await expect.poll(async () => (await titles('pinned', spaceId)).sort()).toEqual(['One', 'Two']);
    await expect(row(page, 'One')).toBeVisible(); // nothing was closed
  });

  test('a thirteenth folder is refused with a reason', async ({ page, budget }) => {
    budget.allow(/http 409/);
    budget.allow(/Failed to load resource/);
    const { spaceId, ids } = await openTabs('settings', ['One']);
    await send(
      ...Array.from({ length: 12 }, (_, i) => ({
        type: 'folder.create' as const,
        id: uuid(),
        spaceId,
        name: `F${i + 1}`,
      })),
    );
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect(page.getByTestId('folder')).toHaveCount(12);
    await page.getByTestId('new-folder').click();
    await expect(page.getByTestId('workspace-notice')).toContainText('At most 12 folders');
    await expect(page.getByTestId('folder')).toHaveCount(12);
  });

  test('has no accessibility violations with open and closed folders', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    const docs = uuid();
    const shut = uuid();
    await send(
      { type: 'folder.create', id: docs, spaceId, name: 'Docs' },
      { type: 'folder.create', id: shut, spaceId, name: 'Archive later' },
      { type: 'tab.move', id: ids[0] ?? '', tier: 'pinned', folderId: docs },
      { type: 'tab.move', id: ids[1] ?? '', tier: 'pinned', folderId: shut },
      { type: 'folder.update', id: shut, collapsed: true },
    );
    await signIn(page, `/s/${spaceId}/t/${ids[2]}`);
    await expect(page.getByTestId('folder')).toHaveCount(2);
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    const results = await new AxeBuilder({ page })
      .include('[data-testid="sidebar"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
});

async function archivedTitles(spaceId: string): Promise<string[]> {
  const { state } = await workspace();
  return state.tabs
    .filter((t) => t.tier === 'archived' && t.spaceId === spaceId)
    .map((t) => t.title);
}

/**
 * Waits until the sidebar shows `title` as the tab in view. The URL changes a moment before the page
 * has re-rendered, and a key pressed in between still sees the old tab, as it would for a person
 * who presses before the highlight moves; so the tests wait for what a person would see.
 */
const onTab = (page: Page, title: string) =>
  expect(link(page, title)).toHaveAttribute('aria-current', 'page');

test.describe('keyboard', () => {
  test('Alt+Up and Alt+Down walk the tabs in the order the sidebar shows them, and wrap', async ({
    page,
  }) => {
    // Today reads C, B, A (newest on top); pinning B puts it first. Order: B, C, A.
    const { spaceId, ids } = await openTabs('settings', ['A', 'B', 'C']);
    const [a = '', b = '', c = ''] = ids;
    await send({ type: 'tab.move', id: b, tier: 'pinned' });
    await signIn(page, `/s/${spaceId}/t/${b}`);
    await expect(link(page, 'B')).toHaveAttribute('aria-current', 'page');

    await page.keyboard.press('Alt+ArrowDown');
    await expect(page).toHaveURL(new RegExp(`/t/${c}$`));
    await onTab(page, 'C');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page).toHaveURL(new RegExp(`/t/${a}$`));
    await onTab(page, 'A');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page).toHaveURL(new RegExp(`/t/${b}$`)); // wrapped to the first
    await onTab(page, 'B');
    await page.keyboard.press('Alt+ArrowUp');
    await expect(page).toHaveURL(new RegExp(`/t/${a}$`)); // and back round to the last
    await onTab(page, 'A');
  });

  test('keys that mean something in a text box are left to it', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await page.getByTestId('new-folder').click();
    await expect(page.getByTestId('folder-rename')).toBeFocused();
    const before = page.url();
    await page.keyboard.press('Alt+ArrowDown');
    await page.keyboard.press('Control+2');
    expect(page.url()).toBe(before);
    // The command bar chord still works there: it never types anything.
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-palette')).toBeVisible();
  });

  test('Alt+Shift+Left and Right go to the previous and next Space, and wrap', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One']);
    await send({ type: 'space.create', id: uuid(), name: 'Lab', icon: 'flask', accent: 'amber' });
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect(page.getByTestId('frame')).toHaveAttribute('data-space', 'Home');

    await page.keyboard.press('Alt+Shift+ArrowRight');
    await expect(page.getByTestId('frame')).toHaveAttribute('data-space', 'Lab');
    await page.keyboard.press('Alt+Shift+ArrowRight');
    await expect(page.getByTestId('frame')).toHaveAttribute('data-space', 'Home');
    await page.keyboard.press('Alt+Shift+ArrowLeft');
    await expect(page.getByTestId('frame')).toHaveAttribute('data-space', 'Lab');
  });

  test('Ctrl+\\ opens the command bar ready to choose what to split with', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two', 'Three']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await expect(page.getByTestId('frame')).toBeVisible();

    await page.keyboard.press('Control+Backslash');
    await expect(page.getByTestId('palette-input')).toBeFocused();
    await expect(page.getByTestId('palette-input')).toHaveValue('split with ');
    const options = page.getByRole('option');
    await expect(options).toHaveText([/Split with Three/, /Split with Two/]);
    // The caret is after the text: typing narrows the list instead of replacing it.
    await page.keyboard.type('tw');
    await expect(page.getByTestId('palette-input')).toHaveValue('split with tw');
    await expect(options).toHaveText([/Split with Two/]);
    await page.keyboard.press('Enter');

    await expect(panes(page)).toHaveCount(2);
    await expect(page).toHaveURL(new RegExp(`\\?split=${ids[0]},${ids[1]}$`));
  });

  test('Alt+W closes the focused pane of a split, and leaves the key alone otherwise', async ({
    page,
  }) => {
    const { spaceId, ids } = await openTabs('settings', ['One', 'Two']);
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await onTab(page, 'One');
    const before = page.url();
    await page.keyboard.press('Alt+w');
    expect(page.url()).toBe(before);
    await expect(page.getByTestId('workspace-notice')).toHaveCount(0);

    await signIn(page, `/s/${spaceId}/t/${ids[0]}?split=${ids[0]},${ids[1]}`);
    await expect(panes(page)).toHaveCount(2);
    await page.keyboard.press('Alt+w');
    await expect(panes(page)).toHaveCount(0);
    // The tab itself is still open.
    await expect(row(page, 'One')).toBeVisible();
    await expect(row(page, 'Two')).toBeVisible();
    await expect.poll(() => archivedTitles(spaceId)).toEqual([]);
  });

  // Browsers keep these chords, so a web page never sees them there; the desktop app passes them
  // on. Playwright injects the events into the page itself, so this proves the page's handler, not
  // that any particular browser delivers them (the Settings table says which are desktop-only).
  test('the desktop chords close, restore, number and cycle tabs once the host passes them on', async ({
    page,
  }) => {
    // Today reads C, B, A.
    const { spaceId, ids } = await openTabs('settings', ['A', 'B', 'C']);
    const [a = '', b = '', c = ''] = ids;
    await signIn(page, `/s/${spaceId}/t/${c}`);

    await onTab(page, 'C');
    await page.keyboard.press('Control+2');
    await expect(page).toHaveURL(new RegExp(`/t/${b}$`));
    await onTab(page, 'B');
    await page.keyboard.press('Control+9'); // 9 is the last, however many there are
    await expect(page).toHaveURL(new RegExp(`/t/${a}$`));
    await onTab(page, 'A');
    await page.keyboard.press('Control+Tab'); // after the last comes the first
    await expect(page).toHaveURL(new RegExp(`/t/${c}$`));
    await onTab(page, 'C');
    await page.keyboard.press('Control+Shift+Tab');
    await expect(page).toHaveURL(new RegExp(`/t/${a}$`));
    await onTab(page, 'A');
    await page.keyboard.press('Control+7'); // no seventh tab: nothing happens
    await expect(page).toHaveURL(new RegExp(`/t/${a}$`));

    // Close the tab in view: it is archived and the window moves to a neighbour.
    await page.keyboard.press('Control+w');
    await expect.poll(() => archivedTitles(spaceId)).toEqual(['A']);
    await expect(page).toHaveURL(new RegExp(`/t/${b}$`));
    await expect(row(page, 'A')).toHaveCount(0);

    // Restore brings it back, on top of Today, and shows it.
    await page.keyboard.press('Control+Shift+t');
    await expect(page).toHaveURL(new RegExp(`/t/${a}$`));
    await expect.poll(() => titles('today', spaceId)).toEqual(['A', 'C', 'B']);
    await expect.poll(() => archivedTitles(spaceId)).toEqual([]);

    // Nothing left to restore says so instead of doing nothing.
    await page.keyboard.press('Control+Shift+t');
    await expect(page.getByTestId('workspace-notice')).toContainText('Nothing to restore');
  });

  test('closing a pinned tab by keyboard is refused with a reason, not done', async ({ page }) => {
    const { spaceId, ids } = await openTabs('settings', ['One']);
    await send({ type: 'tab.move', id: ids[0] ?? '', tier: 'pinned' });
    await signIn(page, `/s/${spaceId}/t/${ids[0]}`);
    await onTab(page, 'One');
    await page.keyboard.press('Control+w');
    await expect(page.getByTestId('workspace-notice')).toContainText('Only tabs in Today');
    await expect.poll(() => titles('pinned', spaceId)).toEqual(['One']);
    await expect.poll(() => archivedTitles(spaceId)).toEqual([]);
  });

  test('Settings lists every shortcut and marks the ones only the desktop app receives', async ({
    page,
  }) => {
    const { spaceId } = await openTabs('settings', ['Settings']);
    const id = (await workspace()).state.tabs[0]?.id ?? '';
    await signIn(page, `/s/${spaceId}/t/${id}`);
    const table = page.getByTestId('shortcuts');
    await expect(table).toBeVisible();
    const entry = (text: string) => table.locator('dd', { hasText: text });
    await expect(entry('Show or hide the sidebar')).not.toContainText('Desktop app only');
    await expect(entry('Go to the previous or next tab')).not.toContainText('Desktop app only');
    await expect(entry('Close the tab')).toContainText('Desktop app only');
    await expect(entry('Bring back the tab')).toContainText('Desktop app only');
    await expect(entry('Go to the nth tab')).toContainText('Desktop app only');
    await expect(table.locator('dt', { hasText: 'Ctrl+Tab' })).toBeVisible();
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    const results = await new AxeBuilder({ page })
      .include('[data-testid="shortcuts"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });
});
