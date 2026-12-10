import { expect, type Locator, type Page } from '@playwright/test';
import { startFakeProviders } from '../../../core/src/hub/testing/fake-providers.ts';
import type { Scenario } from '../types.ts';

const replies = (page: Page): Locator => page.getByTestId('message-assistant');

/**
 * The AI & CLI Hub's chat, as a person uses it: add a provider key, start a chat from the command
 * bar, watch a reply stream, stop one, see a fallback happen before output and refuse to happen
 * after it, enter a price and read measured usage. Real mouse and key events against the built
 * daemon and web app.
 *
 * The model providers are a local stand-in that speaks each provider's streaming format. No real
 * provider key exists in this environment, so what is recorded proves the daemon and the screens,
 * not that a live provider still answers in exactly this dialect. The captions say so.
 */
const scenario: Scenario = {
  slug: 'hub',
  title: 'Tessera AI & CLI Hub: provider keys, streaming chat, routing, measured usage',
  // The stand-in "Ollama" is deliberately unreachable in the fallback chapter; the daemon says so with a 502.
  allowedErrors: [/\b502\b/],
  async run(ctx) {
    const { page } = ctx;
    const fake = await startFakeProviders({ wordDelayMs: 35 });
    ctx.onCleanup(() => fake.close());

    const api = async <T>(path: string, method = 'GET', body?: unknown): Promise<T> => {
      const res = await fetch(`${ctx.baseURL}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${ctx.ownerToken}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    };

    /* Setup (not recorded): the second and third providers, so there is something to fall back to. */
    const KEY = 'sk-demo-0123456789abcdef';
    await api('/api/v1/hub/providers/openai', 'PUT', {
      baseUrl: fake.baseUrls.openai,
      apiKey: KEY,
    });
    await api('/api/v1/hub/providers/openrouter', 'PUT', {
      baseUrl: fake.baseUrls.openrouter,
      apiKey: KEY,
    });
    await api('/api/v1/hub/providers/ollama', 'PUT', { baseUrl: 'http://127.0.0.1:9' }); // nothing listens

    const openBar = async (text: string, expected: RegExp): Promise<void> => {
      await ctx.key('Control+k');
      await expect(page.getByTestId('palette-input')).toBeFocused();
      await page.keyboard.type(text, { delay: 90 });
      await expect(page.getByTestId('palette-item').first()).toContainText(expected);
      await ctx.pause(500);
      await ctx.key('Enter');
      await expect(page.getByTestId('command-palette')).toHaveCount(0);
    };
    const say = async (text: string): Promise<void> => {
      const box = page.getByLabel('Message', { exact: true });
      await ctx.type(box, text, 45);
      await ctx.pause(400);
      await ctx.key('Enter');
    };

    await page.goto(`${ctx.baseURL}/?token=${ctx.ownerToken}`);
    await expect(page.getByTestId('frame')).toBeVisible();
    ctx.start();

    /* 1 ─ keys */
    ctx.chapter('keys', 'Provider keys: saved once, never shown again');
    await ctx.caption('1 · Ctrl+K, type “hub”: open the AI & CLI Hub');
    await openBar('hub', /AI & CLI Hub/);
    await expect(page.getByTestId('hub')).toBeVisible();
    await ctx.pause(1200);
    await ctx.shot('01-hub');

    const card = page.getByTestId('provider-anthropic');
    await ctx.caption('1 · Anthropic has no key. The address is editable (here: a local stand-in)');
    await ctx.click(card.getByRole('button', { name: 'Change Anthropic address' }));
    const address = card.getByLabel('Anthropic address');
    await ctx.click(address);
    await ctx.key('Control+a'); // the field starts with the default address; replace it, as a person would
    await page.keyboard.type(fake.baseUrls.anthropic, { delay: 12 });
    await ctx.click(card.getByRole('button', { name: 'Save', exact: true }));
    await expect(page.getByTestId('address-anthropic')).toHaveText(fake.baseUrls.anthropic);

    await ctx.caption('1 · Paste a key: it is masked, then gone. The daemon encrypts it');
    const field = card.locator('input[type="password"]');
    await ctx.type(field, KEY, 40);
    await ctx.pause(700);
    await ctx.shot('02-key-typed');
    await ctx.click(card.getByRole('button', { name: 'Save key' }));
    await expect(card).toContainText('Key saved');
    await expect(field).toHaveValue('');
    expect(await page.content()).not.toContain(KEY);
    await ctx.pause(900);

    await ctx.caption('1 · Check connection calls the provider with that key');
    await ctx.click(card.getByRole('button', { name: 'Check connection, Anthropic' }));
    await expect(page.getByTestId('check-anthropic')).toContainText('Connected: 2 models');
    await ctx.pause(1800);
    await ctx.shot('03-connected');

    /* 2 ─ chat */
    ctx.chapter('chat', 'A streaming conversation with measured usage');
    await ctx.caption('2 · Ctrl+K, “ai chat”: a new conversation in a new tab');
    await openBar('ai chat', /AI chat/);
    const form = page.getByTestId('start-chat');
    await expect(form).toBeVisible();
    await expect(page.getByTestId('route-editor')).toContainText('2 models available');
    await ctx.pause(900);
    await ctx.caption('2 · The model names come from the provider; pick one and start');
    await ctx.type(form.getByLabel('Use model'), 'fake-opus', 60);
    await ctx.pause(500);
    await ctx.shot('04-start');
    await ctx.click(form.getByRole('button', { name: 'Start chat' }));
    await expect(page.getByTestId('conversation')).toBeVisible();

    await ctx.caption('2 · Enter sends. The reply arrives in pieces, code blocks included');
    await say('Show me a code example that adds two numbers');
    await expect(replies(page).first()).toHaveAttribute('data-status', 'streaming');
    await ctx.pause(600);
    await ctx.shot('05-streaming');
    await expect(replies(page).first()).toHaveAttribute('data-status', 'complete', {
      timeout: 20_000,
    });
    await expect(replies(page).first().locator('pre')).toContainText('export function add');
    await ctx.caption(
      '2 · Tokens as the provider counted them; cost stays unknown without a price',
    );
    await expect(page.getByTestId('usage-line')).toContainText('cost unknown');
    await ctx.pause(2400);
    await ctx.shot('06-usage');

    /* 3 ─ stop and reload */
    ctx.chapter('stop', 'Stop, and a reply that survives a reload');
    await ctx.caption('3 · Ask for a slow answer, then press Stop: what was written stays');
    await say('Please count slowly from one up to twelve, one number at a time');
    await expect(replies(page).nth(1)).toContainText('You');
    await ctx.pause(1500);
    await ctx.click(page.getByTestId('stop'));
    await expect(replies(page).nth(1)).toHaveAttribute('data-status', 'cancelled');
    await expect(replies(page).nth(1)).toContainText('Stopped');
    await ctx.pause(1500);
    await ctx.shot('07-stopped');

    await ctx.caption('3 · Start another slow reply and reload the page mid-way');
    await say('Please answer slowly: list four colours');
    await expect(replies(page).nth(2)).toContainText('You');
    await ctx.pause(600);
    await page.reload();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await ctx.caption('3 · The daemon kept writing; the page picked the reply up where it was');
    await expect(replies(page).nth(2)).toHaveAttribute('data-status', 'complete', {
      timeout: 25_000,
    });
    await expect(replies(page)).toHaveCount(3);
    await ctx.pause(1800);
    await ctx.shot('08-reload');

    /* 4 ─ routing */
    ctx.chapter('routing', 'Fallback before any text; never after');
    await ctx.caption('4 · A new chat: Ollama first, OpenAI as a fallback. Ollama is not running');
    await openBar('ai chat', /AI chat/);
    const route = page.getByTestId('start-chat');
    await route.getByLabel('Use provider').selectOption({ label: 'Ollama (local)' });
    await ctx.type(route.getByLabel('Use model'), 'fake-llama:latest', 40);
    await ctx.click(route.getByRole('button', { name: 'Add a fallback' }));
    await route.getByLabel('Fallback 1 provider').selectOption({ label: 'OpenAI' });
    await ctx.type(route.getByLabel('Fallback 1 model'), 'fake-gpt', 50);
    await ctx.pause(900);
    await ctx.shot('09-route');
    await ctx.click(route.getByRole('button', { name: 'Start chat' }));
    await expect(page.getByTestId('conversation')).toBeVisible();
    await say('Are you there?');
    await expect(replies(page).first()).toHaveAttribute('data-status', 'complete', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('fallback-notice')).toContainText('before any text appeared');
    await expect(replies(page).first()).toContainText('OpenAI · fake-gpt');
    await ctx.caption('4 · It moved on to OpenAI, said why, and shows who really answered');
    await ctx.pause(2600);
    await ctx.shot('10-fallback');

    await ctx.caption(
      '4 · Another chat: Anthropic, with OpenAI as fallback. This time the connection drops mid-reply',
    );
    await openBar('ai chat', /AI chat/);
    const second = page.getByTestId('start-chat');
    await second.getByLabel('Use provider').selectOption({ label: 'Anthropic' });
    await ctx.type(second.getByLabel('Use model'), 'fake-opus', 40);
    await ctx.click(second.getByRole('button', { name: 'Add a fallback' }));
    await second.getByLabel('Fallback 1 provider').selectOption({ label: 'OpenAI' });
    await ctx.type(second.getByLabel('Fallback 1 model'), 'fake-gpt', 40);
    await ctx.click(second.getByRole('button', { name: 'Start chat' }));
    await expect(page.getByTestId('conversation')).toBeVisible();
    const before = fake.requests.filter(
      (r) => r.provider === 'openai' && r.method === 'POST',
    ).length;
    await say('Tell me a long story about a lighthouse keeper [break]');
    await expect(replies(page).first()).toHaveAttribute('data-status', 'error', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('reply-error')).toContainText('not moved to another provider');
    await expect(page.getByTestId('fallback-notice')).toHaveCount(0);
    expect(fake.requests.filter((r) => r.provider === 'openai' && r.method === 'POST').length).toBe(
      before,
    );
    await ctx.caption('4 · Text had started, so OpenAI was never asked: a failure, plainly shown');
    await ctx.pause(3000);
    await ctx.shot('11-no-fallback-after-text');

    /* 5 ─ price and usage */
    ctx.chapter('usage', 'Prices you enter, usage the providers measured');
    await ctx.caption('5 · Back in the Hub: tell it what a model costs per million tokens');
    await openBar('hub', /AI & CLI Hub/);
    const prices = page.getByRole('region', { name: 'Prices' });
    await prices.getByLabel('Provider').selectOption({ label: 'Anthropic' });
    await ctx.type(prices.getByLabel('Model'), 'fake-opus', 50);
    await ctx.type(prices.getByLabel('Input $/M'), '10', 80);
    await ctx.type(prices.getByLabel('Output $/M'), '50', 80);
    await ctx.pause(500);
    await ctx.click(prices.getByRole('button', { name: 'Save price' }));
    await expect(page.getByTestId('price-list')).toContainText('fake-opus');
    await ctx.pause(900);
    await ctx.shot('12-price');

    await ctx.caption(
      '5 · A price applies to replies from now on: ask the first conversation again',
    );
    const list = page.getByTestId('conversation-list');
    await ctx.click(
      list.getByRole('button', { name: /Open conversation/ }).filter({ hasText: '6 messages' }),
    );
    await expect(page.getByTestId('conversation')).toBeVisible();
    await say('And what is two plus two?');
    await expect(replies(page).last()).toHaveAttribute('data-status', 'complete', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('usage-line').last()).toContainText('from your price');
    await ctx.caption(
      '5 · Cost now shows, marked as coming from your price, not from the provider',
    );
    await ctx.pause(2600);
    await ctx.shot('13-priced-reply');

    await ctx.caption('5 · Back in the Hub, totals add up only what providers reported');
    await openBar('hub', /AI & CLI Hub/);
    const usage = page.getByTestId('usage-table');
    await expect(usage).toContainText('Anthropic · fake-opus');
    await expect(usage).toContainText('OpenAI · fake-gpt');
    await expect(usage.locator('tr', { hasText: 'Anthropic · fake-opus' })).toContainText('$');
    await ctx.pause(2800);
    await ctx.shot('14-usage');

    await ctx.caption('5 · The conversations list: open any of them again');
    await expect(list.getByRole('button', { name: /Open conversation/ })).toHaveCount(3);
    await ctx.pause(2200);
    await ctx.shot('15-conversations');
  },
};

export default scenario;
