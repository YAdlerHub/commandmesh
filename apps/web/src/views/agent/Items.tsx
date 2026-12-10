import type { AgentItem, PermissionItem, ToolContent, ToolItem } from '@aetheros/shared';
import { memo, useMemo, useState } from 'react';
import { Badge, Button } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { agentApi } from '../../lib/agent/api.ts';
import { diffText } from '../../lib/diff.ts';
import { MessageText } from '../hub/MessageList.tsx';
import { TOOL_KIND_LABEL, optionVariant, toolLabel, toolTone } from './status.ts';

/** The agent's own words. Text only: nothing it writes is read as markup. */
function Said({ item }: { item: Extract<AgentItem, { kind: 'agent' }> }) {
  return (
    <article
      className="border-b border-line px-4 py-3"
      data-testid="agent-said"
      aria-label="Agent reply"
    >
      <MessageText text={item.text} />
      {item.truncated && <p className="m-0 mt-1 text-muted">The rest of this reply was cut.</p>}
    </article>
  );
}

function Prompt({ item }: { item: Extract<AgentItem, { kind: 'user' }> }) {
  return (
    <article
      className="border-b border-line bg-gunmetal/60 px-4 py-3"
      data-testid="agent-prompt"
      aria-label="Your message"
    >
      <header className="mb-1 text-[11px] font-medium text-titanium">You</header>
      <p className="m-0 break-words whitespace-pre-wrap">{item.text}</p>
    </article>
  );
}

function Thought({ item }: { item: Extract<AgentItem, { kind: 'thought' }> }) {
  return (
    <details className="border-b border-line px-4 py-2 text-muted" data-testid="agent-thought">
      <summary className="cursor-pointer">Thinking</summary>
      <p className="m-0 mt-1 break-words whitespace-pre-wrap">{item.text}</p>
    </details>
  );
}

function Notice({ item }: { item: Extract<AgentItem, { kind: 'notice' }> }) {
  return item.level === 'error' ? (
    <p
      role="alert"
      className="m-0 border-b border-line px-4 py-2 text-danger"
      data-testid="agent-notice"
    >
      {item.text}
    </p>
  ) : (
    <p className="m-0 border-b border-line px-4 py-2 text-muted" data-testid="agent-notice">
      {item.text}
    </p>
  );
}

/** What an edit changed, as lines: removed in red, added in green, a few unchanged lines around each. */
export function DiffBlock({
  path,
  oldText,
  newText,
  truncated,
}: Extract<ToolContent, { type: 'diff' }>) {
  const diff = useMemo(() => diffText(oldText, newText), [oldText, newText]);
  return (
    <figure
      className="m-0 overflow-hidden rounded border border-line bg-obsidian"
      data-testid="diff"
    >
      <figcaption className="flex h-6 items-center justify-between gap-3 border-b border-line px-2 text-[11px]">
        <span className="truncate font-mono text-titanium">{path}</span>
        <span className="shrink-0 font-mono text-muted">
          {oldText === null && 'new file · '}
          <span className="text-ok">+{diff.added}</span>{' '}
          <span className="text-danger">−{diff.removed}</span>
        </span>
      </figcaption>
      {diff.tooLarge ? (
        <p className="m-0 p-2 text-muted">
          This change is too large to compare here. The new file is {newText.split('\n').length}{' '}
          lines.
        </p>
      ) : diff.lines.length === 0 ? (
        <p className="m-0 p-2 text-muted">No lines changed.</p>
      ) : (
        <pre className="m-0 max-h-72 overflow-auto py-1 font-mono text-[12px] leading-snug">
          {diff.lines.map((line, i) =>
            line.type === 'gap' ? (
              <div key={i} className="px-2 text-muted">
                … {line.count} unchanged line{line.count === 1 ? '' : 's'}
              </div>
            ) : (
              <div
                key={i}
                data-line={line.type}
                className={`flex px-2 ${
                  line.type === 'add'
                    ? 'bg-ok/10 text-ok'
                    : line.type === 'del'
                      ? 'bg-danger/10 text-danger'
                      : ''
                }`}
              >
                <span aria-hidden className="w-4 shrink-0 select-none">
                  {line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}
                </span>
                <span className="sr-only">
                  {line.type === 'add' ? 'added: ' : line.type === 'del' ? 'removed: ' : ''}
                </span>
                <span className="min-w-0 whitespace-pre-wrap break-all">{line.text || ' '}</span>
              </div>
            ),
          )}
        </pre>
      )}
      {truncated && (
        <p className="m-0 border-t border-line p-2 text-muted">This file was cut for display.</p>
      )}
    </figure>
  );
}

