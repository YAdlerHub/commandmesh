import { useEffect, useState, type ReactNode } from 'react';
import type { TaskStatus } from '../lib/contract.ts';

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function ErrorNote({ message, testId }: { message: string | undefined; testId?: string }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      data-testid={testId}
      className="m-0 rounded border border-danger/40 bg-danger/10 px-2 py-1.5 text-danger [overflow-wrap:anywhere]"
    >
      {message}
    </p>
  );
}

export function EmptyState({
  title,
  children,
  testId,
}: {
  title: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="rounded border border-dashed border-line px-4 py-6 text-center"
    >
      <p className="m-0 font-medium">{title}</p>
      {children ? <div className="mt-1 text-muted">{children}</div> : null}
    </div>
  );
}

const STATUS_STYLE: Record<TaskStatus, string> = {
  queued: 'border-line text-muted',
  running: 'border-cobalt/60 text-cobalt',
  pending_approval: 'border-warn/60 text-warn',
  done: 'border-ok/50 text-ok',
  failed: 'border-danger/50 text-danger',
  cancelled: 'border-line text-muted',
};

export const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  pending_approval: 'Needs approval',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span
      data-testid={`status-${status}`}
      className={`inline-block shrink-0 rounded border px-1.5 py-px text-[11px] ${STATUS_STYLE[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

export function Tag({
  children,
  tone = 'muted',
}: {
  children: ReactNode;
  tone?: 'muted' | 'ok' | 'warn' | 'danger';
}) {
  const cls = {
    muted: 'border-line text-muted',
    ok: 'border-ok/50 text-ok',
    warn: 'border-warn/60 text-warn',
    danger: 'border-danger/50 text-danger',
  }[tone];
  return (
    <span className={`inline-block shrink-0 rounded border px-1.5 py-px text-[11px] ${cls}`}>
      {children}
    </span>
  );
}

/** Page container shared by the views. */
export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={`mx-auto p-4 ${wide ? 'max-w-7xl' : 'max-w-5xl'}`}>{children}</div>;
}

/** Banner shown when the daemon cannot be reached; the last snapshot stays visible below it. */
export function OutageBanner({
  message,
  hasData,
}: {
  message: string | undefined;
  hasData: boolean;
}) {
  return (
    <div
      role="status"
      data-testid="outage-banner"
      className="mb-3 rounded border border-warn/50 bg-warn/10 px-3 py-2 text-warn"
    >
      <strong className="font-semibold">Daemon unreachable.</strong>{' '}
      {hasData
        ? 'Showing the last data received; changes are paused until it reconnects.'
        : 'Nothing can be shown until it is running.'}{' '}
      <span className="text-muted">{message}</span>
    </div>
  );
}
