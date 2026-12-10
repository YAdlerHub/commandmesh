import {
  WORKSPACE_API,
  WorkspaceCommandRequestSchema,
  WorkspaceSnapshotSchema,
  applyCommands,
  type WorkspaceCommand,
  type WorkspaceCommandInput,
  type WorkspaceSnapshot,
} from '@aetheros/shared';
import type { ZodType } from 'zod';
import { ApiRequestError, api } from '../lib/api.ts';

export type WorkspaceStatus = 'loading' | 'ready' | 'locked' | 'error';

export interface WorkspaceView {
  status: WorkspaceStatus;
  /** The daemon's layout with changes still being saved applied on top (optimistic). */
  snapshot: WorkspaceSnapshot | null;
  /** Something a person should read: why a change was refused, or why loading failed. */
  notice: string | null;
  /** True while changes are on their way to the daemon. */
  saving: boolean;
}

export type Requester = <T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; schema: ZodType<T> },
) => Promise<T>;

/**
 * Keeps the browser's copy of the workspace in step with the daemon.
 *
 * Changes are applied locally at once with the same pure rules the daemon uses, sent one batch at a
 * time in the order they were made, and then replaced by the daemon's answer. If the daemon refuses
 * a batch, the local guess is dropped and the daemon's layout wins. Polling picks up changes made by
 * other windows or devices, but never while this window still has changes in flight.
 */
export class WorkspaceClient {
  private server: WorkspaceSnapshot | null = null;
  /** Batches not yet confirmed by the daemon, oldest first. */
  private queue: { commands: WorkspaceCommand[]; resolve: (ok: boolean) => void }[] = [];
  private sending = false;
  private status: WorkspaceStatus = 'loading';
  private notice: string | null = null;
  private view: WorkspaceView;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly request: Requester = api,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.view = this.compute();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getView = (): WorkspaceView => this.view;

  /** Fetches the daemon's layout. Skipped while this window has unsaved changes. */
  async refresh(): Promise<void> {
    if (this.sending || this.queue.length > 0) return;
    try {
      const snapshot = await this.request(WORKSPACE_API.snapshot, {
        schema: WorkspaceSnapshotSchema,
      });
      // A change made while this request was in flight is newer than the answer.
      if (this.sending || this.queue.length > 0) return;
      this.accept(snapshot);
      this.status = 'ready';
      this.notice = null;
    } catch (error) {
      this.fail(error, 'load');
    }
    this.publish();
  }

  /**
   * Queues changes. Resolves true once the daemon accepted them, false if it refused them or could
   * not be reached (the reason is in `notice`).
   */
  dispatch(inputs: WorkspaceCommandInput | readonly WorkspaceCommandInput[]): Promise<boolean> {
    const list = Array.isArray(inputs) ? inputs : [inputs as WorkspaceCommandInput];
    const { commands } = WorkspaceCommandRequestSchema.parse({ commands: list });
    return new Promise((resolve) => {
      this.queue.push({ commands, resolve });
      this.notice = null;
      this.publish();
      void this.pump();
    });
  }

  /** Tell the person something about what they just tried (for example, the split view is full). */
  notify(message: string): void {
    this.notice = message;
    this.publish();
  }

  dismissNotice(): void {
    if (this.notice === null) return;
    this.notice = null;
    this.publish();
  }

  private async pump(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      for (;;) {
        const next = this.queue[0];
        if (!next) break;
        let accepted = false;
        try {
          const snapshot = await this.request(WORKSPACE_API.commands, {
            method: 'POST',
            body: { commands: next.commands },
            schema: WorkspaceSnapshotSchema,
          });
          this.accept(snapshot);
          this.status = 'ready';
          accepted = true;
        } catch (error) {
          this.fail(error, 'save');
          // The daemon's answer is the truth; fetch it so the local guess is replaced.
          await this.resync();
        }
        this.queue.shift();
        next.resolve(accepted);
        this.publish();
      }
    } finally {
      this.sending = false;
      this.publish();
    }
  }

  private async resync(): Promise<void> {
    try {
      this.accept(await this.request(WORKSPACE_API.snapshot, { schema: WorkspaceSnapshotSchema }));
    } catch {
      /* the notice from the failed save already explains the situation */
    }
  }

  private accept(snapshot: WorkspaceSnapshot): void {
    if (!this.server || snapshot.revision >= this.server.revision) this.server = snapshot;
  }

  private fail(error: unknown, during: 'load' | 'save'): void {
    if (error instanceof ApiRequestError && error.status === 401) {
      this.status = 'locked';
      this.notice = null;
      return;
    }
    const message =
      error instanceof ApiRequestError
        ? error.message
        : 'Something went wrong talking to the daemon.';
    if (during === 'load' && !this.server) this.status = 'error';
    this.notice = during === 'save' ? `That change was not saved. ${message}` : message;
  }

  private compute(): WorkspaceView {
    let snapshot = this.server;
    if (snapshot) {
      let state = snapshot.state;
      for (const { commands } of this.queue) {
        const result = applyCommands(state, commands, this.now());
        if (result.ok) state = result.state;
      }
      snapshot = { ...snapshot, state };
    }
    return {
      status: this.status,
      snapshot,
      notice: this.notice,
      saving: this.sending || this.queue.length > 0,
    };
  }

  private publish(): void {
    const next = this.compute();
    const prev = this.view;
    if (
      prev.status === next.status &&
      prev.notice === next.notice &&
      prev.saving === next.saving &&
      prev.snapshot?.state === next.snapshot?.state &&
      prev.snapshot?.revision === next.snapshot?.revision
    ) {
      return;
    }
    this.view = next;
    for (const listener of this.listeners) listener();
  }
}
