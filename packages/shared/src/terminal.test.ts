import { describe, expect, it } from 'vitest';
import {
  CreateTerminalSchema,
  TERMINAL_LIMITS,
  TerminalClientMessageSchema,
  TerminalServerMessageSchema,
  TerminalSessionSchema,
  replayFor,
  terminalSocketPath,
} from './terminal.js';

const session = {
  id: '6f1c2f0e-8c1a-4a56-9b53-2f0a3c0d7a11',
  title: 'bash · work',
  shell: 'bash',
  cwd: '/home/me/work',
  cols: 100,
  rows: 30,
  status: 'running' as const,
  exitCode: null,
  signal: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  exitedAt: null,
};

describe('terminal contract', () => {
  it('reads a session, and refuses a size outside the limits', () => {
    expect(TerminalSessionSchema.parse(session)).toEqual(session);
    expect(() => TerminalSessionSchema.parse({ ...session, cols: 5 })).toThrow();
    expect(() => TerminalSessionSchema.parse({ ...session, rows: 9999 })).toThrow();
    expect(() => TerminalSessionSchema.parse({ ...session, status: 'paused' })).toThrow();
  });

  it('create takes nothing, or a shell, a folder and a size within limits', () => {
    expect(CreateTerminalSchema.parse({})).toEqual({});
    expect(CreateTerminalSchema.parse({ shell: 'bash', cwd: '/tmp', cols: 80, rows: 24 })).toEqual({
      shell: 'bash',
      cwd: '/tmp',
      cols: 80,
      rows: 24,
    });
    expect(() => CreateTerminalSchema.parse({ cwd: '' })).toThrow();
    expect(() => CreateTerminalSchema.parse({ cols: TERMINAL_LIMITS.cols.max + 1 })).toThrow();
  });

  it('a page can send input and a resize, and nothing else', () => {
    expect(TerminalClientMessageSchema.parse({ type: 'input', data: 'ls\r' })).toEqual({
      type: 'input',
      data: 'ls\r',
    });
    expect(TerminalClientMessageSchema.parse({ type: 'resize', cols: 80, rows: 24 })).toBeTruthy();
    expect(() => TerminalClientMessageSchema.parse({ type: 'kill' })).toThrow();
    expect(() =>
      TerminalClientMessageSchema.parse({
        type: 'input',
        data: 'x'.repeat(TERMINAL_LIMITS.inputChars + 1),
      }),
    ).toThrow();
  });

  it('the daemon sends a snapshot, output or exit', () => {
    for (const message of [
      { type: 'snapshot', data: 'hi', end: 2 },
      { type: 'output', data: '!', end: 3 },
      { type: 'exit', exitCode: 0, signal: null },
      { type: 'exit', exitCode: null, signal: 15 },
    ]) {
      expect(TerminalServerMessageSchema.parse(message)).toEqual(message);
    }
    expect(() =>
      TerminalServerMessageSchema.parse({ type: 'output', data: 'x', end: -1 }),
    ).toThrow();
  });

  it('puts the id in the socket path', () => {
    expect(terminalSocketPath(session.id)).toBe(`/ws/terminal/${session.id}`);
  });
});

describe('replayFor', () => {
  const held = { text: 'abcdef', start: 10, end: 16 };

  it('a new page gets everything held, as a snapshot', () => {
    expect(replayFor(held, undefined)).toEqual({ kind: 'snapshot', data: 'abcdef', end: 16 });
  });

  it('a reconnecting page gets only what it missed', () => {
    expect(replayFor(held, 13)).toEqual({ kind: 'output', data: 'def', end: 16 });
    expect(replayFor(held, 10)).toEqual({ kind: 'output', data: 'abcdef', end: 16 });
  });

  it('a page that missed nothing is sent nothing', () => {
    expect(replayFor(held, 16)).toBeNull();
  });

  it('a page that is further behind than what is held starts the screen again', () => {
    expect(replayFor(held, 9)).toEqual({ kind: 'snapshot', data: 'abcdef', end: 16 });
    expect(replayFor(held, 0)).toEqual({ kind: 'snapshot', data: 'abcdef', end: 16 });
  });

  it('a page claiming to be ahead of the terminal (a restarted daemon) starts again, not stalls', () => {
    expect(replayFor(held, 99)).toEqual({ kind: 'snapshot', data: 'abcdef', end: 16 });
  });
});