function ToolCard({ item, turnOver }: { item: ToolItem; turnOver: boolean }) {
  return (
    <article
      className="border-b border-line px-4 py-2"
      data-testid="tool-call"
      data-status={item.status}
      aria-label={`${TOOL_KIND_LABEL[item.tool]}: ${item.title}`}
    >
      <header className="flex items-center gap-2">
        <Badge>{TOOL_KIND_LABEL[item.tool]}</Badge>
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-titanium">
          {item.title}
        </span>
        <Badge tone={toolTone(item.status, turnOver)}>{toolLabel(item.status, turnOver)}</Badge>
      </header>
      {item.locations.length > 0 && (
        <p className="m-0 mt-1 truncate font-mono text-[11px] text-muted">
          {item.locations.map((l) => (l.line === null ? l.path : `${l.path}:${l.line}`)).join(', ')}
        </p>
      )}
      {item.content.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          {item.content.map((c, i) =>
            c.type === 'diff' ? (
              <DiffBlock key={i} {...c} />
            ) : (
              <pre
                key={i}
                className="m-0 max-h-48 overflow-auto rounded border border-line bg-obsidian p-2 font-mono text-[12px] whitespace-pre-wrap"
              >
                {c.text}
                {c.truncated && '\n[cut for display]'}
              </pre>
            ),
          )}
        </div>
      )}
      {item.input !== null && (
        <details className="mt-1 text-muted">
          <summary className="cursor-pointer">What the agent passed it</summary>
          <pre className="m-0 mt-1 max-h-40 overflow-auto font-mono text-[11px] whitespace-pre-wrap break-all">
            {item.input}
          </pre>
        </details>
      )}
    </article>
  );
}

/**
 * An approval waits here until the person picks one of the options the agent offered. Nothing is
 * pre-selected and nothing takes focus by itself, so Enter in the message box can never approve.
 */
function ApprovalCard({ sessionId, item }: { sessionId: string; item: PermissionItem }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = item.status === 'pending';
  const chosen = item.options.find((o) => o.id === item.optionId);

  const answer = (optionId: string): void => {
    setBusy(optionId);
    setError(null);
    agentApi.answer(sessionId, item.id, optionId).then(
      () => setBusy(null),
      (e: unknown) => {
        setError(errorMessage(e));
        setBusy(null);
      },
    );
  };

  return (
    <article
      id={`approval-${item.id}`}
      tabIndex={-1}
      className={`border-b border-line px-4 py-3 outline-none focus-visible:ring-1 focus-visible:ring-cobalt ${
        pending ? 'border-l-2 border-l-cobalt bg-gunmetal' : ''
      }`}
      data-testid="approval"
      data-status={item.status}
      aria-label={`Approval: ${item.title}`}
    >
      <header className="flex items-center gap-2">
        <Badge tone={pending ? 'info' : 'neutral'}>
          {pending ? 'Needs your answer' : 'Answered'}
        </Badge>
        <Badge>{TOOL_KIND_LABEL[item.tool]}</Badge>
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-titanium">
          {item.title}
        </span>
      </header>
      {item.input !== null && (
        <pre className="m-0 mt-2 max-h-32 overflow-auto rounded border border-line bg-obsidian p-2 font-mono text-[11px] whitespace-pre-wrap break-all">
          {item.input}
        </pre>
      )}
      {pending ? (
        <>
          <div
            className="mt-2 flex flex-wrap gap-2"
            role="group"
            aria-label={`Answer: ${item.title}`}
          >
            {item.options.map((o) => (
              <Button
                key={o.id}
                variant={optionVariant(o.kind)}
                disabled={busy !== null}
                onClick={() => answer(o.id)}
                data-option={o.kind}
              >
                {o.name}
              </Button>
            ))}
          </div>
          {item.options.some((o) => o.kind === 'allow_always' || o.kind === 'reject_always') && (
            <p className="m-0 mt-1 text-[11px] text-muted">
              “Always” is remembered by the agent itself, not by this app. The agent decides how
              long and where.
            </p>
          )}
        </>
      ) : (
        <p className="m-0 mt-2 text-muted" data-testid="approval-result">
          {item.status === 'cancelled'
            ? 'Cancelled before you answered. Nothing was approved.'
            : `You chose: ${chosen?.name ?? item.optionId ?? 'an option'}`}
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 mt-1 text-danger">
          {error}
        </p>
      )}
    </article>
  );
}

/** One item of the transcript. Memoised: a long reply streaming in does not redraw the rest. */
export const ItemView = memo(function ItemView({
  sessionId,
  item,
  turnOver,
}: {
  sessionId: string;
  item: AgentItem;
  /** No turn is running: a tool call that is still pending will not be finished by this turn. */
  turnOver: boolean;
}) {
  switch (item.kind) {
    case 'user':
      return <Prompt item={item} />;
    case 'agent':
      return <Said item={item} />;
    case 'thought':
      return <Thought item={item} />;
    case 'tool':
      return <ToolCard item={item} turnOver={turnOver} />;
    case 'permission':
      return <ApprovalCard sessionId={sessionId} item={item} />;
    case 'notice':
      return <Notice item={item} />;
  }
});
