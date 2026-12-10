import { type Page } from '@playwright/test';
import { AgentProcess, ownerApi } from './agent.ts';
import { E2E_OWNER_TOKEN } from './constants.ts';
import { expect, test } from './fixtures.ts';

// Devices live in the one shared daemon, so these run in order and clean up after themselves.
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

/** Pairs and starts a real agent without the UI, so these tests are about the quick bar only. */
async function onlineNode(name: string): Promise<AgentProcess> {
  const agent = new AgentProcess(name);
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
        return list.body.some((d) => d.name === name && d.online);
      },
      { timeout: 25_000 },
    )
    .toBe(true);
  return agent;
}

async function openQuickBar(page: Page): Promise<void> {
  await page.goto(`/quick?token=${E2E_OWNER_TOKEN}`);
  await expect(page.getByTestId('quick-input')).toBeFocused();
}

test.describe('quick command bar', () => {
  test('offers nothing until the owner is signed in', async ({ page }) => {
    await page.goto('/quick');
    await expect(page.getByTestId('quick-locked')).toContainText('Not signed in');
    await expect(page.getByTestId('quick-input')).toHaveCount(0);
  });

  test('lists only the views that exist and opens one with the keyboard', async ({ page }) => {
    await openQuickBar(page);
    const items = page.getByTestId('quick-item');
    // Only the built views are offered; the bar must not offer views that are "not implemented yet".
    await expect(items).toHaveCount(7);
    await expect(items.nth(0)).toContainText('Open AI & CLI Hub');
    await expect(items.nth(1)).toContainText('Open Mesh');
    await expect(items.nth(2)).toContainText('Open AI chat');
    await expect(items.nth(3)).toContainText('Open Coding agent');
    await expect(items.nth(4)).toContainText('Open Git changes');
    await expect(items.nth(5)).toContainText('Open Terminal');
    await expect(items.nth(6)).toContainText('Open Settings');
    await expect(page.getByRole('option', { name: /Open Workflows/ })).toHaveCount(0);

    await page.getByTestId('quick-input').fill('xyz');
    await expect(page.getByTestId('quick-notice')).toContainText('Nothing matches “xyz”');
    await page.getByTestId('quick-input').fill('mes');
    await expect(items.first()).toContainText('Open Mesh');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Mesh' })).toBeVisible();
  });

  test('Escape clears what was typed', async ({ page }) => {
    await openQuickBar(page);
    await page.getByTestId('quick-input').fill('something');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('quick-input')).toHaveValue('');
  });

  test('says why a command cannot run when no node is online', async ({ page }) => {
    await openQuickBar(page);
    await page.getByTestId('quick-input').fill('> node --version');
    await expect(page.getByTestId('quick-notice')).toContainText('No node is online');
    await expect(page.getByTestId('quick-item')).toHaveCount(0);
    await page.getByTestId('quick-input').press('Enter'); // nothing to run, so nothing happens
    await expect(page.getByTestId('quick-outcome')).toHaveCount(0);
  });

  test('runs a command on an online node and links to its output in Mesh', async ({ page }) => {
    await onlineNode('quick-node');
    await openQuickBar(page);

    const input = page.getByTestId('quick-input');
    await input.fill(`> node -e "console.log('quick-' + 6 * 7)"`);
    await expect(page.getByTestId('quick-item')).toHaveCount(1);
    await expect(page.getByTestId('quick-item')).toContainText('Run on quick-node');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('quick-outcome')).toContainText('Sent to quick-node');
    await expect(input).toHaveValue('');

    await page.getByRole('button', { name: 'Show in Mesh' }).click();
    await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/t\/[0-9a-f-]{36}$/);
    // 6 * 7 is computed by the node, so this text can only come from a command that really ran.
    await expect(page.getByLabel('Job output')).toContainText('quick-42', { timeout: 20_000 });
    await expect(page.getByTestId('job-log').getByText('succeeded')).toBeVisible();
  });

  test('a malformed command is reported and nothing is sent', async ({ page }) => {
    await onlineNode('quote-node');
    await openQuickBar(page);
    await page.getByTestId('quick-input').fill('> node -e "oops');
    await expect(page.getByTestId('quick-notice')).toContainText('Unclosed double quote');
    await expect(page.getByTestId('quick-item')).toHaveCount(0);
    // Job history outlives a revoked node, so look only at this test's node.
    const devices = await ownerApi<{ id: string; name: string }[]>('/api/v1/mesh/devices');
    const node = devices.body.find((d) => d.name === 'quote-node');
    expect(node).toBeDefined();
    const jobs = await ownerApi<unknown[]>(`/api/v1/mesh/jobs?nodeId=${node?.id ?? ''}`);
    expect(jobs.body).toEqual([]);
  });

  test('has no axe violations', async ({ page }) => {
    const { default: AxeBuilder } = await import('@axe-core/playwright');
    await openQuickBar(page);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      results.violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
      ),
    ).toEqual([]);
  });
});

test.describe('desktop settings in a plain browser', () => {
  test('the Desktop app panel is absent, not shown disabled', async ({ page }) => {
    await page.goto(`/?token=${E2E_OWNER_TOKEN}`);
    await expect(page.getByTestId('daemon-status')).toContainText('Daemon online');
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings')).toBeVisible();
    await expect(page.getByTestId('desktop-panel')).toHaveCount(0);
    await expect(page.getByText('Start the agent whenever Tessera starts')).toHaveCount(0);
  });
});
