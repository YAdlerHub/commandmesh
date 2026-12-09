import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { StateGate } from '../components/StateGate.tsx';
import { Panel } from '../components/Panel.tsx';
import { EmptyState, ErrorNote, Tag } from '../components/ui.tsx';
import { api, describeError } from '../lib/api.ts';
import type { Message, NodeInfo, ProviderInfo, RuntimeConfig } from '../lib/contract.ts';
import { formatAgo } from '../lib/format.ts';
import { useControl, usePolled } from '../lib/store.tsx';

const MAX_PROMPT = 24_000;

export function HubView() {
  const providers = usePolled((s) => api.providers(s), 15_000);
  const runtime = usePolled((s) => api.runtimeConfig(s), 15_000);

  return (
    <StateGate>
      {(state, { offline }) => (
        <div className="grid h-full min-h-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Chat
            messages={state.messages}
            providers={providers.data}
            providersError={providers.error}
            providersLoading={providers.loading}
            offline={offline}
          />
          <aside
            aria-label="Providers and runtimes"
            className="flex min-h-0 flex-col gap-3 overflow-y-auto border-t border-line p-3 lg:border-t-0 lg:border-l"
          >
            <ProvidersPanel
              providers={providers.data}
              error={providers.error}
              loading={providers.loading}
              runtime={runtime.data}
              onChanged={() => {
                providers.reload();
                runtime.reload();
              }}
              offline={offline}
            />
            <RuntimesPanel
              nodes={state.nodes}
              runtime={runtime.data}
              runtimeError={runtime.error}
            />
            <DiffPanel />
          </aside>
        </div>
      )}
    </StateGate>
  );
}

function Chat({
  messages,
  providers,
  providersError,
  providersLoading,
  offline,
}: {
  messages: readonly Message[];
  providers: ProviderInfo[] | undefined;
  providersError: string | undefined;
  providersLoading: boolean;
  offline: boolean;
}) {
  const { refresh } = useControl();
  const location = useLocation();
  const incoming = (location.state as { prompt?: unknown } | null)?.prompt;
  const [prompt, setPrompt] = useState(typeof incoming === 'string' ? incoming : '');
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const [pending, setPending] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const bottomRef = useRef<HTMLDivElement>(null);

  const available = useMemo(() => (providers ?? []).filter((p) => p.available), [providers]);
  const selected = providers?.find((p) => p.id === providerId);
  const sorted = useMemo(
    () => [...messages].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [messages],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [sorted.length, pending]);

  const noProvider = !providersLoading && providers !== undefined && available.length === 0;
  const tooLong = prompt.length > MAX_PROMPT;
  const canSend =
    prompt.trim() !== '' && !tooLong && pending === undefined && !offline && !noProvider;

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!canSend) return;
    const text = prompt.trim();
    setPending(text);
    setError(undefined);
    try {
      await api.chat({
        prompt: text,
        ...(providerId ? { provider: providerId } : {}),
        ...(model ? { model } : {}),
      });
      setPrompt('');
      await refresh();
    } catch (err) {
      // Keep the prompt so nothing the user typed is lost.
      setError(describeError(err));
    } finally {
      setPending(undefined);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <section aria-label="Conversation" className="flex min-h-0 min-w-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-4" data-testid="chat-transcript">
        {sorted.length === 0 && pending === undefined ? (
          <div className="mx-auto max-w-lg pt-8">
            <EmptyState title="No conversation yet" testId="chat-empty">
              {noProvider
                ? 'No AI provider is available. Install a local model runtime or add an API key in the Providers panel.'
                : 'Ask something below. Replies show which provider and model produced them.'}
            </EmptyState>
          </div>
        ) : (
          <ol className="m-0 mx-auto flex max-w-3xl list-none flex-col gap-3 p-0">
            {sorted.map((m) => (
              <li key={m.id}>
                <Bubble message={m} />
              </li>
            ))}
            {pending !== undefined ? (
              <>
                <li>
                  <div className="ml-auto max-w-[85%] rounded border border-cobalt/40 bg-cobalt-dim/40 px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {pending}
                  </div>
                </li>
                <li data-testid="chat-waiting" className="text-muted">
                  Waiting for {selected?.name ?? 'the provider'}…
                </li>
              </>
            ) : null}
          </ol>
        )}
        <div ref={bottomRef} />
      </div>
      <form
        onSubmit={(e) => void send(e)}
        className="shrink-0 border-t border-line bg-gunmetal p-3"
        aria-label="Send a prompt"
      >
        <div className="mx-auto max-w-3xl">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="chat-provider">
              Provider
            </label>
            <select
              id="chat-provider"
              className="input !w-auto"
              value={providerId}
              onChange={(e) => {
                setProviderId(e.target.value);
                setModel('');
              }}
              data-testid="select-provider"
            >
              <option value="">Automatic provider</option>
              {(providers ?? []).map((p) => (
                <option key={p.id} value={p.id} disabled={!p.available}>
                  {p.name}
                  {p.available ? '' : ' (unavailable)'}
                </option>
              ))}
            </select>
            {selected && selected.models.length > 0 ? (
              <>
                <label className="sr-only" htmlFor="chat-model">
                  Model
                </label>
                <select
                  id="chat-model"
                  className="input !w-auto"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  data-testid="select-model"
                >
                  <option value="">Default model</option>
                  {selected.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            {providersError ? (
              <span className="text-danger">Providers: {providersError}</span>
            ) : null}
          </div>
          <label className="sr-only" htmlFor="chat-prompt">
            Prompt
          </label>
          <textarea
            id="chat-prompt"
            className="input min-h-[4.5rem] resize-y"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={noProvider ? 'No provider available' : 'Message… (Ctrl+Enter to send)'}
            disabled={pending !== undefined}
            aria-invalid={tooLong}
            data-testid="input-prompt"
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <span className={tooLong ? 'text-danger' : 'text-muted'}>
              {prompt.length.toLocaleString()} / {MAX_PROMPT.toLocaleString()}
            </span>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!canSend}
              data-testid="button-send"
            >
              {pending !== undefined ? 'Sending…' : 'Send'}
            </button>
          </div>
          <div className="mt-2">
            <ErrorNote message={error} testId="chat-error" />
          </div>
        </div>
      </form>
    </section>
  );
}

function Bubble({ message }: { message: Message }) {
  const mine = message.role === 'user';
  return (
    <div
      data-testid={`message-${message.role}`}
      className={`max-w-[85%] rounded border px-3 py-2 ${
        mine ? 'ml-auto border-cobalt/40 bg-cobalt-dim/40' : 'border-line bg-gunmetal'
      }`}
    >
      <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}</div>
      <div className="mt-1 text-[11px] text-muted">
        {mine ? 'You' : `${message.provider}${message.model ? ` · ${message.model}` : ''}`} ·{' '}
        {formatAgo(message.createdAt)}
      </div>
    </div>
  );
}

