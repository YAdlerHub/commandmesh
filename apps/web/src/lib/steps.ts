import type { Task, TaskStatus } from './contract.ts';

/** Maps workflow node ids to their latest status, based on a task's `steps` (id = node id). */
export function nodeStatusesFromTask(task: Task | undefined): Map<string, TaskStatus> {
  const map = new Map<string, TaskStatus>();
  if (!task || !Array.isArray(task.steps)) return map;
  for (const step of task.steps) {
    if (step && typeof step.id === 'string') map.set(step.id, step.status);
  }
  return map;
}

/** Most recent task for a workflow (by createdAt), or undefined when it has never run. */
export function latestRunForWorkflow(tasks: readonly Task[], workflowId: string): Task | undefined {
  let best: Task | undefined;
  for (const t of tasks) {
    if (t.workflowId !== workflowId) continue;
    if (!best || Date.parse(t.createdAt) >= Date.parse(best.createdAt)) best = t;
  }
  return best;
}

export const OPEN_STATUSES: ReadonlySet<TaskStatus> = new Set([
  'queued',
  'running',
  'pending_approval',
]);
