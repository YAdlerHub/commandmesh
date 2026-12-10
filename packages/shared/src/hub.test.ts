import { describe, expect, it } from 'vitest';
import {
  CreateSessionSchema,
  HubEventSchema,
  PROVIDER_LABELS,
  ProviderIdSchema,
  ProviderUpdateSchema,
  ProviderViewSchema,
  SendMessageSchema,
  costFromPrice,
  mayFallBack,
  type Price,
  type Usage,
} from './hub.js';

const price: Price = {
  providerId: 'anthropic',
  model: 'm',
  inputPerMillion: 3,
  outputPerMillion: 15,
  cacheReadPerMillion: 0.3,
};
const usage = (over: Partial<Usage> = {}): Usage => ({
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  ...over,
});

describe('costFromPrice', () => {
  it('multiplies measured tokens by the owner’s price', () => {
    expect(costFromPrice(usage(), price)).toBeCloseTo((1000 * 3 + 500 * 15) / 1e6, 12);
  });

  it('bills cached tokens at the cache rate, falling back to the input rate', () => {
    expect(costFromPrice(usage({ cacheReadTokens: 800 }), price)).toBeCloseTo(
      (200 * 3 + 800 * 0.3 + 500 * 15) / 1e6,
      12,
    );
    expect(
      costFromPrice(usage({ cacheReadTokens: 800 }), { ...price, cacheReadPerMillion: null }),
    ).toBeCloseTo((1000 * 3 + 500 * 15) / 1e6, 12);
  });

  it('is unknown (null), never zero, without a price or without both counts', () => {
    expect(costFromPrice(usage(), undefined)).toBeNull();
    expect(costFromPrice(usage({ inputTokens: null }), price)).toBeNull();
    expect(costFromPrice(usage({ outputTokens: null }), price)).toBeNull();
  });

  it('never goes negative when the cache count exceeds the prompt', () => {
    expect(
      costFromPrice(usage({ inputTokens: 10, cacheReadTokens: 50 }), price),
    ).toBeGreaterThanOrEqual(0);
  });
});

describe('contract', () => {
  it('a provider view has no field that could carry a credential', () => {
    expect(Object.keys(ProviderViewSchema.shape).sort()).toEqual(
      [
        'baseUrl',
        'defaultBaseUrl',
        'id',
        'keySavedAt',
        'keyState',
        'label',
        'needsKey',
        'vaultProblem',
      ].sort(),
    );
    expect(ProviderIdSchema.options.every((id) => PROVIDER_LABELS[id])).toBe(true);
  });

  it('accepts a key or a URL change and nothing else', () => {
    expect(ProviderUpdateSchema.safeParse({ apiKey: 'sk-0123456789' }).success).toBe(true);
    expect(ProviderUpdateSchema.safeParse({ baseUrl: null }).success).toBe(true);
    expect(ProviderUpdateSchema.safeParse({ baseUrl: 'https://gw.example.com/v1' }).success).toBe(
      true,
    );
    for (const bad of [
      {},
      { apiKey: 'short' },
      { baseUrl: 'ftp://x' },
      { baseUrl: 'https://u:p@h' },
      { baseUrl: 'https://h/?a=1' },
    ]) {
      expect(ProviderUpdateSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('a route has one to four steps', () => {
    const step = { providerId: 'ollama', model: 'm' };
    expect(CreateSessionSchema.safeParse({ route: [] }).success).toBe(false);
    expect(CreateSessionSchema.safeParse({ route: [step] }).success).toBe(true);
    expect(CreateSessionSchema.safeParse({ route: Array(4).fill(step) }).success).toBe(true);
    expect(CreateSessionSchema.safeParse({ route: Array(5).fill(step) }).success).toBe(false);
  });

  it('a message needs a client-chosen id so a retry is the same message', () => {
    expect(SendMessageSchema.safeParse({ text: 'hi' }).success).toBe(false);
    expect(SendMessageSchema.safeParse({ id: crypto.randomUUID(), text: '  ' }).success).toBe(
      false,
    );
    expect(SendMessageSchema.safeParse({ id: crypto.randomUUID(), text: ' hi ' }).data?.text).toBe(
      'hi',
    );
  });

  it('rejects an event of an unknown type', () => {
    expect(HubEventSchema.safeParse({ type: 'message.explode', seq: 1 }).success).toBe(false);
  });

  it('only a reply that has not committed may change provider', () => {
    expect(mayFallBack({ committed: false })).toBe(true);
    expect(mayFallBack({ committed: true })).toBe(false);
  });
});
