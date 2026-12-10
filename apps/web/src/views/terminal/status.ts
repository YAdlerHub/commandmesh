import type { TerminalSession } from '@aetheros/shared';

const SIGNALS: Record<number, string> = {
  1: 'SIGHUP',
  2: 'SIGINT',
  3: 'SIGQUIT',
  6: 'SIGABRT',
  9: 'SIGKILL',
  15: 'SIGTERM',
};

/** How a finished terminal ended, in words: "Exited with code 7", "Stopped (SIGHUP)". */
export function describeEnd(session: Pick<TerminalSession, 'exitCode' | 'signal'>): string {
  if (session.signal !== null && session.signal !== 0) {
    const name = SIGNALS[session.signal];
    return `Stopped (${name ?? `signal ${session.signal}`})`;
  }
  if (session.exitCode === null) return 'Ended';
  return session.exitCode === 0 ? 'Exited (code 0)' : `Exited with code ${session.exitCode}`;
}
