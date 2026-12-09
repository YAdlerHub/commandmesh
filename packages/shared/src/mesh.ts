import { z } from 'zod';

/* ───────────────────────── Devices, hardware, tools ───────────────────────── */

export const DeviceKindSchema = z.enum(['node', 'mobile']);
export type DeviceKind = z.infer<typeof DeviceKindSchema>;

export const InstallMethodSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /** Exact command shown to the user before anything runs. Informational: the node owns execution. */
  command: z.string().min(1),
  requiresElevation: z.boolean(),
});
export type InstallMethod = z.infer<typeof InstallMethodSchema>;

export const ToolCategorySchema = z.enum([
  'runtime',
  'cli-agent',
  'vcs',
  'container',
  'model-runtime',
]);

export const ToolInfoSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: ToolCategorySchema,
  status: z.enum(['installed', 'missing']),
  version: z.string().nullable(),
  path: z.string().nullable(),
  /** Install methods this node can actually run for this tool on its OS. Empty = manual install only. */
  methods: z.array(InstallMethodSchema),
  /** Honest flag for facts we could not verify (e.g. a CLI whose binary name is not confirmed). */
  note: z.string().nullable(),
});
export type ToolInfo = z.infer<typeof ToolInfoSchema>;

export const GpuInfoSchema = z.object({
  name: z.string().min(1),
  vramBytes: z.number().int().nonnegative().nullable(),
  driver: z.string().nullable(),
});

export const OllamaStateSchema = z.object({
  reachable: z.boolean(),
  models: z.array(
    z.object({ name: z.string(), sizeBytes: z.number().int().nonnegative().nullable() }),
  ),
});

export const NodeInfoSchema = z.object({
  hostname: z.string().min(1),
  platform: z.string().min(1),
  arch: z.string().min(1),
  osRelease: z.string(),
  agentVersion: z.string().min(1),
  hardware: z.object({
    cpuModel: z.string(),
    cpuCores: z.number().int().positive(),
    memoryTotalBytes: z.number().int().positive(),
    gpus: z.array(GpuInfoSchema),
  }),
  tools: z.array(ToolInfoSchema),
  ollama: OllamaStateSchema,
  /** Directories jobs may run in. Anything outside is refused by the node itself. */
  allowedRoots: z.array(z.string()),
});
export type NodeInfo = z.infer<typeof NodeInfoSchema>;

export const TelemetrySchema = z.object({
  at: z.iso.datetime(),
  cpuPercent: z.number().min(0).max(100),
  memoryUsedBytes: z.number().int().nonnegative(),
  memoryTotalBytes: z.number().int().positive(),
  /** null where the OS has no load average (Windows) — never a fabricated 0. */
  loadAvg1m: z.number().nonnegative().nullable(),
  gpus: z.array(
    z.object({
      name: z.string(),
      utilizationPercent: z.number().min(0).max(100).nullable(),
      memoryUsedBytes: z.number().int().nonnegative().nullable(),
    }),
  ),
});
export type Telemetry = z.infer<typeof TelemetrySchema>;

/* ───────────────────────────────── Jobs ───────────────────────────────── */

export const JobSpecSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('exec'),
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    /** Absolute directory. Must resolve inside one of the node's allowed roots. */
    cwd: z.string().min(1),
    /** Run inside a throwaway Git worktree of `repo` (itself inside an allowed root). */
    worktree: z.object({ repo: z.string().min(1), ref: z.string().min(1).optional() }).optional(),
    timeoutSeconds: z.number().int().positive().max(86_400).optional(),
  }),
  /** Install/update a known tool. The node looks the command up itself; the core cannot inject one. */
  z.object({
    kind: z.literal('bootstrap.install'),
    toolId: z.string().min(1),
    methodId: z.string().min(1),
  }),
  z.object({ kind: z.literal('bootstrap.pullModel'), model: z.string().min(1) }),
]);
export type JobSpec = z.infer<typeof JobSpecSchema>;

export const JobStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']);
export type JobStatus = z.infer<typeof JobStatusSchema>;
export const TERMINAL_JOB_STATUSES: ReadonlySet<JobStatus> = new Set([
  'succeeded',
  'failed',
  'cancelled',
]);

export const JobSchema = z.object({
  id: z.string().min(1),
  nodeId: z.string().min(1),
  spec: JobSpecSchema,
  status: JobStatusSchema,
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime().nullable(),
  endedAt: z.iso.datetime().nullable(),
  exitCode: z.number().int().nullable(),
  cancelRequested: z.boolean(),
  idempotencyKey: z.string().nullable(),
});
export type Job = z.infer<typeof JobSchema>;

