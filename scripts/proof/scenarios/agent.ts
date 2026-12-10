import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import type { Scenario } from '../types.ts';

/**
 * Coding-agent tabs, as a person uses them: open one from the command bar, add an agent of their own,
 * start it in a folder, talk to it, and answer what it asks before it acts: allow one change and see
 * exactly what changed, reject a command, Stop while it is waiting (nothing is approved), see a plan
 * and its thoughts, sign in when it asks, find the sessions and the one that is waiting in the Hub,
 * reload and still answer. Real mouse and key events against the built daemon.
 *
 * What it does not show, and the captions say so: a live Gemini CLI or Claude session. The agent here
 * is a stand-in that speaks the real protocol (it is built on the official SDK) and only pretends to
 * work: it never touches a file or runs a command, it only asks as if it would. The real Gemini CLI
 * was checked as far as its handshake and its "sign in first" answer, which needs a login we do not
 * have here.
 */
const FAKE_AGENT = fileURLToPath(
  new URL('../../../core/src/agent/testing/fake-agent.ts', import.meta.url),
);
const STAND_IN = 'Stand-in agent';

const scenario: Scenario = {
  slug: 'agent',
  title: 'Tessera coding agents: they ask, you decide',
  async run(ctx) {
    const { page } = ctx;
    const composer = (): Locator => page.getByLabel('Message to the agent');
    const approval = (): Locator => page.getByTestId('approval');
    const status = (): Locator => page.getByTestId('agent-status');

    /* Setup (not recorded): a folder for the agent to be started in. */
    const folder = mkdtempSync(join(tmpdir(), 'tessera-agent-demo-'));
    ctx.onCleanup(() => rmSync(folder, { recursive: true, force: true }));

    const openBar = async (text: string, expected: RegExp): Promise<void> => {
      await ctx.key('Control+k');
      await expect(page.getByTestId('palette-input')).toBeFocused();
      await page.keyboard.type(text, { delay: 90 });
      await expect(page.getByTestId('palette-item').first()).toContainText(expected);
      await ctx.pause(500);
      await ctx.key('Enter');
      await expect(page.getByTestId('command-palette')).toHaveCount(0);
    };
    /** Types a message the way a person does and sends it with Enter. */
    const say = async (text: string): Promise<void> => {
      await ctx.click(composer());
      await page.keyboard.type(text, { delay: 55 });
      await ctx.pause(350);
      await ctx.key('Enter');
    };
    /** Adds an agent through the form on the start screen, typing every field. */
    const addAgent = async (name: string, extraArgs: string[]): Promise<void> => {
      const add = page.getByRole('region', { name: 'Add your own agent' });
      await ctx.click(add.getByLabel('Name'));
      await page.keyboard.type(name, { delay: 40 });
      await ctx.click(add.getByLabel('Command'));
      await page.keyboard.type(process.execPath, { delay: 14 });
      await ctx.click(add.getByLabel('Arguments, one per line'));
      for (const line of ['--disable-warning=ExperimentalWarning', FAKE_AGENT, ...extraArgs]) {
        await page.keyboard.type(line, { delay: 8 });
        await page.keyboard.press('Enter');
      }
      await ctx.pause(700);
      await ctx.click(add.getByRole('button', { name: 'Add agent' }));
      await expect(
        page.getByTestId('agent-start').getByRole('radio', { name: new RegExp(name) }),
      ).toBeEnabled();
    };
    const start = async (name: string): Promise<void> => {
      const form = page.getByTestId('agent-start');
      await ctx.click(form.getByRole('radio', { name: new RegExp(name) }));
      await ctx.click(form.getByLabel('Work in folder'));
      await page.keyboard.press('Control+a');
      await page.keyboard.type(folder, { delay: 10 });
      await ctx.pause(600);
      await ctx.click(form.getByRole('button', { name: 'Start agent' }));
    };
    const waitForSaved = (p: Page): Promise<void> => p.waitForTimeout(1200);

    await page.goto(`${ctx.baseURL}/?token=${ctx.ownerToken}`);
    await expect(page.getByTestId('frame')).toBeVisible();
    ctx.start();

    /* 1 ─ choose and start an agent */
    ctx.chapter('start', 'Choose an agent and the folder it works in');
    await ctx.caption('1 · Ctrl+K, type “coding agent”: a new agent tab');
    await openBar('coding agent', /Coding agent/);
    await expect(page.getByTestId('agent-start')).toBeVisible();
    await ctx.caption('1 · Gemini CLI and Claude are listed, with why one cannot be chosen yet');
    await ctx.pause(2200);
    await ctx.shot('01-start');
    await ctx.caption('1 · Add an agent of your own: a name, a full path, one argument per line');
    await addAgent(STAND_IN, []);
    await ctx.pause(900);
    await ctx.shot('02-added');
    await ctx.caption(
      '1 · This one is a stand-in that speaks the real protocol: it asks, but never touches a file',
    );
    await start(STAND_IN);
    await expect(page.getByTestId('agent-session')).toBeVisible();
    await expect(status()).toHaveText('Ready');
    await ctx.pause(1200);
    await ctx.shot('03-ready');

    /* 2 ─ talk */
    ctx.chapter('talk', 'Talk to it: the reply streams in');
    await ctx.caption('2 · Say hello. The reply appears as the agent writes it');
    await say('hello, what can you do here?');
    await expect(page.getByTestId('agent-said').last()).toContainText('You said: hello');
    await expect(status()).toHaveText('Ready');
    await ctx.pause(1200);
    await ctx.shot('04-reply');

    /* 3 ─ an edit waits for you */
    ctx.chapter('allow', 'An edit waits for you; allow it and see what changed');
    await ctx.caption('3 · Ask for an edit. The agent must ask first, and it waits');
    await say('/edit notes.txt');
    await expect(approval()).toHaveAttribute('data-status', 'pending');
    await expect(status()).toHaveText('Waiting for your approval');
    await ctx.caption(
      '3 · Nothing happens until you answer. Typing and Enter cannot answer for you',
    );
    await ctx.pause(2600);
    await ctx.shot('05-waiting');
    await ctx.caption('3 · Allow once: the agent goes on and shows exactly what changed');
    await ctx.click(approval().getByRole('button', { name: 'Allow once' }));
    await expect(page.getByTestId('diff')).toBeVisible();
    await expect(page.getByTestId('agent-said').last()).toContainText('Edited notes.txt.');
    await ctx.pause(1500);
    await ctx.shot('06-allowed-diff');

    /* 4 ─ reject */
    ctx.chapter('reject', 'A command you do not want');
    await ctx.caption('4 · A command: the card shows the exact command before anything runs');
    await say('/run rm -rf build');
    await expect(approval().last()).toContainText('Run rm -rf build');
    await expect(approval().last()).toHaveAttribute('data-status', 'pending');
    await ctx.pause(2000);
    await ctx.shot('07-command-waiting');
    await ctx.caption('4 · Reject: the agent is told no and leaves it alone');
    await ctx.click(approval().last().getByRole('button', { name: 'Reject' }));
    await expect(page.getByTestId('agent-said').last()).toContainText('Okay, I left it alone.');
    await expect(status()).toHaveText('Ready');
    await ctx.pause(1500);
    await ctx.shot('08-rejected');

    /* 5 ─ stop */
    ctx.chapter('stop', 'Stop while it waits: nothing is approved');
    await ctx.caption('5 · Another edit asks for permission…');
    await say('/edit secrets.txt');
    await expect(approval().last()).toHaveAttribute('data-status', 'pending');
    await ctx.pause(1800);
    await ctx.caption('5 · …and you press Stop instead. The request is cancelled, never approved');
    await ctx.click(page.getByTestId('stop-agent'));
    await expect(approval().last()).toHaveAttribute('data-status', 'cancelled');
    await expect(approval().last().getByTestId('approval-result')).toHaveText(
      'Cancelled before you answered. Nothing was approved.',
    );
    await expect(status()).toHaveText('Ready');
    await ctx.pause(1800);
    await ctx.shot('09-stopped');

    /* 6 ─ plan and thoughts */
    ctx.chapter('plan', 'Plans and thoughts');
    await ctx.caption('6 · A plan shows its steps as they are done');
    await say('/plan');
    await expect(page.getByTestId('agent-plan')).toContainText('Plan · 3 of 3 done');
    await ctx.pause(1200);
    await ctx.shot('10-plan');
    await ctx.caption('6 · The agent’s thoughts are kept apart from its answer, folded away');
    await say('/think');
    await expect(page.getByText('Thought').first()).toBeVisible();
    await ctx.pause(1800);

    /* 7 ─ sign in */
    ctx.chapter('signin', 'An agent that needs you to sign in says so');
    await ctx.caption('7 · A second tab, with an agent that wants a sign-in before it will work');
    await openBar('coding agent', /Coding agent/);
    await expect(page.getByTestId('agent-start')).toBeVisible();
    await addAgent('Picky agent', ['--needs-sign-in']);
    await start('Picky agent');
    const panel = page.getByTestId('agent-sign-in');
    await expect(panel).toBeVisible();
    await expect(status()).toHaveText('Sign-in needed');
    await ctx.caption('7 · It cannot take a message yet, and says why. Each method is offered');
    await ctx.pause(2200);
    await ctx.shot('11-sign-in');
    await ctx.click(panel.getByRole('button', { name: 'Fake sign-in' }));
    await expect(status()).toHaveText('Ready');
    await ctx.caption('7 · Signed in: it goes on. (A real agent signs in with its own login)');
    await say('signed in now');
    await expect(page.getByTestId('agent-said').last()).toContainText('You said: signed in now');
    await ctx.pause(1500);

    /* 8 ─ Hub, reload, answer later */
    ctx.chapter('hub', 'The Hub shows who is waiting, and it survives a reload');
    await ctx.caption('8 · In this session another edit waits for you… and you leave the tab');
    await say('/edit pending.txt');
    await expect(approval().last()).toHaveAttribute('data-status', 'pending');
    await waitForSaved(page);
    await openBar('hub', /AI & CLI Hub/);
    const list = page.getByTestId('agent-list');
    await expect(list.getByText('1 to approve')).toBeVisible();
    await ctx.scrollTo(list);
    await ctx.caption('8 · The Hub lists every agent session and counts what is waiting for you');
    await ctx.pause(2200);
    await ctx.shot('12-hub-list');
    await ctx.caption('8 · Reload the page: the agent kept running, the question is still there');
    await page.reload();
    await expect(page.getByTestId('agent-list').getByText('1 to approve')).toBeVisible();
    await ctx.pause(1500);
    await ctx.click(
      page
        .getByTestId('agent-list')
        .getByRole('listitem')
        .filter({ hasText: '1 to approve' })
        .getByRole('button', { name: /^Picky agent · / }),
    );
    await expect(approval().last()).toHaveAttribute('data-status', 'pending');
    await ctx.pause(1200);
    await ctx.click(approval().last().getByRole('button', { name: 'Allow once' }));
    await expect(approval().last()).toHaveAttribute('data-status', 'selected');
    await ctx.pause(1500);
    await ctx.shot('13-answered-after-reload');

    await ctx.caption('8 · Ending a session asks first; its transcript stays to be read');
    await openBar('hub', /AI & CLI Hub/);
    await ctx.click(
      page
        .getByTestId('agent-list')
        .getByRole('button', { name: /^End agent session / })
        .first(),
    );
    await ctx.pause(1200);
    await ctx.shot('14-confirm-end');
    await ctx.click(page.getByRole('button', { name: 'End it' }));
    await expect(page.getByTestId('agent-list')).toContainText('Ended');
    await ctx.pause(1800);
  },
};

export default scenario;
