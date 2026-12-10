import {
  FallbackSchema,
  MessageSchema,
  PriceSchema,
  RouteSchema,
  UsageSchema,
  type CreateSession,
  type Message,
  type Price,
  type ProviderId,
  type RouteStep,
  type SessionSummary,
  type UsageTotals,
  type UpdateSession,
  type Usage,
} from '@aetheros/shared';
import { z } from 'zod';
import { all, one, type Db } from '../db.js';

export class HubError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HubError';
  }
}

interface SessionRow {
  id: string;
  title: string;
  route_json: string;
  system: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  session_id: string;
  position: number;
  role: 'user' | 'assistant';
  content: string;
  status: Message['status'];
  provider_id: ProviderId | null;
  model: string | null;
  committed: number;
  usage_json: string | null;
  cost_usd: number | null;
  cost_source: Message['costSource'];
  fallbacks_json: string;
  error_json: string | null;
  created_at: string;
}

export interface StoredSession {
  id: string;
  title: string;
  route: RouteStep[];
  system: string | null;
  createdAt: string;
  updatedAt: string;
}

const FallbacksSchema = z.array(FallbackSchema);
const ErrorSchema = z.object({ code: z.string(), message: z.string() });

export function rowToMessage(row: MessageRow): Message {
  return MessageSchema.parse({
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    status: row.status,
    providerId: row.provider_id,
    model: row.model,
    committed: row.committed === 1,
    usage: row.usage_json ? UsageSchema.parse(JSON.parse(row.usage_json)) : null,
    costUsd: row.cost_usd,
    costSource: row.cost_source,
    fallbacks: FallbacksSchema.parse(JSON.parse(row.fallbacks_json)),
    error: row.error_json ? ErrorSchema.parse(JSON.parse(row.error_json)) : null,
    createdAt: row.created_at,
  });
}

