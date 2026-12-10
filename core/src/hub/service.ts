import { randomUUID } from 'node:crypto';
import {
  HUB_LIMITS,
  PROVIDER_LABELS,
  ProviderIdSchema,
  costFromPrice,
  type CreateSession,
  type HubEvent,
  type Message,
  type ModelInfo,
  type ProviderId,
  type ProviderUpdate,
  type ProviderView,
  type Session,
  type UpdateSession,
} from '@aetheros/shared';
import { ADAPTERS, ProviderError, type Adapter, type ChatTurn } from './providers.js';
import { routeReply } from './router.js';
import { HubError, type HubStore } from './store.js';
import type { Vault } from './vault.js';
import { VaultError } from './vault.js';

/** A listener receives each event of one session, in order. */
export type HubListener = (event: HubEvent) => void;

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
type EventInput = DistributiveOmit<HubEvent, 'seq'>;

const REPLAY_LOG = 400;
const PERSIST_EVERY_MS = 300;

interface ActiveRun {
  message: Message;
  abort: AbortController;
  done: Promise<void>;
}

interface SessionBus {
  seq: number;
  log: HubEvent[];
  listeners: Set<HubListener>;
}

export interface HubServiceOptions {
  store: HubStore;
  vault: Vault;
  now: () => Date;
  fetch?: typeof fetch;
  /** Test seam: swap in scripted adapters. */
  adapters?: Readonly<Record<ProviderId, Adapter>>;
  firstOutputTimeoutMs?: number;
}

/**
 * Runs replies inside the daemon, not inside a browser request, so a reload, a second window or a
 * phone can watch the same reply and Stop works from anywhere. Clients are viewers: they read the
 * session, then follow its events from the sequence number the read returned.
 */
export class HubService {
  private readonly runs = new Map<string, ActiveRun>();
  private readonly buses = new Map<string, SessionBus>();
  private readonly adapters: Readonly<Record<ProviderId, Adapter>>;
  private readonly doFetch: typeof fetch;
  private readonly firstOutputTimeoutMs: number;

  constructor(private readonly o: HubServiceOptions) {
    this.adapters = o.adapters ?? ADAPTERS;
    this.doFetch = o.fetch ?? fetch;
    this.firstOutputTimeoutMs = o.firstOutputTimeoutMs ?? 60_000;
    o.store.markInterrupted();
  }

  /* ── providers ── */
  providerViews(): ProviderView[] {
    return ProviderIdSchema.options.map((id) => this.providerView(id));
  }

  providerView(id: ProviderId): ProviderView {
    const adapter = this.adapters[id];
    const savedAt = this.o.vault.savedAt(id);
    return {
      id,
      label: PROVIDER_LABELS[id],
      baseUrl: this.o.store.baseUrl(id) ?? adapter.defaultBaseUrl,
      defaultBaseUrl: adapter.defaultBaseUrl,
      needsKey: adapter.needsKey,
      keyState: !adapter.needsKey ? 'not-needed' : savedAt ? 'saved' : 'none',
      keySavedAt: savedAt,
      vaultProblem: savedAt ? this.o.vault.unlockProblem : null,
    };
  }

  updateProvider(id: ProviderId, update: ProviderUpdate): ProviderView {
    if (update.apiKey !== undefined) {
      if (!this.adapters[id].needsKey) {
        throw new HubError(400, 'no_key_needed', `${PROVIDER_LABELS[id]} does not use an API key.`);
      }
      try {
        this.o.vault.put(id, update.apiKey);
      } catch (error) {
        if (error instanceof VaultError)
          throw new HubError(500, 'vault_unavailable', error.message);
        throw error;
      }
    }
    if (update.baseUrl !== undefined) this.o.store.setBaseUrl(id, update.baseUrl);
    return this.providerView(id);
  }

  clearKey(id: ProviderId): ProviderView {
    this.o.vault.delete(id);
    return this.providerView(id);
  }

  private context(id: ProviderId) {
    const adapter = this.adapters[id];
    let apiKey: string | undefined;
    try {
      apiKey = this.o.vault.get(id);
    } catch (error) {
      if (error instanceof VaultError) throw new ProviderError('not_configured', error.message);
      throw error;
    }
    return {
      adapter,
      ctx: {
        baseUrl: this.o.store.baseUrl(id) ?? adapter.defaultBaseUrl,
        apiKey,
        fetch: this.doFetch,
      },
    };
  }

