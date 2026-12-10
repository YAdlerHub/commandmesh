import { describe, expect, it } from 'vitest';
import { resolveKinds } from '../lib/nav.ts';
import { hasIcon } from './icons.tsx';

describe('tab icons', () => {
  it('has a real icon for every kind that can be opened, so none shows as a question mark', () => {
    const kinds = resolveKinds(undefined, new Set()).map((k) => k.id);
    expect(kinds.length).toBeGreaterThan(6);
    expect(kinds.filter((id) => !hasIcon(id))).toEqual([]);
  });

  it('says so for a name that has no icon', () => {
    expect(hasIcon('no-such-kind')).toBe(false);
    expect(hasIcon('unknown')).toBe(false);
  });
});
