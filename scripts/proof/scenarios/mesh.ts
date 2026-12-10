import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { AgentProcess, tempDir } from '../../../e2e/agent.ts';
import type { Scenario } from '../types.ts';

/**
 * Everything here is real: a daemon process, two node-agent processes paired through the UI with
 * single-use codes, a real npm install into an isolated prefix, real commands, a real Git
 * worktree, a real cancel and a real revoke. Only the cursor overlay and captions are cosmetic.
 */
const scenario: Scenario = {
  slug: 'mesh',
  title:
    'Mesh control center: pair real nodes, live telemetry, install a tool, run in a Git worktree, cancel, revoke',
  // The out-of-root job is refused by the daemon with HTTP 400 on purpose; nothing else may fail.
  allowedErrors: [
    /http 400: .*\/api\/v1\/mesh\/jobs/,
    /Failed to load resource: the server responded with a status of 400/,
  ],
  async run(ctx) {
    const { page } = ctx;
    const prefix = tempDir('aeos-npm-prefix-');
    ctx.onCleanup(() => rmSync(prefix, { recursive: true, force: true }));
    const outside = tempDir('aeos-outside-');
    ctx.onCleanup(() => rmSync(outside, { recursive: true, force: true }));

    // Installs triggered from the UI land in a throwaway prefix, never in this machine's global npm.
    const workstation = new AgentProcess('workstation', { NPM_CONFIG_PREFIX: prefix }, ctx.baseURL);
    const buildBox = new AgentProcess('build-box', {}, ctx.baseURL);
    ctx.onCleanup(() => buildBox.stop());
    ctx.onCleanup(() => workstation.stop());

    const repo = join(workstation.root, 'demo-repo');
    mkdirSync(repo);
    const git = (...args: string[]): string =>
      execFileSync('git', ['-c', 'user.email=demo@example.test', '-c', 'user.name=demo', ...args], {
        cwd: repo,
        encoding: 'utf8',
      });
    git('init', '-q');
    writeFileSync(join(repo, 'README.md'), '# demo\n');
    git('add', '.');
    git('commit', '-qm', 'initial');

    const output = page.getByLabel('Job output');
    const log = page.getByTestId('job-log');
    const command = page.getByLabel('Command', { exact: true });
    const args = page.getByLabel('Arguments');
    const cwd = page.getByLabel(/Working directory/);
    const submit = page.getByTestId('run-submit');

    async function openPairDialogAndReadCode(): Promise<string> {
      await ctx.click(page.getByTestId('pair-open'));
      const code = page.getByTestId('pairing-code');
      await expect(code).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      return (await code.innerText()).trim();
    }

    async function runCommand(cmd: string, argLine: string): Promise<void> {
      await ctx.scrollTo(command);
      await command.fill('');
      await ctx.type(command, cmd);
      await args.fill('');
      await ctx.type(args, argLine);
      await ctx.click(submit);
    }

    /* 1 ─ locked */
    await page.goto(`${ctx.baseURL}/mesh`);
    await expect(page.getByTestId('locked')).toBeVisible();
    ctx.start();
    ctx.chapter('access', 'Locked until signed in, honest empty state');
    await ctx.caption('1 · The Mesh view is locked until this browser is signed in to the daemon');
    await ctx.pause(2200);
    await ctx.shot('01-locked');

    await ctx.caption('1 · A wrong token is rejected with a plain message');
    await ctx.type(page.getByLabel('Owner token'), 'not-the-token');
    await ctx.click(page.getByRole('button', { name: 'Unlock' }));
    await expect(page.getByTestId('token-rejected')).toBeVisible();
    await ctx.pause(1500);
    await ctx.caption('1 · The real owner token unlocks it');
    await ctx.type(page.getByLabel('Owner token'), ctx.ownerToken, 12);
    await ctx.click(page.getByRole('button', { name: 'Unlock' }));

    /* 2 ─ empty fleet */
    await expect(page.getByTestId('mesh-empty')).toBeVisible();
    await ctx.caption('2 · Nothing is paired yet, and the view says so: no fake devices, no zeros');
    await ctx.pause(2200);
    await ctx.shot('02-empty-fleet');

    /* 3 ─ pair the first node */
    ctx.chapter('pairing', 'Pair two real nodes with single-use codes');
    await ctx.caption(
      '3 · "Pair device" creates a single-use code and QR that expire in 5 minutes',
    );
    const code = await openPairDialogAndReadCode();
    await expect(page.getByRole('img', { name: /QR code for pairing code/ })).toBeVisible();
    await ctx.pause(2500);
    await ctx.shot('03-pair-dialog');

    await ctx.caption('4 · On the machine to add, the real node agent redeems that code');
    await workstation.pair(code, [workstation.root]);
    await expect(page.getByTestId('pair-success')).toContainText('Paired: workstation');
    await ctx.pause(1800);
    await ctx.shot('04-paired');
    await ctx.click(page.getByRole('dialog').getByRole('button', { name: 'Close' }));

    await expect(page.getByTestId('telemetry-offline')).toBeVisible();
    await ctx.caption('5 · Paired but not running yet: offline, with no stale numbers');
    await ctx.pause(2000);

    workstation.run();
    await expect(page.getByTestId('device-detail')).toContainText('Online', { timeout: 20_000 });
    await expect(page.getByTestId('telemetry-live')).toBeVisible({ timeout: 15_000 });
    await ctx.caption(
      '5 · The agent connects out to the daemon: real hardware and live CPU/memory',
    );
    await ctx.pause(3500);
    await ctx.shot('05-node-online');

    /* 4 ─ second node */
    await ctx.caption('6 · A second machine pairs the same way');
    const code2 = await openPairDialogAndReadCode();
    await buildBox.pair(code2, [buildBox.root]);
    await expect(page.getByTestId('pair-success')).toContainText('Paired: build-box');
    await ctx.click(page.getByRole('dialog').getByRole('button', { name: 'Close' }));
    buildBox.run();
    await expect(page.getByTestId('device-count')).toHaveText('2 of 2 online', { timeout: 20_000 });
    await ctx.pause(1200);
    await ctx.shot('06-two-nodes');
    await ctx.click(page.getByTestId('device-workstation'));
    await expect(page.getByRole('heading', { level: 2, name: /workstation/ })).toBeVisible();

    /* 5 ─ environment scanner + bootstrap */
    ctx.chapter('scanner', 'Environment scanner and a confirmed, real install');
    const table = page.getByTestId('tools-table');
    await ctx.scrollTo(table);
    await ctx.caption('7 · Environment scanner: what this node really has installed');
    await expect(page.getByTestId('tool-node')).toContainText('Installed');
    await expect(page.getByTestId('tool-codex')).toContainText('Missing');
    await ctx.pause(2500);
    await ctx.shot('07-scanner');

    await ctx.caption('8 · Install shows the exact command first. Nothing runs until you confirm');
    await ctx.click(page.getByTestId('tool-codex').getByRole('button', { name: /^Install/ }));
    const confirm = page.getByTestId('confirm-codex');
    await expect(confirm).toContainText('npm install -g @openai/codex@latest');
    await ctx.scrollTo(confirm);
    await ctx.pause(2500);
    await ctx.shot('08-install-confirm');

    await ctx.caption(
      '9 · Confirmed: the node runs the install for real (into a temp prefix here)',
    );
    await ctx.click(confirm.getByRole('button', { name: 'Run install' }));
    await expect(page.getByTestId('tool-codex')).toContainText('Installing');
    await expect(page.getByTestId('tool-codex')).toContainText('Installed', { timeout: 120_000 });
    await expect(page.getByTestId('tool-codex')).toContainText(/\d+\.\d+\.\d+/);
    await ctx.pause(1500);
    await ctx.shot('09-installed');
    await ctx.scrollTo(log);
    await expect(output).toContainText('Install finished');
    await ctx.caption(
      '9 · It rescanned and found the new tool; the install output was streamed live',
    );
    await ctx.pause(2500);
    await ctx.shot('10-install-log');

    /* 6 ─ run a command */
    ctx.chapter('jobs', 'Run, isolate in a Git worktree, cancel, refuse');
    await ctx.caption('10 · Run any command on the node and watch the output stream in');
    await runCommand(
      'node',
      `-e "console.log('sum=' + (20 + 22)); console.error('note: ' + 'stderr is shown too')"`,
    );
    await expect(output).toContainText('sum=42', { timeout: 15_000 });
    await expect(log.getByText('succeeded')).toBeVisible();
    await ctx.scrollTo(log);
    await ctx.pause(2200);
    await ctx.shot('11-job-output');

    /* 7 ─ isolated worktree */
    await ctx.caption('11 · Isolation: run inside a throwaway Git worktree, never your checkout');
    await ctx.scrollTo(cwd);
    await cwd.fill(repo);
    await ctx.click(page.getByLabel('Isolate in a throwaway Git worktree'));
    await runCommand(
      'node',
      `-e "console.log('cwd=' + process.cwd()); require('fs').writeFileSync('agent-was-here.txt', 'hi')"`,
    );
    await expect(output).toContainText('.aetheros-worktrees', { timeout: 30_000 });
    await expect(output).toContainText('Worktree kept');
    await expect(output).toContainText('agent-was-here.txt');
    expect(git('status', '--porcelain').trim()).toBe(''); // your checkout is untouched
    expect(existsSync(join(repo, 'agent-was-here.txt'))).toBe(false);
    await ctx.scrollTo(log);
    await ctx.pause(2800);
    await ctx.shot('12-worktree');

    /* 8 ─ cancel */
    await ctx.caption('12 · Cancel kills the whole process tree');
    await ctx.scrollTo(cwd);
    await ctx.click(page.getByLabel('Isolate in a throwaway Git worktree')); // off again
    await cwd.fill(workstation.root);
    await runCommand('node', `-e "console.log('tick-' + 6 * 7); setInterval(() => {}, 1000)"`);
    await expect(output).toContainText('tick-42', { timeout: 15_000 });
    await ctx.scrollTo(log);
    await expect(log.getByText('running')).toBeVisible();
    await ctx.pause(1400);
    await ctx.click(page.getByTestId('job-cancel'));
    await expect(log.getByText('cancelled', { exact: true })).toBeVisible({ timeout: 15_000 });
    await ctx.pause(1500);
    await ctx.shot('13-cancelled');

    /* 9 ─ sandbox refusal */
    await ctx.caption(
      '13 · Outside the allowed directories, the job is refused before anything runs',
    );
    await ctx.scrollTo(cwd);
    await cwd.fill(outside);
    await runCommand('node', '-v');
    await expect(page.getByTestId('run-error')).toContainText(
      "outside this node's allowed directories",
    );
    await ctx.pause(2500);
    await ctx.shot('14-refused');

    /* 10 ─ offline, reconnect, revoke */
    ctx.chapter('lifecycle', 'Offline, automatic reconnect, revoke');
    await ctx.click(page.getByTestId('device-build-box'));
    await expect(page.getByRole('heading', { level: 2, name: /build-box/ })).toBeVisible();
    await ctx.caption('14 · Stop the second node: it shows as offline, with no stale live data');
    await ctx.pause(1000);
    await buildBox.terminate();
    await expect(page.getByTestId('telemetry-offline')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('telemetry-live')).toHaveCount(0);
    await ctx.scrollTo(page.getByTestId('telemetry-offline'));
    await ctx.pause(2200);
    await ctx.shot('15-offline');

    await ctx.caption('15 · Start it again: it reconnects by itself');
    buildBox.run();
    await expect(page.getByTestId('telemetry-live')).toBeVisible({ timeout: 25_000 });
    await ctx.pause(1500);

    await ctx.caption(
      '16 · Revoke cuts the live connection at once; the agent stops and must re-pair',
    );
    await ctx.click(page.getByTestId('revoke'));
    await expect(page.getByTestId('device-detail')).toContainText(
      'Disconnect build-box and forget it?',
    );
    await ctx.pause(1500);
    await ctx.shot('16-revoke-confirm');
    await ctx.click(page.getByTestId('revoke-confirm'));
    await expect(page.getByTestId('device-count')).toHaveText('1 of 1 online');
    await expect.poll(() => buildBox.running, { timeout: 15_000 }).toBe(false);
    expect(buildBox.exitCode).toBe(2);
    expect(buildBox.output.join('')).toMatch(/revoked/i);
    await ctx.pause(2500);
    await ctx.shot('17-revoked');
  },
};

export default scenario;