  async listModels(id: ProviderId, signal: AbortSignal): Promise<ModelInfo[]> {
    try {
      const { adapter, ctx } = this.context(id);
      return await adapter.listModels(ctx, AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
    } catch (error) {
      if (error instanceof ProviderError) {
        const status = error.kind === 'not_configured' ? 409 : error.kind === 'auth' ? 502 : 502;
        throw new HubError(status, `provider_${error.kind}`, error.message);
      }
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new HubError(504, 'provider_timeout', 'The provider did not answer in 15 s.');
      }
      throw error;
    }
  }

  /* ── sessions ── */
  list() {
    return this.o.store.listSessions(HUB_LIMITS.sessions);
  }

  create(input: CreateSession, id = randomUUID()) {
    if (this.o.store.sessionCount() >= HUB_LIMITS.sessions) {
      throw new HubError(409, 'too_many_sessions', `At most ${HUB_LIMITS.sessions} conversations.`);
    }
    return this.o.store.createSession(id, input);
  }

  update(id: string, patch: UpdateSession) {
    return this.o.store.updateSession(id, patch);
  }

  remove(id: string): boolean {
    this.runs.get(id)?.abort.abort();
    this.buses.delete(id);
    return this.o.store.deleteSession(id);
  }

  /** The stored conversation with the reply being written overlaid, so it matches `eventSeq`. */
  get(id: string): Session {
    const stored = this.o.store.getSession(id);
    const run = this.runs.get(id);
    const messages = this.o.store
      .messages(id)
      .map((m) => (run && m.id === run.message.id ? { ...run.message } : m));
    return {
      id: stored.id,
      title: stored.title,
      route: stored.route,
      system: stored.system,
      createdAt: stored.createdAt,
      updatedAt: stored.updatedAt,
      messageCount: messages.length,
      messages,
      eventSeq: this.bus(id).seq,
      streamingMessageId: run ? run.message.id : null,
    };
  }

  /* ── events ── */
  private bus(sessionId: string): SessionBus {
    let bus = this.buses.get(sessionId);
    if (!bus) {
      bus = { seq: 0, log: [], listeners: new Set() };
      this.buses.set(sessionId, bus);
    }
    return bus;
  }

  private emit(sessionId: string, input: EventInput): void {
    const bus = this.bus(sessionId);
    const event: HubEvent = { ...input, seq: ++bus.seq };
    bus.log.push(event);
    if (bus.log.length > REPLAY_LOG) bus.log.splice(0, bus.log.length - REPLAY_LOG);
    for (const listener of bus.listeners) listener(event);
  }

  /**
   * Replays events after `after`, then follows new ones. Returns `undefined` when the log no longer
   * reaches back that far; the caller must read the session again.
   */
  subscribe(sessionId: string, after: number, listener: HubListener): (() => void) | undefined {
    this.o.store.getSession(sessionId); // 404 if unknown
    const bus = this.bus(sessionId);
    const first = bus.log[0]?.seq ?? bus.seq + 1;
    if (after < first - 1 && after < bus.seq) return undefined;
    for (const event of bus.log) if (event.seq > after) listener(event);
    bus.listeners.add(listener);
    return () => bus.listeners.delete(listener);
  }

  /* ── sending ── */
  /**
   * Stores the person's message and starts the reply. Sending the same message id again returns the
   * existing message and starts nothing, so a retried request cannot double-send.
   */
  send(
    sessionId: string,
    input: { id: string; text: string },
  ): { message: Message; duplicate: boolean } {
    const session = this.o.store.getSession(sessionId);
    const existing = this.o.store.findMessage(input.id);
    if (existing) {
      if (existing.sessionId !== sessionId || existing.role !== 'user') {
        throw new HubError(409, 'id_in_use', 'That message id belongs to something else.');
      }
      return { message: existing, duplicate: true };
    }
    if (this.runs.has(sessionId)) {
      throw new HubError(
        409,
        'reply_in_progress',
        'A reply is still being written. Stop it first.',
      );
    }

    const at = this.o.now().toISOString();
    const user: Message = {
      id: input.id,
      sessionId,
      role: 'user',
      content: input.text,
      status: 'complete',
      providerId: null,
      model: null,
      committed: false,
      usage: null,
      costUsd: null,
      costSource: null,
      fallbacks: [],
      error: null,
      createdAt: at,
    };
    this.o.store.insertMessage(user);
    this.emit(sessionId, { type: 'message.created', message: user });

    const first = session.route[0];
    const reply: Message = {
      id: randomUUID(),
      sessionId,
      role: 'assistant',
      content: '',
      status: 'streaming',
      providerId: first?.providerId ?? null,
      model: first?.model ?? null,
      committed: false,
      usage: null,
      costUsd: null,
      costSource: null,
      fallbacks: [],
      error: null,
      createdAt: this.o.now().toISOString(),
    };
    this.o.store.insertMessage(reply);
    this.emit(sessionId, { type: 'message.created', message: reply });

    const abort = new AbortController();
    const run: ActiveRun = { message: reply, abort, done: Promise.resolve() };
    this.runs.set(sessionId, run);
    run.done = this.run(sessionId, run, session.system).catch((error: unknown) => {
      // `run` handles every expected failure itself; this is the last line of defence.
      run.message.status = 'error';
      run.message.error = {
        code: 'internal',
        message: error instanceof Error ? error.message.slice(0, 300) : 'Unexpected failure.',
      };
      this.finish(sessionId, run);
    });
    return { message: user, duplicate: false };
  }

