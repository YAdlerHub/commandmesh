import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { StateGate } from '../components/StateGate.tsx';
import { Panel } from '../components/Panel.tsx';
import { EmptyState, ErrorNote, Page } from '../components/ui.tsx';
import { api, describeError } from '../lib/api.ts';
import type { Note } from '../lib/contract.ts';
import { formatAgo, safeHttpUrl } from '../lib/format.ts';
import { groupBySource, resolveLinks } from '../lib/memoryLinks.ts';
import { useControl } from '../lib/store.tsx';

export function MemoryView() {
  return (
    <StateGate>
      {(state, { offline }) => <Memory notes={state.notes} offline={offline} />}
    </StateGate>
  );
}

function Memory({ notes, offline }: { notes: readonly Note[]; offline: boolean }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Note[] | undefined>();
  const [searchError, setSearchError] = useState<string | undefined>();
  const [searching, setSearching] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const trimmed = query.trim();

  // Debounced server-side search. Notes are re-searched when the note set changes so results
  // stay correct after captures or deletions.
  const noteVersion = useMemo(() => notes.map((n) => `${n.id}:${n.updatedAt}`).join('|'), [notes]);
  useEffect(() => {
    if (!trimmed) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      api
        .searchNotes(trimmed, controller.signal)
        .then((found) => {
          setResults(found);
          setSearchError(undefined);
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setSearchError(describeError(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, noteVersion]);

  const shown = useMemo(() => {
    const base = trimmed ? (results ?? []) : [...notes];
    return base.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }, [trimmed, results, notes]);

  const selected = notes.find((n) => n.id === selectedId) ?? shown.find((n) => n.id === selectedId);
  const sources = useMemo(() => groupBySource(notes), [notes]);

  return (
    <Page wide>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <CaptureForm offline={offline} onCaptured={() => setQuery('')} />
          <Panel title={`Notes (${trimmed ? shown.length : notes.length})`}>
            <label className="sr-only" htmlFor="note-search">
              Search notes
            </label>
            <input
              id="note-search"
              type="search"
              className="input"
              placeholder="Search notes…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="input-note-search"
            />
            <div className="mt-2">
              <ErrorNote message={searchError} testId="search-error" />
            </div>
            {trimmed && searching ? <p className="mt-2 mb-0 text-muted">Searching…</p> : null}
            {shown.length === 0 && !(trimmed && searching) ? (
              <div className="mt-2">
                <EmptyState title={trimmed ? 'No matches' : 'No notes yet'} testId="notes-empty">
                  {trimmed ? `Nothing matches “${trimmed}”.` : 'Capture your first note above.'}
                </EmptyState>
              </div>
            ) : (
              <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0" data-testid="note-list">
                {shown.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(n.id)}
                      aria-current={n.id === selectedId}
                      data-testid={`note-${n.id}`}
                      className={`block w-full rounded border px-2.5 py-1.5 text-left ${
                        n.id === selectedId
                          ? 'border-cobalt/60 bg-cobalt-dim/40'
                          : 'border-line hover:bg-line'
                      }`}
                    >
                      <span className="block font-medium [overflow-wrap:anywhere]">{n.title}</span>
                      <span className="block truncate text-muted">
                        {n.body.replace(/\s+/g, ' ')}
                      </span>
                      <span className="block text-[11px] text-muted">{formatAgo(n.updatedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {selected ? (
            <NoteDetail
              note={selected}
              all={notes}
              offline={offline}
              onSelect={setSelectedId}
              onDeleted={() => setSelectedId(undefined)}
            />
          ) : (
            <Panel title="Note">
              <p className="m-0 text-muted" data-testid="note-placeholder">
                Select a note to read it, see what it links to, and where it came from.
              </p>
            </Panel>
          )}
          <Panel title={`Sources (${sources.length})`}>
            {sources.length === 0 ? (
              <p className="m-0 text-muted">Notes captured with a source URL are grouped here.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="source-list">
                {sources.map((g) => (
                  <li key={g.host}>
                    <div className="font-mono text-[12px]">
                      {g.host} <span className="text-muted">· {g.notes.length}</span>
                    </div>
                    <ul className="m-0 mt-0.5 list-none pl-3">
                      {g.notes.map((n) => (
                        <li key={n.id}>
                          <button
                            type="button"
                            className="text-cobalt hover:underline"
                            onClick={() => setSelectedId(n.id)}
                          >
                            {n.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </Page>
  );
}

function CaptureForm({ offline, onCaptured }: { offline: boolean; onCaptured: () => void }) {
  const { refresh } = useControl();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const urlInvalid = sourceUrl.trim() !== '' && !safeHttpUrl(sourceUrl.trim());
  const canSave = title.trim() !== '' && body.trim() !== '' && !urlInvalid && !busy && !offline;

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.createNote({
        title: title.trim(),
        body: body.trim(),
        ...(sourceUrl.trim() ? { sourceUrl: sourceUrl.trim() } : {}),
      });
      setTitle('');
      setBody('');
      setSourceUrl('');
      onCaptured();
      await refresh();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <Panel title="Quick capture">
      <form
        onSubmit={(e) => void submit(e)}
        onKeyDown={onKeyDown}
        aria-label="Capture a note"
        className="flex flex-col gap-2"
      >
        <div>
          <label className="label" htmlFor="note-title">
            Title
          </label>
          <input
            id="note-title"
            className="input"
            value={title}
            maxLength={160}
            onChange={(e) => setTitle(e.target.value)}
            data-testid="input-note-title"
          />
        </div>
        <div>
          <label className="label" htmlFor="note-body">
            Note (Markdown; link notes with [[Title]])
          </label>
          <textarea
            id="note-body"
            className="input min-h-24 resize-y font-mono"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            data-testid="input-note-body"
          />
        </div>
        <div>
          <label className="label" htmlFor="note-source">
            Source URL (optional)
          </label>
          <input
            id="note-source"
            className="input font-mono"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="https://"
            aria-invalid={urlInvalid}
            data-testid="input-note-source"
          />
          {urlInvalid ? <p className="m-0 mt-1 text-danger">Enter an http(s) URL.</p> : null}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!canSave}
            data-testid="button-capture"
          >
            {busy ? 'Saving…' : 'Save note'}
          </button>
          <span className="text-muted">Ctrl+Enter</span>
        </div>
        <ErrorNote message={error} testId="capture-error" />
      </form>
    </Panel>
  );
}

function NoteDetail({
  note,
  all,
  offline,
  onSelect,
  onDeleted,
}: {
  note: Note;
  all: readonly Note[];
  offline: boolean;
  onSelect: (id: string) => void;
  onDeleted: () => void;
}) {
  const { refresh } = useControl();
  const links = useMemo(() => resolveLinks(note, all), [note, all]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const source = safeHttpUrl(note.sourceUrl);

  async function remove() {
    setBusy(true);
    setError(undefined);
    try {
      await api.deleteNote(note.id);
      onDeleted();
      await refresh();
    } catch (e) {
      setError(describeError(e));
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Note"
      aside={
        confirming ? (
          <span className="flex gap-1.5">
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy || offline}
              onClick={() => void remove()}
              data-testid="button-confirm-delete-note"
            >
              {busy ? 'Deleting…' : 'Delete permanently'}
            </button>
            <button type="button" className="btn" onClick={() => setConfirming(false)}>
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            className="btn btn-danger"
            disabled={offline}
            onClick={() => setConfirming(true)}
            data-testid="button-delete-note"
          >
            Delete
          </button>
        )
      }
    >
      <article data-testid="note-detail">
        <h3 className="m-0 text-[15px] font-semibold [overflow-wrap:anywhere]">{note.title}</h3>
        <p className="mt-1 mb-0 text-muted">
          Updated {formatAgo(note.updatedAt)}
          {source ? (
            <>
              {' · '}
              <a
                href={source}
                target="_blank"
                rel="noreferrer noopener"
                className="text-cobalt hover:underline [overflow-wrap:anywhere]"
              >
                {source}
              </a>
            </>
          ) : null}
        </p>
        <pre className="mt-3 mb-0 max-h-96 overflow-auto rounded border border-line bg-obsidian p-3 font-mono text-[12px] whitespace-pre-wrap [overflow-wrap:anywhere]">
          {note.body}
        </pre>
        <div className="mt-3 grid gap-3 sm:grid-cols-2" data-testid="note-links">
          <LinkList
            title="Links to"
            notes={links.outgoing}
            onSelect={onSelect}
            empty="No outgoing links."
          />
          <LinkList
            title="Linked from"
            notes={links.backlinks}
            onSelect={onSelect}
            empty="No other note links here."
          />
          {links.sameSource.length > 0 ? (
            <LinkList title="Same source" notes={links.sameSource} onSelect={onSelect} empty="" />
          ) : null}
          {links.unresolved.length > 0 ? (
            <div>
              <h4 className="m-0 mb-1 text-[11px] font-medium uppercase tracking-wider text-muted">
                Missing notes
              </h4>
              <ul className="m-0 list-none p-0 text-muted">
                {links.unresolved.map((t) => (
                  <li key={t} className="[overflow-wrap:anywhere]">
                    [[{t}]]
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </article>
      <div className="mt-2">
        <ErrorNote message={error} testId="delete-error" />
      </div>
    </Panel>
  );
}

function LinkList({
  title,
  notes,
  onSelect,
  empty,
}: {
  title: string;
  notes: Note[];
  onSelect: (id: string) => void;
  empty: string;
}) {
  return (
    <div>
      <h4 className="m-0 mb-1 text-[11px] font-medium uppercase tracking-wider text-muted">
        {title}
      </h4>
      {notes.length === 0 ? (
        <p className="m-0 text-muted">{empty}</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {notes.map((n) => (
            <li key={n.id}>
              <button
                type="button"
                className="text-left text-cobalt hover:underline"
                onClick={() => onSelect(n.id)}
              >
                {n.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
