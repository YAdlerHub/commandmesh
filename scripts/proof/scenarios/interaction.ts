import { expect, type Locator, type Page } from '@playwright/test';
import type { ProofContext, Scenario } from '../types.ts';

const row = (page: Page, title: string): Locator =>
  page.getByTestId('tab-row').filter({ has: page.getByRole('link', { name: title, exact: true }) });
const panes = (page: Page): Locator => page.getByTestId('split-pane');
const zone = (page: Page, name: 'favorites' | 'pinned' | 'today'): Locator =>
  page.getByTestId(`${name}-zone`);
const folder = (page: Page, name: string): Locator =>
  page.getByRole('group', { name, exact: true });
const names = (list: Locator): Promise<string[]> =>
  list.getByTestId('tab-row').locator('a').allInnerTexts();

type Where = 'middle' | 'upper' | 'lower' | 'left' | 'right';

/**
 * A real drag at a pace a person could follow: press, nudge past the activation distance, glide to
 * the target, and (unless told to hold) release. `at` picks the part of the target to release over.
 */
async function drag(
  ctx: ProofContext,
  source: Locator,
  target: Locator,
  { at = 'middle', hold = false }: { at?: Where; hold?: boolean } = {},
): Promise<void> {
  const { page } = ctx;
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('cannot drag: an end of the drag is not on screen');
  const x = at === 'left' ? to.x + 4 : at === 'right' ? to.x + to.width - 4 : to.x + to.width / 2;
  const y =
    at === 'upper' ? to.y + 3 : at === 'lower' ? to.y + to.height - 3 : to.y + to.height / 2;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2, { steps: 14 });
  await ctx.pause(260);
  await page.mouse.down();
  await ctx.pause(120);
  await page.mouse.move(from.x + from.width / 2 + 9, from.y + from.height / 2 + 9, { steps: 5 });
  await page.mouse.move(x, y, { steps: 34 });
  await ctx.pause(500);
  if (!hold) {
    await page.mouse.up();
    await ctx.pause(700);
  }
}

interface Snapshot {
  state: {
    spaces: { id: string; name: string }[];
    tabs: {
      id: string;
      title: string;
      tier: string;
      spaceId: string | null;
      folderId: string | null;
    }[];
    folders: { id: string; name: string; collapsed: boolean }[];
  };
}

/**
 * The layout features as a person uses them: split view (menu, command bar, resize, close),
 * drag-and-drop in the sidebar (reorder, pin, favorite, send to a Space), pinned folders, and the
 * keyboard map. Real mouse and key events against the built daemon and web app. Because only two
 * view kinds exist so far (Mesh and Settings), the extra tabs are renamed copies of them, created
 * through the daemon API before recording so there is something to arrange; everything on screen
 * after that is the person-level interface.
 */
