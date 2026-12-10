import type { Page } from '@playwright/test';
import { AGENT_API, type AgentDefinition, type AgentSession } from '@aetheros/shared';
import { fileURLToPath } from 'node:url';
import { ownerApi, tempDir } from './agent.ts';
import { expect, test } from './fixtures.ts';
import { resetWorkspace, saved, signIn } from './workspace.ts';

// One daemon is shared by every spec, so these run one at a time from a clean slate.
test.describe.configure({ mode: 'serial' });

const FAKE_AGENT = fileURLToPath(
  new URL('../core/src/agent/testing/fake-agent.ts', import.meta.url),
);

/** Ends and removes every agent session, and every agent added by a test. */
async function resetAgents(): Promise<void> {
  const sessions = await ownerApi<AgentSession[]>(AGENT_API.sessions);
  for (const s of sessions.body)
    await ownerApi(`${AGENT_API.sessions}/${s.id}`, { method: 'DELETE' });
  const agents = await ownerApi<AgentDefinition[]>(AGENT_API.agents);
  for (const a of agents.body) {
    if (!a.builtin) await ownerApi(`${AGENT_API.agents}/${a.id}`, { method: 'DELETE' });
  }
}

/** Adds the stand-in agent (it speaks the real protocol, it only pretends to work). */
async function addFakeAgent(label = 'Fake agent', ...extra: string[]): Promise<AgentDefinition> {
  const { status, body } = await ownerApi<AgentDefinition>(AGENT_API.agents, {
    method: 'POST',
    body: {
      label,
      command: process.execPath,
      args: ['--disable-warning=ExperimentalWarning', FAKE_AGENT, ...extra],
    },
  });
  expect(status).toBe(201);
  return body;
}

test.beforeEach(async () => {
  await resetWorkspace();
  await resetAgents();
});
test.afterAll(resetAgents);

/** Opens a new agent tab the way a person does: command bar, type, Enter. */
async function openAgentTab(page: Page): Promise<void> {
  await expect(page.getByTestId('frame')).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type('coding agent');
  await expect(page.getByTestId('palette-item').first()).toContainText(/Coding agent/);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('command-palette')).toHaveCount(0);
  await expect(page.getByTestId('agent-start')).toBeVisible();
}

/** Starts a session with the named agent in `folder`, and waits until it is ready. */
async function startAgent(page: Page, label: string, folder: string): Promise<void> {
  await openAgentTab(page);
  const form = page.getByTestId('agent-start');
  await form.getByRole('radio', { name: new RegExp(label) }).check();
  await form.getByLabel('Work in folder').fill(folder);
  await form.getByRole('button', { name: 'Start agent' }).click();
  await expect(page.getByTestId('agent-session')).toBeVisible();
  await expect(page.getByTestId('agent-status')).toHaveText('Ready');
}

const composer = (page: Page) => page.getByLabel('Message to the agent');

