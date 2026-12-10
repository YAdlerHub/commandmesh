import type { Fallback, RouteStep, Usage } from '@aetheros/shared';
import { PROVIDER_LABELS, mayFallBack } from '@aetheros/shared';
import { ProviderError, type ProviderChunk } from './providers.js';

/**
 * What the router reports while one reply is produced. The state machine is:
 *
 *   PRE_STREAM ── first text arrives ──▶ COMMITTED ── stream ends ──▶ done
 *       │                                    │
 *       └─ error / timeout / empty ──▶ next route (fallback)      └─ error ──▶ failed (never falls back)
 *
 * Moving to another provider is allowed only while nothing has been shown to the person. After the
 * first text, the reply belongs to that provider; a failure is reported as a failure.
 */
export type RouterEvent =
  | { type: 'route'; state: 'PRE_STREAM' | 'COMMITTED'; step: RouteStep; attempt: number }
  | { type: 'fallback'; fallback: Fallback }
  | { type: 'text'; text: string }
  | { type: 'usage'; usage: Usage; costUsd: number | null }
  | { type: 'done'; step: RouteStep }
  | {
      type: 'failed';
      step: RouteStep;
      committed: boolean;
      cancelled: boolean;
      error: { code: string; message: string };
    };

export interface RouterOptions {
  steps: readonly RouteStep[];
  open: (step: RouteStep, signal: AbortSignal) => AsyncGenerator<ProviderChunk>;
  /** The person pressed Stop. */
  signal: AbortSignal;
  /** How long a route may take to produce its first text before the next one is tried. */
  firstOutputTimeoutMs: number;
}

function toProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new ProviderError('protocol', message.slice(0, 300));
}

function describe(step: RouteStep, error: ProviderError): string {
  return `${PROVIDER_LABELS[step.providerId]} (${step.model}): ${error.message}`;
}

export async function* routeReply(options: RouterOptions): AsyncGenerator<RouterEvent> {
  const { steps, open, signal, firstOutputTimeoutMs } = options;
  let previous: { step: RouteStep; error: ProviderError } | undefined;

  for (const [index, step] of steps.entries()) {
    const attempt = index + 1;
    if (previous) {
      yield {
        type: 'fallback',
        fallback: {
          from: previous.step,
          to: step,
          reason: previous.error.message,
        },
      };
    }
    yield { type: 'route', state: 'PRE_STREAM', step, attempt };

    const attemptAbort = new AbortController();
    const onCancel = (): void => attemptAbort.abort();
    signal.addEventListener('abort', onCancel, { once: true });
    if (signal.aborted) attemptAbort.abort();

    const generator = open(step, attemptAbort.signal);
    let committed = false;
    // Usage that arrives before the first text belongs to an attempt that may still be abandoned.
    let heldUsage: { usage: Usage; costUsd: number | null }[] = [];
    try {
      for (;;) {
        const next = committed
          ? await generator.next()
          : await withTimeout(generator.next(), firstOutputTimeoutMs, () => {
              attemptAbort.abort();
              return new ProviderError(
                'timeout',
                `No output after ${Math.round(firstOutputTimeoutMs / 1000)} s.`,
              );
            });
        if (next.done) break;
        const chunk = next.value;
        if (chunk.type === 'text') {
          if (!committed) {
            committed = true;
            yield { type: 'route', state: 'COMMITTED', step, attempt };
            for (const held of heldUsage) yield { type: 'usage', ...held };
            heldUsage = [];
          }
          yield { type: 'text', text: chunk.text };
        } else {
          const entry = { usage: chunk.usage, costUsd: chunk.costUsd ?? null };
          if (committed) yield { type: 'usage', ...entry };
          else heldUsage.push(entry);
        }
      }
      if (!committed) throw new ProviderError('empty', 'The model returned no text.');
      yield { type: 'done', step };
      return;
    } catch (error) {
      attemptAbort.abort();
      if (signal.aborted) {
        yield {
          type: 'failed',
          step,
          committed,
          cancelled: true,
          error: { code: 'cancelled', message: 'Stopped.' },
        };
        return;
      }
      const failure = toProviderError(error);
      if (!mayFallBack({ committed })) {
        // Output has been shown: this reply stays with this provider and ends as a failure.
        yield {
          type: 'failed',
          step,
          committed: true,
          cancelled: false,
          error: { code: failure.kind, message: failure.message },
        };
        return;
      }
      previous = { step, error: failure };
    } finally {
      signal.removeEventListener('abort', onCancel);
      await generator.return(undefined).catch(() => undefined);
    }
  }

  const last = previous;
  const step = last?.step ?? steps[steps.length - 1];
  if (!step) return;
  yield {
    type: 'failed',
    step,
    committed: false,
    cancelled: false,
    error: {
      code: last?.error.kind ?? 'protocol',
      message:
        steps.length > 1
          ? `Every route failed. Last: ${last ? describe(last.step, last.error) : 'unknown'}`
          : (last?.error.message ?? 'The reply failed.'),
    },
  };
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => ProviderError,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(onTimeout()), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    // If the timer won, the pending read is abandoned; its eventual rejection must not go unhandled.
    promise.catch(() => undefined);
  }
}
