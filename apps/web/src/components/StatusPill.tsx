import type { HealthState } from '../lib/useHealth.ts';

export function StatusPill({ state }: { state: HealthState }) {
  const { dot, label } = describe(state);
  return (
    <span
      role="status"
      data-testid="daemon-status"
      className="inline-flex items-center gap-2 rounded border border-line px-2 py-0.5 text-[12px]"
    >
      <span aria-hidden className={`inline-block size-2 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function describe(state: HealthState): { dot: string; label: string } {
  switch (state.status) {
    case 'loading':
      return { dot: 'bg-muted', label: 'Connecting to daemon…' };
    case 'ok':
      return { dot: 'bg-ok', label: `Daemon online · v${state.health.version}` };
    case 'error':
      return { dot: 'bg-danger', label: 'Daemon unreachable' };
  }
}
