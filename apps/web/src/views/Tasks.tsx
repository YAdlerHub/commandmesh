import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { StateGate } from '../components/StateGate.tsx';
import { EmptyState, ErrorNote, Page, StatusBadge, Tag, useNow } from '../components/ui.tsx';
import { api, describeError } from '../lib/api.ts';
import type { NodeInfo, Task, TaskStatus } from '../lib/contract.ts';
import { formatAgo, safeHttpUrl } from '../lib/format.ts';
import { OPEN_STATUSES } from '../lib/steps.ts';
import { useControl } from '../lib/store.tsx';

const COLUMNS: { id: string; title: string; statuses: readonly TaskStatus[] }[] = [
  { id: 'queued', title: 'Queued', statuses: ['queued'] },
  { id: 'running', title: 'Running', statuses: ['running'] },
  { id: 'pending_approval', title: 'Pending approval', statuses: ['pending_approval'] },
  { id: 'done', title: 'Done', statuses: ['done'] },
  { id: 'closed', title: 'Failed / cancelled', statuses: ['failed', 'cancelled'] },
];

export function TasksView() {
  return (
    <StateGate>
      {(state, { offline }) => (
        <Page wide>
          <NewTaskForm nodes={state.nodes} offline={offline} />
          <div
            className="mt-4 grid items-start gap-3 md:grid-cols-2 xl:grid-cols-5"
            data-testid="task-board"
          >
            {COLUMNS.map((col) => {
              const tasks = state.tasks
                .filter((t) => col.statuses.includes(t.status))
                .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
              return (
                <section
                  key={col.id}
                  aria-label={col.title}
                  data-testid={`column-${col.id}`}
                  className="min-w-0 rounded border border-line bg-gunmetal"
                >
                  <header className="flex h-8 items-center justify-between border-b border-line px-3">
                    <h2 className="m-0 text-[12px] font-semibold uppercase tracking-wider text-muted">
                      {col.title}
                    </h2>
                    <span className="font-mono text-[12px] text-muted">{tasks.length}</span>
                  </header>
                  <ul className="m-0 flex list-none flex-col gap-2 p-2">
                    {tasks.length === 0 ? (
                      <li className="px-1 py-2 text-muted">Nothing here.</li>
                    ) : (
                      tasks.map((task) => (
                        <li key={task.id}>
                          <TaskCard
                            task={task}
                            nodeName={state.nodes.find((n) => n.id === task.nodeId)?.name}
                            offline={offline}
                          />
                        </li>
                      ))
                    )}
                  </ul>
                </section>
              );
            })}
          </div>
          {state.tasks.length === 0 ? (
            <div className="mt-4">
              <EmptyState title="No tasks yet" testId="tasks-empty">
                Create one above, or run a workflow or an inventory scan from the Mesh view.
              </EmptyState>
            </div>
          ) : null}
        </Page>
      )}
    </StateGate>
  );
}

function NewTaskForm({ nodes, offline }: { nodes: readonly NodeInfo[]; offline: boolean }) {
  const { refresh } = useControl();
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<'manual' | 'inventory'>('manual');
  const [nodeId, setNodeId] = useState('');
  const [approval, setApproval] = useState(false);
  const [branch, setBranch] = useState('');
  const [prUrl, setPrUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const prUrlInvalid = prUrl.trim() !== '' && !safeHttpUrl(prUrl.trim());
  const inventoryNeedsNode = kind === 'inventory' && nodes.length === 0;
  const canSubmit =
    title.trim() !== '' && !prUrlInvalid && !inventoryNeedsNode && !busy && !offline;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.createTask({
        title: title.trim(),
        kind,
        ...(nodeId ? { nodeId } : {}),
        ...(approval ? { requireApproval: true } : {}),
        ...(branch.trim() ? { branch: branch.trim() } : {}),
        ...(prUrl.trim() ? { prUrl: prUrl.trim() } : {}),
      });
      setTitle('');
      setBranch('');
      setPrUrl('');
      setApproval(false);
      await refresh();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      aria-label="New task"
      className="rounded border border-line bg-gunmetal p-3"
      data-testid="task-form"
    >
      <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
        <div>
          <label className="label" htmlFor="task-title">
            Title
          </label>
          <input
            id="task-title"
            className="input"
            value={title}
            maxLength={180}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Update dependencies on build box"
            data-testid="input-task-title"
          />
        </div>
        <div>
          <label className="label" htmlFor="task-kind">
            Kind
          </label>
          <select
            id="task-kind"
            className="input"
            value={kind}
            onChange={(e) => setKind(e.target.value as 'manual' | 'inventory')}
            data-testid="select-task-kind"
          >
            <option value="manual">Manual (tracked by hand)</option>
            <option value="inventory">Inventory scan (runs on a node)</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="task-node">
            Target node
          </label>
          <select
            id="task-node"
            className="input"
            value={nodeId}
            onChange={(e) => setNodeId(e.target.value)}
            data-testid="select-task-node"
          >
            <option value="">{kind === 'inventory' ? 'This machine (default)' : 'None'}</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end">
        <div>
          <label className="label" htmlFor="task-branch">
            Branch (optional)
          </label>
          <input
            id="task-branch"
            className="input font-mono"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="feat/my-change"
            data-testid="input-task-branch"
          />
        </div>
        <div>
          <label className="label" htmlFor="task-pr">
            Pull request URL (optional)
          </label>
          <input
            id="task-pr"
            className="input font-mono"
            value={prUrl}
            onChange={(e) => setPrUrl(e.target.value)}
            placeholder="https://github.com/org/repo/pull/1"
            aria-invalid={prUrlInvalid}
            data-testid="input-task-pr"
          />
          {prUrlInvalid ? <p className="m-0 mt-1 text-danger">Enter an http(s) URL.</p> : null}
        </div>
        <label className="flex items-center gap-2 pb-1.5">
          <input
            type="checkbox"
            checked={approval}
            onChange={(e) => setApproval(e.target.checked)}
            data-testid="check-task-approval"
          />
          Require approval
        </label>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!canSubmit}
          data-testid="button-create-task"
        >
          {busy ? 'Creating…' : 'Create task'}
        </button>
        {inventoryNeedsNode ? (
          <span className="text-muted">
            No nodes have reported yet, so there is nothing to scan.
          </span>
        ) : null}
        {offline ? (
          <span className="text-muted">Unavailable while the daemon is unreachable.</span>
        ) : null}
      </div>
      <div className="mt-2">
        <ErrorNote message={error} testId="task-error" />
      </div>
    </form>
  );
}

