import type {
  AgentSession,
  AgentStatus,
  PermissionOptionKind,
  ToolKind,
  ToolStatus,
} from '@aetheros/shared';

/** A session whose agent process is still there (the others can only be read or removed). */
export function isLive(status: AgentStatus): boolean {
  return status !== 'failed' && status !== 'closed';
}

export const TOOL_KIND_LABEL: Readonly<Record<ToolKind, string>> = {
  read: 'Read',
  edit: 'Edit',
  delete: 'Delete',
  move: 'Move',
  search: 'Search',
  execute: 'Run',
  think: 'Think',
  fetch: 'Fetch',
  switch_mode: 'Mode',
  other: 'Tool',
};

export const TOOL_STATUS_LABEL: Readonly<Record<ToolStatus, string>> = {
  pending: 'Waiting',
  in_progress: 'Working',
  completed: 'Done',
  failed: 'Failed',
};

/**
 * What to call a tool call. One the agent never finished, in a turn that is over (the person pressed
 * Stop, or the agent went away), is "Not finished": saying "Waiting" there would promise something
 * is still coming, and "Failed" would claim the tool went wrong.
 */
export function toolLabel(status: ToolStatus, turnOver: boolean): string {
  return turnOver && (status === 'pending' || status === 'in_progress')
    ? 'Not finished'
    : TOOL_STATUS_LABEL[status];
}

export function toolTone(
  status: ToolStatus,
  turnOver = false,
): 'neutral' | 'info' | 'ok' | 'danger' {
  // A call its turn left unfinished is shown quietly, like "Waiting"; a result keeps its colour.
  if (turnOver && (status === 'pending' || status === 'in_progress')) return 'neutral';
  switch (status) {
    case 'pending':
      return 'neutral';
    case 'in_progress':
      return 'info';
    case 'completed':
      return 'ok';
    case 'failed':
      return 'danger';
  }
}

/** Allowing is the main action, refusing is quiet: the page never makes "yes" the loud default for "always". */
export function optionVariant(kind: PermissionOptionKind): 'primary' | 'secondary' | 'danger' {
  switch (kind) {
    case 'allow_once':
      return 'primary';
    case 'allow_always':
      return 'secondary';
    case 'reject_once':
    case 'reject_always':
      return 'danger';
  }
}

/** One line for a session in a list: where it stands and how many approvals it is waiting on. */
export function sessionLine(session: Pick<AgentSession, 'status' | 'waiting' | 'error'>): string {
  if (session.status === 'running' && session.waiting > 0) {
    return session.waiting === 1
      ? 'Waiting for your approval'
      : `Waiting for ${session.waiting} approvals`;
  }
  switch (session.status) {
    case 'starting':
      return 'Starting';
    case 'auth_required':
      return 'Needs you to sign in';
    case 'authenticating':
      return 'Signing in';
    case 'ready':
      return 'Ready';
    case 'running':
      return 'Working';
    case 'failed':
      return session.error ? `Stopped: ${session.error}` : 'Stopped with an error';
    case 'closed':
      return 'Ended';
  }
}

/** The arguments of a custom agent as typed: one per line, blank lines ignored. */
export function parseArgs(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim() !== '');
}
