/**
 * Control-plane API contract as consumed by the web app. Domain types come from the shared
 * package (`packages/shared/src/control.ts`); only UI/runtime-management shapes that the shared
 * package does not own are declared here.
 */
import type { PairBundle, TaskStatus } from '@aetheros/shared';

export type {
  ControlState,
  DeviceInfo,
  Message,
  NodeInfo,
  Note,
  PairBundle as Pairing,
  ProviderInfo,
  Task,
  TaskInput,
  TaskStatus,
  TaskStep,
  ToolInfo,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
} from '@aetheros/shared';

export type WorkflowNodeKind = 'inventory' | 'approval' | 'note' | 'delay';
export const WORKFLOW_NODE_KINDS: readonly WorkflowNodeKind[] = [
  'inventory',
  'approval',
  'note',
  'delay',
];

export const TASK_STATUSES: readonly TaskStatus[] = [
  'queued',
  'running',
  'pending_approval',
  'done',
  'failed',
  'cancelled',
];

export interface RuntimeOption {
  id: string;
  name: string;
  action: 'install' | 'update';
  available: boolean;
  reason?: string;
}

export interface RuntimeConfig {
  workspaceDir: string;
  vault: { available: boolean; configured: string[] };
  options: RuntimeOption[];
  terminalAvailable?: boolean;
  terminalReason?: string;
}

export interface RuntimeDiff {
  branch: string;
  status: string;
  diff: string;
}

export type { PairBundle };

export interface RuntimeJob {
  id: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  output?: string;
}

export interface ScrapeResult {
  url: string;
  title: string;
  text: string;
}
