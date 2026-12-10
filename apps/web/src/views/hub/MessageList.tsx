import { PROVIDER_LABELS, type Message } from '@aetheros/shared';
import { useState } from 'react';
import { Badge, Button } from '../../components/ui.tsx';
import { formatTokens, formatUsd } from '../../lib/format.ts';
import { paragraphs, splitBlocks, splitInline } from '../../lib/hub/text.ts';

function CodeBlock({ lang, code, closed }: { lang: string; code: string; closed: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <figure className="m-0 my-2 overflow-hidden rounded border border-line bg-obsidian">
      <figcaption className="flex h-6 items-center justify-between border-b border-line px-2 text-[11px] text-muted">
        <span>{lang || 'code'}</span>
        {closed && typeof navigator.clipboard?.writeText === 'function' && (
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent p-0 text-[11px] text-muted hover:text-titanium"
            onClick={() => {
              void navigator.clipboard.writeText(code).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        )}
      </figcaption>
      <pre className="m-0 overflow-x-auto p-2 font-mono text-[12px] leading-snug">
        <code>{code}</code>
      </pre>
    </figure>
  );
}

/** Model output as text: prose, `inline code` and fenced blocks. Never interpreted as markup. */
export function MessageText({ text }: { text: string }) {
  return (
    <div className="break-words">
      {splitBlocks(text).map((block, i) =>
        block.type === 'code' ? (
          <CodeBlock key={i} {...block} />
        ) : (
          paragraphs(block.text).map((p, j) => (
            <p key={`${i}-${j}`} className="m-0 mb-2 whitespace-pre-wrap last:mb-0">
              {splitInline(p).map((piece, k) =>
                piece.type === 'code' ? (
                  <code key={k} className="rounded bg-obsidian px-1 font-mono text-[12px]">
                    {piece.text}
                  </code>
                ) : (
                  piece.text
                ),
              )}
            </p>
          ))
        ),
      )}
    </div>
  );
}

function UsageLine({ message }: { message: Message }) {
  if (message.role !== 'assistant' || !message.committed || message.status === 'streaming')
    return null;
  const u = message.usage;
  if (!u) {
    return <p className="m-0 mt-1 text-muted">Usage not reported by the provider.</p>;
  }
  return (
    <p className="m-0 mt-1 font-mono text-[11px] text-muted" data-testid="usage-line">
      in {formatTokens(u.inputTokens)} · out {formatTokens(u.outputTokens)}
      {u.cacheReadTokens !== null && ` · cached ${formatTokens(u.cacheReadTokens)}`} ·{' '}
      {message.costUsd !== null
        ? `${formatUsd(message.costUsd)} (${message.costSource === 'provider' ? 'reported by provider' : 'from your price'})`
        : 'cost unknown'}
    </p>
  );
}

export function MessageView({ message }: { message: Message }) {
  const mine = message.role === 'user';
  const who = mine
    ? 'You'
    : message.providerId
      ? `${PROVIDER_LABELS[message.providerId]} · ${message.model ?? ''}`
      : 'Assistant';
  return (
    <article
      className={`border-b border-line px-4 py-3 ${mine ? 'bg-gunmetal/60' : ''}`}
      data-testid={mine ? 'message-user' : 'message-assistant'}
      data-status={message.status}
      aria-label={mine ? 'Your message' : `Reply from ${who}`}
    >
      <header className="mb-1 flex items-center gap-2 text-[11px] text-muted">
        <span className="font-medium text-titanium">{who}</span>
        {message.status === 'streaming' && (
          <Badge tone="info">{message.committed ? 'Writing…' : 'Connecting…'}</Badge>
        )}
        {message.status === 'cancelled' && <Badge>Stopped</Badge>}
        {message.status === 'interrupted' && <Badge tone="danger">Interrupted</Badge>}
        {message.status === 'error' && <Badge tone="danger">Failed</Badge>}
      </header>

      {message.fallbacks.map((f, i) => (
        <p key={i} className="m-0 mb-1 text-[12px] text-muted" data-testid="fallback-notice">
          Moved on from {PROVIDER_LABELS[f.from.providerId]} ({f.from.model}) before any text
          appeared: {f.reason}
        </p>
      ))}

      {message.content !== '' && <MessageText text={message.content} />}

      {message.status === 'error' && message.error && (
        <p role="alert" className="m-0 mt-1 text-danger" data-testid="reply-error">
          {message.error.message}
          {message.committed && (
            <span className="block text-muted">
              The reply had started on{' '}
              {message.providerId ? PROVIDER_LABELS[message.providerId] : 'this provider'}, so it
              was not moved to another provider. Change the route and send again to retry.
            </span>
          )}
        </p>
      )}
      {message.status === 'interrupted' && (
        <p className="m-0 mt-1 text-muted">
          The daemon stopped while this reply was being written.
        </p>
      )}
      <UsageLine message={message} />
    </article>
  );
}

export function EmptyConversation({ onFocus }: { onFocus: () => void }) {
  return (
    <div className="mx-auto max-w-md p-8 text-center text-muted">
      <p className="mt-0">Ask something. Enter sends, Shift+Enter adds a line.</p>
      <Button onClick={onFocus}>Write a message</Button>
    </div>
  );
}
