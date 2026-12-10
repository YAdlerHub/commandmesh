import { type Page } from '@playwright/test';
import { AgentProcess, ownerApi, tempDir } from './agent.ts';
import { E2E_OWNER_TOKEN } from './constants.ts';
import { expect, test } from './fixtures.ts';
import { saved } from './workspace.ts';

// One daemon is shared by the whole run and devices are global state, so these run in order.
test.describe.configure({ mode: 'serial' });

const agents: AgentProcess[] = [];

// Playwright requires the first parameter to be a destructuring pattern, even when empty.
// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    for (const agent of agents) {
      await testInfo.attach(`agent-${agent.name}.log`, {
        body: agent.output.join('') || '(no output)',
        contentType: 'text/plain',
      });
    }
  }
  for (const agent of agents.splice(0)) await agent.stop();
  const { body } = await ownerApi<{ id: string }[]>('/api/v1/mesh/devices');
  for (const d of body) await ownerApi(`/api/v1/mesh/devices/${d.id}`, { method: 'DELETE' });
});

async function signIn(page: Page, path = '/mesh'): Promise<void> {
  await page.goto(`${path}?token=${E2E_OWNER_TOKEN}`);
}

/** Opens the pair dialog and returns the code the UI shows. */
async function openPairDialog(page: Page): Promise<string> {
  await page.getByTestId('pair-open').click();
  const code = page.getByTestId('pairing-code');
  await expect(code).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  return (await code.innerText()).trim();
}

