import type { DeviceView, Job, JobEvent, UiEvent } from '@aetheros/shared';

export interface MeshState {
  /** False until the first snapshot arrives, so the UI never shows a fake empty fleet. */
  loaded: boolean;
  devices: DeviceView[];
  jobs: Job[];
  /** Per-job output, ordered by seq. Deduplicated, so replays and reconnects are harmless. */
  logs: Record<string, JobEvent[]>;
}

export type MeshAction =
  UiEvent | { type: 'logs.loaded'; jobId: string; events: JobEvent[] } | { type: 'reset' };

export const initialMeshState: MeshState = { loaded: false, devices: [], jobs: [], logs: {} };

/** Memory guard for very chatty jobs. The full history stays on the daemon. */
export const MAX_EVENTS_PER_JOB = 5000;

export function mergeEvents(
  existing: readonly JobEvent[],
  incoming: readonly JobEvent[],
): JobEvent[] {
  if (incoming.length === 0) return existing as JobEvent[];
  const bySeq = new Map<number, JobEvent>();
  for (const e of existing) bySeq.set(e.seq, e);
  for (const e of incoming) bySeq.set(e.seq, e);
  const merged = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  return merged.length > MAX_EVENTS_PER_JOB ? merged.slice(-MAX_EVENTS_PER_JOB) : merged;
}

const byNewest = (a: Job, b: Job): number => b.createdAt.localeCompare(a.createdAt);

function upsertBy<T>(list: readonly T[], item: T, same: (a: T) => boolean): T[] {
  const index = list.findIndex(same);
  if (index === -1) return [...list, item];
  const next = [...list];
  next[index] = item;
  return next;
}

export function meshReducer(state: MeshState, action: MeshAction): MeshState {
  switch (action.type) {
    case 'reset':
      return initialMeshState;
    case 'snapshot':
      return {
        ...state,
        loaded: true,
        devices: action.devices,
        jobs: [...action.jobs].sort(byNewest),
      };
    case 'device.upsert':
      return {
        ...state,
        devices: upsertBy(state.devices, action.device, (d) => d.id === action.device.id),
      };
    case 'device.removed':
      return { ...state, devices: state.devices.filter((d) => d.id !== action.id) };
    case 'device.telemetry':
      return {
        ...state,
        devices: state.devices.map((d) =>
          d.id === action.id ? { ...d, telemetry: action.telemetry } : d,
        ),
      };
    case 'job.upsert':
      return {
        ...state,
        jobs: upsertBy(state.jobs, action.job, (j) => j.id === action.job.id).sort(byNewest),
      };
    case 'job.event':
      return {
        ...state,
        logs: {
          ...state.logs,
          [action.event.jobId]: mergeEvents(state.logs[action.event.jobId] ?? [], [action.event]),
        },
      };
    case 'logs.loaded':
      return {
        ...state,
        logs: {
          ...state.logs,
          [action.jobId]: mergeEvents(state.logs[action.jobId] ?? [], action.events),
        },
      };
  }
}

/** Short, human description of what a job does. */
export function describeJob(job: Pick<Job, 'spec'>): string {
  const { spec } = job;
  switch (spec.kind) {
    case 'exec':
      return [spec.command, ...spec.args].join(' ');
    case 'bootstrap.install':
      return `Install ${spec.toolId} (${spec.methodId})`;
    case 'bootstrap.pullModel':
      return `Pull model ${spec.model}`;
  }
}
