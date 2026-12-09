import {
  WorkspaceCommandRequestSchema,
  applyCommands,
  createInitialWorkspace,
  groupTabs,
  type WorkspaceSnapshot,
  type WorkspaceState,
} from '@aetheros/shared';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../lib/api.ts';
import { WorkspaceClient, type Requester } from './workspaceClient.ts';

const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const SPACE = id(1);
const NOW = new Date('2026-01-01T00:00:00.000Z');

/** A tiny daemon: the real rules, in memory, with hooks to hold responses back or fail them. */
class FakeDaemon {
  state: WorkspaceState = createInitialWorkspace(SPACE);
  revision = 0;
  log: string[] = [];
  gate: Promise<void> | null = null;
  failNext: ApiRequestError | null = null;
  unauthorized = false;

  request: Requester = async <T>(
    path: string,
    options: { method?: 'GET' | 'POST'; body?: unknown; schema: { parse: (v: unknown) => T } },
  ): Promise<T> => {
    if (this.unauthorized)
      throw new ApiRequestError(401, 'unauthorized', 'Owner authentication required.');
    if (options.method === 'POST') {
      const { commands } = WorkspaceCommandRequestSchema.parse(options.body);
      this.log.push(commands.map((c) => c.type).join('+'));
      if (this.gate) await this.gate;
      if (this.failNext) {
        const e = this.failNext;
        this.failNext = null;
        throw e;
      }
      const result = applyCommands(this.state, commands, NOW);
      if (!result.ok) throw new ApiRequestError(409, result.code, result.message);
      if (result.state !== this.state) {
        this.state = result.state;
        this.revision += 1;
      }
    } else {
      this.log.push('GET');
    }
    return options.schema.parse(this.snapshot());
  };

  snapshot(): WorkspaceSnapshot {
    return { revision: this.revision, state: this.state, serverTime: NOW.toISOString() };
  }

  /** Someone else (another window) changes the layout. */
  external(commands: Parameters<typeof WorkspaceCommandRequestSchema.parse>[0]): void {
    const parsed = WorkspaceCommandRequestSchema.parse(commands);
    const result = applyCommands(this.state, parsed.commands, NOW);
    if (!result.ok) throw new Error(result.message);
    this.state = result.state;
    this.revision += 1;
  }
}

const open = (n: number) =>
  ({ type: 'tab.open', id: id(100 + n), spaceId: SPACE, kind: 'mesh', title: `Tab ${n}` }) as const;
const todayTitles = (c: WorkspaceClient): string[] =>
  groupTabs(c.getView().snapshot!.state, SPACE).today.map((t) => t.title);

function deferred(): { promise: Promise<void>; release: () => void } {
  let release = (): void => {};
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
}

async function ready(daemon: FakeDaemon): Promise<WorkspaceClient> {
  const client = new WorkspaceClient(daemon.request, () => NOW);
  await client.refresh();
  return client;
}