/** Persistence for the hub: provider settings, owner-entered prices, conversations and replies. */
export class HubStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date,
  ) {}

  /** A reply that was still being written when the daemon stopped cannot continue. */
  markInterrupted(): number {
    return this.db
      .prepare("UPDATE hub_messages SET status = 'interrupted' WHERE status = 'streaming'")
      .run().changes as number;
  }

  /* ── provider settings ── */
  baseUrl(provider: ProviderId): string | null {
    return (
      one<{ base_url: string | null }>(
        this.db,
        'SELECT base_url FROM hub_providers WHERE provider_id = ?',
        provider,
      )?.base_url ?? null
    );
  }

  setBaseUrl(provider: ProviderId, url: string | null): void {
    this.db
      .prepare(
        `INSERT INTO hub_providers (provider_id, base_url) VALUES (?, ?)
         ON CONFLICT (provider_id) DO UPDATE SET base_url = excluded.base_url`,
      )
      .run(provider, url);
  }

  /* ── prices ── */
  listPrices(): Price[] {
    return all<{
      provider_id: string;
      model: string;
      input_per_m: number;
      output_per_m: number;
      cache_read_per_m: number | null;
    }>(this.db, 'SELECT * FROM hub_prices ORDER BY provider_id, model').map((r) =>
      PriceSchema.parse({
        providerId: r.provider_id,
        model: r.model,
        inputPerMillion: r.input_per_m,
        outputPerMillion: r.output_per_m,
        cacheReadPerMillion: r.cache_read_per_m,
      }),
    );
  }

  price(provider: ProviderId, model: string): Price | undefined {
    return this.listPrices().find((p) => p.providerId === provider && p.model === model);
  }

  putPrice(price: Price): void {
    this.db
      .prepare(
        `INSERT INTO hub_prices (provider_id, model, input_per_m, output_per_m, cache_read_per_m)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (provider_id, model) DO UPDATE SET input_per_m = excluded.input_per_m,
           output_per_m = excluded.output_per_m, cache_read_per_m = excluded.cache_read_per_m`,
      )
      .run(
        price.providerId,
        price.model,
        price.inputPerMillion,
        price.outputPerMillion,
        price.cacheReadPerMillion,
      );
  }

  deletePrice(provider: ProviderId, model: string): boolean {
    return (
      this.db
        .prepare('DELETE FROM hub_prices WHERE provider_id = ? AND model = ?')
        .run(provider, model).changes > 0
    );
  }

  /* ── sessions ── */
  private toStored(row: SessionRow): StoredSession {
    return {
      id: row.id,
      title: row.title,
      route: RouteSchema.parse(JSON.parse(row.route_json)),
      system: row.system,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listSessions(limit: number): SessionSummary[] {
    return all<SessionRow & { n: number }>(
      this.db,
      `SELECT s.*, (SELECT COUNT(*) FROM hub_messages m WHERE m.session_id = s.id) AS n
       FROM hub_sessions s ORDER BY s.updated_at DESC, s.id LIMIT ?`,
      limit,
    ).map((row) => ({
      id: row.id,
      title: row.title,
      route: this.toStored(row).route,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      messageCount: row.n,
    }));
  }

  sessionCount(): number {
    return one<{ n: number }>(this.db, 'SELECT COUNT(*) AS n FROM hub_sessions')?.n ?? 0;
  }

  getSession(id: string): StoredSession {
    const row = one<SessionRow>(this.db, 'SELECT * FROM hub_sessions WHERE id = ?', id);
    if (!row) throw new HubError(404, 'session_not_found', 'No such conversation.');
    return this.toStored(row);
  }

  createSession(id: string, input: CreateSession): StoredSession {
    const at = this.now().toISOString();
    const first = input.route[0];
    const title = input.title ?? (first ? `New chat · ${first.model}` : 'New chat');
    this.db
      .prepare(
        'INSERT INTO hub_sessions (id, title, route_json, system, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, title.slice(0, 80), JSON.stringify(input.route), input.system ?? null, at, at);
    return this.getSession(id);
  }

  updateSession(id: string, patch: UpdateSession): StoredSession {
    const current = this.getSession(id);
    this.db
      .prepare(
        'UPDATE hub_sessions SET title = ?, route_json = ?, system = ?, updated_at = ? WHERE id = ?',
      )
      .run(
        patch.title ?? current.title,
        JSON.stringify(patch.route ?? current.route),
        patch.system === undefined ? current.system : patch.system,
        this.now().toISOString(),
        id,
      );
    return this.getSession(id);
  }

  deleteSession(id: string): boolean {
    return this.db.prepare('DELETE FROM hub_sessions WHERE id = ?').run(id).changes > 0;
  }

  touchSession(id: string): void {
    this.db
      .prepare('UPDATE hub_sessions SET updated_at = ? WHERE id = ?')
      .run(this.now().toISOString(), id);
  }

  /* ── messages ── */
  messages(sessionId: string): Message[] {
    return all<MessageRow>(
      this.db,
      'SELECT * FROM hub_messages WHERE session_id = ? ORDER BY position',
      sessionId,
    ).map(rowToMessage);
  }

  findMessage(id: string): Message | undefined {
    const row = one<MessageRow>(this.db, 'SELECT * FROM hub_messages WHERE id = ?', id);
    return row ? rowToMessage(row) : undefined;
  }

  insertMessage(message: Message): void {
    const position =
      (one<{ p: number | null }>(
        this.db,
        'SELECT MAX(position) AS p FROM hub_messages WHERE session_id = ?',
        message.sessionId,
      )?.p ?? 0) + 1;
    this.db
      .prepare(
        `INSERT INTO hub_messages (id, session_id, position, role, content, status, provider_id, model,
           committed, usage_json, cost_usd, cost_source, fallbacks_json, error_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        message.id,
        message.sessionId,
        position,
        message.role,
        message.content,
        message.status,
        message.providerId,
        message.model,
        message.committed ? 1 : 0,
        message.usage ? JSON.stringify(message.usage) : null,
        message.costUsd,
        message.costSource,
        JSON.stringify(message.fallbacks),
        message.error ? JSON.stringify(message.error) : null,
        message.createdAt,
      );
    this.touchSession(message.sessionId);
  }

  saveMessage(message: Message): void {
    this.db
      .prepare(
        `UPDATE hub_messages SET content = ?, status = ?, provider_id = ?, model = ?, committed = ?,
           usage_json = ?, cost_usd = ?, cost_source = ?, fallbacks_json = ?, error_json = ? WHERE id = ?`,
      )
      .run(
        message.content,
        message.status,
        message.providerId,
        message.model,
        message.committed ? 1 : 0,
        message.usage ? JSON.stringify(message.usage) : null,
        message.costUsd,
        message.costSource,
        JSON.stringify(message.fallbacks),
        message.error ? JSON.stringify(message.error) : null,
        message.id,
      );
    this.touchSession(message.sessionId);
  }

  /** Sums what providers reported for committed replies; unreported numbers are not counted as 0. */
  telemetry(): UsageTotals {
    const rows = all<{
      provider_id: ProviderId;
      model: string;
      replies: number;
      measured: number;
      input: number | null;
      output: number | null;
      cache_read: number | null;
      cost: number | null;
      costed: number;
    }>(
      this.db,
      `SELECT provider_id, model, COUNT(*) AS replies,
         SUM(usage_json IS NOT NULL) AS measured,
         SUM(json_extract(usage_json, '$.inputTokens')) AS input,
         SUM(json_extract(usage_json, '$.outputTokens')) AS output,
         SUM(json_extract(usage_json, '$.cacheReadTokens')) AS cache_read,
         SUM(cost_usd) AS cost, SUM(cost_usd IS NOT NULL) AS costed
       FROM hub_messages
       WHERE role = 'assistant' AND committed = 1 AND provider_id IS NOT NULL AND model IS NOT NULL
       GROUP BY provider_id, model ORDER BY provider_id, model`,
    );
    return {
      rows: rows.map((r) => ({
        providerId: r.provider_id,
        model: r.model,
        replies: r.replies,
        measuredReplies: r.measured,
        inputTokens: r.input ?? 0,
        outputTokens: r.output ?? 0,
        cacheReadTokens: r.cache_read ?? 0,
        costUsd: r.cost,
        costedReplies: r.costed,
      })),
    };
  }
}

export type { Usage };
