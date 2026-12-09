import type { Capability } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { formatUptime } from './format.ts';
import { resolveNav } from './nav.ts';

describe('resolveNav', () => {
  it('disables every view when nothing is built or reported', () => {
    const entries = resolveNav([], new Set());
    expect(entries).toHaveLength(6);
    expect(entries.every((e) => !e.available)).toBe(true);
    expect(entries.every((e) => e.reason === 'Not implemented yet')).toBe(true);
  });

  it('requires BOTH the daemon capability and a frontend module', () => {
    const both = new Set<Capability>(['mesh']);
    const onlyBackend = resolveNav(['mesh'], new Set());
    const onlyFrontend = resolveNav([], both);
    const neither = resolveNav(['hub'], both);
    const ok = resolveNav(['mesh'], both);

    expect(onlyBackend.find((e) => e.id === 'mesh')?.available).toBe(false);
    expect(onlyFrontend.find((e) => e.id === 'mesh')?.available).toBe(false);
    expect(onlyFrontend.find((e) => e.id === 'mesh')?.reason).toMatch(/daemon does not provide/);
    expect(neither.find((e) => e.id === 'mesh')?.available).toBe(false);
    expect(ok.find((e) => e.id === 'mesh')?.available).toBe(true);
    expect(ok.filter((e) => e.available)).toHaveLength(1);
  });

  it('treats an unreachable daemon (undefined capabilities) as nothing available', () => {
    expect(resolveNav(undefined, new Set<Capability>(['mesh'])).some((e) => e.available)).toBe(
      false,
    );
  });
});

describe('formatUptime', () => {
  it.each([
    [0, '0s'],
    [59.9, '59s'],
    [61, '1m 01s'],
    [3_723, '1h 02m 03s'],
    [90_061, '1d 01h 01m'],
  ])('formats %s seconds as %s', (input, expected) => {
    expect(formatUptime(input)).toBe(expected);
  });

  it('refuses to invent a value for bad input', () => {
    expect(formatUptime(Number.NaN)).toBe('unknown');
    expect(formatUptime(-1)).toBe('unknown');
  });
});