/** Pairs and starts a real agent through the UI, returning once the device shows as online. */
async function addOnlineNode(page: Page, name: string): Promise<AgentProcess> {
  const agent = new AgentProcess(name);
  agents.push(agent);
  const code = await openPairDialog(page);
  await agent.pair(code);
  await expect(page.getByTestId('pair-success')).toContainText(`Paired: ${name}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  agent.run();
  await expect(page.getByTestId('device-detail')).toContainText('Online', { timeout: 20_000 });
  return agent;
}

test.describe('mesh view', () => {
  test('is locked until the owner signs in, and says so when a token is wrong', async ({
    page,
  }) => {
    await page.goto('/mesh');
    await expect(page.getByTestId('locked')).toBeVisible();
    await expect(page.getByTestId('pair-open')).toHaveCount(0); // no controls behind the lock

    await page.getByLabel('Owner token').fill('definitely-wrong');
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByTestId('token-rejected')).toBeVisible();
    await expect(page).toHaveURL(/\/mesh$/); // the bad token is not left in the address bar

    await page.getByLabel('Owner token').fill(E2E_OWNER_TOKEN);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByTestId('mesh-empty')).toBeVisible();
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}$/);
  });

  test('shows an honest empty state, never a fabricated fleet', async ({ page }) => {
    await signIn(page);
    await expect(page.getByTestId('mesh-empty')).toContainText('No devices paired yet');
    await expect(page.getByTestId('device-count')).toHaveCount(0);
    await expect(page.getByText('Android companion app is not built yet')).toBeVisible();
  });

  test('pairs a real agent through the dialog, then shows its real hardware and tools', async ({
    page,
  }) => {
    await signIn(page);
    const agent = new AgentProcess('e2e-desktop');
    agents.push(agent);
    const code = await openPairDialog(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('img', { name: /QR code for pairing code/ })).toBeVisible();
    await expect(page.getByTestId('pairing-countdown')).toContainText(/expires in [0-4]:\d\d/);
    await expect(dialog).toContainText(`--code ${code}`);

    await agent.pair(code);
    await expect(page.getByTestId('pair-success')).toContainText('Paired: e2e-desktop');
    await dialog.getByRole('button', { name: 'Close' }).click();

    // Paired but not running yet: offline, honestly.
    await expect(page.getByTestId('device-detail')).toContainText('Offline');
    await expect(page.getByTestId('telemetry-offline')).toBeVisible();

    agent.run();
    await expect(page.getByTestId('device-detail')).toContainText('Online', { timeout: 20_000 });
    await expect(page.getByTestId('device-count')).toHaveText('1 of 1 online');

    const hardware = page.getByRole('region', { name: 'Hardware' });
    await expect(hardware).toContainText(process.platform);
    await expect(hardware).toContainText(/\d+ threads/);
    await expect(hardware).toContainText(agent.root);
    // The UI must show exactly what this machine's agent reported: each GPU by name, or an honest
    // "None detected". CI runners differ (some expose a virtual display adapter), so read the truth
    // from the daemon instead of assuming this host has no GPU.
    const { body: listed } =
      await ownerApi<{ info?: { hardware: { gpus: { name: string }[] } } }[]>(
        '/api/v1/mesh/devices',
      );
    const gpus = listed[0]?.info?.hardware.gpus ?? [];
    if (gpus.length === 0) {
      await expect(hardware.getByText('None detected')).toBeVisible();
    } else {
      for (const gpu of gpus) await expect(hardware).toContainText(gpu.name);
      await expect(hardware.getByText('None detected')).toHaveCount(0);
    }

    const live = page.getByTestId('telemetry-live');
    await expect(live).toBeVisible({ timeout: 15_000 });
    await expect(live.getByRole('meter', { name: 'CPU' })).toHaveAttribute('aria-valuenow', /\d+/);
    await expect(live.getByRole('meter', { name: 'Memory' })).toHaveAttribute(
      'aria-valuetext',
      / GiB| MiB/,
    );

    const nodeRow = page.getByTestId('tool-node');
    await expect(nodeRow).toContainText('Installed');
    await expect(nodeRow).toContainText(process.versions.node);
  });

  test('a code works once: reusing it is rejected with a clear message', async ({ page }) => {
    await signIn(page);
    const code = await openPairDialog(page);
    const first = new AgentProcess('first');
    const second = new AgentProcess('second');
    agents.push(first, second);
    await first.pair(code);
    await expect(second.pair(code)).rejects.toThrow(/Pairing failed/);
  });

  test('runs a command on the node and streams its output', async ({ page }) => {
    await signIn(page);
    await addOnlineNode(page, 'runner');
    await page.getByLabel('Command', { exact: true }).fill('node');
    await page
      .getByLabel('Arguments')
      .fill(`-e "console.log('sum=' + (20 + 22)); console.error('warn-' + 'ing')"`);
    await page.getByTestId('run-submit').click();

    // The values are computed by the node, so they can only appear if the command really ran.
    const log = page.getByTestId('job-log');
    const output = page.getByLabel('Job output');
    await expect(output).toContainText('sum=42', { timeout: 15_000 });
    await expect(output).toContainText('warn-ing');
    await expect(log.getByText('succeeded')).toBeVisible();
    await expect(log).toContainText('exit 0');
    await expect(page.getByTestId('job-list')).toContainText('node -e');
  });

  test('cancels a long-running job from the UI', async ({ page }) => {
    await signIn(page);
    await addOnlineNode(page, 'canceller');
    await page.getByLabel('Command', { exact: true }).fill('node');
    await page
      .getByLabel('Arguments')
      .fill(`-e "console.log('tick-' + 6 * 7); setInterval(() => {}, 1000)"`);
    await page.getByTestId('run-submit').click();

    const log = page.getByTestId('job-log');
    await expect(page.getByLabel('Job output')).toContainText('tick-42', { timeout: 15_000 });
    await expect(log.getByText('running')).toBeVisible();
    await page.getByTestId('job-cancel').click();
    await expect(log.getByText('cancelled')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('job-cancel')).toHaveCount(0);
  });

  test('refuses a directory outside the allowed roots and explains why', async ({
    page,
    budget,
  }) => {
    budget.allow(/http 400: POST .*\/api\/v1\/mesh\/jobs/); // the refusal itself is the expected behaviour
    budget.allow(/Failed to load resource: the server responded with a status of 400/);
    await signIn(page);
    await addOnlineNode(page, 'sandboxed');
    const outside = tempDir('aeos-outside-');
    await page.getByLabel('Command', { exact: true }).fill('node');
    await page.getByLabel('Arguments').fill('-v');
    await page.getByLabel(/Working directory/).fill(outside);
    await page.getByTestId('run-submit').click();
    await expect(page.getByTestId('run-error')).toContainText(
      "outside this node's allowed directories",
    );
    await expect(page.getByTestId('job-list')).toHaveCount(0); // nothing was dispatched
  });

  test('rejects an unbalanced quote before sending anything', async ({ page }) => {
    await signIn(page);
    await addOnlineNode(page, 'quotes');
    await page.getByLabel('Command', { exact: true }).fill('node');
    await page.getByLabel('Arguments').fill(`-e "oops`);
    await page.getByTestId('run-submit').click();
    await expect(page.getByTestId('run-error')).toContainText('Unclosed double quote');
  });

  test('the environment scanner shows the exact command and runs nothing until confirmed', async ({
    page,
  }) => {
    await signIn(page);
    await addOnlineNode(page, 'scanner');
    const table = page.getByTestId('tools-table');
    // Pick any tool this machine lacks that the node knows how to install.
    const install = table.getByRole('button', { name: /^Install / }).first();
    await expect(install).toBeVisible();
    await install.click();
    const confirm = page.locator('[data-testid^="confirm-"]');
    await expect(confirm).toContainText('This will run on scanner');
    await expect(confirm.locator('code').first()).toHaveText(/\S+/);
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByTestId('job-list')).toHaveCount(0); // cancelling dispatched nothing
  });

  test('revoking a node disconnects it for good and removes it from the list', async ({ page }) => {
    await signIn(page);
    const agent = await addOnlineNode(page, 'doomed');
    await page.getByTestId('revoke').click();
    await expect(page.getByTestId('device-detail')).toContainText(
      'Disconnect doomed and forget it?',
    );
    await page.getByTestId('revoke-confirm').click();

    await expect(page.getByTestId('mesh-empty')).toBeVisible();
    await expect.poll(() => agent.running, { timeout: 10_000 }).toBe(false);
    expect(agent.exitCode).toBe(2);
    expect(agent.output.join('')).toMatch(/revoked|rejected/i);
  });

  test('a node that goes offline is shown as offline without stale live data', async ({ page }) => {
    await signIn(page);
    const agent = await addOnlineNode(page, 'flaky');
    await expect(page.getByTestId('telemetry-live')).toBeVisible({ timeout: 15_000 });
    await agent.stop();
    await expect(page.getByTestId('device-detail')).toContainText('Offline', { timeout: 20_000 });
    await expect(page.getByTestId('telemetry-offline')).toContainText('Last seen');
    await expect(page.getByTestId('telemetry-live')).toHaveCount(0);
    await expect(page.getByTestId('rescan')).toBeDisabled();
  });

  test('two nodes are listed and selectable, each with its own data', async ({ page }) => {
    await signIn(page);
    await addOnlineNode(page, 'alpha');
    await addOnlineNode(page, 'beta');
    await expect(page.getByTestId('device-count')).toHaveText('2 of 2 online');
    await page.getByTestId('device-alpha').click();
    await expect(page.getByTestId('device-detail')).toContainText('alpha');
    await page.getByTestId('device-beta').click();
    await expect(page.getByRole('heading', { level: 2, name: /beta/ })).toBeVisible();
    // The selection belongs to the tab and is saved by the daemon, so it survives a reload.
    await saved(page);
    await page.reload();
    await expect(page.getByRole('heading', { level: 2, name: /beta/ })).toBeVisible();
  });

  test('mesh view has no axe violations with a node connected', async ({ page }) => {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    await signIn(page);
    await addOnlineNode(page, 'a11y-node');
    await expect(page.getByTestId('telemetry-live')).toBeVisible({ timeout: 15_000 });
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const summary = results.violations.map(
      (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    );
    expect(summary, `axe violations:\n${summary.join('\n')}`).toEqual([]);
  });

  test('pair dialog has no axe violations', async ({ page }) => {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    await signIn(page);
    await openPairDialog(page);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const summary = results.violations.map(
      (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    );
    expect(summary, `axe violations:\n${summary.join('\n')}`).toEqual([]);
  });
});
