import { PROVIDER_LABELS, type ProviderView, type RouteStep, type Session } from '@aetheros/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Button, inputClass } from '../../components/ui.tsx';
import { ApiRequestError, errorMessage } from '../../lib/api.ts';
import { formatTokens, formatUsd } from '../../lib/format.ts';
import { hubApi } from '../../lib/hub/api.ts';
import { totalsOf } from '../../lib/hub/state.ts';
import { useSessionStream } from '../../lib/hub/useSessionStream.ts';
import { useResource, valueOf } from '../../lib/useResource.ts';
import { ModalDialog } from '../../shell/ModalDialog.tsx';
import { useActions } from '../../shell/useActions.ts';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';
import type { TabViewProps } from '../registry.ts';
import { MessageView } from './MessageList.tsx';
import { RouteEditor } from './RouteEditor.tsx';

/** An AI chat tab: a start form until a conversation exists, then the conversation. */
export function SessionView({ tab }: TabViewProps) {
  const sessionId = tab.params['session'];
  return sessionId ? (
    <Conversation key={sessionId} sessionId={sessionId} />
  ) : (
    <StartForm tabId={tab.id} />
  );
}

function StartForm({ tabId }: { tabId: string }) {
  const { dispatch } = useWorkspace();
  const actions = useActions();
  const providers = useResource(() => hubApi.providers());
  const list = valueOf(providers.resource);
  const [route, setRoute] = useState<RouteStep[] | null>(null);
  const [system, setSystem] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Until the person edits it, the route is the first provider that is ready to use.
  const initial: RouteStep[] = (() => {
    const ready = list?.find((p) => p.keyState !== 'none');
    return ready ? [{ providerId: ready.id, model: '' }] : [];
  })();
  const current = route ?? initial;
  const complete = current.length > 0 && current.every((s) => s.model.trim() !== '');

  const start = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const created = await hubApi.createSession({
        route: current.map((s) => ({ ...s, model: s.model.trim() })),
        ...(system.trim() ? { system: system.trim() } : {}),
      });
      await dispatch({
        type: 'tab.update',
        id: tabId,
        title: created.title,
        params: { session: created.id },
      });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  if (!list) {
    return (
      <div className="p-8 text-muted">
        {providers.resource.status === 'error' ? providers.resource.message : 'Loading…'}
      </div>
    );
  }

  if (list.every((p) => p.keyState === 'none')) {
    return (
      <div className="mx-auto max-w-xl p-8" data-testid="no-provider">
        <Panel title="No model is set up yet">
          <p className="mt-0">
            Add an API key for a cloud provider, or start Ollama on this machine, then come back.
          </p>
          <Button variant="primary" onClick={() => actions.openKind('hub')}>
            Open AI & CLI Hub
          </Button>
        </Panel>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl p-6" data-testid="start-chat">
      <Panel title="New chat">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (complete && !busy) void start();
          }}
        >
          <RouteEditor route={current} providers={list} onChange={setRoute} />
          <label className="mt-4 flex flex-col gap-1 text-muted">
            Instructions for the model (optional)
            <textarea
              className={`${inputClass} h-20 resize-y py-1`}
              value={system}
              onChange={(e) => setSystem(e.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="mt-3 mb-0 text-danger">
              {error}
            </p>
          )}
          <div className="mt-4 flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={!complete || busy}>
              Start chat
            </Button>
            {!complete && (
              <span className="text-muted">Choose a model for every route to start.</span>
            )}
          </div>
        </form>
      </Panel>
    </div>
  );
}

