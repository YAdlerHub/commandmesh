import { randomUUID } from 'node:crypto';
import {
  WorkspaceStateSchema,
  applyCommands,
  createInitialWorkspace,
  sweepArchive,
  type WorkspaceCommand,
  type WorkspaceErrorCode,
  type WorkspaceSnapshot,
  type WorkspaceState,
} from '@aetheros/shared';
import { one, type Db } from '../db.js';

export class WorkspaceError extends Error {
  constructor(
    readonly status: number,
    readonly code: WorkspaceErrorCode | 'workspace_corrupt',
    message: string,
  ) {
    super(message);
  }
}

interface Row {
  revision: number;
  state_json: string;
}

/**
 * Persists the workspace layout. The rules live in `@aetheros/shared`; this class only loads,
 * applies a validated batch of commands atomically, and writes the result back with a revision.
 */
export class WorkspaceStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date,
  ) {}

  /** The current layout. Seeds a first Space on first use and archives stale Today tabs. */
  snapshot(): WorkspaceSnapshot {
    const now = this.now();
    const { revision, state } = this.load(now);
    const swept = sweepArchive(state, now);
    if (swept === state) return this.shape(revision, state, now);
    return this.shape(this.save(revision, swept, now), swept, now);
  }

  /** Applies every command or none. Returns the new snapshot. */
  apply(commands: readonly WorkspaceCommand[]): WorkspaceSnapshot {
    const now = this.now();
    const loaded = this.load(now);
    const start = sweepArchive(loaded.state, now);
    const result = applyCommands(start, commands, now);
    if (!result.ok) {
      throw new WorkspaceError(
        result.code === 'not_found' ? 404 : 409,
        result.code,
        result.message,
      );
    }
    // Defence in depth: never persist a layout that breaks the shared invariants.
    const checked = WorkspaceStateSchema.parse(result.state);
    if (result.state === loaded.state) return this.shape(loaded.revision, loaded.state, now);
    return this.shape(this.save(loaded.revision, checked, now), checked, now);
  }

  private load(now: Date): { revision: number; state: WorkspaceState } {
    const row = one<Row>(this.db, 'SELECT revision, state_json FROM workspace_state WHERE id = 1');
    if (!row) {
      const state = createInitialWorkspace(randomUUID());
      this.db
        .prepare(
          'INSERT INTO workspace_state (id, revision, state_json, updated_at) VALUES (1, 0, ?, ?)',
        )
        .run(JSON.stringify(state), now.toISOString());
      return { revision: 0, state };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(row.state_json);
    } catch {
      throw corrupt();
    }
    const parsed = WorkspaceStateSchema.safeParse(raw);
    // Do not "repair" by resetting: that would silently destroy a layout this build cannot read.
    if (!parsed.success) throw corrupt();
    return { revision: row.revision, state: parsed.data };
  }

  private save(revision: number, state: WorkspaceState, now: Date): number {
    const next = revision + 1;
    this.db
      .prepare(
        'UPDATE workspace_state SET revision = ?, state_json = ?, updated_at = ? WHERE id = 1',
      )
      .run(next, JSON.stringify(state), now.toISOString());
    return next;
  }

  private shape(revision: number, state: WorkspaceState, now: Date): WorkspaceSnapshot {
    return { revision, state, serverTime: now.toISOString() };
  }
}

function corrupt(): WorkspaceError {
  return new WorkspaceError(
    500,
    'workspace_corrupt',
    'The saved workspace could not be read by this version. It was left untouched.',
  );
}
