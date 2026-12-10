import { describe, expect, it } from 'vitest';
import { isLive, optionVariant, parseArgs, sessionLine, toolLabel, toolTone } from './status.ts';

describe('agent view helpers', () => {
  it('does not promise a tool call that its turn can no longer finish', () => {
    expect(toolLabel('pending', false)).toBe('Waiting');
    expect(toolLabel('in_progress', false)).toBe('Working');
    expect(toolLabel('pending', true)).toBe('Not finished');
    expect(toolLabel('in_progress', true)).toBe('Not finished');
    // A result the agent reported stays what it reported, whatever the turn did after.
    expect(toolLabel('completed', true)).toBe('Done');
    expect(toolLabel('failed', true)).toBe('Failed');
    // And keeps its colour: a finished tool call is not greyed out because the turn ended.
    expect(toolTone('completed', true)).toBe('ok');
    expect(toolTone('failed', true)).toBe('danger');
    expect(toolTone('in_progress', true)).toBe('neutral');
    expect(toolTone('in_progress', false)).toBe('info');
  });

  it('knows which sessions still have an agent behind them', () => {
    expect(
      ['starting', 'auth_required', 'authenticating', 'ready', 'running'].every((s) =>
        isLive(s as never),
      ),
    ).toBe(true);
    expect(isLive('failed')).toBe(false);
    expect(isLive('closed')).toBe(false);
  });

  it('puts "allow once" forward, keeps "always" quiet and marks refusals', () => {
    expect(optionVariant('allow_once')).toBe('primary');
    expect(optionVariant('allow_always')).toBe('secondary');
    expect(optionVariant('reject_once')).toBe('danger');
    expect(optionVariant('reject_always')).toBe('danger');
  });

  it('says plainly what a session is waiting on', () => {
    expect(sessionLine({ status: 'running', waiting: 0, error: null })).toBe('Working');
    expect(sessionLine({ status: 'running', waiting: 1, error: null })).toBe(
      'Waiting for your approval',
    );
    expect(sessionLine({ status: 'running', waiting: 2, error: null })).toBe(
      'Waiting for 2 approvals',
    );
    expect(sessionLine({ status: 'auth_required', waiting: 0, error: null })).toBe(
      'Needs you to sign in',
    );
    expect(sessionLine({ status: 'failed', waiting: 0, error: 'exit code 3' })).toBe(
      'Stopped: exit code 3',
    );
    expect(sessionLine({ status: 'failed', waiting: 0, error: null })).toBe(
      'Stopped with an error',
    );
  });

  it('colours a tool call by how it went', () => {
    expect(toolTone('completed')).toBe('ok');
    expect(toolTone('failed')).toBe('danger');
    expect(toolTone('in_progress')).toBe('info');
    expect(toolTone('pending')).toBe('neutral');
  });

  it('reads arguments one per line, keeping spaces inside a line', () => {
    expect(parseArgs('--acp\n\n  \n--model gemini\r\n')).toEqual(['--acp', '--model gemini']);
    expect(parseArgs('')).toEqual([]);
  });
});
