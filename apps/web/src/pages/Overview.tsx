import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { KeyValue, Panel } from '../components/Panel.tsx';
import { formatUptime } from '../lib/format.ts';
import type { NavEntry } from '../lib/nav.ts';
import { api } from '../lib/api.ts';
import type { ProviderInfo } from '../lib/contract.ts';
import { useControl } from '../lib/store.tsx';
import type { HealthState } from '../lib/useHealth.ts';
import { useNow } from '../components/ui.tsx';

const DISMISS_KEY = 'aetheros.onboarding.dismissed';

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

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
      <div className="lg:col-span-2">
        <GettingStarted entries={entries} />
      </div>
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

interface Step {
  id: string;
  title: string;
  detail: string;
  done: boolean;
  to: string;
  action: string;
  /** Present only when the daemon cannot provide this step yet. */
  blocked?: string;
}

/** First-launch checklist. Every tick is derived from real daemon state; nothing is stored locally
 *  except whether the user chose to hide the checklist. */
function GettingStarted({ entries }: { entries: readonly NavEntry[] }) {
  const { state, connection } = useControl();
  const [dismissed, setDismissed] = useState(readDismissed);
  const [providers, setProviders] = useState<ProviderInfo[] | undefined>();

  useEffect(() => {
    if (connection !== 'live') return;
    const controller = new AbortController();
    api
      .providers(controller.signal)
      .then(setProviders)
      .catch(() => undefined);
    return () => controller.abort();
  }, [connection]);

  if (connection === 'loading' || !state) {
    return (
      <Panel title="Get started">
        <p className="m-0 text-muted" data-testid="onboarding-waiting">
          {connection === 'offline'
            ? 'Waiting for the local daemon. The checklist appears as soon as it answers.'
            : 'Checking your setup…'}
        </p>
      </Panel>
    );
  }

  const ready = (id: string) => entries.find((e) => e.id === id)?.available ?? false;
  const steps: Step[] = [
    {
      id: 'provider',
      title: 'Connect an AI provider',
      detail: 'Use a local model, an installed CLI, or add a cloud API key.',
      done: (providers ?? []).some((p) => p.available && p.kind !== 'built-in'),
      to: '/hub',
      action: 'Open AI & CLI Hub',
      ...(ready('hub') ? {} : { blocked: 'The Hub is not available in this daemon.' }),
    },
    {
      id: 'chat',
      title: 'Send your first message',
      detail: 'Ask the Hub anything to confirm the whole path works.',
      done: state.messages.some((m) => m.role === 'assistant'),
      to: '/hub',
      action: 'Chat in the Hub',
      ...(ready('hub') ? {} : { blocked: 'The Hub is not available in this daemon.' }),
    },
    {
      id: 'device',
      title: 'Pair your phone',
      detail: 'Scan a QR code to approve tasks and read notes away from your desk.',
      done: state.devices.length > 0,
      to: '/mesh',
      action: 'Open Mesh',
      ...(ready('mesh') ? {} : { blocked: 'Mesh is not available in this daemon.' }),
    },
    {
      id: 'note',
      title: 'Capture a note',
      detail: 'Save something to Memory so you can search it later.',
      done: state.notes.length > 0,
      to: '/memory',
      action: 'Open Memory',
      ...(ready('memory') ? {} : { blocked: 'Memory is not available in this daemon.' }),
    },
    {
      id: 'task',
      title: 'Run a task or workflow',
      detail: 'Create a task, or build a small workflow and run it.',
      done: state.tasks.length > 0,
      to: ready('workflows') ? '/workflows' : '/tasks',
      action: ready('workflows') ? 'Open Workflows' : 'Open Tasks',
      ...(ready('workflows') || ready('tasks')
        ? {}
        : { blocked: 'Tasks are not available in this daemon.' }),
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;
  if (dismissed && !allDone) {
    return (
      <button
        type="button"
        className="btn"
        onClick={() => {
          try {
            window.localStorage.removeItem(DISMISS_KEY);
          } catch {
            /* storage unavailable: the checklist simply reappears next launch */
          }
          setDismissed(false);
        }}
        data-testid="button-show-onboarding"
      >
        Show setup checklist ({doneCount} of {steps.length} done)
      </button>
    );
  }
  return (
    <Panel
      title={allDone ? 'Setup complete' : 'Get started'}
      aside={
        <span className="flex items-center gap-3">
          <span className="font-mono text-[12px] text-muted" data-testid="onboarding-progress">
            {doneCount} of {steps.length}
          </span>
          {!allDone ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                try {
                  window.localStorage.setItem(DISMISS_KEY, '1');
                } catch {
                  /* storage unavailable */
                }
                setDismissed(true);
              }}
              data-testid="button-hide-onboarding"
            >
              Hide
            </button>
          ) : null}
        </span>
      }
    >
      <p className="m-0 mb-3 text-muted">
        {allDone
          ? 'Everything below is set up. You can still return to any step from the sidebar.'
          : 'Welcome to AetherOS. Everything runs on this computer. Work through these steps in any order; each one checks itself off when it is real.'}
      </p>
      <ol className="m-0 flex list-none flex-col gap-2 p-0" data-testid="onboarding-steps">
        {steps.map((s) => (
          <StepRow key={s.id} step={s} />
        ))}
      </ol>
    </Panel>
  );
}

function StepRow({ step }: { step: Step }) {
  const mark: ReactNode = step.done ? (
    <span
      aria-label="Done"
      className="grid size-4 place-items-center rounded-full border border-ok bg-ok/20 text-[10px] text-ok"
    >
      ✓
    </span>
  ) : (
    <span aria-label="Not done" className="inline-block size-4 rounded-full border border-line" />
  );
  return (
    <li
      data-testid={`onboarding-${step.id}`}
      data-done={step.done}
      className="flex items-center gap-3 rounded border border-line bg-obsidian px-3 py-2"
    >
      {mark}
      <div className="min-w-0 flex-1">
        <div className={step.done ? 'text-muted line-through' : 'font-medium'}>{step.title}</div>
        <div className="text-muted">{step.blocked ?? step.detail}</div>
      </div>
      {step.blocked ? null : (
        <Link to={step.to} className="btn shrink-0" data-testid={`onboarding-link-${step.id}`}>
          {step.done ? 'Open' : step.action}
        </Link>
      )}
    </li>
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
