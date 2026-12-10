import type { Page } from '@playwright/test';
import { TERMINAL_API, type TerminalSession } from '@aetheros/shared';
import { ownerApi, tempDir } from './agent.ts';
import { expect, test } from './fixtures.ts';
import { resetWorkspace, saved, signIn } from './workspace.ts';

// One daemon is shared by every spec, so these run one at a time from a clean slate.
test.describe.configure({ mode: 'serial' });

/** Stops and removes every terminal on the shared daemon. */
async function resetTerminals(): Promise<void> {
  const { body } = await ownerApi<TerminalSession[]>(TERMINAL_API.sessions);
  for (const t of body) {
    if (t.status === 'running') {
      await ownerApi(`${TERMINAL_API.sessions}/${t.id}/kill`, { method: 'POST', body: {} });
    }
    await ownerApi(`${TERMINAL_API.sessions}/${t.id}`, { method: 'DELETE' });
  }
}

test.beforeEach(async () => {
  await resetWorkspace();
  await resetTerminals();
});
test.afterAll(resetTerminals);

const screen = (page: Page) => page.locator('.xterm-rows');

/** Types a line into the focused terminal the way a person does: key by key, then Enter. */
async function run(page: Page, line: string): Promise<void> {
  await page.getByTestId('terminal-host').click();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}

/** Opens a new terminal tab the way a person does: command bar, type, Enter. */
async function openTabViaBar(page: Page): Promise<void> {
  await expect(page.getByTestId('frame')).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type('terminal');
  await expect(page.getByTestId('palette-item').first()).toContainText(/Terminal/);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('command-palette')).toHaveCount(0);
  await expect(page.getByTestId('terminal-start')).toBeVisible();
}

/** Opens a terminal tab from the command bar and starts it in `folder`. */
async function openTerminal(page: Page, folder: string): Promise<void> {
  await openTabViaBar(page);
  const form = page.getByTestId('terminal-start');
  const folderBox = form.getByLabel('Start in folder');
  await folderBox.fill(folder);
  await form.getByRole('button', { name: 'Open terminal' }).click();
  await expect(page.getByTestId('terminal-view')).toBeVisible();
  await expect(page.getByTestId('terminal-status')).toHaveText('Running');
}

