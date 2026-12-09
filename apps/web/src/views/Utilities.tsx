import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Panel } from '../components/Panel.tsx';
import { EmptyState, ErrorNote, Page, Tag } from '../components/ui.tsx';
import { api, describeError } from '../lib/api.ts';
import type { ScrapeResult } from '../lib/contract.ts';
import { safeHttpUrl } from '../lib/format.ts';
import {
  BUILTIN_PROMPTS,
  loadPrompts,
  matchesPrompt,
  parseTags,
  promptContainsSecret,
  savePrompts,
  type PromptItem,
} from '../lib/prompts.ts';
import { checkRegex, type RegexOutcome } from '../lib/regexCore.ts';
import { runRegexSandboxed } from '../lib/regexRunner.ts';
import {
  MAX_INPUT_CHARS,
  maskSecret,
  redact,
  scanSecrets,
  type ScanResult,
  type Severity,
} from '../lib/scanner.ts';
import { useControl } from '../lib/store.tsx';

type Tab = 'prompts' | 'scanner' | 'reader';
const TABS: { id: Tab; label: string }[] = [
  { id: 'prompts', label: 'Prompt library' },
  { id: 'scanner', label: 'Secret & regex scanner' },
  { id: 'reader', label: 'Web page reader' },
];

export function UtilitiesView() {
  const [tab, setTab] = useState<Tab>('prompts');
  return (
    <Page>
      <div role="tablist" aria-label="Utilities" className="mb-4 flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            onClick={() => setTab(t.id)}
            data-testid={`tab-${t.id}`}
            className={`-mb-px border-b-2 px-3 py-2 ${
              tab === t.id
                ? 'border-cobalt text-titanium'
                : 'border-transparent text-muted hover:text-titanium'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'prompts' ? <PromptLibrary /> : null}
        {tab === 'scanner' ? <Scanner /> : null}
        {tab === 'reader' ? <Reader /> : null}
      </div>
    </Page>
  );
}

/* ----------------------------- Prompt library ----------------------------- */

function PromptLibrary() {
  const navigate = useNavigate();
  const [custom, setCustom] = useState<PromptItem[]>(() => loadPrompts());
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<PromptItem | 'new' | undefined>();
  const [copied, setCopied] = useState<string | undefined>();
  const [storageError, setStorageError] = useState<string | undefined>();

  const all = useMemo(() => [...custom, ...BUILTIN_PROMPTS], [custom]);
  const shown = all.filter((p) => matchesPrompt(p, query));

  function persist(next: PromptItem[]) {
    setStorageError(
      savePrompts(next)
        ? undefined
        : 'This browser refused to store prompts, so changes will be lost when you close the app.',
    );
    setCustom(next);
  }

  async function copy(p: PromptItem) {
    try {
      await navigator.clipboard.writeText(p.body);
      setCopied(p.id);
      setTimeout(() => setCopied((c) => (c === p.id ? undefined : c)), 1500);
    } catch {
      setStorageError('Copy was blocked by the browser. Select the text and copy it manually.');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="prompt-search">
          Search prompts
        </label>
        <input
          id="prompt-search"
          type="search"
          className="input !w-72"
          placeholder="Search prompts or tags…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-testid="input-prompt-search"
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setEditing('new')}
          data-testid="button-new-prompt"
        >
          New prompt
        </button>
        <span className="text-muted">
          Your prompts are saved in this app profile only, not sent anywhere.
        </span>
      </div>
      <ErrorNote message={storageError} />
      {editing ? (
        <PromptEditor
          key={editing === 'new' ? 'new' : editing.id}
          initial={editing === 'new' ? undefined : editing}
          onCancel={() => setEditing(undefined)}
          onSave={(item) => {
            persist(
              custom.some((c) => c.id === item.id)
                ? custom.map((c) => (c.id === item.id ? item : c))
                : [item, ...custom],
            );
            setEditing(undefined);
          }}
        />
      ) : null}
      {shown.length === 0 ? (
        <EmptyState title="No prompts match" testId="prompts-empty">
          Try a different search, or create a new prompt.
        </EmptyState>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2" data-testid="prompt-list">
          {shown.map((p) => (
            <li
              key={p.id}
              data-testid={`prompt-${p.id}`}
              className="flex min-w-0 flex-col rounded border border-line bg-gunmetal p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="m-0 text-[13px] font-semibold [overflow-wrap:anywhere]">
                  {p.title}
                </h3>
                {p.builtin ? <Tag>built-in</Tag> : null}
              </div>
              <p className="mt-1.5 mb-0 line-clamp-4 whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
                {p.body}
              </p>
              {p.tags.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {p.tags.map((t) => (
                    <Tag key={t}>{t}</Tag>
                  ))}
                </div>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void navigate('/hub', { state: { prompt: p.body } })}
                  data-testid={`button-use-${p.id}`}
                >
                  Use in Hub
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => void copy(p)}
                  data-testid={`button-copy-${p.id}`}
                >
                  {copied === p.id ? 'Copied' : 'Copy'}
                </button>
                {!p.builtin ? (
                  <>
                    <button type="button" className="btn" onClick={() => setEditing(p)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => persist(custom.filter((c) => c.id !== p.id))}
                      data-testid={`button-delete-${p.id}`}
                    >
                      Delete
                    </button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PromptEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: PromptItem | undefined;
  onSave: (item: PromptItem) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [body, setBody] = useState(initial?.body ?? '');
  const [tags, setTags] = useState(initial?.tags.join(', ') ?? '');
  const hasSecret = promptContainsSecret(body);
  const canSave = title.trim() !== '' && body.trim() !== '' && !hasSecret;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    onSave({
      id: initial?.id ?? `p-${Math.random().toString(36).slice(2, 10)}`,
      title: title.trim(),
      body,
      tags: parseTags(tags),
    });
  }

  return (
    <Panel title={initial ? 'Edit prompt' : 'New prompt'}>
      <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Prompt editor">
        <div>
          <label className="label" htmlFor="prompt-title">
            Title
          </label>
          <input
            id="prompt-title"
            className="input"
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
            data-testid="input-prompt-title"
          />
        </div>
        <div>
          <label className="label" htmlFor="prompt-body">
            Prompt
          </label>
          <textarea
            id="prompt-body"
            className="input min-h-32 resize-y font-mono"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            data-testid="input-prompt-body"
          />
          {hasSecret ? (
            <p role="alert" className="m-0 mt-1 text-danger" data-testid="prompt-secret-warning">
              This text looks like it contains a credential. Prompts are stored unencrypted, so
              remove it before saving.
            </p>
          ) : null}
        </div>
        <div>
          <label className="label" htmlFor="prompt-tags">
            Tags (comma separated)
          </label>
          <input
            id="prompt-tags"
            className="input"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            data-testid="input-prompt-tags"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!canSave}
            data-testid="button-save-prompt"
          >
            Save prompt
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Panel>
  );
}

/* --------------------------- Secret & regex scanner --------------------------- */

const SEVERITY_TONE: Record<Severity, 'danger' | 'warn' | 'muted'> = {
  high: 'danger',
  medium: 'warn',
  low: 'muted',
};

function Scanner() {
  const [text, setText] = useState('');
  const [pattern, setPattern] = useState('');
  const [flags, setFlags] = useState('g');
  const [reveal, setReveal] = useState(false);
  const [result, setResult] = useState<ScanResult | undefined>();
  const [regexOutcome, setRegexOutcome] = useState<RegexOutcome | undefined>();
  const [regexError, setRegexError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const runId = useRef(0);

  const check = pattern ? checkRegex(pattern, flags) : undefined;

  // Built-in rules are linear-time, so they can run on every edit (debounced).
  useEffect(() => {
    const timer = setTimeout(() => setResult(text ? scanSecrets(text) : undefined), 200);
    return () => clearTimeout(timer);
  }, [text]);

  async function runCustom() {
    if (!check?.ok) return;
    const id = ++runId.current;
    setBusy(true);
    setRegexError(undefined);
    try {
      const outcome = await runRegexSandboxed({ pattern, flags: check.flags, input: text });
      if (id === runId.current) setRegexOutcome(outcome);
    } catch (e) {
      if (id === runId.current) {
        setRegexOutcome(undefined);
        setRegexError(describeError(e));
      }
    } finally {
      if (id === runId.current) setBusy(false);
    }
  }

  async function copyRedacted() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(redact(text, result.findings));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setRegexError('Copy was blocked by the browser.');
    }
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Panel
        title="Paste text to scan"
        aside={
          <button
            type="button"
            className="btn"
            disabled={!text}
            onClick={() => {
              setText('');
              setRegexOutcome(undefined);
              setRegexError(undefined);
            }}
            data-testid="button-clear-scan"
          >
            Clear
          </button>
        }
      >
        <label className="sr-only" htmlFor="scan-input">
          Text to scan
        </label>
        <textarea
          id="scan-input"
          className="input min-h-72 resize-y font-mono text-[12px]"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setRegexOutcome(undefined);
          }}
          placeholder="Paste a config file, log, diff or prompt…"
          spellCheck={false}
          autoComplete="off"
          data-testid="input-scan-text"
        />
        <p className="mt-2 mb-0 text-muted">
          Scanning happens in this window only. Nothing you paste is uploaded, saved or logged, and
          results show masked values. {text.length.toLocaleString()} /{' '}
          {MAX_INPUT_CHARS.toLocaleString()} characters.
        </p>
      </Panel>

      <div className="flex min-w-0 flex-col gap-4">
        <Panel
          title="Secret findings"
          aside={
            result && result.findings.length > 0 ? (
              <button
                type="button"
                className="btn"
                onClick={() => void copyRedacted()}
                data-testid="button-copy-redacted"
              >
                {copied ? 'Copied' : 'Copy redacted text'}
              </button>
            ) : null
          }
        >
          {!result ? (
            <p className="m-0 text-muted" data-testid="scan-idle">
              Paste text on the left to scan it.
            </p>
          ) : result.findings.length === 0 ? (
            <p className="m-0 text-ok" data-testid="scan-clean">
              No known secret patterns found in {result.scannedChars.toLocaleString()} characters.
              This is not proof the text is safe.
            </p>
          ) : (
            <>
              <p role="status" className="m-0 mb-2 text-danger" data-testid="scan-summary">
                {result.findings.length} possible secret{result.findings.length === 1 ? '' : 's'}{' '}
                found
                {result.truncated ? ' (results capped)' : ''}.
              </p>
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0" data-testid="scan-findings">
                {result.findings.map((f, i) => (
                  <li
                    key={`${f.start}-${i}`}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded border border-line bg-obsidian px-2 py-1.5"
                  >
                    <Tag tone={SEVERITY_TONE[f.severity]}>{f.severity}</Tag>
                    <span>{f.label}</span>
                    <span className="font-mono text-muted">
                      line {f.line}, col {f.column}
                    </span>
                    <span className="ml-auto font-mono text-[12px]" data-testid="finding-preview">
                      {f.preview}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Panel>

        <Panel title="Custom regex">
          <div className="grid grid-cols-[1fr_5rem] gap-2">
            <div>
              <label className="label" htmlFor="regex-pattern">
                Pattern
              </label>
              <input
                id="regex-pattern"
                className="input font-mono"
                value={pattern}
                onChange={(e) => {
                  setPattern(e.target.value);
                  setRegexOutcome(undefined);
                  setRegexError(undefined);
                }}
                spellCheck={false}
                placeholder="e.g. \bAKIA[0-9A-Z]{16}\b"
                data-testid="input-regex-pattern"
              />
            </div>
            <div>
              <label className="label" htmlFor="regex-flags">
                Flags
              </label>
              <input
                id="regex-flags"
                className="input font-mono"
                value={flags}
                onChange={(e) => {
                  setFlags(e.target.value);
                  setRegexOutcome(undefined);
                  setRegexError(undefined);
                }}
                spellCheck={false}
                data-testid="input-regex-flags"
              />
            </div>
          </div>
          {check && !check.ok ? (
            <p role="alert" className="m-0 mt-2 text-danger" data-testid="regex-problem">
              {check.problem}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!check?.ok || !text || busy}
              onClick={() => void runCustom()}
              data-testid="button-run-regex"
            >
              {busy ? 'Running…' : 'Test pattern'}
            </button>
            <label className="flex items-center gap-2 text-muted">
              <input
                type="checkbox"
                checked={reveal}
                onChange={(e) => setReveal(e.target.checked)}
                data-testid="check-reveal"
              />
              Show matched text
            </label>
          </div>
          <p className="mt-2 mb-0 text-muted">
            Patterns run in a separate worker with a {1.5}s limit, up to 300 characters, 200
            matches. Nested repeats such as (a+)+ are rejected.
          </p>
          <div className="mt-2">
            <ErrorNote message={regexError} testId="regex-error" />
          </div>
          {regexOutcome ? (
            <div className="mt-2" data-testid="regex-result">
              <p className="m-0 mb-1" data-testid="regex-count">
                {regexOutcome.matches.length === 0
                  ? 'No matches.'
                  : `${regexOutcome.matches.length} match${regexOutcome.matches.length === 1 ? '' : 'es'}${regexOutcome.truncated ? ' (stopped at the limit)' : ''}.`}
              </p>
              <ul className="m-0 flex max-h-56 list-none flex-col gap-1 overflow-y-auto p-0">
                {regexOutcome.matches.map((m, i) => (
                  <li
                    key={i}
                    className="flex items-center justify-between gap-2 rounded border border-line bg-obsidian px-2 py-1"
                  >
                    <span className="font-mono text-muted">
                      line {m.line}, col {m.column}
                    </span>
                    <span className="font-mono text-[12px] [overflow-wrap:anywhere]">
                      {reveal ? m.text : maskSecret(m.text)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Panel>
      </div>
    </div>
  );
}

/* ------------------------------ Web page reader ------------------------------ */

function Reader() {
  const { refresh } = useControl();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [page, setPage] = useState<ScrapeResult | undefined>();
  const [saved, setSaved] = useState(false);
  const valid = safeHttpUrl(url.trim()) !== undefined;

  async function fetchPage(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      setPage(await api.scrape(url.trim()));
    } catch (err) {
      setPage(undefined);
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveAsNote() {
    if (!page) return;
    setError(undefined);
    try {
      await api.createNote({
        title: (page.title || page.url).slice(0, 160),
        body: page.text.slice(0, 30_000) || page.url,
        sourceUrl: page.url,
      });
      setSaved(true);
      await refresh();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <Panel title="Read a public web page">
      <form
        onSubmit={(e) => void fetchPage(e)}
        className="flex flex-wrap items-end gap-2"
        aria-label="Read a web page"
      >
        <div className="min-w-64 flex-1">
          <label className="label" htmlFor="reader-url">
            Page URL
          </label>
          <input
            id="reader-url"
            className="input font-mono"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/article"
            data-testid="input-reader-url"
          />
        </div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!valid || busy}
          data-testid="button-read-page"
        >
          {busy ? 'Reading…' : 'Read page'}
        </button>
      </form>
      <p className="mt-2 mb-0 text-muted">
        Public pages only. The daemon fetches the page; no cookies or accounts are used.
      </p>
      <div className="mt-2">
        <ErrorNote message={error} testId="reader-error" />
      </div>
      {page ? (
        <div className="mt-3" data-testid="reader-result">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="m-0 text-[14px] font-semibold [overflow-wrap:anywhere]">
                {page.title || 'Untitled page'}
              </h3>
              <p className="m-0 font-mono text-[12px] text-muted [overflow-wrap:anywhere]">
                {page.url}
              </p>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => void saveAsNote()}
              disabled={saved}
              data-testid="button-save-page-note"
            >
              {saved ? 'Saved to Memory' : 'Save to Memory'}
            </button>
          </div>
          <pre className="mt-3 mb-0 max-h-96 overflow-auto rounded border border-line bg-obsidian p-3 text-[12px] whitespace-pre-wrap [overflow-wrap:anywhere]">
            {page.text}
          </pre>
        </div>
      ) : null}
    </Panel>
  );
}
