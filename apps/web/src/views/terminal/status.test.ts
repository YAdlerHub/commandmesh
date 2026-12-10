import { describe, expect, it } from 'vitest';
import { describeEnd } from './status.ts';

describe('describeEnd', () => {
  it('names the exit code', () => {
    expect(describeEnd({ exitCode: 0, signal: null })).toBe('Exited (code 0)');
    expect(describeEnd({ exitCode: 7, signal: null })).toBe('Exited with code 7');
  });

  it('names the signal, by name when it is a common one', () => {
    expect(describeEnd({ exitCode: null, signal: 1 })).toBe('Stopped (SIGHUP)');
    expect(describeEnd({ exitCode: null, signal: 9 })).toBe('Stopped (SIGKILL)');
    expect(describeEnd({ exitCode: null, signal: 31 })).toBe('Stopped (signal 31)');
  });

  it('says only "Ended" when it does not know how', () => {
    expect(describeEnd({ exitCode: null, signal: null })).toBe('Ended');
  });
});