/** Types a message the way a person does and sends it with Enter. */
async function say(page: Page, text: string): Promise<void> {
  await composer(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

const approval = (page: Page) => page.getByTestId('approval');

test.describe('a coding agent tab', () => {
  test('starts an agent in a folder, and shows its reply as it arrives', async ({ page }) => {
    await addFakeAgent();
    const folder = tempDir('aeos-agent-');
    await signIn(page);
    await startAgent(page, 'Fake agent', folder);
    await expect(page.getByTestId('agent-cwd')).toContainText(folder);
    await expect(page.getByTestId('agent-cwd')).toContainText('Fake agent 1.0.0');

    await say(page, 'hello agent');
    await expect(page.getByTestId('agent-prompt')).toContainText('hello agent');
    await expect(page.getByTestId('agent-said')).toContainText('You said: hello agent');
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
    await expect(page.getByTestId('stop-reason')).toHaveText('Last turn ended: end turn');
    // The daemon agrees there is one live session in that folder.
    const { body } = await ownerApi<AgentSession[]>(AGENT_API.sessions);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ status: 'ready', cwd: folder });
  });

  test('an edit waits for the person; allowing it shows exactly what changed', async ({ page }) => {
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));

    await say(page, '/edit notes.txt');
    const card = approval(page);
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-status', 'pending');
    await expect(card).toContainText('Edit notes.txt');
    await expect(card).toContainText('Needs your answer');
    await expect(page.getByTestId('agent-status')).toHaveText('Waiting for your approval');
    await expect(page.getByTestId('agent-announce')).toHaveText('Waiting for your approval');

    // It really waits: nothing happens until the person answers.
    await page.waitForTimeout(600);
    await expect(card).toHaveAttribute('data-status', 'pending');
    await expect(page.getByTestId('tool-call')).toHaveAttribute('data-status', 'pending');
    await expect(page.getByTestId('diff')).toHaveCount(0);

    await card.getByRole('button', { name: 'Allow once' }).click();
    await expect(card).toHaveAttribute('data-status', 'selected');
    await expect(page.getByTestId('approval-result')).toHaveText('You chose: Allow once');
    const diff = page.getByTestId('diff');
    await expect(diff).toBeVisible();
    await expect(diff).toContainText('notes.txt');
    await expect(diff.locator('[data-line="del"]')).toContainText('hello');
    await expect(diff.locator('[data-line="add"]')).toContainText('hello, world');
    await expect(page.getByTestId('tool-call')).toHaveAttribute('data-status', 'completed');
    await expect(page.getByTestId('agent-said')).toContainText('Edited notes.txt.');
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
  });

  test('rejecting tells the agent no, and the agent leaves the file alone', async ({ page }) => {
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));

    await say(page, '/run rm -rf build');
    await expect(approval(page)).toContainText('Run rm -rf build');
    await expect(approval(page)).toContainText('"command":"rm -rf build"');
    await approval(page).getByRole('button', { name: 'Reject' }).click();
    await expect(page.getByTestId('approval-result')).toHaveText('You chose: Reject');
    await expect(page.getByTestId('tool-call')).toHaveAttribute('data-status', 'failed');
    await expect(page.getByTestId('agent-said')).toContainText('Okay, I left it alone.');
    await expect(page.getByTestId('diff')).toHaveCount(0);
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
  });

  test('Stop cancels a waiting approval: nothing is approved on the person’s behalf', async ({
    page,
  }) => {
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));

    await say(page, '/edit secrets.txt');
    await expect(approval(page)).toHaveAttribute('data-status', 'pending');
    await page.getByTestId('stop-agent').click();
    await expect(approval(page)).toHaveAttribute('data-status', 'cancelled');
    await expect(page.getByTestId('approval-result')).toHaveText(
      'Cancelled before you answered. Nothing was approved.',
    );
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
    await expect(page.getByTestId('stop-reason')).toHaveText('Last turn ended: cancelled');
    await expect(page.getByTestId('diff')).toHaveCount(0);
    await expect(approval(page).getByRole('button')).toHaveCount(0);
    // The tool call the approval was for is not left saying it is waiting.
    await expect(page.getByTestId('tool-call')).toContainText('Not finished');
  });

  test('Enter in the message box can never answer an approval', async ({ page }) => {
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));

    await say(page, '/edit a.txt');
    await expect(approval(page)).toHaveAttribute('data-status', 'pending');
    // The person keeps typing and pressing Enter. The focus was in the message box when the approval
    // appeared and must still be there: nothing may take it (no click here, on purpose).
    await expect(composer(page)).toBeFocused();
    await page.keyboard.type('yes please');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    await expect(approval(page)).toHaveAttribute('data-status', 'pending');
    await expect(approval(page).getByRole('button', { name: 'Allow once' })).not.toBeFocused();
    await expect(composer(page)).toHaveValue('yes please');
    // And a button answers when it is chosen with the keyboard, like any other control.
    await approval(page).getByRole('button', { name: 'Reject' }).focus();
    await page.keyboard.press('Enter');
    await expect(approval(page)).toHaveAttribute('data-status', 'selected');
  });

  test('picks up where it left off after the live connection drops', async ({ page, budget }) => {
    // The first live connection of the page is cut, the way a network change would cut it. The page
    // must read the session again, reconnect, and show what the agent did in the meantime.
    budget.allow(/requestfailed: GET .*\/api\/v1\/agent\/sessions\/[0-9a-f-]{36}\/events/);
    budget.allow(/Failed to load resource: net::ERR_CONNECTION_RESET/);
    let cuts = 0;
    await page.route(/\/api\/v1\/agent\/sessions\/[0-9a-f-]{36}\/events/, async (route) => {
      if (cuts === 0) {
        cuts += 1;
        await route.abort('connectionreset');
      } else {
        await route.continue();
      }
    });
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));
    expect(cuts).toBe(1);

    await say(page, 'hello after the drop');
    await expect(page.getByTestId('agent-said')).toHaveText('You said: hello after the drop');
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
  });

  test('a reload keeps the session and its waiting approval, which can still be answered', async ({
    page,
  }) => {
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));
    await say(page, '/edit kept.txt');
    await expect(approval(page)).toHaveAttribute('data-status', 'pending');
    await saved(page);

    await page.reload();
    await expect(page.getByTestId('agent-session')).toBeVisible();
    await expect(approval(page)).toHaveAttribute('data-status', 'pending');
    await expect(page.getByTestId('agent-prompt')).toContainText('/edit kept.txt');
    await approval(page).getByRole('button', { name: 'Allow once' }).click();
    await expect(page.getByTestId('diff')).toContainText('kept.txt');
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
  });

  test('shows a plan and the agent’s thoughts', async ({ page }) => {
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));
    await say(page, '/plan');
    const plan = page.getByTestId('agent-plan');
    await expect(plan).toContainText('Plan · 3 of 3 done');
    await expect(plan).toContainText('Read the code');
    await expect(plan).toContainText('Run the tests');
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
    await say(page, '/think');
    await expect(page.getByTestId('agent-thought')).toContainText('Thinking');
    await expect(page.getByTestId('agent-said').last()).toContainText('I thought about it.');
  });

  test('Stop ends a turn that is streaming, and the agent can be asked again', async ({ page }) => {
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));
    await say(page, '/slow');
    await expect(page.getByTestId('agent-said')).toContainText('tick 2');
    await expect(page.getByTestId('agent-status')).toHaveText('Working');
    await page.getByTestId('stop-agent').click();
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
    await expect(page.getByTestId('stop-reason')).toHaveText('Last turn ended: cancelled');
    await say(page, 'back again');
    await expect(page.getByTestId('agent-said').last()).toContainText('You said: back again');
  });

  test('a failure is shown with what the agent said, not hidden', async ({ page }) => {
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));

    await say(page, '/fail');
    await expect(page.getByTestId('agent-notice')).toContainText('failed on purpose');
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');

    await say(page, '/crash');
    await expect(page.getByTestId('agent-status')).toHaveText('Stopped with an error');
    await expect(page.getByTestId('agent-failed')).toContainText('ended (exit code 3)');
    await expect(page.getByTestId('agent-failed')).toContainText('fake agent crashed on purpose');
    await expect(composer(page)).toBeDisabled();
    await expect(page.getByTestId('end-agent')).toHaveCount(0);
  });

  test('an agent that needs a sign-in says so, and goes on once the person signs in', async ({
    page,
  }) => {
    await addFakeAgent('Picky agent', '--needs-sign-in');
    await signIn(page);
    await openAgentTab(page);
    const form = page.getByTestId('agent-start');
    await form.getByRole('radio', { name: /Picky agent/ }).check();
    await form.getByRole('button', { name: 'Start agent' }).click();

    const panel = page.getByTestId('agent-sign-in');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('agent-status')).toHaveText('Sign-in needed');
    await expect(panel).toContainText('Picky agent needs you to sign in');
    await expect(composer(page)).toBeDisabled();
    await panel.getByRole('button', { name: 'Fake sign-in' }).click();
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
    await expect(panel).toHaveCount(0);
    await say(page, 'signed in now');
    await expect(page.getByTestId('agent-said')).toContainText('You said: signed in now');
  });

  test('an agent that is not installed is shown with why, and cannot be chosen', async ({
    page,
  }) => {
    await ownerApi(AGENT_API.agents, {
      method: 'POST',
      body: { label: 'Ghost agent', command: '/nonexistent/ghost-agent', args: [] },
    });
    await signIn(page);
    await openAgentTab(page);
    const form = page.getByTestId('agent-start');
    const ghost = form.getByRole('radio', { name: /Ghost agent/ });
    await expect(ghost).toBeDisabled();
    await expect(form).toContainText('/nonexistent/ghost-agent was not found');
    await expect(form.getByRole('button', { name: 'Start agent' })).toBeDisabled();
    await expect(form).toContainText('No agent is installed yet');
  });

  test('adds an agent of your own from the start form, and removes it again', async ({
    page,
    budget,
  }) => {
    // The refusal of a relative command is the behaviour under test, so the browser's record of it
    // is expected: the 400 and the console line it causes.
    budget.allow(/http 400: POST .*\/api\/v1\/agent\/agents/);
    budget.allow(/Failed to load resource: the server responded with a status of 400/);
    await signIn(page);
    await openAgentTab(page);
    const add = page.getByRole('region', { name: 'Add your own agent' });
    await add.getByLabel('Name').fill('My agent');
    await add.getByLabel('Command').fill(process.execPath);
    await add
      .getByLabel('Arguments, one per line')
      .fill(`--disable-warning=ExperimentalWarning\n${FAKE_AGENT}`);
    await add.getByRole('button', { name: 'Add agent' }).click();

    const form = page.getByTestId('agent-start');
    const mine = form.getByRole('radio', { name: /My agent/ });
    await expect(mine).toBeEnabled();
    await expect(mine).toBeChecked();
    await form.getByRole('button', { name: 'Start agent' }).click();
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');

    // A relative command is refused with words, not saved.
    await openAgentTab(page);
    const second = page.getByRole('region', { name: 'Add your own agent' });
    await second.getByLabel('Name').fill('Bad');
    await second.getByLabel('Command').fill('./relative');
    await second.getByRole('button', { name: 'Add agent' }).click();
    await expect(second.getByRole('alert')).toContainText('full path');

    await page.getByTestId('agent-start').getByRole('button', { name: 'Remove My agent' }).click();
    await expect(page.getByRole('radio', { name: /My agent/ })).toHaveCount(0);
  });
});