export const JobEventSchema = z.object({
  jobId: z.string().min(1),
  /** Monotonic per job, starting at 1. (jobId, seq) is the idempotency key for replay. */
  seq: z.number().int().positive(),
  at: z.iso.datetime(),
  stream: z.enum(['stdout', 'stderr', 'system']),
  data: z.string(),
});
export type JobEvent = z.infer<typeof JobEventSchema>;

/* ─────────────────────── /ws/mesh: node ⇄ core protocol ─────────────────────── */

export const NodeToCoreSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    info: NodeInfoSchema,
    /** Jobs the node still holds events for, with the last seq it produced. Enables reconnect replay. */
    resume: z.array(z.object({ jobId: z.string(), lastSeq: z.number().int().nonnegative() })),
    runningJobIds: z.array(z.string()),
  }),
  z.object({ type: z.literal('info'), info: NodeInfoSchema }),
  z.object({ type: z.literal('telemetry'), telemetry: TelemetrySchema }),
  z.object({ type: z.literal('job.started'), jobId: z.string(), at: z.iso.datetime() }),
  z.object({ type: z.literal('job.event'), event: JobEventSchema }),
  z.object({
    type: z.literal('job.finished'),
    jobId: z.string(),
    status: z.enum(['succeeded', 'failed', 'cancelled']),
    exitCode: z.number().int().nullable(),
    at: z.iso.datetime(),
  }),
  z.object({ type: z.literal('pong') }),
]);
export type NodeToCore = z.infer<typeof NodeToCoreSchema>;

export const CoreToNodeSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    deviceId: z.string(),
    /** Highest seq the core has durably stored per job; the node resends anything above it. */
    ackedSeq: z.record(z.string(), z.number().int().nonnegative()),
    serverTime: z.iso.datetime(),
  }),
  z.object({ type: z.literal('job.dispatch'), jobId: z.string(), spec: JobSpecSchema }),
  z.object({ type: z.literal('job.cancel'), jobId: z.string() }),
  z.object({ type: z.literal('rescan') }),
  z.object({ type: z.literal('ping') }),
]);
export type CoreToNode = z.infer<typeof CoreToNodeSchema>;

/** Close codes the core uses on /ws/mesh. */
export const MESH_CLOSE = {
  REVOKED: 4001,
  UNAUTHORIZED: 4401,
  PROTOCOL: 4400,
  REPLACED: 4409,
} as const;

/* ───────────────────────────── REST + UI socket ───────────────────────────── */

export const MESH_WS_PATH = '/ws/mesh';
export const UI_WS_PATH = '/ws/ui';
export const MESH_API = {
  devices: '/api/v1/mesh/devices',
  pairing: '/api/v1/mesh/pairing',
  pair: '/api/v1/mesh/pair',
  jobs: '/api/v1/mesh/jobs',
} as const;

export const DeviceViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: DeviceKindSchema,
  online: z.boolean(),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime().nullable(),
  info: NodeInfoSchema.nullable(),
  telemetry: TelemetrySchema.nullable(),
});
export type DeviceView = z.infer<typeof DeviceViewSchema>;

export const CreatePairingResponseSchema = z.object({
  /** Human-typable, single-use. */
  code: z.string(),
  expiresAt: z.iso.datetime(),
  /** Encodes the daemon URL + code; rendered as a QR for phones, pasted as a command for PCs. */
  pairUrl: z.string(),
});
export type CreatePairingResponse = z.infer<typeof CreatePairingResponseSchema>;

export const PairRequestSchema = z.object({
  code: z.string().min(1),
  name: z.string().trim().min(1).max(64),
  kind: DeviceKindSchema,
});
export type PairRequest = z.infer<typeof PairRequestSchema>;

export const PairResponseSchema = z.object({
  deviceId: z.string(),
  /** Shown exactly once. Only a SHA-256 of it is stored. */
  token: z.string(),
});
export type PairResponse = z.infer<typeof PairResponseSchema>;

export const DispatchRequestSchema = z.object({
  nodeId: z.string().min(1),
  spec: JobSpecSchema,
  idempotencyKey: z.string().min(1).max(128).optional(),
});
export type DispatchRequest = z.infer<typeof DispatchRequestSchema>;

export const UiEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('snapshot'),
    devices: z.array(DeviceViewSchema),
    jobs: z.array(JobSchema),
  }),
  z.object({ type: z.literal('device.upsert'), device: DeviceViewSchema }),
  z.object({ type: z.literal('device.removed'), id: z.string() }),
  z.object({ type: z.literal('device.telemetry'), id: z.string(), telemetry: TelemetrySchema }),
  z.object({ type: z.literal('job.upsert'), job: JobSchema }),
  z.object({ type: z.literal('job.event'), event: JobEventSchema }),
]);
export type UiEvent = z.infer<typeof UiEventSchema>;

export const ApiErrorSchema = z.object({ error: z.string(), message: z.string() });
export type ApiError = z.infer<typeof ApiErrorSchema>;