function Conversation({ sessionId }: { sessionId: string }) {
  const { stream, accept, replace } = useSessionStream(sessionId);
  const providers = useResource(() => hubApi.providers());
  const [text, setText] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [routing, setRouting] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const ready = stream.status === 'ready' ? stream.state.session : null;
  const lastContent = ready?.messages.at(-1)?.content;
  const count = ready?.messages.length ?? 0;
  // Keep the newest text in view while the person has not scrolled away from the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastContent, count]);

  useEffect(() => {
    if (ready) composer.current?.focus();
    // Focus the composer once the conversation has loaded, not on every update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready === null]);

  if (stream.status === 'loading') return <div className="p-8 text-muted">Loading…</div>;
  if (stream.status === 'missing') {
    return (
      <div className="mx-auto max-w-xl p-8" data-testid="session-missing">
        <Panel title="This conversation no longer exists">
          It was deleted. Close this tab, or open another conversation from the AI & CLI Hub.
        </Panel>
      </div>
    );
  }

  const session = stream.state.session;
  const streaming = session.streamingMessageId !== null;
  const totals = totalsOf(session.messages);
  const last = session.messages.at(-1);
  const announce =
    !streaming && last?.role === 'assistant'
      ? last.status === 'complete'
        ? 'Reply complete.'
        : last.status === 'cancelled'
          ? 'Reply stopped.'
          : last.status === 'error'
            ? 'Reply failed.'
            : ''
      : '';

  const send = async (): Promise<void> => {
    const body = text.trim();
    if (!body || streaming) return;
    setSendError(null);
    setText('');
    stick.current = true;
    try {
      accept(await hubApi.send(sessionId, crypto.randomUUID(), body));
    } catch (e) {
      setText(body);
      setSendError(
        e instanceof ApiRequestError && e.code === 'reply_in_progress'
          ? 'A reply is still being written. Stop it or wait.'
          : errorMessage(e),
      );
    }
  };

  const stop = (): void => {
    void hubApi.cancel(sessionId).catch((e: unknown) => setSendError(errorMessage(e)));
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="conversation">
      <header className="flex h-9 shrink-0 items-center gap-3 border-b border-line px-3">
        <h1 className="m-0 truncate text-[13px] font-semibold">{session.title}</h1>
        <span className="truncate text-muted" data-testid="route-summary">
          {session.route.map((s) => `${PROVIDER_LABELS[s.providerId]} · ${s.model}`).join('  →  ')}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {!stream.live && (
            <span className="text-muted" role="status">
              {stream.problem ?? 'Reconnecting…'}
            </span>
          )}
          <Button onClick={() => setRouting(true)} disabled={streaming}>
            Route
          </Button>
        </span>
      </header>

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        data-testid="messages"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {session.messages.length === 0 ? (
          <div className="mx-auto max-w-md p-8 text-center text-muted">
            Ask something. Enter sends, Shift+Enter adds a line.
          </div>
        ) : (
          session.messages.map((m) => <MessageView key={m.id} message={m} />)
        )}
      </div>
      <p className="sr-only" role="status">
        {announce}
      </p>

      <footer className="shrink-0 border-t border-line bg-gunmetal p-2">
        {sendError && (
          <p role="alert" className="mt-0 mb-1 text-danger">
            {sendError}
          </p>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="sr-only" htmlFor="composer">
            Message
          </label>
          <textarea
            id="composer"
            ref={composer}
            rows={2}
            className={`${inputClass} h-auto min-h-[3rem] flex-1 resize-none py-1.5 font-sans text-[13px]`}
            placeholder="Message"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              } else if (e.key === 'Escape' && streaming) {
                e.stopPropagation();
                stop();
              }
            }}
          />
          {streaming ? (
            <Button variant="danger" onClick={stop} data-testid="stop">
              Stop
            </Button>
          ) : (
            <Button type="submit" variant="primary" disabled={text.trim() === ''}>
              Send
            </Button>
          )}
        </form>
        <p className="mt-1 mb-0 font-mono text-[11px] text-muted" data-testid="session-totals">
          {totals.replies === 0
            ? 'No replies yet.'
            : `${totals.measured} of ${totals.replies} repl${totals.replies === 1 ? 'y' : 'ies'} measured · in ${formatTokens(totals.inputTokens)} · out ${formatTokens(totals.outputTokens)} · cached ${formatTokens(totals.cacheReadTokens)} · cost ${formatUsd(totals.costUsd)}${totals.costed < totals.replies && totals.costed > 0 ? ` (${totals.costed} priced)` : ''}`}
        </p>
      </footer>

      {routing && (
        <RouteDialog
          session={session}
          providers={valueOf(providers.resource) ?? []}
          onClose={() => setRouting(false)}
          onSaved={(next) => {
            replace((s) => ({
              ...s,
              session: { ...s.session, route: next.route, title: next.title },
            }));
            setRouting(false);
          }}
        />
      )}
    </div>
  );
}

function RouteDialog({
  session,
  providers,
  onClose,
  onSaved,
}: {
  session: Session;
  providers: readonly ProviderView[];
  onClose: () => void;
  onSaved: (next: Session) => void;
}) {
  const [route, setRoute] = useState<RouteStep[]>(session.route);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const complete = route.every((s) => s.model.trim() !== '');
  return (
    <ModalDialog label="Change route" onClose={onClose} className="w-[40rem] max-w-[95vw]">
      <form
        className="p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          hubApi
            .updateSession(session.id, {
              route: route.map((s) => ({ ...s, model: s.model.trim() })),
            })
            .then(onSaved, (err: unknown) => {
              setError(errorMessage(err));
              setBusy(false);
            });
        }}
      >
        <h2 className="mt-0 mb-3 text-[13px] font-semibold">Where replies come from</h2>
        <RouteEditor route={route} providers={providers} onChange={setRoute} />
        {error && (
          <p role="alert" className="mt-3 mb-0 text-danger">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!complete || busy}>
            Save route
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}
