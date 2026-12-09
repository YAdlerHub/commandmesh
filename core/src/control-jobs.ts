import { randomUUID } from 'node:crypto';
import { setImmediate as tick, setTimeout as delay } from 'node:timers/promises';
import type { NodeInfo, Note, Task, TaskInput, Workflow, WorkflowInput } from '@aetheros/shared';
import { ControlError } from './control-errors.js';
import type { Mesh } from './mesh.js';
import type { Store } from './store.js';

const now = () => new Date().toISOString();
const missing = (name: string) => new ControlError(404, 'not_found', name + ' not found.');
const conflict = (message: string) => new ControlError(409, 'invalid_transition', message);
const terminal = new Set<Task['status']>(['done', 'cancelled', 'failed']);
function orderGraph(input: WorkflowInput) {
  const ids = new Set(input.nodes.map((n) => n.id));
  const seenEdges = new Set<string>();
  const seenPairs = new Set<string>();
  const invalid = () =>
    new ControlError(
      400,
      'invalid_graph',
      'Use distinct node and edge IDs, valid endpoints, and no cycles.',
    );
  if (ids.size !== input.nodes.length) throw invalid();
  for (const e of input.edges) {
    const pair = JSON.stringify([e.source, e.target]);
    if (!ids.has(e.source) || !ids.has(e.target) || seenEdges.has(e.id) || seenPairs.has(pair))
      throw invalid();
    seenEdges.add(e.id);
    seenPairs.add(pair);
  }
  const ordered: Workflow['nodes'] = [];
  const done = new Set<string>();
  while (ordered.length < ids.size) {
    const next = input.nodes.find(
      (n) => !done.has(n.id) && input.edges.every((e) => e.target !== n.id || done.has(e.source)),
    );
    if (!next) throw invalid();
    ordered.push(next);
    done.add(next.id);
  }
  return ordered;
}

