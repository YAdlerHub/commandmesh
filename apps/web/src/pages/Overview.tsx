import { useEffect, useState } from 'react';
import { KeyValue, Panel } from '../components/Panel.tsx';
import { formatUptime } from '../lib/format.ts';
import type { NavEntry } from '../lib/nav.ts';
import type { HealthState } from '../lib/useHealth.ts';

export function Overview({
  state,
  entries,
  onRetry,
}: {
  state: HealthState;
  entries: readonly NavEntry[];
  onRetry: () => void;
}) {
  return (
    <div className="mx-auto grid max-w-5xl items-start gap-4 p-5 lg:grid-cols-2">
      <DaemonPanel state={state} onRetry={onRetry} />
      <Panel title="Views">
        <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="view-status-list">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start justify-between gap-3">
              <div>
                <div>{entry.label}</div>
                <div className="text-muted">{entry.summary}</div>
              </div>
              <span
                className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.5 text-[11px] ${
                  entry.available ? 'border-ok/50 text-ok' : 'border-line text-muted'
                }`}
              >
                {entry.available ? 'Available' : 'Not implemented yet'}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function DaemonPanel({ state, onRetry }: { state: HealthState; onRetry: () => void }) {
  const now = useNow(1_000);

  if (state.status === 'loading') {
    return (
      <Panel title="Daemon">
        <p className="m-0 text-muted">Contacting the local daemon…</p>
      </Panel>
    );
  }

  if (state.status === 'error') {
    return (
      <Panel
        title="Daemon"
        aside={
          <button
            type="button"
            onClick={onRetry}
            className="rounded border border-line px-2 py-0.5 text-[12px] hover:bg-line"
          >
            Retry
          </button>
        }
      >
        <p role="alert" className="m-0 text-danger" data-testid="daemon-error">
          Cannot reach the local daemon.
        </p>
        <p className="mt-1 mb-0 text-muted">{state.message}</p>
        <p className="mt-2 mb-0 text-muted">
          Start it with <code className="font-mono text-titanium">pnpm start</code>, then retry.
        </p>
      </Panel>
    );
  }

  const { health, receivedAt } = state;
  const uptime = health.uptimeSeconds + Math.max(0, (now - receivedAt) / 1000);
  return (
    <Panel title="Daemon">
      <KeyValue
        rows={[
          ['Version', health.version],
          ['Platform', `${health.platform} / ${health.arch}`],
          ['Node.js', health.nodeVersion],
          ['Started', new Date(health.startedAt).toLocaleString()],
          ['Uptime', formatUptime(uptime)],
        ]}
      />
    </Panel>
  );
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
