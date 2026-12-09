import {
  addEdge,
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { StateGate } from '../components/StateGate.tsx';
import { ErrorNote, StatusBadge, Tag } from '../components/ui.tsx';
import { api, describeError } from '../lib/api.ts';
import {
  WORKFLOW_NODE_KINDS,
  type NodeInfo,
  type Task,
  type TaskStatus,
  type Workflow,
  type WorkflowNodeKind,
} from '../lib/contract.ts';
import { latestRunForWorkflow, nodeStatusesFromTask, OPEN_STATUSES } from '../lib/steps.ts';
import { useControl } from '../lib/store.tsx';
import {
  KIND_LABEL,
  KIND_TEXT_HINT,
  NODE_STATUS_STYLE,
  edgeId,
  newNodeId,
  nextPosition,
  serializeGraph,
  validateWorkflow,
  wouldCreateCycle,
  type GraphNode,
} from '../lib/workflowGraph.ts';

type StepData = {
  label: string;
  kind: WorkflowNodeKind;
  text: string;
  status?: TaskStatus;
};
type StepNode = Node<StepData, 'step'>;

function StepNodeView({ data, selected }: NodeProps<StepNode>) {
  const border = NODE_STATUS_STYLE[data.status ?? 'idle'];
  return (
    <div
      data-testid="flow-node"
      data-status={data.status ?? 'idle'}
      className={`w-44 rounded border-2 bg-gunmetal px-2.5 py-2 ${border} ${
        selected ? 'outline-2 outline-offset-2 outline-cobalt' : ''
      }`}
    >
      <Handle type="target" position={Position.Left} />
      <div className="text-[10px] font-medium uppercase tracking-wider text-muted">
        {KIND_LABEL[data.kind]}
      </div>
      <div className="mt-0.5 font-medium [overflow-wrap:anywhere]">{data.label}</div>
      {data.status ? (
        <div className="mt-1">
          <StatusBadge status={data.status} />
        </div>
      ) : null}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { step: StepNodeView };

function toFlowNodes(nodes: readonly GraphNode[]): StepNode[] {
  return nodes.map((n) => ({
    id: n.id,
    type: 'step',
    position: { x: n.x, y: n.y },
    data: { label: n.label, kind: n.kind, text: n.text ?? '' },
  }));
}

function toFlowEdges(edges: Workflow['edges']): Edge[] {
  return edges.map((e) => ({ id: e.id, source: e.source, target: e.target }));
}

function fromFlowNodes(nodes: readonly StepNode[]): GraphNode[] {
  return nodes.map((n) => ({
    id: n.id,
    label: n.data.label,
    kind: n.data.kind,
    x: n.position.x,
    y: n.position.y,
    ...(n.data.text ? { text: n.data.text } : {}),
  }));
}

export function WorkflowsView() {
  return (
    <StateGate>
      {(state, { offline }) => (
        <WorkflowsShell
          workflows={state.workflows}
          tasks={state.tasks}
          nodes={state.nodes}
          offline={offline}
        />
      )}
    </StateGate>
  );
}

function WorkflowsShell({
  workflows,
  tasks,
  nodes,
  offline,
}: {
  workflows: readonly Workflow[];
  tasks: readonly Task[];
  nodes: readonly NodeInfo[];
  offline: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('id') ?? undefined;
  const workflow = workflows.find((w) => w.id === selectedId);

  return (
    <div className="grid h-full min-h-0 grid-cols-1 md:grid-cols-[14rem_minmax(0,1fr)]">
      <aside
        aria-label="Saved workflows"
        className="flex min-h-0 flex-col gap-2 overflow-y-auto border-b border-line p-3 md:border-r md:border-b-0"
      >
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setParams({})}
          data-testid="button-new-workflow"
        >
          New workflow
        </button>
        {workflows.length === 0 ? (
          <p className="m-0 text-muted" data-testid="workflows-empty">
            No saved workflows. Build one on the canvas and save it.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="workflow-list">
            {workflows.map((w) => {
              const run = latestRunForWorkflow(tasks, w.id);
              return (
                <li key={w.id}>
                  <button
                    type="button"
                    onClick={() => setParams({ id: w.id })}
                    aria-current={w.id === selectedId}
                    data-testid={`workflow-${w.id}`}
                    className={`block w-full rounded border px-2.5 py-1.5 text-left ${
                      w.id === selectedId
                        ? 'border-cobalt/60 bg-cobalt-dim/40'
                        : 'border-line hover:bg-line'
                    }`}
                  >
                    <span className="block font-medium [overflow-wrap:anywhere]">{w.name}</span>
                    <span className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-muted">
                      {w.nodes.length} steps
                      {run ? <StatusBadge status={run.status} /> : <span>never run</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>
      <ReactFlowProvider>
        <Editor
          key={workflow?.id ?? 'new'}
          workflow={workflow}
          missing={selectedId !== undefined && workflow === undefined}
          tasks={tasks}
          daemonNodes={nodes}
          offline={offline}
          onSaved={(id) => setParams({ id })}
        />
      </ReactFlowProvider>
    </div>
  );
}

function Editor({
  workflow,
  missing,
  tasks,
  daemonNodes,
  offline,
  onSaved,
}: {
  workflow: Workflow | undefined;
  missing: boolean;
  tasks: readonly Task[];
  daemonNodes: readonly NodeInfo[];
  offline: boolean;
  onSaved: (id: string) => void;
}) {
  const { refresh } = useControl();
  const flow = useReactFlow();
  const [name, setName] = useState(workflow?.name ?? 'Untitled workflow');
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>(
    workflow ? toFlowNodes(workflow.nodes) : [],
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(
    workflow ? toFlowEdges(workflow.edges) : [],
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | undefined>();
  const [targetNode, setTargetNode] = useState('');
  const [busy, setBusy] = useState<'save' | 'run' | 'cancel' | 'decide' | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [baseline, setBaseline] = useState(
    workflow
      ? serializeGraph(workflow.name, workflow.nodes, workflow.edges)
      : serializeGraph('Untitled workflow', [], []),
  );

  const graphNodes = useMemo(() => fromFlowNodes(nodes), [nodes]);
  const workflowEdges = useMemo(
    () => edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
    [edges],
  );
  const current = serializeGraph(name, graphNodes, workflowEdges);
  const dirty = workflow === undefined ? graphNodes.length > 0 : current !== baseline;
  const problems = validateWorkflow(name, graphNodes, workflowEdges);

  const run = workflow ? latestRunForWorkflow(tasks, workflow.id) : undefined;
  const statuses = useMemo(() => nodeStatusesFromTask(run), [run]);
  const active = run !== undefined && OPEN_STATUSES.has(run.status);

  // Live status overlays the editable graph without touching its saved state.
  const displayNodes = useMemo(
    () =>
      nodes.map((n) => {
        const status = statuses.get(n.id);
        return status === n.data.status ? n : { ...n, data: { ...n.data, status } };
      }),
    [nodes, statuses],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      setEdges((eds) => addEdge({ ...c, id: edgeId(c.source, c.target) }, eds));
    },
    [setEdges],
  );

  const isValidConnection = useCallback(
    (c: Connection | Edge) =>
      !edges.some((e) => e.source === c.source && e.target === c.target) &&
      !wouldCreateCycle(edges, c.source, c.target),
    [edges],
  );

  function addStep(kind: WorkflowNodeKind) {
    const pos = nextPosition(graphNodes);
    const id = newNodeId();
    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      {
        id,
        type: 'step',
        position: pos,
        selected: true,
        data: { label: KIND_LABEL[kind], kind, text: kind === 'delay' ? '5' : '' },
      },
    ]);
    setSelectedNodeId(id);
    // Wait a frame so React Flow has measured the new step before framing the graph.
    requestAnimationFrame(() => void flow.fitView({ duration: 200, maxZoom: 1 }));
  }

  function updateSelected(patch: Partial<StepData>) {
    setNodes((ns) =>
      ns.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n)),
    );
  }

  function removeSelected() {
    if (!selectedNodeId) return;
    setNodes((ns) => ns.filter((n) => n.id !== selectedNodeId));
    setEdges((es) => es.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId(undefined);
  }

  async function save(): Promise<string | undefined> {
    const res = await api.saveWorkflow({
      ...(workflow ? { id: workflow.id } : {}),
      name: name.trim(),
      nodes: graphNodes,
      edges: workflowEdges,
    });
    const id = res.id ?? res.workflow?.id ?? workflow?.id;
    setBaseline(serializeGraph(name, graphNodes, workflowEdges));
    await refresh();
    if (id && id !== workflow?.id) onSaved(id);
    return id;
  }

  async function onSave() {
    setBusy('save');
    setError(undefined);
    setNotice(undefined);
    try {
      await save();
      setNotice('Saved.');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(undefined);
    }
  }

  async function onRun() {
    setBusy('run');
    setError(undefined);
    setNotice(undefined);
    try {
      const id = dirty || !workflow ? await save() : workflow.id;
      if (!id) throw new Error('The daemon did not return a workflow id after saving.');
      await api.runWorkflow(id, targetNode || undefined);
      await refresh();
      setNotice('Run started. Step status updates live.');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(undefined);
    }
  }

  async function act(kind: 'cancel' | 'decide', fn: () => Promise<unknown>) {
    setBusy(kind);
    setError(undefined);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(undefined);
    }
  }

  const selected = nodes.find((n) => n.id === selectedNodeId);

  return (
    <section aria-label="Workflow editor" className="flex min-h-0 min-w-0 flex-col">
      {missing ? (
        <p role="status" className="m-0 border-b border-line px-3 py-2 text-warn">
          That workflow no longer exists. You are looking at a new draft.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-gunmetal px-3 py-2">
        <label className="sr-only" htmlFor="workflow-name">
          Workflow name
        </label>
        <input
          id="workflow-name"
          className="input !w-56"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          data-testid="input-workflow-name"
        />
        <span className="mx-1 text-muted">Add step</span>
        {WORKFLOW_NODE_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            className="btn"
            onClick={() => addStep(k)}
            disabled={graphNodes.length >= 40}
            data-testid={`button-add-${k}`}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-2">
          {dirty ? <Tag tone="warn">unsaved changes</Tag> : null}
          {daemonNodes.length > 1 && graphNodes.some((n) => n.kind === 'inventory') ? (
            <>
              <label className="sr-only" htmlFor="run-target">
                Run on
              </label>
              <select
                id="run-target"
                className="input !w-auto"
                value={targetNode}
                onChange={(e) => setTargetNode(e.target.value)}
                data-testid="select-run-target"
              >
                <option value="">Run on: this machine</option>
                {daemonNodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    Run on: {n.name}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          <button
            type="button"
            className="btn"
            disabled={busy !== undefined || offline || problems.length > 0 || !dirty}
            onClick={() => void onSave()}
            data-testid="button-save-workflow"
          >
            {busy === 'save' ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== undefined || offline || problems.length > 0 || active}
            onClick={() => void onRun()}
            title={active ? 'A run is already in progress' : dirty ? 'Saves, then runs' : undefined}
            data-testid="button-run-workflow"
          >
            {busy === 'run' ? 'Starting…' : dirty ? 'Save and run' : 'Run'}
          </button>
        </span>
      </div>

      {problems.length > 0 && graphNodes.length > 0 ? (
        <p
          className="m-0 border-b border-line px-3 py-1.5 text-muted"
          data-testid="workflow-problems"
        >
          {problems.join(' ')}
        </p>
      ) : null}

      {run ? (
        <RunBar
          run={run}
          busy={busy}
          offline={offline}
          onCancel={() => void act('cancel', () => api.cancelTask(run.id))}
          onDecide={(d) => void act('decide', () => api.decideTask(run.id, d))}
        />
      ) : null}
      {error || notice ? (
        <div className="border-b border-line px-3 py-2">
          <ErrorNote message={error} testId="workflow-error" />
          {notice && !error ? (
            <p role="status" className="m-0 text-ok" data-testid="workflow-notice">
              {notice}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="relative min-h-[24rem]" data-testid="flow-canvas">
          {nodes.length === 0 ? (
            <p className="pointer-events-none absolute inset-x-0 top-6 z-10 m-0 text-center text-muted">
              Empty canvas. Add a step above, then drag from one step&apos;s right handle to
              another&apos;s left handle to connect them.
            </p>
          ) : null}
          <ReactFlow
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onSelectionChange={({ nodes: sel }) => setSelectedNodeId(sel[0]?.id)}
            forceColorMode="dark"
            fitView
            deleteKeyCode={['Backspace', 'Delete']}
            minZoom={0.3}
          >
            <Background gap={20} color="#1e2530" />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor="#3b82f6" maskColor="rgba(11,15,20,0.7)" />
          </ReactFlow>
        </div>
        <aside
          aria-label="Step inspector"
          className="border-t border-line p-3 lg:border-t-0 lg:border-l"
        >
          {selected ? (
            <div className="flex flex-col gap-3" data-testid="inspector">
              <div>
                <div className="label">Type</div>
                <Tag>{KIND_LABEL[selected.data.kind]}</Tag>
              </div>
              <div>
                <label className="label" htmlFor="step-label">
                  Label
                </label>
                <input
                  id="step-label"
                  className="input"
                  value={selected.data.label}
                  maxLength={130}
                  onChange={(e) => updateSelected({ label: e.target.value })}
                  data-testid="input-step-label"
                />
              </div>
              {KIND_TEXT_HINT[selected.data.kind] ? (
                <div>
                  <label className="label" htmlFor="step-text">
                    {KIND_TEXT_HINT[selected.data.kind]?.label}
                  </label>
                  <textarea
                    id="step-text"
                    className="input min-h-20 resize-y"
                    value={selected.data.text}
                    maxLength={4000}
                    onChange={(e) => updateSelected({ text: e.target.value })}
                    placeholder={KIND_TEXT_HINT[selected.data.kind]?.placeholder}
                    data-testid="input-step-text"
                  />
                </div>
              ) : (
                <p className="m-0 text-muted">
                  Runs an inventory scan on the machine chosen in &ldquo;Run on&rdquo; above.
                </p>
              )}
              <button
                type="button"
                className="btn btn-danger"
                onClick={removeSelected}
                data-testid="button-delete-step"
              >
                Delete step
              </button>
            </div>
          ) : (
            <p className="m-0 text-muted">
              Select a step to edit it. Press Delete to remove a selected step or connection.
            </p>
          )}
        </aside>
      </div>
    </section>
  );
}

function RunBar({
  run,
  busy,
  offline,
  onCancel,
  onDecide,
}: {
  run: Task;
  busy: string | undefined;
  offline: boolean;
  onCancel: () => void;
  onDecide: (decision: 'approve' | 'reject') => void;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-3 border-b border-line bg-obsidian px-3 py-2"
      data-testid="run-bar"
    >
      <span className="text-muted">Latest run</span>
      <StatusBadge status={run.status} />
      {Array.isArray(run.steps) && run.steps.length > 0 ? (
        <span className="text-muted">
          {run.steps.filter((s) => s.status === 'done').length} of {run.steps.length} steps done
        </span>
      ) : null}
      {run.status === 'pending_approval' && run.output ? (
        <span
          className="order-last min-w-0 basis-full text-muted [overflow-wrap:anywhere]"
          data-testid="run-approval-message"
        >
          {run.output}
        </span>
      ) : null}
      <span className="ml-auto flex gap-2">
        {run.status === 'pending_approval' ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy !== undefined || offline}
              onClick={() => onDecide('approve')}
              data-testid="button-run-approve"
            >
              Approve
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy !== undefined || offline}
              onClick={() => onDecide('reject')}
              data-testid="button-run-reject"
            >
              Reject
            </button>
          </>
        ) : null}
        {OPEN_STATUSES.has(run.status) ? (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy !== undefined || offline}
            onClick={onCancel}
            data-testid="button-cancel-run"
          >
            {busy === 'cancel' ? 'Cancelling…' : 'Cancel run'}
          </button>
        ) : null}
      </span>
    </div>
  );
}
