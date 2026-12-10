import { agentStatusLabel, type AgentSessionDetail } from '@aetheros/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Badge, Button, inputClass } from '../../components/ui.tsx';
import { ApiRequestError, errorMessage } from '../../lib/api.ts';
import { agentApi } from '../../lib/agent/api.ts';
import { useAgentStream } from '../../lib/agent/useAgentStream.ts';
import { ItemView } from './Items.tsx';
import { isLive } from './status.ts';

/** A running (or ended) agent session: its transcript, the approvals waiting on you, and a message box. */
export function AgentScreen({ sessionId }: { sessionId: string }) {
  const stream = useAgentStream(sessionId);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const session = stream.status === 'ready' ? stream.session : null;
  const lastText = (() => {
    const last = session?.items.at(-1);
    return last && 'text' in last ? last.text : '';
  })();
  const count = session?.items.length ?? 0;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastText, count]);

  const ready = session !== null;
  useEffect(() => {
    if (ready) composer.current?.focus();
    // Focus the message box once the session has loaded, not on every update.
  }, [ready]);

  if (stream.status === 'loading') return <div className="p-8 text-muted">Loading…</div>;
  if (stream.status === 'missing') {
    return (
      <div className="mx-auto max-w-xl p-8" data-testid="agent-missing">
        <Panel title="This agent session no longer exists">
          It was removed, or the daemon restarted (agent sessions do not survive that). Close this
          tab, or start a new one.
        </Panel>
      </div>
    );
  }
  const current = stream.session;
  const running = current.status === 'running';
  const canSend = current.status === 'ready';

  const send = async (): Promise<void> => {
    const body = text.trim();
    if (!body || !canSend) return;
    setProblem(null);
    setText('');
    stick.current = true;
    try {
      await agentApi.send(sessionId, crypto.randomUUID(), body);
    } catch (e) {
      setText(body);
      setProblem(
        e instanceof ApiRequestError && e.code === 'not_ready' ? e.message : errorMessage(e),
      );
    }
  };
  const stop = (): void => {
    void agentApi.cancel(sessionId).catch((e: unknown) => setProblem(errorMessage(e)));
  };
  const end = (): void => {
    void agentApi.stop(sessionId).catch((e: unknown) => setProblem(errorMessage(e)));
  };
  const showApproval = (): void => {
    const waiting = current.items.find((i) => i.kind === 'permission' && i.status === 'pending');
    if (!waiting) return;
    const el = document.getElementById(`approval-${waiting.id}`);
    el?.scrollIntoView({ block: 'center' });
    el?.focus();
  };

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="agent-session"
      data-status={current.status}
    >
      <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-1">
        <h1 className="m-0 truncate text-[13px] font-semibold">{current.title}</h1>
        <span className="truncate font-mono text-[11px] text-muted" data-testid="agent-cwd">
          {current.agentName ?? current.agentLabel} · {current.cwd}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {!stream.live && (
            <span className="text-muted" role="status">
              {stream.problem ?? 'Reconnecting…'}
            </span>
          )}
          <Badge
            tone={
              current.waiting > 0
                ? 'info'
                : current.status === 'failed'
                  ? 'danger'
                  : current.status === 'ready' || current.status === 'running'
                    ? 'ok'
                    : 'neutral'
            }
          >
            <span data-testid="agent-status">{agentStatusLabel(current)}</span>
          </Badge>
          {current.waiting > 0 && <Button onClick={showApproval}>Show approval</Button>}
          {isLive(current.status) && (
            <Button onClick={end} data-testid="end-agent">
              End session
            </Button>
          )}
        </span>
      </header>

      {(current.status === 'auth_required' || current.status === 'authenticating') && (
        <SignIn session={current} />
      )}
      {current.status === 'failed' && current.error && (
        <p
          role="alert"
          className="m-0 border-b border-line bg-gunmetal px-4 py-2 text-danger"
          data-testid="agent-failed"
        >
          {current.error}
        </p>
      )}
      {current.status === 'closed' && (
        <p className="m-0 border-b border-line bg-gunmetal px-4 py-2 text-muted">
          This session has ended. Start a new agent from the Hub to continue.
        </p>
      )}
      {current.plan && current.plan.length > 0 && <Plan plan={current.plan} />}

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        data-testid="agent-transcript"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {current.items.length === 0 ? (
          <div className="mx-auto max-w-md p-8 text-center text-muted">
            {current.status === 'starting'
              ? 'Starting the agent…'
              : 'Ask the agent to do something. Enter sends, Shift+Enter adds a line.'}
          </div>
        ) : (
          current.items.map((item) => (
            <ItemView key={item.id} sessionId={sessionId} item={item} turnOver={!running} />
          ))
        )}
      </div>
      <p className="sr-only" role="status" aria-live="polite" data-testid="agent-announce">
        {current.waiting > 0
          ? agentStatusLabel(current)
          : current.status === 'ready' && current.stopReason
            ? 'The agent finished.'
            : ''}
      </p>

      <footer className="shrink-0 border-t border-line bg-gunmetal p-2">
        {problem && (
          <p role="alert" className="mt-0 mb-1 text-danger">
            {problem}
          </p>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="sr-only" htmlFor="agent-composer">
            Message to the agent
          </label>
          <textarea
            id="agent-composer"
            ref={composer}
            rows={2}
            disabled={!canSend && !running}
            className={`${inputClass} h-auto min-h-[3rem] flex-1 resize-none py-1.5 font-sans text-[13px]`}
            placeholder={
              canSend
                ? 'Message the agent'
                : running
                  ? 'The agent is working. Stop it to send something else.'
                  : isLive(current.status)
                    ? 'Not ready yet'
                    : 'This session has ended'
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              } else if (e.key === 'Escape' && running) {
                e.stopPropagation();
                stop();
              }
            }}
          />
          {running ? (
            <Button variant="danger" onClick={stop} data-testid="stop-agent">
              Stop
            </Button>
          ) : (
            <Button type="submit" variant="primary" disabled={!canSend || text.trim() === ''}>
              Send
            </Button>
          )}
        </form>
        {current.stopReason && current.status === 'ready' && (
          <p className="mt-1 mb-0 font-mono text-[11px] text-muted" data-testid="stop-reason">
            Last turn ended: {current.stopReason.replaceAll('_', ' ')}
          </p>
        )}
      </footer>
    </div>
  );
}

