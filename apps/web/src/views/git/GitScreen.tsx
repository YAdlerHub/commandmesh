import type { DiffArea, FileChange, GitDiff } from '@aetheros/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, inputClass } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { gitApi } from '../../lib/git/api.ts';
import { parsePatch } from '../../lib/git/patch.ts';
import { useResource } from '../../lib/useResource.ts';

interface Selected {
  path: string;
  area: DiffArea;
}

const KIND_LETTER: Record<string, string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  'type-changed': 'T',
  untracked: 'U',
  conflicted: '!',
};

/** The changes in one repository: what is staged, what is not, a diff, and the way to commit it. */
export function GitScreen({ cwd }: { cwd: string }) {
  const status = useResource((signal) => gitApi.status(cwd, signal));
  const branches = useResource((signal) => gitApi.branches(cwd, signal));
  const info = useResource((signal) => gitApi.info(signal));
  const [chosen, setChosen] = useState<Selected | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [prOpen, setPrOpen] = useState(false);

  const reloadStatus = status.reload;
  const reloadBranches = branches.reload;
  const refresh = useCallback(() => {
    reloadStatus();
    reloadBranches();
  }, [reloadStatus, reloadBranches]);

  // Files change outside the page (an editor, an agent, a terminal), so look again now and then, and
  // whenever the person comes back to the window. Nothing runs while the page is hidden.
  useEffect(() => {
    const tick = (): void => {
      if (document.visibilityState === 'visible') reloadStatus();
    };
    const timer = window.setInterval(tick, 5000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [reloadStatus]);

  const data = status.resource.status === 'loading' ? undefined : status.resource.data;
  const files = data?.files;
  const staged = useMemo(() => (files ?? []).filter((f) => f.staged !== null), [files]);
  const unstaged = useMemo(
    () => (files ?? []).filter((f) => f.unstaged !== null && f.unstaged !== 'untracked'),
    [files],
  );
  const untracked = useMemo(() => (files ?? []).filter((f) => f.unstaged === 'untracked'), [files]);

  // Show the chosen file while it still has changes; otherwise the first change there is.
  const selected = useMemo<Selected | null>(() => {
    if (!files) return null;
    const exists = (s: Selected): boolean =>
      files.some(
        (f) =>
          f.path === s.path &&
          (s.area === 'staged'
            ? f.staged !== null
            : s.area === 'untracked'
              ? f.unstaged === 'untracked'
              : f.unstaged !== null && f.unstaged !== 'untracked'),
      );
    if (chosen && exists(chosen)) return chosen;
    if (staged[0]) return { path: staged[0].path, area: 'staged' };
    if (unstaged[0]) return { path: unstaged[0].path, area: 'unstaged' };
    if (untracked[0]) return { path: untracked[0].path, area: 'untracked' };
    return null;
  }, [files, chosen, staged, unstaged, untracked]);

  const act = async (label: string, run: () => Promise<string | void>): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const done = await run();
      setNotice(done ?? label);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const stage = (paths: string[]): Promise<void> => act('Staged.', () => gitApi.stage(cwd, paths));
  const unstage = (paths: string[]): Promise<void> =>
    act('Unstaged.', () => gitApi.unstage(cwd, paths));

  const commit = (): Promise<void> =>
    act('Committed.', async () => {
      const done = await gitApi.commit(cwd, message);
      setMessage('');
      return `Committed ${done.hash.slice(0, 7)}: ${done.summary}`;
    });

  const switchTo = (name: string, create: boolean): Promise<void> =>
    act(create ? `Created and switched to ${name}.` : `Switched to ${name}.`, () =>
      gitApi.switchBranch(cwd, name, create),
    );

  const push = (): Promise<void> =>
    act('Pushed.', async () => {
      const out = await gitApi.push(cwd);
      return `Pushed. ${out.output.split('\n').at(-1) ?? ''}`.trim();
    });

  if (status.resource.status === 'loading') {
    return (
      <div className="p-8 text-muted" data-testid="git-screen">
        Loading…
      </div>
    );
  }
  if (!data) {
    return (
      <div className="p-8" data-testid="git-screen">
        <p role="alert" className="text-danger">
          {status.resource.status === 'error' ? status.resource.message : ''}
        </p>
        <Button onClick={refresh}>Try again</Button>
      </div>
    );
  }

  const ghInfo = info.resource.status === 'ready' ? info.resource.data.gh : null;
  const canPr = ghInfo?.available === true;
  const branch = data.branch;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="git-screen">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <span className="font-semibold text-titanium">{data.root.split(/[\\/]/).at(-1)}</span>
        <span className="truncate font-mono text-[11px] text-muted" title={data.root}>
          {data.root}
        </span>
        <span className="flex-1" />
        <BranchPicker
          current={branch}
          names={branches.resource.status === 'ready' ? branches.resource.data.branches : []}
          busy={busy}
          onSwitch={(name, create) => void switchTo(name, create)}
        />
        {data.upstream ? (
          <Badge tone={data.ahead || data.behind ? 'info' : 'neutral'}>
            <span data-testid="git-sync">
              {data.upstream} · {data.ahead} ahead · {data.behind} behind
            </span>
          </Badge>
        ) : (
          <Badge>No upstream</Badge>
        )}
        <Button onClick={refresh} disabled={busy}>
          Refresh
        </Button>
        <Button onClick={() => void push()} disabled={busy || !branch || data.unborn}>
          Push
        </Button>
        <Button
          onClick={() => setPrOpen((o) => !o)}
          disabled={!canPr}
          aria-expanded={prOpen}
          title={
            canPr
              ? 'Open a pull request for this branch'
              : 'The GitHub CLI (gh) is not installed here, so a pull request cannot be opened.'
          }
        >
          Pull request
        </Button>
      </header>

      {prOpen && canPr && (
        <PullRequestForm
          cwd={cwd}
          branch={branch}
          disabled={busy}
          onDone={(url) => {
            setPrOpen(false);
            setNotice(`Pull request opened: ${url}`);
          }}
          onError={setError}
        />
      )}

      {(error || notice) && (
        <div className="border-b border-line px-4 py-1.5">
          {error && (
            <p role="alert" className="m-0 whitespace-pre-wrap text-danger" data-testid="git-error">
              {error}
            </p>
          )}
          {notice && !error && (
            <p className="m-0 text-ok" data-testid="git-notice">
              {notice}
            </p>
          )}
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {busy ? 'Working…' : (notice ?? '')}
      </p>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(240px,320px)_1fr]">
        <aside className="flex min-h-0 flex-col overflow-auto border-r border-line">
          {data.files.length === 0 && (
            <p className="m-0 p-4 text-muted" data-testid="git-clean">
              Nothing has changed. The working tree matches the last commit.
            </p>
          )}
          <FileGroup
            title="Staged changes"
            testId="git-staged"
            files={staged}
            area="staged"
            kind={(f) => f.staged}
            selected={selected}
            busy={busy}
            onSelect={setChosen}
            actionLabel="Unstage"
            onAction={(paths) => void unstage(paths)}
          />
          <FileGroup
            title="Changes"
            testId="git-changes"
            files={unstaged}
            area="unstaged"
            kind={(f) => f.unstaged}
            selected={selected}
            busy={busy}
            onSelect={setChosen}
            actionLabel="Stage"
            onAction={(paths) => void stage(paths)}
          />
          <FileGroup
            title="Untracked"
            testId="git-untracked"
            files={untracked}
            area="untracked"
            kind={(f) => f.unstaged}
            selected={selected}
            busy={busy}
            onSelect={setChosen}
            actionLabel="Stage"
            onAction={(paths) => void stage(paths)}
          />
          {data.omitted > 0 && (
            <p className="m-0 px-3 py-2 text-muted">
              {data.omitted} more changed files are not listed.
            </p>
          )}
          <form
            className="mt-auto flex flex-col gap-2 border-t border-line p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && staged.length > 0 && message.trim()) void commit();
            }}
          >
            <label className="flex flex-col gap-1 text-muted">
              Commit message
              <textarea
                className={`${inputClass} h-20 resize-y py-1`}
                value={message}
                maxLength={10_000}
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
            <div className="flex items-center gap-2">
              <Button
                type="submit"
                variant="primary"
                disabled={busy || staged.length === 0 || !message.trim()}
              >
                Commit {staged.length > 0 ? `${staged.length} staged` : ''}
              </Button>
              {staged.length === 0 && <span className="text-muted">Stage a change first.</span>}
            </div>
          </form>
        </aside>
        <DiffPane cwd={cwd} selected={selected} version={files} />
      </div>
    </div>
  );
}

