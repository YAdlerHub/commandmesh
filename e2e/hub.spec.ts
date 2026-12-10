import type { Page } from '@playwright/test';
import { HUB_API } from '@aetheros/shared';
import { startFakeProviders, type FakeProviders } from '../core/src/hub/testing/fake-providers.ts';
import { ownerApi } from './agent.ts';
import { expect, test } from './fixtures.ts';
import { resetWorkspace, saved, signIn } from './workspace.ts';

// One daemon is shared by every spec, so these run one at a time from a clean slate.
test.describe.configure({ mode: 'serial' });

const KEY = 'sk-e2e-key-0123456789abcdef';
let fake: FakeProviders;

test.beforeAll(async () => {
  fake = await startFakeProviders({ wordDelayMs: 8 });
});
test.afterAll(async () => fake.close());

/** The daemon is shared: empty the hub, then point providers at the fake server. */
async function resetHub(): Promise<void> {
  const sessions = await ownerApi<{ id: string }[]>(HUB_API.sessions);
  for (const s of sessions.body)
    await ownerApi(`${HUB_API.sessions}/${s.id}`, { method: 'DELETE' });
  const prices = await ownerApi<{ providerId: string; model: string }[]>(HUB_API.prices);
  for (const p of prices.body) {
    await ownerApi(
      `${HUB_API.prices}?provider=${p.providerId}&model=${encodeURIComponent(p.model)}`,
      {
        method: 'DELETE',
      },
    );
  }
  for (const id of ['anthropic', 'openai', 'gemini', 'openrouter']) {
    await ownerApi(`${HUB_API.providers}/${id}/key`, { method: 'DELETE' });
    await ownerApi(`${HUB_API.providers}/${id}`, { method: 'PUT', body: { baseUrl: null } });
  }
  await ownerApi(`${HUB_API.providers}/ollama`, { method: 'PUT', body: { baseUrl: null } });
  for (const k of ['anthropic', 'openai', 'gemini', 'openrouter'] as const) fake.setKey(k, null);
  fake.requests.length = 0;
}

async function connect(...ids: ('anthropic' | 'openai' | 'gemini' | 'openrouter' | 'ollama')[]) {
  for (const id of ids) {
    const r = await ownerApi(`${HUB_API.providers}/${id}`, {
      method: 'PUT',
      body: { baseUrl: fake.baseUrls[id], ...(id === 'ollama' ? {} : { apiKey: KEY }) },
    });
    expect(r.status).toBe(200);
  }
}

test.beforeEach(async () => {
  await resetWorkspace();
  await resetHub();
});

/** Opens a new AI chat the way a person does: command bar, type, Enter. */
async function openChatViaBar(page: Page): Promise<void> {
  await expect(page.getByTestId('frame')).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type('ai chat');
  await expect(page.getByTestId('palette-item').first()).toContainText(/AI chat/i);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('command-palette')).toHaveCount(0);
  await expect(page).toHaveURL(/\/t\/[0-9a-f-]{36}$/);
}

async function startChat(page: Page, provider: string, model: string): Promise<void> {
  const form = page.getByTestId('start-chat');
  await expect(form).toBeVisible();
  await form.getByLabel('Use provider').selectOption({ label: provider });
  await form.getByLabel('Use model').fill(model);
  await form.getByRole('button', { name: 'Start chat' }).click();
  await expect(page.getByTestId('conversation')).toBeVisible();
}

async function say(page: Page, text: string): Promise<void> {
  const box = page.getByLabel('Message', { exact: true });
  await box.fill(text);
  await box.press('Enter');
}

const replies = (page: Page) => page.getByTestId('message-assistant');

