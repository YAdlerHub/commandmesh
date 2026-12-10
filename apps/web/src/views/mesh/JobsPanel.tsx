import { MESH_API, TERMINAL_JOB_STATUSES, type Job, type JobEvent } from '@aetheros/shared';
import { useEffect, useRef, useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Badge, Button } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { formatRelative } from '../../lib/format.ts';
import { describeJob } from '../../lib/mesh/store.ts';
import { useNow } from '../../lib/useNow.ts';

const TONE = {
  queued: 'neutral',
  running: 'info',
  succeeded: 'ok',
  failed: 'danger',
  cancelled: 'neutral',
} as const;

export function JobsPanel({
  jobs,
  logs,
  selectedId,
  onSelect,
  loadLogs,
}: {
  jobs: readonly Job[];
  logs: Readonly<Record<string, JobEvent[]>>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  loadLogs: (jobId: string) => void;
}) {
  const now = useNow(5000);
  const selected = jobs.find((j) => j.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId) loadLogs(selectedId);
  }, [selectedId, loadLogs]);

  return (
    <Panel title="Jobs">
      {jobs.length === 0 ? (
        <p className="m-0 text-muted">Nothing has been dispatched to this node yet.</p>
      ) : (
        <div className="grid gap-3 @4xl:grid-cols-[18rem_1fr]">
          <ul
            className="m-0 max-h-80 list-none overflow-y-auto p-0"
            aria-label="Jobs"
            data-testid="job-list"
          >
            {jobs.map((j) => (
              <li key={j.id}>
                <button
                  type="button"
                  onClick={() => onSelect(j.id)}
                  aria-current={j.id === selectedId ? 'true' : undefined}
                  className={`mb-1 flex w-full flex-col gap-0.5 rounded border px-2 py-1.5 text-left ${
                    j.id === selectedId
                      ? 'border-cobalt/60 bg-cobalt-dim'
                      : 'border-line hover:bg-line'
                  }`}
                >
                  <span className="truncate font-mono text-[12px]">{describeJob(j)}</span>
                  <span
                    className={`flex items-center gap-2 text-[11px] ${j.id === selectedId ? 'text-titanium/85' : 'text-muted'}`}
                  >
                    <Badge tone={TONE[j.status]}>{j.status}</Badge>
                    {formatRelative(j.createdAt, now)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {selected ? (
            <LogView job={selected} events={logs[selected.id] ?? []} />
          ) : (
            <p className="m-0 text-muted">Select a job to see its output.</p>
          )}
        </div>
      )}
    </Panel>
  );
}

function LogView({ job, events }: { job: Job; events: readonly JobEvent[] }) {
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLPreElement>(null);
  const pinned = useRef(true);
  const terminal = TERMINAL_JOB_STATUSES.has(job.status);

  useEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  const cancel = async (): Promise<void> => {
    setError(null);
    try {
      await api(`${MESH_API.jobs}/${encodeURIComponent(job.id)}/cancel`, {
        method: 'POST',
        body: {},
      });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="min-w-0" data-testid="job-log">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Badge tone={TONE[job.status]}>{job.status}</Badge>
          <span className="truncate font-mono text-[12px]" title={describeJob(job)}>
            {describeJob(job)}
          </span>
          {terminal && job.exitCode !== null && (
            <span className="shrink-0 text-muted">exit {job.exitCode}</span>
          )}
        </div>
        {!terminal && (
          <Button
            variant="danger"
            onClick={() => void cancel()}
            disabled={job.cancelRequested}
            data-testid="job-cancel"
          >
            {job.cancelRequested ? 'Cancelling…' : 'Cancel'}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-0 mb-1.5 text-danger">
          {error}
        </p>
      )}
      <pre
        ref={scroller}
        tabIndex={0}
        aria-label="Job output"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="m-0 h-64 overflow-auto rounded border border-line bg-obsidian p-2 font-mono text-[12px] leading-snug whitespace-pre-wrap break-all"
      >
        {events.length === 0 ? (
          <span className="text-muted">
            {job.status === 'queued' ? 'Queued. Waiting for the node…' : 'No output yet.'}
          </span>
        ) : (
          events.map((e) => (
            <span
              key={e.seq}
              className={
                e.stream === 'stderr'
                  ? 'text-danger/85'
                  : e.stream === 'system'
                    ? 'text-muted italic'
                    : undefined
              }
            >
              {e.data}
            </span>
          ))
        )}
      </pre>
    </div>
  );
}
