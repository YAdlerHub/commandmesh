import type {
  TaskStatus,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeKind,
} from './contract.ts';

export const KIND_LABEL: Record<WorkflowNodeKind, string> = {
  inventory: 'Inventory scan',
  approval: 'Approval gate',
  note: 'Note',
  delay: 'Delay',
};

/** What the free-form `text` field means for each step kind. */
export const KIND_TEXT_HINT: Record<
  WorkflowNodeKind,
  { label: string; placeholder: string } | undefined
> = {
  // Inventory steps take no text: the target node is chosen when the workflow is run.
  inventory: undefined,
  approval: { label: 'Message shown to the approver', placeholder: 'Approve to continue' },
  note: { label: 'Note text', placeholder: 'What this step records' },
  delay: { label: 'Seconds to wait (optional)', placeholder: '5' },
};

export interface GraphNode {
  id: string;
  label: string;
  kind: WorkflowNodeKind;
  x: number;
  y: number;
  text?: string;
}

/** Returns true when adding `source -> target` to `edges` would create a cycle. */
export function wouldCreateCycle(
  edges: readonly Pick<WorkflowEdge, 'source' | 'target'>[],
  source: string,
  target: string,
): boolean {
  if (source === target) return true;
  // A cycle appears iff `source` is already reachable from `target`.
  const next = new Map<string, string[]>();
  for (const e of edges) next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
  const seen = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const cur = stack.pop() as string;
    if (cur === source) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    stack.push(...(next.get(cur) ?? []));
  }
  return false;
}

export function hasCycle(
  nodes: readonly Pick<WorkflowNode, 'id'>[],
  edges: readonly Pick<WorkflowEdge, 'source' | 'target'>[],
): boolean {
  const indegree = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const next = new Map<string, string[]>();
  for (const e of edges) {
    if (!indegree.has(e.source) || !indegree.has(e.target)) continue;
    indegree.set(e.target, (indegree.get(e.target) ?? 0) + 1);
    next.set(e.source, [...(next.get(e.source) ?? []), e.target]);
  }
  const queue = [...indegree.entries()].filter(([, d]) => d === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length > 0) {
    const id = queue.shift() as string;
    visited += 1;
    for (const t of next.get(id) ?? []) {
      const d = (indegree.get(t) ?? 0) - 1;
      indegree.set(t, d);
      if (d === 0) queue.push(t);
    }
  }
  return visited !== nodes.length;
}

/** Reasons a workflow cannot be saved or run; empty when valid. */
export function validateWorkflow(
  name: string,
  nodes: readonly GraphNode[],
  edges: readonly WorkflowEdge[],
): string[] {
  const problems: string[] = [];
  if (!name.trim()) problems.push('Give the workflow a name.');
  if (nodes.length === 0) problems.push('Add at least one step.');
  if (nodes.length > 40) problems.push('A workflow can have at most 40 steps.');
  if (nodes.some((n) => !n.label.trim())) problems.push('Every step needs a label.');
  if (nodes.some((n) => n.kind === 'delay' && n.text && !/^\d+(\.\d+)?$/.test(n.text.trim()))) {
    problems.push('A delay step needs a number of seconds.');
  }
  if (hasCycle(nodes, edges)) problems.push('Steps must not loop back on themselves.');
  return problems;
}

export function newNodeId(): string {
  return `n-${Math.random().toString(36).slice(2, 10)}`;
}

export function edgeId(source: string, target: string): string {
  return `e-${source}-${target}`;
}

/** Stable serialisation used to detect unsaved changes (ignores selection, size, etc.). */
export function serializeGraph(
  name: string,
  nodes: readonly GraphNode[],
  edges: readonly Pick<WorkflowEdge, 'source' | 'target'>[],
): string {
  return JSON.stringify({
    name: name.trim(),
    nodes: [...nodes]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((n) => ({
        id: n.id,
        label: n.label,
        kind: n.kind,
        x: Math.round(n.x),
        y: Math.round(n.y),
        text: n.text ?? '',
      })),
    edges: edges.map((e) => `${e.source}>${e.target}`).sort(),
  });
}

export function toGraphNodes(workflow: Workflow): GraphNode[] {
  return workflow.nodes.map((n) => ({ ...n }));
}

/** Position a new step to the right of the current rightmost one so it never lands on top. */
export function nextPosition(nodes: readonly GraphNode[]): { x: number; y: number } {
  if (nodes.length === 0) return { x: 40, y: 80 };
  const last = nodes.reduce((a, b) => (b.x > a.x ? b : a));
  return { x: last.x + 220, y: last.y };
}

export const NODE_STATUS_STYLE: Record<TaskStatus | 'idle', string> = {
  idle: 'border-line',
  queued: 'border-muted',
  running: 'border-cobalt',
  pending_approval: 'border-warn',
  done: 'border-ok',
  failed: 'border-danger',
  cancelled: 'border-muted',
};