test.describe('providers and keys', () => {
  test('a key is saved, never shown again, checked against the provider, and removable', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto('/open/hub');
    const card = page.getByTestId('provider-anthropic');
    await expect(card).toContainText('No key');

    // Point it at the local stand-in, as a person would for a gateway or a self-hosted server.
    await card.getByRole('button', { name: 'Change Anthropic address' }).click();
    await card.getByLabel('Anthropic address').fill(fake.baseUrls.anthropic);
    await card.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByTestId('address-anthropic')).toHaveText(fake.baseUrls.anthropic);

    const field = card.locator('input[type="password"]');
    await expect(field).toHaveAttribute('type', 'password');
    await field.fill(KEY);
    await card.getByRole('button', { name: 'Save key' }).click();
    await expect(card).toContainText('Key saved');
    await expect(field).toHaveValue(''); // the field is empty again: the key cannot be read back

    // Nothing the daemon sends to the page contains the key.
    const body = await page.evaluate(async () => (await fetch('/api/v1/hub/providers')).text());
    expect(body).not.toContain(KEY);
    expect(await page.content()).not.toContain(KEY);

    await card.getByRole('button', { name: 'Check connection, Anthropic' }).click();
    await expect(page.getByTestId('check-anthropic')).toContainText('Connected: 2 models');
    expect(fake.requests.findLast((r) => r.provider === 'anthropic')?.headers['x-api-key']).toBe(
      KEY,
    );

    await saved(page);
    await page.reload();
    await expect(page.getByTestId('provider-anthropic')).toContainText('Key saved');

    await page
      .getByTestId('provider-anthropic')
      .getByRole('button', { name: 'Remove key, Anthropic' })
      .click();
    await expect(page.getByTestId('provider-anthropic')).toContainText('No key');
    await expect(page.getByRole('button', { name: 'Check connection, Anthropic' })).toBeDisabled();
  });

  test('a key the provider refuses is reported plainly and is not echoed', async ({
    page,
    budget,
  }) => {
    // The daemon relays the provider's refusal as a 502, which the page shows as text.
    budget.allow(/\b502\b/);
    await connect('openai');
    fake.setKey('openai', 'some-other-key');
    await signIn(page);
    await page.goto('/open/hub');
    await page.getByRole('button', { name: 'Check connection, OpenAI' }).click();
    const result = page.getByTestId('check-openai');
    await expect(result).toContainText('HTTP 401');
    await expect(result).not.toContainText(KEY);
  });
});

test.describe('a conversation', () => {
  test('starts from the command bar, streams a reply with measured usage, and survives a reload', async ({
    page,
  }) => {
    await connect('anthropic');
    await signIn(page);
    await openChatViaBar(page);
    await startChat(page, 'Anthropic', 'fake-opus');

    await say(page, 'hello from the e2e suite');
    await expect(page.getByTestId('message-user')).toContainText('hello from the e2e suite');
    await expect(replies(page).first()).toContainText('You said: hello from the e2e suite');
    await expect(replies(page).first()).toHaveAttribute('data-status', 'complete');
    await expect(page.getByTestId('usage-line')).toContainText(/in 12 · out \d+/);
    await expect(page.getByTestId('usage-line')).toContainText('cost unknown');
    await expect(page.getByTestId('session-totals')).toContainText('1 of 1 reply measured');

    await saved(page);
    await page.reload();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await expect(replies(page).first()).toContainText('You said: hello from the e2e suite');

    // The second message carries the first exchange as context.
    await say(page, 'and a second');
    await expect(replies(page)).toHaveCount(2);
    await expect(replies(page).nth(1)).toHaveAttribute('data-status', 'complete');
    const body = fake.requests.findLast((r) => r.provider === 'anthropic')?.body as {
      messages: { content: string }[];
    };
    expect(body.messages.map((m) => m.content)).toEqual([
      'hello from the e2e suite',
      'You said: hello from the e2e suite',
      'and a second',
    ]);
  });

  test('an AI chat command opens a new tab every time; the hub lists and reopens conversations', async ({
    page,
  }) => {
    await connect('ollama');
    await signIn(page);
    await openChatViaBar(page);
    await startChat(page, 'Ollama (local)', 'fake-llama:latest');
    await say(page, 'first topic');
    await expect(replies(page).first()).toHaveAttribute('data-status', 'complete');

    await openChatViaBar(page);
    await expect(page.getByTestId('start-chat')).toBeVisible();
    await expect(page.getByTestId('tab-row')).toHaveCount(2);

    await saved(page); // the two chat tabs are on their way to the daemon; a new page load would lose them
    await page.goto('/open/hub');
    const list = page.getByTestId('conversation-list');
    await expect(list).toContainText('New chat · fake-llama:latest');
    await expect(list).toContainText('2 messages');
    await list.getByRole('button', { name: /\d+ messages?/ }).click();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await expect(page.getByTestId('tab-row')).toHaveCount(3); // the hub, and two chats
    await expect(replies(page).first()).toContainText('You said: first topic');
  });

  test('Stop ends a reply, keeps what was written, and the next message works', async ({
    page,
  }) => {
    await connect('gemini');
    await signIn(page);
    await openChatViaBar(page);
    await startChat(page, 'Google Gemini', 'fake-flash');

    await say(page, 'one two three four five six seven [slow]');
    await expect(replies(page).first()).toHaveAttribute('data-status', 'streaming');
    await expect(replies(page).first()).toContainText('You');
    await page.getByTestId('stop').click();
    await expect(replies(page).first()).toHaveAttribute('data-status', 'cancelled');
    await expect(replies(page).first()).toContainText('Stopped');
    await expect(replies(page).first()).not.toContainText('seven');
    await expect.poll(() => fake.openStreams()).toBe(0);

    await say(page, 'after the stop');
    await expect(replies(page).nth(1)).toContainText('You said: after the stop');
  });

  test('a reply that is still being written is the same after a reload', async ({ page }) => {
    await connect('openai');
    await signIn(page);
    await openChatViaBar(page);
    await startChat(page, 'OpenAI', 'fake-gpt');
    await say(page, 'a b c d e f [slow]');
    await expect(replies(page).first()).toContainText('You');
    await saved(page);
    await page.reload();
    await expect(replies(page).first()).toContainText('You said: a b c d e f', { timeout: 20_000 });
    await expect(replies(page).first()).toHaveAttribute('data-status', 'complete');
    await expect(page.getByTestId('message-user')).toHaveCount(1);
    await expect(replies(page)).toHaveCount(1);
  });
});

