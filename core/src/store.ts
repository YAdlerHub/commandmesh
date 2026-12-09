import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DeviceInfo, Note } from '@aetheros/shared';

type Collection = 'tasks' | 'messages' | 'workflows' | 'runs' | 'nodes' | 'notes';
export type Scope = 'mobile' | 'node';
export type Identity = { id: string; scope: Scope };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const readJson = <T>(row: Record<string, unknown>) => JSON.parse(row['value'] as string) as T;

/** Single writer; synchronous transactions also keep the FTS index in lockstep with note edits. */
export class Store {
  private readonly db: DatabaseSync;
  constructor(dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, 'commandmesh.sqlite');
    this.db = new DatabaseSync(path, { enableDoubleQuotedStringLiterals: false });
    chmodSync(path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=3000;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS objects(
        kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,id));
      CREATE VIRTUAL TABLE IF NOT EXISTS note_index USING fts5(id UNINDEXED,title,body,source);
      CREATE TABLE IF NOT EXISTS devices(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, scope TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
        createdAt TEXT NOT NULL, lastSeenAt TEXT);
    `);
  }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  put(kind: Collection, value: { id: string }) {
    this.db
      .prepare(
        'INSERT INTO objects VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value',
      )
      .run(kind, value.id, JSON.stringify(value));
  }
  get<T>(kind: Collection, id: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM objects WHERE kind=? AND id=?').get(kind, id);
    return row && readJson<T>(row);
  }
  list<T>(kind: Collection): T[] {
    const order = kind === 'messages' ? 'ASC' : 'DESC';
    return this.db
      .prepare(`SELECT value FROM objects WHERE kind=? ORDER BY rowid ${order}`)
      .all(kind)
      .map(readJson<T>);
  }
  remove(kind: Collection, id: string) {
    return this.db.prepare('DELETE FROM objects WHERE kind=? AND id=?').run(kind, id).changes !== 0;
  }
  note(note: Note) {
    this.transaction(() => {
      this.put('notes', note);
      this.db.prepare('DELETE FROM note_index WHERE id=?').run(note.id);
      this.db
        .prepare('INSERT INTO note_index(id,title,body,source) VALUES(?,?,?,?)')
        .run(note.id, note.title, note.body, note.sourceUrl ?? '');
    });
  }
  deleteNote(id: string) {
    return this.transaction(() => {
      this.db.prepare('DELETE FROM note_index WHERE id=?').run(id);
      return this.remove('notes', id);
    });
  }
  search(text: string): Note[] {
    if (!text.trim()) return this.list<Note>('notes');
    // User input is data, never raw MATCH grammar. Require all typed terms; allow prefix search.
    const terms = text.match(/[\p{L}\p{M}\p{N}_]+/gu)?.slice(0, 20);
    if (!terms?.length) return [];
    return this.db
      .prepare(
        `SELECT o.value FROM note_index JOIN objects o
      ON o.kind='notes' AND o.id=note_index.id WHERE note_index MATCH ? ORDER BY rank LIMIT 100`,
      )
      .all(terms.map((term) => '"' + term + '"*').join(' AND '))
      .map(readJson<Note>);
  }
  devices(): DeviceInfo[] {
    return this.db
      .prepare('SELECT id,name,scope,createdAt,lastSeenAt FROM devices ORDER BY createdAt DESC')
      .all()
      .map((row) => ({
        id: String(row.id),
        name: String(row.name),
        createdAt: String(row.createdAt),
        kind: row.scope as Scope,
        ...(row.lastSeenAt ? { lastSeenAt: String(row.lastSeenAt) } : {}),
      }));
  }
  enroll(scope: Scope, name: string, now: string) {
    const token = randomBytes(32).toString('base64url');
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO devices VALUES(?,?,?,?,?,?)')
      .run(id, name, scope, digest(token), now, now);
    return { token, deviceId: id };
  }
  identify(bearer: string | undefined, now: string): Identity | undefined {
    if (!bearer || !/^Bearer [A-Za-z0-9_-]{43}$/.test(bearer)) return;
    const row = this.db
      .prepare('SELECT id,scope,lastSeenAt FROM devices WHERE hash=?')
      .get(digest(bearer.slice(7)));
    if (!row) return;
    if (!row.lastSeenAt || Date.parse(now) - Date.parse(String(row.lastSeenAt)) > 60_000)
      this.db.prepare('UPDATE devices SET lastSeenAt=? WHERE id=?').run(now, row.id!);
    return { id: String(row.id), scope: row.scope as Scope };
  }
  revoke(id: string) {
    return this.transaction(() => {
      this.remove('nodes', id);
      return this.db.prepare('DELETE FROM devices WHERE id=?').run(id).changes !== 0;
    });
  }
  close() {
    this.db.close();
  }
}
