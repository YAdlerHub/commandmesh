import type { DeviceView, Job, JobEvent, Telemetry } from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import {
  describeJob,
  initialMeshState,
  MAX_EVENTS_PER_JOB,
  meshReducer,
  mergeEvents,
} from './store.ts';
import { reconnectDelay } from './useMesh.ts';

const device = (id: string, over: Partial<DeviceView> = {}): DeviceView => ({
  id,
  name: id,
  kind: 'node',
  online: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastSeenAt: null,
  info: null,
  telemetry: null,
  ...over,
});

const job = (id: string, createdAt: string, over: Partial<Job> = {}): Job => ({
  id,
  nodeId: 'n1',
  spec: { kind: 'exec', command: 'echo', args: ['hi'], cwd: '/w' },
  status: 'queued',
  createdAt,
  startedAt: null,
  endedAt: null,
  exitCode: null,
  cancelRequested: false,
  idempotencyKey: null,
  ...over,
});

const event = (jobId: string, seq: number, data = `l${seq}`): JobEvent => ({
  jobId,
  seq,
  at: '2026-01-01T00:00:00.000Z',
  stream: 'stdout',
  data,
});

describe('meshReducer', () => {
  it('is not "loaded" until the first snapshot, so no fake empty fleet is shown', () => {
    expect(initialMeshState.loaded).toBe(false);
    const next = meshReducer(initialMeshState, { type: 'snapshot', devices: [], jobs: [] });
    expect(next.loaded).toBe(true);
  });

  it('applies device upserts, telemetry and removals', () => {
    let s = meshReducer(initialMeshState, { type: 'snapshot', devices: [device('a')], jobs: [] });
    s = meshReducer(s, { type: 'device.upsert', device: device('b') });
    s = meshReducer(s, { type: 'device.upsert', device: device('a', { online: false }) });
    expect(s.devices.map((d) => [d.id, d.online])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    const telemetry: Telemetry = {
      at: '2026-01-01T00:00:00.000Z',
      cpuPercent: 12,
      memoryUsedBytes: 1,
      memoryTotalBytes: 2,
      loadAvg1m: null,
      gpus: [],
    };
    s = meshReducer(s, { type: 'device.telemetry', id: 'b', telemetry });
    expect(s.devices.find((d) => d.id === 'b')?.telemetry?.cpuPercent).toBe(12);
    expect(s.devices.find((d) => d.id === 'a')?.telemetry).toBeNull();
    s = meshReducer(s, { type: 'device.removed', id: 'a' });
    expect(s.devices.map((d) => d.id)).toEqual(['b']);
  });

  it('keeps jobs newest-first and updates in place', () => {
    let s = meshReducer(initialMeshState, {
      type: 'snapshot',
      devices: [],
      jobs: [job('old', '2026-01-01T00:00:00.000Z'), job('new', '2026-01-02T00:00:00.000Z')],
    });
    expect(s.jobs.map((j) => j.id)).toEqual(['new', 'old']);
    s = meshReducer(s, {
      type: 'job.upsert',
      job: job('old', '2026-01-01T00:00:00.000Z', { status: 'running' }),
    });
    s = meshReducer(s, { type: 'job.upsert', job: job('newest', '2026-01-03T00:00:00.000Z') });
    expect(s.jobs.map((j) => [j.id, j.status])).toEqual([
      ['newest', 'queued'],
      ['new', 'queued'],
      ['old', 'running'],
    ]);
  });

  it('merges output idempotently: duplicates, replays and out-of-order delivery all converge', () => {
    let s = initialMeshState;
    for (const seq of [3, 1, 2, 2, 1, 3])
      s = meshReducer(s, { type: 'job.event', event: event('j', seq) });
    expect(s.logs['j']!.map((e) => e.seq)).toEqual([1, 2, 3]);
    s = meshReducer(s, { type: 'logs.loaded', jobId: 'j', events: [event('j', 1), event('j', 4)] });
    expect(s.logs['j']!.map((e) => e.data)).toEqual(['l1', 'l2', 'l3', 'l4']);
  });

  it('a reconnect snapshot replaces devices and jobs but keeps already-loaded output', () => {
    let s = meshReducer(initialMeshState, { type: 'job.event', event: event('j', 1) });
    s = meshReducer(s, { type: 'snapshot', devices: [device('a')], jobs: [] });
    expect(s.logs['j']).toHaveLength(1);
    expect(s.devices).toHaveLength(1);
  });

  it('bounds memory for very chatty jobs by dropping the oldest lines', () => {
    const many = Array.from({ length: MAX_EVENTS_PER_JOB + 50 }, (_, i) => event('j', i + 1));
    const merged = mergeEvents([], many);
    expect(merged).toHaveLength(MAX_EVENTS_PER_JOB);
    expect(merged[0]!.seq).toBe(51);
    expect(merged.at(-1)!.seq).toBe(MAX_EVENTS_PER_JOB + 50);
  });
});

describe('describeJob', () => {
  it('summarises every job kind', () => {
    expect(describeJob(job('a', 'x'))).toBe('echo hi');
    expect(
      describeJob({ spec: { kind: 'bootstrap.install', toolId: 'git', methodId: 'apt' } }),
    ).toBe('Install git (apt)');
    expect(describeJob({ spec: { kind: 'bootstrap.pullModel', model: 'llama3' } })).toBe(
      'Pull model llama3',
    );
  });
});

describe('reconnectDelay', () => {
  it('backs off exponentially with jitter, never below 500 ms or above 10 s', () => {
    expect(reconnectDelay(0, () => 0)).toBe(500);
    expect(reconnectDelay(10, () => 1)).toBe(10_000);
    for (let attempt = 0; attempt < 12; attempt++) {
      const d = reconnectDelay(attempt, Math.random);
      expect(d).toBeGreaterThanOrEqual(500);
      expect(d).toBeLessThanOrEqual(10_000);
    }
  });
});