test.describe('routing', () => {
  test('moves to the fallback only before any text, and says so', async ({ page, budget }) => {
    // The route editor lists models for the unreachable provider; the daemon answers 502.
    budget.allow(/\b502\b/);
    await connect('openai', 'ollama');
    await ownerApi(`${HUB_API.providers}/ollama`, {
      method: 'PUT',
      body: { baseUrl: 'http://127.0.0.1:9' }, // nothing listens here
    });
    await signIn(page);
    await openChatViaBar(page);
    const form = page.getByTestId('start-chat');
    await form.getByLabel('Use provider').selectOption({ label: 'Ollama (local)' });
    await form.getByLabel('Use model').fill('fake-llama:latest');
    await form.getByRole('button', { name: 'Add a fallback' }).click();
    await form.getByLabel('Fallback 1 provider').selectOption({ label: 'OpenAI' });
    await form.getByLabel('Fallback 1 model').fill('fake-gpt');
    await form.getByRole('button', { name: 'Start chat' }).click();

    await say(page, 'route me');
    const reply = replies(page).first();
    await expect(reply).toContainText('You said: route me');
    await expect(reply).toContainText('OpenAI · fake-gpt'); // who actually answered
    await expect(page.getByTestId('fallback-notice')).toContainText(
      'Moved on from Ollama (local) (fake-llama:latest) before any text appeared',
    );
  });

  test('a failure after text has started is shown as a failure; the fallback is never asked', async ({
    page,
  }) => {
    await connect('anthropic', 'openai');
    await signIn(page);
    await openChatViaBar(page);
    const form = page.getByTestId('start-chat');
    await form.getByLabel('Use provider').selectOption({ label: 'Anthropic' });
    await form.getByLabel('Use model').fill('fake-opus');
    await form.getByRole('button', { name: 'Add a fallback' }).click();
    await form.getByLabel('Fallback 1 provider').selectOption({ label: 'OpenAI' });
    await form.getByLabel('Fallback 1 model').fill('fake-gpt');
    await form.getByRole('button', { name: 'Start chat' }).click();

    await say(page, 'one two three four five six seven eight [break]');
    const reply = replies(page).first();
    await expect(reply).toHaveAttribute('data-status', 'error');
    await expect(reply).toContainText('You said:'); // what had arrived is kept
    await expect(page.getByTestId('reply-error')).toContainText(
      'so it was not moved to another provider',
    );
    await expect(page.getByTestId('fallback-notice')).toHaveCount(0);
    // (The route editor listed OpenAI's models; what matters is that no chat request was sent.)
    expect(
      fake.requests.filter((r) => r.provider === 'openai' && r.method === 'POST'),
    ).toHaveLength(0);
  });

  test('the route can be changed in the open conversation', async ({ page }) => {
    await connect('anthropic', 'openai');
    await signIn(page);
    await openChatViaBar(page);
    await startChat(page, 'Anthropic', 'fake-opus');
    await page.getByRole('button', { name: 'Route', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Change route' });
    await dialog.getByLabel('Use provider').selectOption({ label: 'OpenAI' });
    await dialog.getByLabel('Use model').fill('fake-mini');
    await dialog.getByRole('button', { name: 'Save route' }).click();
    await expect(page.getByTestId('route-summary')).toHaveText('OpenAI · fake-mini');
    await say(page, 'on the new route');
    await expect(replies(page).first()).toContainText('OpenAI · fake-mini');
  });
});

test.describe('cost and usage', () => {
  test('cost is unknown until a price is entered, then it is computed and labelled', async ({
    page,
  }) => {
    await connect('anthropic');
    await signIn(page);
    await openChatViaBar(page);
    await startChat(page, 'Anthropic', 'fake-opus');
    await say(page, 'no price yet');
    await expect(page.getByTestId('usage-line').first()).toContainText('cost unknown');

    await page.goto('/open/hub');
    const prices = page.getByRole('region', { name: 'Prices' });
    await prices.getByLabel('Provider').selectOption({ label: 'Anthropic' });
    await prices.getByLabel('Model').fill('fake-opus');
    await prices.getByLabel('Input $/M').fill('10');
    await prices.getByLabel('Output $/M').fill('50');
    await prices.getByRole('button', { name: 'Save price' }).click();
    await expect(page.getByTestId('price-list')).toContainText('fake-opus');

    await page.getByRole('button', { name: /\d+ messages?/ }).click();
    await say(page, 'priced now');
    await expect(replies(page).nth(1)).toHaveAttribute('data-status', 'complete');
    await expect(page.getByTestId('usage-line').nth(1)).toContainText('from your price');
    await expect(page.getByTestId('usage-line').nth(1)).not.toContainText('cost unknown');
    // Only one of the two replies has a price, and the totals say so rather than calling the other free.
    await expect(page.getByTestId('session-totals')).toContainText('(1 priced)');

    await page.goto('/open/hub');
    const usage = page.getByTestId('usage-table');
    await expect(usage).toContainText('Anthropic · fake-opus');
    await expect(usage).toContainText('(1 priced)');
  });

  test('a provider-reported cost is shown as reported by the provider', async ({ page }) => {
    await connect('openrouter');
    await signIn(page);
    await openChatViaBar(page);
    await startChat(page, 'OpenRouter', 'fake/router-a');
    await say(page, 'router cost');
    await expect(page.getByTestId('usage-line')).toContainText('$0.000123 (reported by provider)');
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

  test('the hub, the start form, a conversation and the route dialog have no violations', async ({
    page,
  }) => {
    await connect('anthropic');
    await signIn(page);
    await page.goto('/open/hub');
    await expect(page.getByTestId('hub')).toBeVisible();
    await expect(page.getByTestId('provider-ollama')).toBeVisible();
    expect(await axe(page), 'hub').toEqual([]);

    await openChatViaBar(page);
    await expect(page.getByTestId('start-chat')).toBeVisible();
    await expect(page.getByTestId('route-editor')).toContainText('models available');
    expect(await axe(page), 'start form').toEqual([]);

    await startChat(page, 'Anthropic', 'fake-opus');
    await say(page, 'for the audit [long]');
    await expect(replies(page).first()).toHaveAttribute('data-status', 'complete');
    await expect(replies(page).first().locator('pre')).toBeVisible();
    expect(await axe(page), 'conversation').toEqual([]);

    await page.getByRole('button', { name: 'Route', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Change route' })).toBeVisible();
    expect(await axe(page), 'route dialog').toEqual([]);
    await page.keyboard.press('Escape');

    // The hub again, now with a conversation in its list (its open button's name must contain what
    // it shows).
    await saved(page);
    await page.goto('/open/hub');
    await expect(page.getByTestId('conversation-list')).toContainText('messages');
    expect(await axe(page), 'hub with a conversation').toEqual([]);
  });
});