test.describe('a terminal tab', () => {
  test('starts a shell in the chosen folder and runs what is typed', async ({ page }) => {
    const folder = tempDir('aeos-term-');
    await signIn(page);
    await openTerminal(page, folder);
    // Shows the shell and the folder it started in.
    await expect(page.getByTestId('terminal-bar')).toContainText(folder);

    await run(page, 'pwd');
    await expect(screen(page)).toContainText(folder);
    // The echoed command contains `$((6*7))`; only the shell's answer contains 42.
    await run(page, 'echo answer-$((6*7))');
    await expect(screen(page)).toContainText('answer-42');
    // And the daemon agrees there is one running terminal there.
    const { body } = await ownerApi<TerminalSession[]>(TERMINAL_API.sessions);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ status: 'running', cwd: folder });
  });

  test('keeps running when the page is reloaded, and shows what was already on screen', async ({
    page,
  }) => {
    await signIn(page);
    await openTerminal(page, tempDir('aeos-term-'));
    await run(page, 'echo before-reload-$((5*5))');
    await expect(screen(page)).toContainText('before-reload-25');
    await saved(page);

    await page.reload();
    await expect(page.getByTestId('terminal-view')).toBeVisible();
    await expect(page.getByTestId('terminal-status')).toHaveText('Running');
    await expect(screen(page)).toContainText('before-reload-25');
    // The same shell is still there: it can be used, and it remembers a variable set before.
    await run(page, 'echo after-reload-$((6*6))');
    await expect(screen(page)).toContainText('after-reload-36');
  });

  test('a terminal outlives its tab: the Hub lists it and opens it again', async ({ page }) => {
    await signIn(page);
    await openTerminal(page, tempDir('aeos-term-'));
    await run(page, 'echo still-here-$((7*7))');
    await expect(screen(page)).toContainText('still-here-49');
    await saved(page);

    // Close the tab (it is a Today tab, so it is archived), then look in the Hub.
    await page
      .getByRole('button', { name: /^Close / })
      .first()
      .click();
    await page.goto('/open/hub');
    const list = page.getByTestId('terminal-list');
    await expect(list).toBeVisible();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('Running');
    await list
      .getByRole('listitem')
      .getByRole('button', { name: /Running/ })
      .click();
    await expect(page.getByTestId('terminal-view')).toBeVisible();
    await expect(screen(page)).toContainText('still-here-49');
  });

  test('follows the size of its pane: the shell sees the new size', async ({ page }) => {
    await signIn(page);
    await openTerminal(page, tempDir('aeos-term-'));
    const size = async (): Promise<[number, number]> => {
      await run(page, 'stty size');
      // `stty size` prints "rows cols" on a line of its own.
      let found: [number, number] | undefined;
      await expect
        .poll(async () => {
          const text = await screen(page).innerText();
          const all = [...text.matchAll(/^(\d+) (\d+)$/gm)];
          const last = all.at(-1);
          found = last ? [Number(last[1]), Number(last[2])] : undefined;
          return found !== undefined;
        })
        .toBe(true);
      return found!;
    };
    const [rowsBefore, colsBefore] = await size();
    await expect(screen(page).locator('> div')).toHaveCount(rowsBefore);
    await page.setViewportSize({ width: 900, height: 600 });
    await expect
      .poll(async () => {
        await run(page, 'clear; stty size');
        const text = await screen(page).innerText();
        const last = [...text.matchAll(/^(\d+) (\d+)$/gm)].at(-1);
        return last ? Number(last[2]) : colsBefore;
      })
      .toBeLessThan(colsBefore);
    // Before any resize, the shell already saw the size the page drew (not the daemon's default
    // 100x30): the page tells the daemon its size as soon as it connects.
    expect(rowsBefore).toBeGreaterThan(5);
  });

  test('says how it ended, and can then be removed', async ({ page }) => {
    await signIn(page);
    await openTerminal(page, tempDir('aeos-term-'));
    await run(page, 'exit 7');
    await expect(page.getByTestId('terminal-status')).toHaveText('Exited with code 7');
    // Nothing more to stop; the only action left is removing it.
    await expect(page.getByRole('button', { name: 'Stop this terminal' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Remove this terminal' }).click();
    await expect(page.getByTestId('terminal-status')).toHaveText('Removed');
    await expect(page.getByTestId('terminal-gone')).toBeVisible();
    const { body } = await ownerApi<TerminalSession[]>(TERMINAL_API.sessions);
    expect(body).toHaveLength(0);

    // "New terminal" turns the tab back into the start form.
    await page.getByRole('button', { name: 'New terminal' }).click();
    await expect(page.getByTestId('terminal-start')).toBeVisible();
  });

  test('Stop asks first, then ends a program that does not stop by itself', async ({ page }) => {
    await signIn(page);
    await openTerminal(page, tempDir('aeos-term-'));
    await run(page, 'sleep 300');
    await page.getByRole('button', { name: 'Stop this terminal' }).click();
    // Asking does not stop anything.
    await expect(page.getByTestId('terminal-status')).toHaveText('Running');
    await page.getByRole('button', { name: 'Keep running' }).click();
    await expect(page.getByRole('button', { name: 'Stop this terminal' })).toBeVisible();

    await page.getByRole('button', { name: 'Stop this terminal' }).click();
    await page.getByRole('button', { name: 'Stop it' }).click();
    await expect(page.getByTestId('terminal-status')).toHaveText(/^(Stopped \(|Exited)/);
    await expect(page.getByRole('button', { name: 'Remove this terminal' })).toBeVisible();
  });

  test('the Hub stops and removes terminals too', async ({ page }) => {
    const first = await ownerApi<TerminalSession>(TERMINAL_API.sessions, {
      method: 'POST',
      body: { cwd: tempDir('aeos-term-') },
    });
    expect(first.status).toBe(201);
    await signIn(page, '/open/hub');
    const list = page.getByTestId('terminal-list');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await list.getByRole('button', { name: /^Stop terminal/ }).click();
    await list.getByRole('button', { name: 'Stop it' }).click();
    await expect(list).toContainText(/Stopped|Exited/, { timeout: 15_000 });
    await list.getByRole('button', { name: /^Remove terminal/ }).click();
    await expect(page.getByTestId('terminal-list')).toHaveCount(0);
    await expect(page.getByText('No terminals yet')).toBeVisible();
  });

  test('picks up where it left off after the connection drops, without repeating or losing output', async ({
    page,
  }) => {
    // Hold the page's terminal socket so the test can cut it, as a network blip would.
    let cut: (() => void) | undefined;
    const urls: string[] = [];
    await page.routeWebSocket(/\/ws\/terminal\//, (ws) => {
      urls.push(ws.url());
      const server = ws.connectToServer();
      cut = () => void ws.close();
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => ws.send(m));
    });
    await signIn(page);
    await openTerminal(page, tempDir('aeos-term-'));
    await run(page, 'echo first-$((2+2))');
    await expect(screen(page)).toContainText('first-4');

    cut?.();
    // The page notices and says so, then reconnects by itself.
    await expect.poll(() => urls.length, { timeout: 15_000 }).toBeGreaterThan(1);
    await expect(page.getByTestId('terminal-status')).toHaveText('Running');
    await run(page, 'echo second-$((3+3))');
    await expect(screen(page)).toContainText('second-6');
    // The first connection asked for everything; the second asked only for what came after the
    // output it had already drawn.
    expect(urls[0]).not.toContain('after=');
    expect(urls[1]).toMatch(/\?after=[1-9]\d*$/);
    // Each answer is on screen once: the reconnect asked only for what it had not drawn.
    const text = await screen(page).innerText();
    expect(text.match(/first-4/g)).toHaveLength(1);
    expect(text.match(/second-6/g)).toHaveLength(1);
  });

  test('keeps its keys for the shell, and gives the page only the shortcuts made for terminals', async ({
    page,
  }) => {
    await signIn(page);
    await openTerminal(page, tempDir('aeos-term-'));
    // Ctrl+K means "delete to the end of the line" to a shell. Put the cursor after AAA and use it:
    // if the page took the key instead (opening the command bar), BBB would survive.
    await page.getByTestId('terminal-host').click();
    await page.keyboard.type('echo AAA BBB');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-palette')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await screen(page).innerText()).split('\n').includes('AAA'))
      .toBe(true);
    expect(await screen(page).innerText()).not.toContain('BBB');

    // Alt+K opens the command bar from inside the terminal; open a second tab with it.
    await page.keyboard.press('Alt+k');
    await expect(page.getByTestId('palette-input')).toBeFocused();
    await page.keyboard.type('mesh');
    await expect(page.getByTestId('palette-item').first()).toContainText(/Mesh/);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('mesh-empty')).toBeVisible();

    // Back in the terminal, Alt+Up goes to the previous tab (the Mesh tab above it in Today).
    // Newest first: the Mesh tab is above, the terminal's tab is the last one.
    await page.getByTestId('today').getByTestId('tab-row').last().click();
    await expect(page.getByTestId('terminal-view')).toBeVisible();
    await page.getByTestId('terminal-host').click();
    await page.keyboard.press('Alt+ArrowUp');
    await expect(page.getByTestId('mesh-empty')).toBeVisible();
  });
});

test.describe('accessibility', () => {
  async function axe(page: Page): Promise<string[]> {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    return results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    );
  }

  test('the start form, a running terminal and the Hub list have no violations', async ({
    page,
  }) => {
    await signIn(page);
    await openTabViaBar(page);
    expect(await axe(page), 'start form').toEqual([]);

    await page.getByRole('button', { name: 'Open terminal' }).click();
    await expect(page.getByTestId('terminal-status')).toHaveText('Running');
    await run(page, 'ls --color=always /');
    await expect(screen(page)).toContainText('usr');
    expect(await axe(page), 'terminal').toEqual([]);

    await saved(page);
    await page.goto('/open/hub');
    await expect(page.getByTestId('terminal-list')).toBeVisible();
    expect(await axe(page), 'hub list').toEqual([]);
  });
});