function SignIn({ session }: { session: AgentSessionDetail }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signingIn = session.status === 'authenticating';
  return (
    <section
      className="shrink-0 border-b border-line bg-gunmetal px-4 py-3"
      data-testid="agent-sign-in"
      aria-label="Sign in"
    >
      <h2 className="m-0 mb-1 text-[13px] font-semibold">
        {session.agentLabel} needs you to sign in
      </h2>
      <p className="m-0 mb-2 text-muted">
        The agent signs in with its own account, not with anything saved in this app. Some ways to
        sign in open a browser on the machine the daemon runs on.
      </p>
      {session.error && (
        <p role="alert" className="m-0 mb-2 text-danger">
          {session.error}
        </p>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {session.authMethods.map((m) => (
          <li key={m.id} className="flex items-center gap-3">
            <Button
              variant="primary"
              disabled={signingIn || busy !== null}
              onClick={() => {
                setBusy(m.id);
                setError(null);
                agentApi.authenticate(session.id, m.id).then(
                  () => setBusy(null),
                  (e: unknown) => {
                    setError(errorMessage(e));
                    setBusy(null);
                  },
                );
              }}
            >
              {signingIn ? 'Signing in…' : m.name}
            </Button>
            {m.description && <span className="text-muted">{m.description}</span>}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="m-0 mt-2 text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

function Plan({ plan }: { plan: NonNullable<AgentSessionDetail['plan']> }) {
  const done = plan.filter((e) => e.status === 'completed').length;
  return (
    <details open className="shrink-0 border-b border-line px-4 py-2" data-testid="agent-plan">
      <summary className="cursor-pointer text-muted">
        Plan · {done} of {plan.length} done
      </summary>
      <ol className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
        {plan.map((entry, i) => (
          <li key={i} className="flex items-baseline gap-2" data-status={entry.status}>
            <span aria-hidden className="w-3 shrink-0 font-mono text-muted">
              {entry.status === 'completed' ? '✓' : entry.status === 'in_progress' ? '›' : '·'}
            </span>
            <span className={entry.status === 'completed' ? 'text-muted line-through' : ''}>
              {entry.content}
            </span>
            <span className="sr-only">{entry.status.replace('_', ' ')}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
