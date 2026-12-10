import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export type Db = DatabaseSync;

interface Migration {
  readonly id: number;
  readonly name: string;
  readonly sql: string;
}

/** Append-only. Never edit a shipped migration; add a new one. */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: 1,
    name: 'mesh-core',
    sql: `
      CREATE TABLE devices (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        kind         TEXT NOT NULL,
        token_hash   TEXT NOT NULL UNIQUE,
        created_at   TEXT NOT NULL,
        last_seen_at TEXT,
        revoked_at   TEXT,
        info_json    TEXT
      );
      CREATE TABLE pairing_codes (
        code_hash  TEXT PRIMARY KEY,
        expires_at TEXT NOT NULL,
        used_at    TEXT
      );
      CREATE TABLE jobs (
        id               TEXT PRIMARY KEY,
        node_id          TEXT NOT NULL REFERENCES devices(id),
        spec_json        TEXT NOT NULL,
        status           TEXT NOT NULL,
        created_at       TEXT NOT NULL,
        started_at       TEXT,
        ended_at         TEXT,
        exit_code        INTEGER,
        cancel_requested INTEGER NOT NULL DEFAULT 0,
        idempotency_key  TEXT,
        UNIQUE (node_id, idempotency_key)
      );
      CREATE INDEX jobs_by_node ON jobs (node_id, created_at);
      CREATE TABLE job_events (
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        seq    INTEGER NOT NULL,
        at     TEXT NOT NULL,
        stream TEXT NOT NULL,
        data   TEXT NOT NULL,
        PRIMARY KEY (job_id, seq)
      );
    `,
  },
  {
    id: 2,
    name: 'workspace',
    // One row: the whole layout (Spaces, tabs, tiers) as validated JSON plus a revision counter.
    sql: `
      CREATE TABLE workspace_state (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        revision   INTEGER NOT NULL,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    id: 3,
    name: 'hub',
    // Provider settings, the encrypted credential vault, owner-entered prices, and conversations.
    sql: `
      CREATE TABLE hub_providers (
        provider_id TEXT PRIMARY KEY,
        base_url    TEXT
      );
      CREATE TABLE hub_secrets (
        provider_id TEXT PRIMARY KEY,
        iv          BLOB NOT NULL,
        tag         BLOB NOT NULL,
        ciphertext  BLOB NOT NULL,
        created_at  TEXT NOT NULL
      );
      CREATE TABLE hub_prices (
        provider_id    TEXT NOT NULL,
        model          TEXT NOT NULL,
        input_per_m    REAL NOT NULL,
        output_per_m   REAL NOT NULL,
        cache_read_per_m REAL,
        PRIMARY KEY (provider_id, model)
      );
      CREATE TABLE hub_sessions (
        id         TEXT PRIMARY KEY,
        title      TEXT NOT NULL,
        route_json TEXT NOT NULL,
        system     TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX hub_sessions_by_update ON hub_sessions (updated_at);
      CREATE TABLE hub_messages (
        id            TEXT PRIMARY KEY,
        session_id    TEXT NOT NULL REFERENCES hub_sessions(id) ON DELETE CASCADE,
        position      INTEGER NOT NULL,
        role          TEXT NOT NULL,
        content       TEXT NOT NULL,
        status        TEXT NOT NULL,
        provider_id   TEXT,
        model         TEXT,
        committed     INTEGER NOT NULL DEFAULT 0,
        usage_json    TEXT,
        cost_usd      REAL,
        cost_source   TEXT,
        fallbacks_json TEXT NOT NULL DEFAULT '[]',
        error_json    TEXT,
        created_at    TEXT NOT NULL,
        UNIQUE (session_id, position)
      );
    `,
  },
  {
    id: 4,
    name: 'agent-definitions',
    // Agents the owner added (a command and its arguments). Built-in agents are not stored.
    // Agent sessions themselves are not stored: they live as long as the process they run.
    sql: `
      CREATE TABLE agent_definitions (
        id         TEXT PRIMARY KEY,
        label      TEXT NOT NULL,
        command    TEXT NOT NULL,
        args_json  TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
];

export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}

export function migrate(db: Db): void {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)',
  );
  const applied = new Set(
    (db.prepare('SELECT id FROM schema_migrations').all() as { id: number }[]).map((r) => r.id),
  );
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    db.exec('BEGIN');
    try {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)').run(
        m.id,
        m.name,
        new Date().toISOString(),
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

/** Typed single-row helper (node:sqlite returns loosely typed rows). */
export function one<T>(db: Db, sql: string, ...params: SQLInputValue[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function all<T>(db: Db, sql: string, ...params: SQLInputValue[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