function FileGroup({
  title,
  testId,
  files,
  area,
  kind,
  selected,
  busy,
  onSelect,
  actionLabel,
  onAction,
}: {
  title: string;
  testId: string;
  files: FileChange[];
  area: DiffArea;
  kind: (f: FileChange) => string | null;
  selected: Selected | null;
  busy: boolean;
  onSelect: (s: Selected) => void;
  actionLabel: 'Stage' | 'Unstage';
  onAction: (paths: string[]) => void;
}) {
  if (files.length === 0) return null;
  return (
    <section aria-label={title} data-testid={testId} className="border-b border-line">
      <header className="flex h-8 items-center justify-between px-3">
        <h3 className="m-0 text-[11px] font-semibold uppercase tracking-wider text-muted">
          {title} ({files.length})
        </h3>
        <Button
          disabled={busy}
          onClick={() => onAction(files.map((f) => f.path))}
          aria-label={`${actionLabel} all in ${title}`}
        >
          {actionLabel} all
        </Button>
      </header>
      <ul className="m-0 list-none p-0">
        {files.map((f) => {
          const k = kind(f) ?? 'modified';
          const active = selected?.path === f.path && selected.area === area;
          return (
            <li
              key={f.path}
              className={`flex items-center gap-1 px-1 ${active ? 'bg-line/60' : ''}`}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1 text-left hover:bg-line/40"
                aria-pressed={active}
                onClick={() => onSelect({ path: f.path, area })}
              >
                <span
                  aria-label={k}
                  title={k}
                  className={`w-4 shrink-0 text-center font-mono text-[11px] ${
                    k === 'deleted' || k === 'conflicted'
                      ? 'text-danger'
                      : k === 'modified' || k === 'renamed'
                        ? 'text-cobalt'
                        : 'text-ok'
                  }`}
                >
                  {KIND_LETTER[k]}
                </span>
                <span className="truncate font-mono text-[12px] text-titanium" title={f.path}>
                  {f.from ? `${f.from} → ${f.path}` : f.path}
                </span>
              </button>
              <Button
                disabled={busy}
                onClick={() => onAction([f.path])}
                aria-label={`${actionLabel} ${f.path}`}
              >
                {actionLabel}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function DiffPane({
  cwd,
  selected,
  version,
}: {
  cwd: string;
  selected: Selected | null;
  version: unknown;
}) {
  type Loaded =
    | { key: string; status: 'ready'; diff: GitDiff }
    | { key: string; status: 'error'; message: string };
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const path = selected?.path;
  const area = selected?.area;
  const key = `${area ?? ''}\0${path ?? ''}`;

  useEffect(() => {
    if (path === undefined || area === undefined) return;
    const controller = new AbortController();
    const mine = `${area}\0${path}`;
    gitApi.diff(cwd, path, area, controller.signal).then(
      (diff) => {
        if (!controller.signal.aborted) setLoaded({ key: mine, status: 'ready', diff });
      },
      (e: unknown) => {
        if (!controller.signal.aborted) {
          setLoaded({ key: mine, status: 'error', message: errorMessage(e) });
        }
      },
    );
    return () => controller.abort();
    // `version` changes whenever the status does, so the diff follows the files.
  }, [cwd, path, area, version]);

  // What was loaded for another file is never shown under this file's name.
  const state = useMemo<{ status: 'loading' } | Loaded>(
    () => (loaded && loaded.key === key ? loaded : { status: 'loading' }),
    [loaded, key],
  );

  const patch = useMemo(
    () => (state.status === 'ready' ? parsePatch(state.diff.patch) : null),
    [state],
  );

  if (!selected) {
    return (
      <div className="p-6 text-muted" data-testid="git-diff">
        Choose a file to see what changed.
      </div>
    );
  }
  return (
    <section
      aria-label={`Changes in ${selected.path}`}
      className="flex min-h-0 flex-col overflow-auto"
      data-testid="git-diff"
    >
      <header className="flex items-center gap-3 border-b border-line px-4 py-2">
        <span className="truncate font-mono text-[12px] text-titanium">{selected.path}</span>
        <Badge>{selected.area}</Badge>
        {patch && (
          <span className="font-mono text-[11px]">
            <span className="text-ok">+{patch.added}</span>{' '}
            <span className="text-danger">−{patch.removed}</span>
          </span>
        )}
      </header>
      {state.status === 'loading' && <p className="m-0 p-4 text-muted">Loading…</p>}
      {state.status === 'error' && (
        <p role="alert" className="m-0 p-4 text-danger">
          {state.message}
        </p>
      )}
      {state.status === 'ready' && state.diff.binary && (
        <p className="m-0 p-4 text-muted">This is a binary file; there is no text to compare.</p>
      )}
      {state.status === 'ready' && patch && !state.diff.binary && (
        <>
          {patch.hunks.length === 0 && (
            <p className="m-0 p-4 text-muted">
              {patch.headerOnly
                ? 'Only the name or mode changed; the content is the same.'
                : 'No differences to show.'}
            </p>
          )}
          <table className="w-full border-collapse font-mono text-[12px]" data-testid="git-patch">
            <tbody>
              {patch.hunks.flatMap((h, hi) => [
                <tr key={`h${hi}`} className="bg-cobalt/10 text-titanium">
                  <td colSpan={3} className="px-3 py-0.5">
                    {h.header}
                  </td>
                </tr>,
                ...h.lines.map((l, li) =>
                  l.type === 'note' ? (
                    <tr key={`${hi}-${li}`} className="text-muted">
                      <td colSpan={3} className="px-3 py-0.5 italic">
                        {l.text}
                      </td>
                    </tr>
                  ) : (
                    <tr
                      key={`${hi}-${li}`}
                      data-line={l.type}
                      className={
                        l.type === 'add'
                          ? 'bg-ok/10 text-ok'
                          : l.type === 'del'
                            ? 'bg-danger/10 text-danger'
                            : 'text-titanium'
                      }
                    >
                      <td className="w-10 select-none px-2 text-right text-muted">{l.oldNo}</td>
                      <td className="w-10 select-none px-2 text-right text-muted">{l.newNo}</td>
                      <td className="whitespace-pre-wrap break-all px-2">
                        <span aria-hidden>
                          {l.type === 'add' ? '+ ' : l.type === 'del' ? '− ' : '  '}
                        </span>
                        <span className="sr-only">
                          {l.type === 'add' ? 'added: ' : l.type === 'del' ? 'removed: ' : ''}
                        </span>
                        {l.text}
                      </td>
                    </tr>
                  ),
                ),
              ])}
            </tbody>
          </table>
          {state.diff.truncated && (
            <p className="m-0 p-3 text-muted">
              This diff is very long and was cut here. Use git in a terminal to see the rest.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function BranchPicker({
  current,
  names,
  busy,
  onSwitch,
}: {
  current: string | null;
  names: string[];
  busy: boolean;
  onSwitch: (name: string, create: boolean) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  if (creating) {
    return (
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) {
            onSwitch(name.trim(), true);
            setCreating(false);
            setName('');
          }
        }}
      >
        <input
          className={`${inputClass} w-44`}
          aria-label="New branch name"
          value={name}
          spellCheck={false}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
          Create
        </Button>
        <Button onClick={() => setCreating(false)}>Cancel</Button>
      </form>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      <label className="flex items-center gap-1.5 text-muted">
        Branch
        <select
          className={`${inputClass} w-44`}
          value={current ?? ''}
          disabled={busy}
          onChange={(e) => onSwitch(e.target.value, false)}
        >
          {current === null && <option value="">(detached HEAD)</option>}
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <Button onClick={() => setCreating(true)} disabled={busy}>
        New branch
      </Button>
    </div>
  );
}

function PullRequestForm({
  cwd,
  branch,
  disabled,
  onDone,
  onError,
}: {
  cwd: string;
  branch: string | null;
  disabled: boolean;
  onDone: (url: string) => void;
  onError: (message: string | null) => void;
}) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [draft, setDraft] = useState(true);
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    setBusy(true);
    onError(null);
    try {
      onDone((await gitApi.pullRequest(cwd, title.trim(), body, draft)).url);
    } catch (e) {
      onError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-2 border-b border-line bg-gunmetal p-3"
      aria-label="Open a pull request"
      data-testid="git-pr"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim() && !busy) void submit();
      }}
    >
      <p className="m-0 text-muted">
        Opens a pull request for <span className="font-mono">{branch ?? 'this branch'}</span> with
        the GitHub CLI. Push the branch first; Tessera does not push for you here.
      </p>
      <label className="flex flex-col gap-1 text-muted">
        Title
        <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-muted">
        Description
        <textarea
          className={`${inputClass} h-20 resize-y py-1`}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <label className="flex items-center gap-2 text-muted">
        <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
        Open as a draft
      </label>
      <div>
        <Button type="submit" variant="primary" disabled={disabled || busy || !title.trim()}>
          Open pull request
        </Button>
      </div>
    </form>
  );
}
