import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator } from '@playwright/test';
import type { Scenario } from '../types.ts';

/**
 * Terminal tabs, as a person uses them: open one from the command bar, run commands (colour,
 * streaming output, a variable that stays set), close the tab and reload the page and find the same
 * shell still there, end one with `exit` and with Stop, and see the keys the shell keeps. Real mouse
 * and key events against the built daemon, which starts a real shell on this machine.
 *
 * What it does not show: Windows (ConPTY) rendering, which only CI exercises, and a dropped network
 * connection (a recording cannot cut one honestly; the browser tests do, and check that nothing is
 * drawn twice).
 */
const scenario: Scenario = {
  slug: 'terminal',
  title: 'Tessera terminal tabs: a real shell that outlives the page',
  async run(ctx) {
    const { page } = ctx;
    const screen = (): Locator => page.locator('.xterm-rows');
    const host = (): Locator => page.getByTestId('terminal-host');

    /* Setup (not recorded): a small project folder to work in. */
    const parent = mkdtempSync(join(tmpdir(), 'tessera-demo-'));
    ctx.onCleanup(() => rmSync(parent, { recursive: true, force: true }));
    const folder = join(parent, 'project');
    mkdirSync(join(folder, 'src'), { recursive: true });
    writeFileSync(join(folder, 'README.md'), '# Demo project\n');
    writeFileSync(
      join(folder, 'notes.txt'),
      'Terminals run on the machine the daemon runs on.\nThey keep running when the page is closed.\n',
    );
    writeFileSync(
      join(folder, 'build.sh'),
      [
        '#!/bin/sh',
        'for step in 1 2 3 4 5; do',
        '  echo "building part $step of 5"',
        '  sleep 0.5',
        'done',
        'echo "build finished"',
        '',
      ].join('\n'),
    );
    chmodSync(join(folder, 'build.sh'), 0o755);

    const openBar = async (text: string, expected: RegExp): Promise<void> => {
      await ctx.key('Control+k');
      await expect(page.getByTestId('palette-input')).toBeFocused();
      await page.keyboard.type(text, { delay: 90 });
      await expect(page.getByTestId('palette-item').first()).toContainText(expected);
      await ctx.pause(500);
      await ctx.key('Enter');
      await expect(page.getByTestId('command-palette')).toHaveCount(0);
    };
    /** Types a line the way a person does: click into the terminal, key by key, Enter. */
    const run = async (line: string, wait = 700): Promise<void> => {
      await ctx.click(host());
      await page.keyboard.type(line, { delay: 55 });
      await ctx.pause(350);
      await ctx.key('Enter');
      await ctx.pause(wait);
    };
    const lines = async (): Promise<string[]> => (await screen().innerText()).split('\n');

    await page.goto(`${ctx.baseURL}/?token=${ctx.ownerToken}`);
    await expect(page.getByTestId('frame')).toBeVisible();
    ctx.start();

    /* 1 ─ open */
    ctx.chapter('open', 'Open a terminal from the command bar');
    await ctx.caption('1 · Ctrl+K, type “terminal”: a new terminal tab');
    await openBar('terminal', /Terminal/);
    const form = page.getByTestId('terminal-start');
    await expect(form).toBeVisible();
    await ctx.caption('1 · Pick the shell and the folder it starts in (it starts at home)');
    await ctx.pause(1200);
    await ctx.shot('01-start');
    const folderBox = form.getByLabel('Start in folder');
    await ctx.click(folderBox);
    await ctx.key('Control+a');
    await page.keyboard.type(folder, { delay: 12 });
    await ctx.pause(700);
    await ctx.caption('1 · It runs on the machine the daemon runs on, with your permissions');
    await ctx.pause(1800);
    await ctx.click(form.getByRole('button', { name: 'Open terminal' }));
    await expect(page.getByTestId('terminal-status')).toHaveText('Running');
    await ctx.pause(1000);
    await ctx.shot('02-open');

    /* 2 ─ use */
    ctx.chapter('use', 'Run commands: colour, streaming output, keys that stay with the shell');
    await ctx.caption('2 · Type into it. A shorter prompt, then ls: folders and scripts in colour');
    await run("PS1='$ '");
    await run('ls --color=always -F');
    await expect.poll(async () => (await lines()).some((l) => l.includes('notes.txt'))).toBe(true);
    await ctx.pause(900);
    await ctx.shot('03-colour');

    await ctx.caption('2 · Output streams as the program prints it');
    await run('./build.sh', 400);
    await expect(screen()).toContainText('building part 2 of 5');
    await ctx.pause(600);
    await ctx.shot('04-streaming');
    await expect(screen()).toContainText('build finished', { timeout: 15_000 });
    await ctx.pause(900);

    await ctx.caption('2 · A variable set now (NAME) will still be there after a reload');
    await run('NAME=Tessera');
    await run('echo hello $NAME');
    await expect.poll(async () => (await lines()).includes('hello Tessera')).toBe(true);
    await ctx.pause(900);

    await ctx.caption('2 · Ctrl+K belongs to the shell here (delete to end of line). Try it');
    await ctx.click(host());
    await page.keyboard.type('echo keep BUT-NOT-THIS', { delay: 55 });
    for (let i = 0; i < 13; i++) await page.keyboard.press('ArrowLeft'); // back to just after "keep"
    await ctx.pause(600);
    await ctx.key('Control+k');
    await expect(page.getByTestId('command-palette')).toHaveCount(0);
    await ctx.pause(700);
    await ctx.key('Enter');
    await expect.poll(async () => (await lines()).includes('keep')).toBe(true);
    await ctx.pause(1000);
    await ctx.caption('2 · Alt+K opens the command bar from inside a terminal');
    await ctx.key('Alt+k');
    await expect(page.getByTestId('palette-input')).toBeFocused();
    await ctx.pause(1400);
    await ctx.shot('05-keys');
    await ctx.key('Escape');
    await expect(page.getByTestId('command-palette')).toHaveCount(0);

    /* 3 ─ it outlives the page */
    ctx.chapter('persist', 'It keeps running when the page goes away');
    await ctx.caption(
      '3 · Reload the page: the same shell is still there, with what was on screen',
    );
    await page.waitForTimeout(1200); // the tab is saved by the daemon a moment after it opens
    await page.reload();
    await expect(page.getByTestId('terminal-status')).toHaveText('Running');
    await expect(screen()).toContainText('hello Tessera');
    await ctx.pause(1500);
    await run('echo still $NAME');
    await expect.poll(async () => (await lines()).includes('still Tessera')).toBe(true);
    await ctx.shot('06-after-reload');

    await ctx.caption('3 · Close the tab. The terminal is not tied to it: the Hub lists it');
    await ctx.click(page.getByRole('button', { name: /^Close / }).first());
    await ctx.pause(600);
    await openBar('hub', /AI & CLI Hub/);
    const list = page.getByTestId('terminal-list');
    await expect(list).toContainText('Running');
    await ctx.scrollTo(list);
    await ctx.pause(1500);
    await ctx.shot('07-hub-list');
    await ctx.caption('3 · Open it again: everything is still there');
    await ctx.click(list.getByRole('listitem').getByRole('button', { name: /Running/ }));
    await expect(page.getByTestId('terminal-view')).toBeVisible();
    await expect(screen()).toContainText('still Tessera');
    await ctx.pause(1500);

    /* 4 ─ ending */
    ctx.chapter('end', 'It ends, and says how');
    await ctx.caption('4 · exit 3: the status says how it ended; Remove clears it from the daemon');
    await run('exit 3', 900);
    await expect(page.getByTestId('terminal-status')).toHaveText('Exited with code 3');
    await ctx.pause(1500);
    await ctx.shot('08-exited');
    await ctx.click(page.getByRole('button', { name: 'Remove this terminal' }));
    await expect(page.getByTestId('terminal-status')).toHaveText('Removed');
    await ctx.pause(1500);
    await ctx.shot('09-removed');

    await ctx.caption('4 · A program that will not stop: Stop asks first, then ends it');
    await ctx.click(page.getByRole('button', { name: 'New terminal' }));
    await expect(page.getByTestId('terminal-start')).toBeVisible();
    await ctx.click(
      page.getByTestId('terminal-start').getByRole('button', { name: 'Open terminal' }),
    );
    await expect(page.getByTestId('terminal-status')).toHaveText('Running');
    await run('sleep 600', 600);
    await ctx.click(page.getByRole('button', { name: 'Stop this terminal' }));
    await ctx.pause(1500);
    await ctx.shot('10-confirm-stop');
    await ctx.click(page.getByRole('button', { name: 'Stop it' }));
    await expect(page.getByTestId('terminal-status')).toHaveText(/^(Stopped \(|Exited)/);
    await ctx.pause(1800);
    await ctx.shot('11-stopped');
  },
};

export default scenario;
