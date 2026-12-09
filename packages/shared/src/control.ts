import { z } from 'zod';

const id = z.string().min(1).max(128);
const stamp = z.iso.datetime();
const httpUrl = z.url({ protocol: /^https?$/ });

export const ProviderIdSchema = z.enum([
  'local',
  'ollama',
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
  'codex-cli',
  'claude-cli',
  'gemini-cli',
  'antigravity-cli',
]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;
export const CloudProviderIdSchema = z.enum(['openai', 'anthropic', 'gemini', 'openrouter']);
export type CloudProviderId = z.infer<typeof CloudProviderIdSchema>;

export const ChatInputSchema = z.object({
  provider: ProviderIdSchema.optional(),
  model: z.string().trim().min(1).max(200).optional(),
  prompt: z.string().trim().min(1).max(24_000),
});
export type ChatInput = z.infer<typeof ChatInputSchema>;

export const ProviderInfoSchema = z.object({
  id: ProviderIdSchema,
  name: z.string(),
  description: z.string(),
  available: z.boolean(),
  models: z.array(z.string()),
  kind: z.enum(['built-in', 'local', 'cloud', 'cli']).optional(),
  configured: z.boolean().optional(),
});
export type ProviderInfo = z.infer<typeof ProviderInfoSchema>;

export const ToolInfoSchema = z.object({
  id,
  name: z.string().min(1).max(100),
  installed: z.boolean(),
  version: z.string().max(120).optional(),
});
export type ToolInfo = z.infer<typeof ToolInfoSchema>;

export const NodeInfoSchema = z.object({
  id,
  name: z.string().min(1).max(120),
  platform: z.string().min(1).max(40),
  arch: z.string().min(1).max(20),
  cpu: z.string().max(160),
  cores: z.number().int().positive(),
  ramTotal: z.number().nonnegative(),
  ramFree: z.number().nonnegative(),
  uptimeSeconds: z.number().nonnegative(),
  tools: z.array(ToolInfoSchema).max(60),
  gpus: z
    .array(
      z.object({ name: z.string().max(160), memoryBytes: z.number().nonnegative().optional() }),
    )
    .max(16)
    .optional(),
  models: z.array(z.string().max(200)).max(150).optional(),
  online: z.boolean().optional(),
  lastSeenAt: stamp.optional(),
});
export type NodeInfo = z.infer<typeof NodeInfoSchema>;

export const TaskStatusSchema = z.enum([
  'queued',
  'running',
  'pending_approval',
  'done',
  'failed',
  'cancelled',
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;
export const TaskStepSchema = z.object({
  id,
  label: z.string(),
  status: TaskStatusSchema,
  output: z.string().optional(),
});
export type TaskStep = z.infer<typeof TaskStepSchema>;

export const TaskSchema = z.object({
  id,
  title: z.string(),
  status: TaskStatusSchema,
  kind: z.enum(['manual', 'inventory', 'workflow']),
  nodeId: id.optional(),
  createdAt: stamp,
  updatedAt: stamp,
  output: z.string().optional(),
  branch: z.string().optional(),
  prUrl: httpUrl.optional(),
  workflowId: id.optional(),
  steps: z.array(TaskStepSchema).optional(),
});
export type Task = z.infer<typeof TaskSchema>;
export const TaskInputSchema = z.object({
  title: z.string().trim().min(1).max(180),
  kind: z.enum(['manual', 'inventory']).optional(),
  nodeId: id.optional(),
  requireApproval: z.boolean().optional(),
  branch: z.string().trim().min(1).max(200).optional(),
  prUrl: httpUrl.optional(),
});
export type TaskInput = z.infer<typeof TaskInputSchema>;
export const TaskDecisionSchema = z.object({ decision: z.enum(['approve', 'reject']) });

export const NoteInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(30_000),
  sourceUrl: httpUrl.optional(),
});
export type NoteInput = z.infer<typeof NoteInputSchema>;
export const NoteSchema = NoteInputSchema.extend({
  id,
  createdAt: stamp,
  updatedAt: stamp,
});
export type Note = z.infer<typeof NoteSchema>;

export const MessageSchema = z.object({
  id,
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  provider: z.string(),
  model: z.string().optional(),
  createdAt: stamp,
  usage: z
    .object({
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
      cachedInputTokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
});
export type Message = z.infer<typeof MessageSchema>;

export const WorkflowNodeSchema = z.object({
  id,
  label: z.string().trim().min(1).max(130),
  kind: z.enum(['inventory', 'approval', 'note', 'delay']),
  x: z.number().finite(),
  y: z.number().finite(),
  text: z.string().max(4000).optional(),
});
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;
export const WorkflowEdgeSchema = z.object({ id, source: id, target: id });
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;
export const WorkflowInputSchema = z.object({
  id: id.optional(),
  name: z.string().trim().min(1).max(120),
  nodes: z.array(WorkflowNodeSchema).min(1).max(40),
  edges: z.array(WorkflowEdgeSchema).max(120),
});
export type WorkflowInput = z.infer<typeof WorkflowInputSchema>;
export const WorkflowSchema = WorkflowInputSchema.extend({ id, updatedAt: stamp });
export type Workflow = z.infer<typeof WorkflowSchema>;

export const DeviceInfoSchema = z.object({
  id,
  name: z.string().min(1).max(100),
  createdAt: stamp,
  lastSeenAt: stamp.optional(),
  kind: z.enum(['mobile', 'node']).optional(),
});
export type DeviceInfo = z.infer<typeof DeviceInfoSchema>;

export const ControlStateSchema = z.object({
  nodes: z.array(NodeInfoSchema),
  tasks: z.array(TaskSchema),
  notes: z.array(NoteSchema),
  messages: z.array(MessageSchema),
  workflows: z.array(WorkflowSchema),
  devices: z.array(DeviceInfoSchema),
});
export type ControlState = z.infer<typeof ControlStateSchema>;

export const PairBundleSchema = z.object({
  url: z.url({ protocol: /^https$/ }),
  code: z.string().min(6).max(120),
  fingerprint: z.string().regex(/^[\da-f]{64}$/i),
  expiresAt: stamp.optional(),
});
export type PairBundle = z.infer<typeof PairBundleSchema>;
export const PairInputSchema = z.object({
  code: z.string().trim().min(6).max(120),
  deviceName: z.string().trim().min(1).max(100),
});
export const PairResultSchema = z.object({ token: z.string().min(32), deviceId: id });
export type PairResult = z.infer<typeof PairResultSchema>;

export const NodeMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('node.inventory'), node: NodeInfoSchema }),
  z.object({ type: z.literal('node.result'), jobId: id, output: z.string().max(24_000) }),
]);
export type NodeMessage = z.infer<typeof NodeMessageSchema>;
export const InventoryJobSchema = z.object({
  type: z.literal('node.job'),
  jobId: id,
  kind: z.literal('inventory'),
});