export class Jobs {
  private readonly active = new Map<string, { controller: AbortController; work: Promise<void> }>();
  private shutting = false;
  constructor(
    private store: Store,
    private mesh: Mesh,
    private scan: () => Promise<NodeInfo>,
  ) {
    // Never replay potentially completed effects after an unclean shutdown. A durable approval
    // pauses at a known step boundary and can resume using its original immutable DAG snapshot.
    for (const t of store.list<Task>('tasks'))
      if (t.status === 'running' || t.status === 'queued') {
        t.status = 'failed';
        t.output = 'Interrupted by a control-plane restart; start a new run.';
        this.endSteps(t, 'failed');
        this.save(t);
      }
  }
  private save(t: Task) {
    t.updatedAt = now();
    this.store.put('tasks', t);
    if (terminal.has(t.status)) this.store.remove('runs', t.id);
    this.mesh.changed();
    return t;
  }
  private endSteps(t: Task, status: 'cancelled' | 'failed') {
    for (const s of t.steps ?? [])
      if (!terminal.has(s.status))
        s.status = status === 'failed' && s.status === 'running' ? 'failed' : 'cancelled';
  }
  private require(id: string) {
    const t = this.store.get<Task>('tasks', id);
    if (!t) throw missing('Task');
    return t;
  }
  private async target(nodeId?: string) {
    if (!nodeId) return;
    if (this.store.get<NodeInfo>('nodes', nodeId)) {
      if (!this.mesh.online(nodeId))
        throw new ControlError(409, 'node_offline', 'Target node is offline.');
    } else if ((await this.scan()).id !== nodeId) throw missing('Target node');
  }
  async create(input: TaskInput) {
    await this.target(input.nodeId);
    const kind = input.kind ?? 'manual';
    const t: Task = {
      id: randomUUID(),
      title: input.title,
      kind,
      nodeId: input.nodeId,
      branch: input.branch,
      prUrl: input.prUrl,
      status: input.requireApproval || kind === 'manual' ? 'pending_approval' : 'queued',
      createdAt: now(),
      updatedAt: now(),
    };
    this.save(t);
    if (t.status === 'queued') this.schedule(t.id);
    return t;
  }
  workflow(input: WorkflowInput): Workflow {
    orderGraph(input);
    const w: Workflow = { ...input, id: input.id ?? randomUUID(), updatedAt: now() };
    this.store.put('workflows', w);
    this.mesh.changed();
    return w;
  }
  async run(id: string, nodeId?: string): Promise<Task> {
    const w = this.store.get<Workflow>('workflows', id);
    if (!w) throw missing('Workflow');
    await this.target(nodeId);
    const t: Task = {
      id: randomUUID(),
      kind: 'workflow',
      title: w.name,
      workflowId: id,
      nodeId,
      status: 'queued',
      createdAt: now(),
      updatedAt: now(),
      steps: orderGraph(w).map((n) => ({ id: n.id, label: n.label, status: 'queued' })),
    };
    this.store.transaction(() => {
      this.store.put('runs', { ...w, id: t.id });
      this.store.put('tasks', t);
    });
    this.mesh.changed();
    this.schedule(t.id);
    return t;
  }
  cancel(id: string, reason = 'Cancelled by operator.') {
    const t = this.require(id);
    if (terminal.has(t.status)) throw conflict('Task is already finished.');
    this.active.get(id)?.controller.abort();
    t.status = 'cancelled';
    t.output = reason;
    this.endSteps(t, 'cancelled');
    return this.save(t);
  }
  decide(id: string, approval: 'approve' | 'reject') {
    const t = this.require(id);
    if (t.status !== 'pending_approval') throw conflict('Task is not waiting for approval.');
    if (approval === 'reject') return this.cancel(id, 'Rejected by operator.');
    if (t.kind === 'manual') {
      t.status = 'done';
      t.output = 'Marked complete by operator.';
      return this.save(t);
    }
    const gate = t.steps?.find((s) => s.status === 'pending_approval');
    if (gate) {
      gate.status = 'done';
      gate.output = 'Approved by operator.';
    }
    t.status = 'queued';
    this.save(t);
    this.schedule(id);
    return t;
  }
  private async inventory(nodeId: string | undefined, signal: AbortSignal) {
    if (nodeId && this.store.get<NodeInfo>('nodes', nodeId))
      return this.mesh.inventory(nodeId, signal);
    const n = await this.scan();
    if (nodeId && n.id !== nodeId) throw new Error('Target node no longer paired.');
    return JSON.stringify(n, null, 2);
  }
  private schedule(id: string) {
    const controller = new AbortController();
    const { signal } = controller;
    const work = (async () => {
      await tick();
      if (signal.aborted || this.shutting) return;
      const t = this.require(id);
      if (t.status !== 'queued') return;
      try {
        t.status = 'running';
        this.save(t);
        if (t.kind !== 'workflow') {
          t.output = await this.inventory(t.nodeId, signal);
        } else {
          const w = this.store.get<Workflow>('runs', id);
          if (!w) throw new Error('No workflow snapshot.');
          for (const step of t.steps ?? []) {
            if (step.status === 'done') continue;
            signal.throwIfAborted();
            const node = w.nodes.find((n) => n.id === step.id)!;
            if (node.kind === 'approval') {
              step.status = 'pending_approval';
              t.status = 'pending_approval';
              this.save(t);
              return;
            }
            step.status = 'running';
            this.save(t);
            if (node.kind === 'inventory') step.output = await this.inventory(t.nodeId, signal);
            if (node.kind === 'delay') {
              const ms = /^\d+$/.test(node.text ?? '')
                ? Math.min(30_000, Math.max(1, Number(node.text)))
                : 1000;
              await delay(ms, undefined, { signal });
              step.output = `Waited ${ms} ms.`;
            }
            if (node.kind === 'note') {
              const note: Note = {
                id: randomUUID(),
                title: node.label,
                body: node.text?.trim() || 'Captured by ' + w.name,
                createdAt: now(),
                updatedAt: now(),
              };
              this.store.note(note);
              step.output = 'Saved note: ' + note.id;
            }
            signal.throwIfAborted();
            step.status = 'done';
            this.save(t);
            await tick();
          }
          t.output = 'Workflow completed.';
        }
        signal.throwIfAborted();
        t.status = 'done';
        this.save(t);
      } catch (error) {
        if (signal.aborted || this.shutting) return;
        this.endSteps(t, 'failed');
        t.status = 'failed';
        t.output =
          error instanceof Error &&
          [
            'Target node is offline.',
            'Node disconnected.',
            'Inventory cancelled or timed out.',
            'Target node no longer paired.',
          ].includes(error.message)
            ? error.message
            : 'The job could not be completed.';
        this.save(t);
      }
    })().finally(() => {
      if (this.active.get(id)?.controller === controller) this.active.delete(id);
    });
    this.active.set(id, { controller, work });
  }
  async close() {
    this.shutting = true;
    for (const { controller } of this.active.values()) controller.abort();
    await Promise.allSettled([...this.active.values()].map((job) => job.work));
  }
}