describe('WorkspaceClient', () => {
  it('starts loading, then shows the daemon layout', async () => {
    const daemon = new FakeDaemon();
    const client = new WorkspaceClient(daemon.request, () => NOW);
    expect(client.getView()).toMatchObject({ status: 'loading', snapshot: null });
    await client.refresh();
    expect(client.getView()).toMatchObject({ status: 'ready', saving: false });
    expect(client.getView().snapshot?.state.spaces).toHaveLength(1);
  });

  it('shows a change before the daemon has answered, then confirms it', async () => {
    const daemon = new FakeDaemon();
    const client = await ready(daemon);
    const hold = deferred();
    daemon.gate = hold.promise;

    const done = client.dispatch(open(1));
    expect(todayTitles(client)).toEqual(['Tab 1']); // optimistic
    expect(client.getView().saving).toBe(true);
    expect(daemon.state.tabs).toHaveLength(0);

    hold.release();
    expect(await done).toBe(true);
    expect(client.getView().saving).toBe(false);
    expect(daemon.state.tabs).toHaveLength(1);
    expect(client.getView().snapshot?.revision).toBe(1);
  });

  it('sends batches one at a time, in the order they were made', async () => {
    const daemon = new FakeDaemon();
    const client = await ready(daemon);
    const hold = deferred();
    daemon.gate = hold.promise;
    const a = client.dispatch(open(1));
    const b = client.dispatch({ type: 'tab.move', id: id(101), tier: 'pinned' });
    const c = client.dispatch(open(2));
    await Promise.resolve();
    expect(daemon.log.filter((l) => l !== 'GET')).toEqual(['tab.open']); // only the first is out
    hold.release();
    await Promise.all([a, b, c]);
    expect(daemon.log.filter((l) => l !== 'GET')).toEqual(['tab.open', 'tab.move', 'tab.open']);
    expect(groupTabs(daemon.state, SPACE).pinned.map((t) => t.title)).toEqual(['Tab 1']);
  });

  it('drops a refused change, explains why, and shows the daemon layout', async () => {
    const daemon = new FakeDaemon();
    const client = await ready(daemon);
    const ok = await client.dispatch({ type: 'space.delete', id: SPACE }); // the only Space
    expect(ok).toBe(false);
    expect(client.getView().notice).toContain('Keep at least one Space');
    expect(client.getView().snapshot?.state.spaces).toHaveLength(1);
  });

  it('treats a network failure as not saved and recovers the daemon layout', async () => {
    const daemon = new FakeDaemon();
    const client = await ready(daemon);
    daemon.failNext = new ApiRequestError(
      0,
      'network',
      'No response from the daemon. Is it still running?',
    );
    expect(await client.dispatch(open(1))).toBe(false);
    expect(client.getView().notice).toContain('not saved');
    expect(todayTitles(client)).toEqual([]);
  });

  it('keeps unsaved local changes on top of what another window changed', async () => {
    const daemon = new FakeDaemon();
    const client = await ready(daemon);
    const hold = deferred();
    daemon.gate = hold.promise;
    const mine = client.dispatch(open(1));
    daemon.external({ commands: [open(2)] });
    hold.release();
    await mine;
    expect(todayTitles(client).sort()).toEqual(['Tab 1', 'Tab 2']);
  });

  it('polling does not overwrite changes still being saved', async () => {
    const daemon = new FakeDaemon();
    const client = await ready(daemon);
    const hold = deferred();
    daemon.gate = hold.promise;
    const mine = client.dispatch(open(1));
    const gets = (): number => daemon.log.filter((l) => l === 'GET').length;
    const before = gets();
    await client.refresh();
    expect(gets()).toBe(before); // refresh did not even ask
    expect(todayTitles(client)).toEqual(['Tab 1']);
    hold.release();
    await mine;
  });

  it('picks up another window’s change on refresh', async () => {
    const daemon = new FakeDaemon();
    const client = await ready(daemon);
    daemon.external({ commands: [open(5)] });
    expect(todayTitles(client)).toEqual([]);
    await client.refresh();
    expect(todayTitles(client)).toEqual(['Tab 5']);
  });

  it('reports a locked browser instead of an error', async () => {
    const daemon = new FakeDaemon();
    daemon.unauthorized = true;
    const client = new WorkspaceClient(daemon.request, () => NOW);
    await client.refresh();
    expect(client.getView().status).toBe('locked');
  });

  it('reports a failure to load, and notifies subscribers of changes', async () => {
    const daemon = new FakeDaemon();
    daemon.failNext = null;
    const down: Requester = () =>
      Promise.reject(new ApiRequestError(0, 'network', 'No response from the daemon.'));
    const client = new WorkspaceClient(down, () => NOW);
    let calls = 0;
    client.subscribe(() => calls++);
    await client.refresh();
    expect(client.getView()).toMatchObject({
      status: 'error',
      notice: 'No response from the daemon.',
    });
    expect(calls).toBeGreaterThan(0);
  });
});
