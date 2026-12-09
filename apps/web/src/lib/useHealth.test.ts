import { HealthSchema } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { describeHealthError } from './useHealth.ts';

describe('describeHealthError', () => {
  it('explains a network failure (fetch throws TypeError) in plain language', () => {
    expect(describeHealthError(new TypeError('Failed to fetch'))).toMatch(
      /No response from the daemon/,
    );
  });

  it('flags a contract mismatch when the response fails schema validation', () => {
    const failure = HealthSchema.safeParse({ status: 'nope' });
    expect(failure.success).toBe(false);
    if (!failure.success) {
      expect(describeHealthError(failure.error)).toMatch(/did not match the expected contract/);
    }
  });

  it('passes through ordinary error messages and never invents one', () => {
    expect(describeHealthError(new Error('Daemon answered HTTP 503'))).toBe(
      'Daemon answered HTTP 503',
    );
    expect(describeHealthError('weird')).toBe('Unknown error');
  });
});
