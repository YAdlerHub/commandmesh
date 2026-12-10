import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatCountdown,
  formatPercent,
  formatRelative,
  formatTokens,
  formatUptime,
  formatUsd,
  splitArgs,
} from './format.ts';

describe('formatBytes', () => {
  it('uses binary units and never prints a fake zero for unknown values', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KiB');
    expect(formatBytes(16 * 2 ** 30)).toBe('16.0 GiB');
    expect(formatBytes(250 * 2 ** 20)).toBe('250 MiB');
    for (const unknown of [null, undefined, Number.NaN, -1, Infinity]) {
      expect(formatBytes(unknown)).toBe('n/a');
    }
  });
});

describe('formatPercent', () => {
  it('rounds sensibly and reports n/a for missing values', () => {
    expect(formatPercent(3.456)).toBe('3.5%');
    expect(formatPercent(42.4)).toBe('42%');
    expect(formatPercent(null)).toBe('n/a');
  });
});

describe('formatRelative', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  it.each([
    ['2026-01-01T11:59:59Z', 'just now'],
    ['2026-01-01T11:59:30Z', '30s ago'],
    ['2026-01-01T11:55:00Z', '5m ago'],
    ['2026-01-01T09:00:00Z', '3h ago'],
    ['2025-12-30T12:00:00Z', '2d ago'],
    ['2026-01-01T12:00:30Z', 'just now'], // clock skew: never "in the future"
  ])('%s → %s', (iso, expected) => expect(formatRelative(iso, now)).toBe(expected));
  it('handles missing and invalid input', () => {
    expect(formatRelative(null, now)).toBe('never');
    expect(formatRelative('nonsense', now)).toBe('unknown');
  });
});

describe('formatCountdown', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  it('counts down and clamps at zero', () => {
    expect(formatCountdown('2026-01-01T12:04:30Z', now)).toBe('4:30');
    expect(formatCountdown('2026-01-01T12:00:05Z', now)).toBe('0:05');
    expect(formatCountdown('2026-01-01T11:00:00Z', now)).toBe('0:00');
  });
});

describe('formatUptime', () => {
  it('still behaves for the shell', () => {
    expect(formatUptime(65)).toBe('1m 05s');
    expect(formatUptime(-1)).toBe('unknown');
  });
});

describe('splitArgs', () => {
  it('splits on whitespace and honours quotes, without expanding anything', () => {
    expect(splitArgs('status --short').args).toEqual(['status', '--short']);
    expect(splitArgs('  a   b  ').args).toEqual(['a', 'b']);
    expect(splitArgs(`-m "hello world" 'it is'`).args).toEqual(['-m', 'hello world', 'it is']);
    expect(splitArgs('a "" b').args).toEqual(['a', '', 'b']);
    expect(splitArgs('say "a \\"quoted\\" word"').args).toEqual(['say', 'a "quoted" word']);
    expect(splitArgs('$(rm -rf /) ; echo $HOME | cat').args).toEqual([
      '$(rm',
      '-rf',
      '/)',
      ';',
      'echo',
      '$HOME',
      '|',
      'cat',
    ]);
    expect(splitArgs('').args).toEqual([]);
  });
  it('reports an unclosed quote instead of guessing', () => {
    expect(splitArgs('a "b c').error).toMatch(/Unclosed double quote/);
    expect(splitArgs("a 'b").error).toMatch(/Unclosed single quote/);
  });
  it('keeps Windows paths intact', () => {
    expect(splitArgs('C:\\Users\\me\\proj').args).toEqual(['C:\\Users\\me\\proj']);
  });
});

describe('formatTokens and formatUsd', () => {
  it('shows a missing number as a dash, not zero', () => {
    expect(formatTokens(null)).toBe('–');
    expect(formatTokens(undefined)).toBe('–');
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(1234567)).toBe('1,234,567');
    expect(formatUsd(null)).toBe('–');
  });

  it('keeps the digits that matter in small amounts', () => {
    expect(formatUsd(0.000123)).toBe('$0.000123');
    expect(formatUsd(0.0042)).toBe('$0.0042');
    expect(formatUsd(0.5)).toBe('$0.5');
    expect(formatUsd(12.3456)).toBe('$12.35');
    expect(formatUsd(3)).toBe('$3');
    expect(formatUsd(0)).toBe('$0');
  });
});