function TaskCard({
  task,
  nodeName,
  offline,
}: {
  task: Task;
  nodeName: string | undefined;
  offline: boolean;
}) {
  const { refresh } = useControl();
  const now = useNow(15_000);
  const [busy, setBusy] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [open, setOpen] = useState(false);
  const pr = safeHttpUrl(task.prUrl);

  async function act(name: string, fn: () => Promise<unknown>) {
    setBusy(name);
    setError(undefined);
    try {
      await fn();
      await refresh();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(undefined);
    }
  }

  const cancellable = OPEN_STATUSES.has(task.status);
  const hasDetail = Boolean(task.output) || (Array.isArray(task.steps) && task.steps.length > 0);

  return (
    <article
      data-testid={`task-${task.id}`}
      className="rounded border border-line bg-obsidian p-2.5 [overflow-wrap:anywhere]"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="m-0 text-[13px] font-medium">{task.title}</h3>
        <StatusBadge status={task.status} />
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <Tag>{task.kind}</Tag>
        {nodeName ? <Tag>{nodeName}</Tag> : task.nodeId ? <Tag>{task.nodeId}</Tag> : null}
        {task.branch ? (
          <span className="rounded border border-line px-1.5 py-px font-mono text-[11px] text-muted">
            {task.branch}
          </span>
        ) : null}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
        <span title={task.updatedAt}>Updated {formatAgo(task.updatedAt, now)}</span>
        {pr ? (
          <a
            href={pr}
            target="_blank"
            rel="noreferrer noopener"
            className="text-cobalt hover:underline"
          >
            Pull request
          </a>
        ) : null}
        {task.workflowId ? (
          <Link
            to={`/workflows?id=${encodeURIComponent(task.workflowId)}`}
            className="text-cobalt hover:underline"
          >
            Workflow
          </Link>
        ) : null}
      </div>
      {open && hasDetail ? (
        <div className="mt-2 flex flex-col gap-2">
          {Array.isArray(task.steps) && task.steps.length > 0 ? (
            <ol className="m-0 list-none p-0">
              {task.steps.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 py-0.5">
                  <span>{s.label}</span>
                  <StatusBadge status={s.status} />
                </li>
              ))}
            </ol>
          ) : null}
          {task.output ? (
            <pre
              className="m-0 max-h-48 overflow-auto rounded border border-line bg-gunmetal p-2 font-mono text-[12px] whitespace-pre-wrap"
              data-testid={`task-output-${task.id}`}
            >
              {task.output}
            </pre>
          ) : null}
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {task.status === 'pending_approval' ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={offline || busy !== undefined}
              onClick={() => void act('approve', () => api.decideTask(task.id, 'approve'))}
              data-testid={`button-approve-${task.id}`}
            >
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={offline || busy !== undefined}
              onClick={() => void act('reject', () => api.decideTask(task.id, 'reject'))}
              data-testid={`button-reject-${task.id}`}
            >
              {busy === 'reject' ? 'Rejecting…' : 'Reject'}
            </button>
          </>
        ) : null}
        {cancellable ? (
          <button
            type="button"
            className="btn btn-danger"
            disabled={offline || busy !== undefined}
            onClick={() => void act('cancel', () => api.cancelTask(task.id))}
            data-testid={`button-cancel-${task.id}`}
          >
            {busy === 'cancel' ? 'Cancelling…' : 'Cancel'}
          </button>
        ) : null}
        {hasDetail ? (
          <button
            type="button"
            className="btn"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            data-testid={`button-details-${task.id}`}
          >
            {open ? 'Hide details' : 'Details'}
          </button>
        ) : null}
      </div>
      <div className="mt-2">
        <ErrorNote message={error} />
      </div>
    </article>
  );
}