  cancel(sessionId: string): boolean {
    const run = this.runs.get(sessionId);
    if (!run) return false;
    run.abort.abort();
    return true;
  }

  /** Resolves when the session has no reply in progress. For tests and shutdown. */
  async idle(sessionId: string): Promise<void> {
    await this.runs.get(sessionId)?.done;
  }

  async close(): Promise<void> {
    for (const run of this.runs.values()) run.abort.abort();
    await Promise.all([...this.runs.values()].map((r) => r.done));
  }

  private turns(sessionId: string, replyId: string): ChatTurn[] {
    const history = this.o.store
      .messages(sessionId)
      .filter(
        (m) =>
          m.id !== replyId &&
          (m.role === 'user' || (m.status === 'complete' && m.content.length > 0)),
      )
      .map((m): ChatTurn => ({ role: m.role, content: m.content }));
    const recent = history.slice(-HUB_LIMITS.contextMessages);
    while (recent[0]?.role === 'assistant') recent.shift();
    return recent;
  }

  private async run(sessionId: string, run: ActiveRun, system: string | null): Promise<void> {
    const { message } = run;
    const stored = this.o.store.getSession(sessionId);
    const turns = this.turns(sessionId, message.id);
    let lastPersist = Date.now();

    const stream = routeReply({
      steps: stored.route,
      signal: run.abort.signal,
      firstOutputTimeoutMs: this.firstOutputTimeoutMs,
      open: (step, signal) => {
        const { adapter, ctx } = this.context(step.providerId);
        return adapter.stream(ctx, { model: step.model, system, turns, signal });
      },
    });

    for await (const event of stream) {
      switch (event.type) {
        case 'route':
          message.providerId = event.step.providerId;
          message.model = event.step.model;
          if (event.state === 'COMMITTED') message.committed = true;
          this.emit(sessionId, {
            type: 'message.route',
            messageId: message.id,
            state: event.state,
            step: event.step,
            attempt: event.attempt,
          });
          break;
        case 'fallback':
          message.fallbacks = [...message.fallbacks, event.fallback];
          this.emit(sessionId, {
            type: 'message.fallback',
            messageId: message.id,
            fallback: event.fallback,
          });
          break;
        case 'text':
          message.content += event.text;
          this.emit(sessionId, { type: 'message.delta', messageId: message.id, text: event.text });
          if (Date.now() - lastPersist >= PERSIST_EVERY_MS) {
            lastPersist = Date.now();
            this.o.store.saveMessage(message);
          }
          break;
        case 'usage': {
          message.usage = event.usage;
          let costUsd: number | null = null;
          let costSource: Message['costSource'] = null;
          if (event.costUsd !== null) {
            costUsd = event.costUsd;
            costSource = 'provider';
          } else if (message.providerId && message.model) {
            costUsd = costFromPrice(
              event.usage,
              this.o.store.price(message.providerId, message.model),
            );
            if (costUsd !== null) costSource = 'price-table';
          }
          message.costUsd = costUsd;
          message.costSource = costSource;
          this.emit(sessionId, {
            type: 'message.usage',
            messageId: message.id,
            usage: event.usage,
            costUsd,
            costSource,
          });
          break;
        }
        case 'done':
          message.status = 'complete';
          break;
        case 'failed':
          message.status = event.cancelled ? 'cancelled' : 'error';
          message.error = event.cancelled ? null : event.error;
          if (event.cancelled && message.content === '') message.committed = false;
          break;
      }
    }
    this.finish(sessionId, run);
  }

  private finish(sessionId: string, run: ActiveRun): void {
    if (run.message.status === 'streaming') run.message.status = 'error';
    // A deleted conversation has nothing left to save.
    try {
      this.o.store.saveMessage(run.message);
    } catch {
      /* the session was removed while the reply ran */
    }
    this.emit(sessionId, { type: 'message.done', message: { ...run.message } });
    this.runs.delete(sessionId);
  }
}