const scenario: Scenario = {
  slug: 'interaction',
  title: 'Tessera interaction: split view, drag-and-drop, pinned folders, keyboard map',
  async run(ctx) {
    const { page } = ctx;
    const api = async <T>(path: string, body?: unknown): Promise<T> => {
      const res = await fetch(`${ctx.baseURL}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          authorization: `Bearer ${ctx.ownerToken}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
      return (await res.json()) as T;
    };
    const snapshot = (): Promise<Snapshot> => api<Snapshot>('/api/v1/workspace');

    /* Setup (not recorded): a Lab Space and six tabs. Tabs open at the top of Today, so they are
       sent in reverse to read top to bottom as listed. */
    const first = await snapshot();
    const home = first.state.spaces[0]?.id ?? '';
    const lab = crypto.randomUUID();
    const tabs: [string, 'mesh' | 'settings'][] = [
      ['Mesh', 'mesh'],
      ['Settings', 'settings'],
      ['Build nodes', 'mesh'],
      ['Release notes', 'settings'],
      ['Reading list', 'settings'],
      ['Docs', 'settings'],
    ];
    await api('/api/v1/workspace/commands', {
      commands: [
        { type: 'space.create', id: lab, name: 'Lab', icon: 'flask', accent: 'amber' },
        ...[...tabs].reverse().map(([title, kind]) => ({
          type: 'tab.open',
          id: crypto.randomUUID(),
          spaceId: home,
          kind,
          title,
        })),
      ],
    });

    await page.goto(`${ctx.baseURL}/?token=${ctx.ownerToken}`);
    await expect(page.getByTestId('frame')).toBeVisible();
    await expect(page.getByTestId('today').getByTestId('tab-row')).toHaveCount(6);
    ctx.start();

    /* 1 ─ split view */
    ctx.chapter('split', 'Split view: two or more tabs side by side');
    await ctx.caption('1 · Open Mesh, then right-click Settings: Open in split view');
    await ctx.click(row(page, 'Mesh').getByRole('link'));
    await expect(page.getByRole('button', { name: 'Pair device' })).toBeVisible();
    await ctx.pause(1000);
    await row(page, 'Settings').click({ button: 'right' });
    await ctx.pause(900);
    await ctx.click(page.getByRole('menuitem', { name: 'Open in split view' }));
    await expect(panes(page)).toHaveCount(2);
    await expect(page.getByTestId('breadcrumb')).toContainText('Mesh + Settings');
    await expect(page.getByRole('region', { name: 'Mesh', exact: true })).toContainText(
      'Pair device',
    );
    await expect(page.getByRole('region', { name: 'Settings', exact: true })).toContainText(
      'Keyboard',
    );
    await ctx.pause(2200);
    await ctx.shot('01-split-two');

    await ctx.caption('1 · Drag the divider: each view reflows to the width it is given');
    const separator = page.getByTestId('split-separator');
    const before = Number(await separator.getAttribute('aria-valuenow'));
    const box = await separator.boundingBox();
    if (!box) throw new Error('the divider is not on screen');
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy, { steps: 16 });
    await ctx.pause(300);
    await page.mouse.down();
    await page.mouse.move(cx - 150, cy, { steps: 30 });
    await ctx.pause(700);
    await ctx.shot('02-split-resized');
    await page.mouse.move(cx + 60, cy, { steps: 20 });
    await page.mouse.up();
    await ctx.pause(900);
    expect(Number(await separator.getAttribute('aria-valuenow'))).not.toBe(before);

    await ctx.caption('1 · Ctrl+\\ asks what to split with: type a few letters, Enter');
    await ctx.key('Control+Backslash');
    await expect(page.getByTestId('palette-input')).toHaveValue('split with ');
    await ctx.pause(900);
    await page.keyboard.type('build', { delay: 110 });
    await ctx.pause(700);
    await ctx.shot('03-split-bar');
    await ctx.key('Enter');
    await expect(panes(page)).toHaveCount(3);
    await expect(page.getByTestId('breadcrumb')).toContainText('Mesh + Settings + Build nodes');
    await ctx.caption('1 · Three panes now; the one you just added has the focus');
    await ctx.pause(2200);
    await ctx.shot('04-split-three');

    await ctx.caption('1 · Alt+W closes the focused pane; the tab itself stays open');
    await ctx.key('Alt+w');
    await expect(panes(page)).toHaveCount(2);
    await expect(row(page, 'Build nodes')).toBeVisible();
    await ctx.pause(1200);
    await ctx.caption('1 · Close split returns to a single tab');
    await ctx.click(page.getByTestId('close-split'));
    await expect(panes(page)).toHaveCount(0);
    await ctx.pause(1000);

    /* 2 ─ drag and drop */
    ctx.chapter('drag', 'Drag and drop: reorder, pin, favorite, send to another Space');
    await ctx.caption(
      '2 · Drag a tab up the list: the others make room, and its old place stays marked',
    );
    expect(await names(page.getByTestId('today'))).toEqual([
      'Mesh',
      'Settings',
      'Build nodes',
      'Release notes',
      'Reading list',
      'Docs',
    ]);
    await drag(ctx, row(page, 'Reading list'), row(page, 'Settings'), { at: 'upper', hold: true });
    await expect(page.locator('[data-dragging]')).toHaveCount(1);
    await ctx.pause(900);
    await ctx.shot('05-dragging');
    await page.mouse.up();
    await ctx.pause(900);
    await expect
      .poll(() => names(page.getByTestId('today')))
      .toEqual(['Mesh', 'Reading list', 'Settings', 'Build nodes', 'Release notes', 'Docs']);

    await ctx.caption('2 · Drag one over Pinned: it will land in that list when you let go');
    await drag(ctx, row(page, 'Release notes'), zone(page, 'pinned'), { hold: true });
    await expect(zone(page, 'pinned')).toHaveAttribute('data-drop-target', 'true');
    await ctx.pause(1000);
    await ctx.shot('06-drop-target');
    await ctx.caption('2 · Release to keep it; the daemon stores the order');
    await page.mouse.up();
    await ctx.pause(700);
    await expect(page.getByTestId('pinned').getByTestId('tab-row')).toHaveCount(1);
    await ctx.pause(900);

    await ctx.caption('2 · Drop one on Favorites: it becomes a tile that every Space shows');
    await drag(ctx, row(page, 'Settings'), zone(page, 'favorites'));
    await expect(page.getByTestId('favorite-tile')).toHaveCount(1);
    await ctx.pause(1200);
    await ctx.shot('07-pinned-and-favorite');

    await ctx.caption('2 · Drop one on a Space button to send the tab there');
    await drag(
      ctx,
      row(page, 'Build nodes'),
      page.getByRole('button', { name: 'Lab', exact: true }),
    );
    await expect(row(page, 'Build nodes')).toHaveCount(0);
    await expect
      .poll(async () => {
        const { state } = await snapshot();
        return state.tabs.find((t) => t.title === 'Build nodes')?.spaceId;
      })
      .toBe(lab);
    await ctx.pause(1200);

    /* 3 ─ folders */
    ctx.chapter('folders', 'Pinned folders');
    await ctx.caption('3 · Pinned can hold folders: New folder, then type its name');
    await ctx.click(page.getByTestId('new-folder'));
    await expect(page.getByTestId('folder-rename')).toBeFocused();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Reading', { delay: 90 });
    await ctx.pause(500);
    await ctx.key('Enter');
    await expect(folder(page, 'Reading')).toBeVisible();
    await ctx.pause(900);
    await ctx.caption('3 · Drag tabs onto the folder to file them');
    await drag(
      ctx,
      row(page, 'Reading list'),
      folder(page, 'Reading').getByTestId('folder-toggle'),
    );
    await expect(folder(page, 'Reading').getByTestId('tab-row')).toHaveCount(1);
    await drag(
      ctx,
      row(page, 'Release notes'),
      folder(page, 'Reading').getByTestId('folder-toggle'),
    );
    await expect(folder(page, 'Reading').getByTestId('tab-row')).toHaveCount(2);
    await ctx.pause(1400);
    await ctx.shot('08-folder');
    await ctx.caption(
      '3 · Click the folder to close it; it keeps count and remembers it on reload',
    );
    await ctx.click(folder(page, 'Reading').getByTestId('folder-toggle'));
    await expect(folder(page, 'Reading').getByTestId('folder-count')).toHaveText('2');
    await page.reload();
    await expect(folder(page, 'Reading').getByTestId('folder-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await ctx.pause(1500);
    await ctx.shot('09-folder-closed');
    await ctx.click(folder(page, 'Reading').getByTestId('folder-toggle'));
    await expect(folder(page, 'Reading').getByTestId('tab-row')).toHaveCount(2);
    await ctx.pause(800);

    /* 4 ─ keyboard */
    ctx.chapter('keyboard', 'The keyboard map');
    await ctx.caption('4 · Alt+↓ and Alt+↑ walk the tabs in the order the sidebar shows them');
    await ctx.click(row(page, 'Docs').getByRole('link'));
    await expect(row(page, 'Docs').getByRole('link')).toHaveAttribute('aria-current', 'page');
    // Favorites, then folders, then Pinned, then Today: from Docs, up goes to Mesh, then into the folder.
    const order = ['Settings', 'Reading list', 'Release notes', 'Mesh', 'Docs'];
    for (let i = 1; i <= 2; i += 1) {
      await ctx.key('Alt+ArrowUp');
      const want = order[order.length - 1 - i] ?? '';
      await expect(page.getByRole('link', { name: want, exact: true }).first()).toHaveAttribute(
        'aria-current',
        'page',
      );
    }
    await ctx.pause(900);

    await ctx.caption('4 · Alt+Shift+→ goes to the next Space, Alt+Shift+← back');
    await ctx.key('Alt+Shift+ArrowRight');
    await expect(page.getByTestId('frame')).toHaveAttribute('data-space', 'Lab');
    await ctx.pause(1400);
    await ctx.shot('10-next-space');
    await ctx.key('Alt+Shift+ArrowLeft');
    await expect(page.getByTestId('frame')).toHaveAttribute('data-space', 'Home');
    await ctx.pause(900);

    await ctx.caption('4 · Ctrl+Shift+↑ on a focused tab moves it up, no mouse needed');
    const todayBefore = await names(page.getByTestId('today'));
    const moving = todayBefore.at(-1) ?? '';
    await row(page, moving).getByRole('link').focus();
    await ctx.pause(700);
    await ctx.key('Control+Shift+ArrowUp');
    await expect
      .poll(async () => (await names(page.getByTestId('today'))).indexOf(moving))
      .toBe(todayBefore.length - 2);
    await ctx.pause(1000);

    await ctx.caption('4 · Settings lists every shortcut and says which are desktop-only');
    await ctx.click(page.getByTestId('favorites').getByRole('link', { name: 'Settings' }));
    const table = page.getByTestId('shortcuts');
    await expect(table).toBeVisible();
    await expect(table.locator('dd', { hasText: 'Close the tab' })).toContainText(
      'Desktop app only',
    );
    await ctx.scrollTo(table.locator('dd', { hasText: 'Close the tab' }));
    await ctx.pause(2400);
    await ctx.shot('11-shortcuts');
  },
};

export default scenario;