function ProvidersPanel({
  providers,
  error,
  loading,
  runtime,
  onChanged,
  offline,
}: {
  providers: ProviderInfo[] | undefined;
  error: string | undefined;
  loading: boolean;
  runtime: RuntimeConfig | undefined;
  onChanged: () => void;
  offline: boolean;
}) {
  return (
    <Panel title="Providers">
      {loading && !providers ? <p className="m-0 text-muted">Loading providers…</p> : null}
      <ErrorNote message={providers ? undefined : error} testId="providers-error" />
      {providers && providers.length === 0 ? (
        <p className="m-0 text-muted">The daemon reported no providers.</p>
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="provider-list">
        {(providers ?? []).map((p) => (
          <li
            key={p.id}
            data-testid={`provider-${p.id}`}
            className="rounded border border-line bg-obsidian p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{p.name}</span>
              <span className="flex gap-1">
                {p.kind ? <Tag>{p.kind}</Tag> : null}
                <Tag tone={p.available ? 'ok' : 'muted'}>
                  {p.available ? 'available' : 'unavailable'}
                </Tag>
              </span>
            </div>
            <p className="mt-1 mb-0 text-muted">{p.description}</p>
            {p.models.length > 0 ? (
              <p className="mt-1 mb-0 font-mono text-[11px] text-muted [overflow-wrap:anywhere]">
                {p.models.slice(0, 6).join(', ')}
                {p.models.length > 6 ? `, +${p.models.length - 6} more` : ''}
              </p>
            ) : null}
            {p.kind === 'cloud' ? (
              <KeyForm provider={p} runtime={runtime} onChanged={onChanged} offline={offline} />
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function KeyForm({
  provider,
  runtime,
  onChanged,
  offline,
}: {
  provider: ProviderInfo;
  runtime: RuntimeConfig | undefined;
  onChanged: () => void;
  offline: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const configured =
    provider.configured ?? runtime?.vault.configured.includes(provider.id) ?? false;
  const vaultUnavailable = runtime !== undefined && !runtime.vault.available;

  async function save(value: string) {
    setBusy(true);
    setError(undefined);
    try {
      await api.setProviderKey(provider.id, value);
      setKey('');
      setOpen(false);
      onChanged();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 border-t border-line pt-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted">
          {vaultUnavailable
            ? 'Encrypted vault unavailable on this machine'
            : configured
              ? 'API key stored in the encrypted vault'
              : 'No API key'}
        </span>
        <span className="flex gap-1.5">
          {configured && !vaultUnavailable ? (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy || offline}
              onClick={() => void save('')}
              data-testid={`button-remove-key-${provider.id}`}
            >
              Remove
            </button>
          ) : null}
          <button
            type="button"
            className="btn"
            disabled={vaultUnavailable || offline}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            data-testid={`button-key-${provider.id}`}
          >
            {configured ? 'Replace key' : 'Add key'}
          </button>
        </span>
      </div>
      {open ? (
        <form
          className="mt-2 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim()) void save(key.trim());
          }}
        >
          <label className="sr-only" htmlFor={`key-${provider.id}`}>
            {provider.name} API key
          </label>
          <input
            id={`key-${provider.id}`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="input font-mono"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="Paste API key"
            data-testid={`input-key-${provider.id}`}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || key.trim() === ''}
            data-testid={`button-save-key-${provider.id}`}
          >
            {busy ? 'Saving…' : 'Save'}
          </button>
        </form>
      ) : null}
      <div className="mt-1.5">
        <ErrorNote message={error} />
      </div>
    </div>
  );
}

function RuntimesPanel({
  nodes,
  runtime,
  runtimeError,
}: {
  nodes: readonly NodeInfo[];
  runtime: RuntimeConfig | undefined;
  runtimeError: string | undefined;
}) {
  const local = nodes[0];
  return (
    <Panel title="Local runtimes">
      {local ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="runtime-tools">
          {local.tools.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2">
              <span className={t.installed ? '' : 'text-muted'}>{t.name}</span>
              <span className="font-mono text-[12px] text-muted [overflow-wrap:anywhere]">
                {t.installed ? (t.version ?? 'installed') : 'not found'}
              </span>
            </li>
          ))}
          {local.tools.length === 0 ? <li className="text-muted">No tools reported.</li> : null}
        </ul>
      ) : (
        <p className="m-0 text-muted">The local node has not reported its inventory yet.</p>
      )}
      {runtime ? (
        <>
          <p className="mt-2 mb-0 text-muted [overflow-wrap:anywhere]">
            Workspace: <span className="font-mono text-titanium">{runtime.workspaceDir}</span>
          </p>
          {runtime.options.length > 0 ? (
            <ul
              className="mt-2 mb-0 flex list-none flex-col gap-1 p-0"
              data-testid="runtime-options"
            >
              {runtime.options.map((o) => (
                <li key={o.id} className="flex items-start justify-between gap-2">
                  <span>
                    {o.action === 'install' ? 'Install' : 'Update'} {o.name}
                  </span>
                  <span className="text-right text-[12px] text-muted">
                    {o.available ? 'possible' : (o.reason ?? 'unavailable')}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {runtimeError && !runtime ? (
        <p className="mt-2 mb-0 text-muted">Runtime details: {runtimeError}</p>
      ) : null}
    </Panel>
  );
}

function DiffPanel() {
  const [data, setData] = useState<{ branch: string; status: string; diff: string } | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    setError(undefined);
    try {
      setData(await api.runtimeDiff());
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Git diff"
      aside={
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void load()}
          data-testid="button-load-diff"
        >
          {busy ? 'Loading…' : data ? 'Refresh' : 'Load'}
        </button>
      }
    >
      {!data && !error ? (
        <p className="m-0 text-muted">Shows uncommitted changes in the configured workspace.</p>
      ) : null}
      <ErrorNote message={error} testId="diff-error" />
      {data ? (
        <div data-testid="diff-result">
          <p className="m-0 text-muted">
            Branch <span className="font-mono text-titanium">{data.branch || 'unknown'}</span>
          </p>
          {data.status ? (
            <pre className="mt-2 mb-0 max-h-32 overflow-auto rounded border border-line bg-obsidian p-2 font-mono text-[11px]">
              {data.status}
            </pre>
          ) : null}
          {data.diff ? (
            <DiffText diff={data.diff} />
          ) : (
            <p className="mt-2 mb-0 text-muted">Working tree is clean.</p>
          )}
        </div>
      ) : null}
    </Panel>
  );
}

function DiffText({ diff }: { diff: string }) {
  const lines = diff.split('\n').slice(0, 2000);
  return (
    <pre className="mt-2 mb-0 max-h-72 overflow-auto rounded border border-line bg-obsidian p-2 font-mono text-[11px]">
      {lines.map((line, i) => (
        <span
          key={i}
          className={
            line.startsWith('+') && !line.startsWith('+++')
              ? 'block text-ok'
              : line.startsWith('-') && !line.startsWith('---')
                ? 'block text-danger'
                : line.startsWith('@@')
                  ? 'block text-cobalt'
                  : 'block'
          }
        >
          {line || ' '}
        </span>
      ))}
    </pre>
  );
}
