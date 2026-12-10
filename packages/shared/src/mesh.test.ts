import { describe, expect, it } from 'vitest';
import {
  CoreToNodeSchema,
  DispatchRequestSchema,
  JobEventSchema,
  JobSpecSchema,
  NodeToCoreSchema,
  PairRequestSchema,
  TelemetrySchema,
  UiEventSchema,
} from './index.js';

const at = '2026-01-01T00:00:00.000Z';

describe('mesh contracts', () => {
  it('defaults exec args to [] and rejects an empty command', () => {
    const spec = JobSpecSchema.parse({ kind: 'exec', command: 'node', cwd: '/work' });
    expect(spec).toMatchObject({ args: [] });
    expect(JobSpecSchema.safeParse({ kind: 'exec', command: '', cwd: '/w' }).success).toBe(false);
  });

  it('bootstrap specs carry ids only, never a free-form command (the node owns the command)', () => {
    const spec = JobSpecSchema.parse({
      kind: 'bootstrap.install',
      toolId: 'gemini',
      methodId: 'npm',
    });
    expect(Object.keys(spec).sort()).toEqual(['kind', 'methodId', 'toolId']);
    expect(
      JobSpecSchema.safeParse({
        kind: 'bootstrap.install',
        toolId: 'x',
        methodId: 'y',
        command: 'rm -rf /',
      }).success,
    ).toBe(true); // unknown keys are stripped, not honoured
    expect(
      'command' in
        JobSpecSchema.parse({
          kind: 'bootstrap.install',
          toolId: 'x',
          methodId: 'y',
          command: 'rm',
        }),
    ).toBe(false);
  });

  it('job events require a positive seq (replay idempotency key)', () => {
    const base = { jobId: 'j', at, stream: 'stdout', data: 'hi' };
    expect(JobEventSchema.safeParse({ ...base, seq: 1 }).success).toBe(true);
    expect(JobEventSchema.safeParse({ ...base, seq: 0 }).success).toBe(false);
    expect(JobEventSchema.safeParse({ ...base, seq: 1.5 }).success).toBe(false);
  });

  it('telemetry never accepts out-of-range percentages and allows null load average', () => {
    const t = {
      at,
      cpuPercent: 10,
      memoryUsedBytes: 1,
      memoryTotalBytes: 2,
      loadAvg1m: null,
      gpus: [],
    };
    expect(TelemetrySchema.safeParse(t).success).toBe(true);
    expect(TelemetrySchema.safeParse({ ...t, cpuPercent: 101 }).success).toBe(false);
  });

  it('discriminates node/core/ui messages by type and rejects unknown types', () => {
    expect(NodeToCoreSchema.safeParse({ type: 'pong' }).success).toBe(true);
    expect(NodeToCoreSchema.safeParse({ type: 'nope' }).success).toBe(false);
    expect(CoreToNodeSchema.safeParse({ type: 'job.cancel', jobId: 'j' }).success).toBe(true);
    expect(UiEventSchema.safeParse({ type: 'device.removed', id: 'd' }).success).toBe(true);
  });

  it('validates pairing and dispatch requests', () => {
    expect(
      PairRequestSchema.safeParse({ code: 'ABCD-2345', name: '  ', kind: 'node' }).success,
    ).toBe(false);
    expect(
      PairRequestSchema.safeParse({ code: 'ABCD-2345', name: 'Desk PC', kind: 'node' }).success,
    ).toBe(true);
    expect(
      DispatchRequestSchema.safeParse({
        nodeId: 'n',
        spec: { kind: 'bootstrap.pullModel', model: 'llama3' },
      }).success,
    ).toBe(true);
  });
});

describe('decodeFrame', () => {
  it('decodes strings, buffers, array buffers and fragmented buffers', async () => {
    const { decodeFrame } = await import('./frames.js');
    const text = '{"type":"pong","n":"héllo ✓"}';
    const bytes = new TextEncoder().encode(text);
    expect(decodeFrame(text)).toBe(text);
    expect(decodeFrame(Buffer.from(text))).toBe(text);
    expect(
      decodeFrame(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
    ).toBe(text);
    expect(decodeFrame([Buffer.from('{"a":'), Buffer.from('1}')])).toBe('{"a":1}');
  });
});