test.describe('the Hub', () => {
  test('lists agent sessions, shows which are waiting for you, and opens or ends them', async ({
    page,
  }) => {
    await addFakeAgent('Reviewer');
    await signIn(page);
    await startAgent(page, 'Reviewer', tempDir('aeos-agent-'));
    await say(page, '/edit pending.txt');
    await expect(approval(page)).toHaveAttribute('data-status', 'pending');
    await saved(page);

    await page.goto('/open/hub');
    const list = page.getByTestId('agent-list');
    await expect(list).toBeVisible();
    // The row carries the name the person gave the agent, so two sessions can be told apart, and
    // what the agent calls itself.
    await expect(list).toContainText('Reviewer');
    await expect(list).toContainText('Fake agent 1.0.0');
    await expect(list).toContainText('Waiting for your approval');
    await expect(list.getByText('1 to approve')).toBeVisible();

    // Opening it goes to the tab that already shows it, with the approval still waiting.
    await list.getByRole('button', { name: /^Reviewer · / }).click();
    await expect(page.getByTestId('agent-session')).toBeVisible();
    await expect(approval(page)).toHaveAttribute('data-status', 'pending');

    // Ending it from the Hub asks first, then ends the agent and keeps the transcript to read.
    await page.goto('/open/hub');
    await page.getByRole('button', { name: /^End agent session / }).click();
    await page.getByRole('button', { name: 'End it' }).click();
    await expect(page.getByTestId('agent-list')).toContainText('Ended');
    await expect(page.getByTestId('agent-list').getByText('1 to approve')).toHaveCount(0);
    await page.getByRole('button', { name: /^Remove agent session / }).click();
    await expect(page.getByTestId('agent-list')).toHaveCount(0);
    expect((await ownerApi<AgentSession[]>(AGENT_API.sessions)).body).toEqual([]);
  });

  test('a session that was removed shows a plain message, not a blank tab', async ({
    page,
    budget,
  }) => {
    // Reading a session that no longer exists is what the page does to find out it is gone.
    budget.allow(/http 404: GET .*\/api\/v1\/agent\/sessions\//);
    budget.allow(/Failed to load resource: the server responded with a status of 404/);
    await addFakeAgent();
    await signIn(page);
    await startAgent(page, 'Fake agent', tempDir('aeos-agent-'));
    await saved(page);
    const { body } = await ownerApi<AgentSession[]>(AGENT_API.sessions);
    await ownerApi(`${AGENT_API.sessions}/${body[0]?.id}`, { method: 'DELETE' });
    await expect(page.getByTestId('agent-missing')).toBeVisible();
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

  test('the start form, a session with an approval and a diff, and the Hub list have no violations', async ({
    page,
  }) => {
    await addFakeAgent();
    await signIn(page);
    await openAgentTab(page);
    expect(await axe(page), 'start form').toEqual([]);

    const form = page.getByTestId('agent-start');
    await form.getByLabel('Work in folder').fill(tempDir('aeos-agent-'));
    await form.getByRole('button', { name: 'Start agent' }).click();
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
    await say(page, '/edit a11y.txt');
    await expect(approval(page)).toHaveAttribute('data-status', 'pending');
    expect(await axe(page), 'a waiting approval').toEqual([]);
    await approval(page).getByRole('button', { name: 'Allow once' }).click();
    await expect(page.getByTestId('diff')).toBeVisible();
    await expect(page.getByTestId('agent-status')).toHaveText('Ready');
    expect(await axe(page), 'an answered approval with a diff').toEqual([]);

    await saved(page);
    await page.goto('/open/hub');
    await expect(page.getByTestId('agent-list')).toBeVisible();
    expect(await axe(page), 'hub list').toEqual([]);
  });
});
