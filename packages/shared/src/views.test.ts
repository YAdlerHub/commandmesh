import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_VERSION, CapabilitySchema, VIEWS } from './index.js';

describe('shared contracts', () => {
  it('APP_VERSION matches the root package.json', () => {
    const root = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8'),
    ) as { version: string };
    expect(APP_VERSION).toBe(root.version);
  });

  it('defines exactly the six views, each with a unique id and path', () => {
    expect(VIEWS.map((v) => v.id).sort()).toEqual([...CapabilitySchema.options].sort());
    expect(new Set(VIEWS.map((v) => v.path)).size).toBe(6);
    for (const view of VIEWS) expect(view.path).toBe(`/${view.id}`);
  });
});
