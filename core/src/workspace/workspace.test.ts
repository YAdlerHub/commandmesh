import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  WORKSPACE_API,
  WorkspaceSnapshotSchema,
  groupTabs,
  type WorkspaceCommandInput,
  type WorkspaceSnapshot,
} from '@aetheros/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';

const OWNER = 'owner-token-for-tests';
const auth = { authorization: `Bearer ${OWNER}` };
const id = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

type App = Awaited<ReturnType<typeof buildApp>>;
const apps: App[] = [];
afterEach(async () => {
  while (apps.length) await apps.pop()?.close();
});

async function start(options: Parameters<typeof buildApp>[0] = {}): Promise<App> {
  const app = await buildApp({
    dbFile: ':memory:',
    ownerToken: OWNER,
    dataDir: tmpdir(),
    ...options,
  });
  apps.push(app);
  return app;
}

async function get(app: App): Promise<WorkspaceSnapshot> {
  const res = await app.inject({ method: 'GET', url: WORKSPACE_API.snapshot, headers: auth });
  expect(res.statusCode).toBe(200);
  return WorkspaceSnapshotSchema.parse(res.json());
}

async function post(app: App, commands: WorkspaceCommandInput[]) {
  return app.inject({
    method: 'POST',
    url: WORKSPACE_API.commands,
    headers: auth,
    payload: { commands },
  });
}

describe('workspace API', () => {
  it('is owner-only', async () => {
    const app = await start();
    expect((await app.inject({ method: 'GET', url: WORKSPACE_API.snapshot })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'POST', url: WORKSPACE_API.commands, payload: { commands: [] } }))
        .statusCode,
    ).toBe(401);
  });

  it('refuses a cookie-authenticated change from another origin', async () => {
    const app = await start();
    const cookie = await app.inject({ method: 'GET', url: `/?token=${OWNER}` });
    const session = String(cookie.headers['set-cookie']).split(';')[0] ?? '';
    const res = await app.inject({
      method: 'POST',
      url: WORKSPACE_API.commands,
      headers: { cookie: session, origin: 'https://evil.example' },
      payload: { commands: [{ type: 'settings.update', archiveAfterHours: 24 }] },
    });
    expect(res.statusCode).toBe(403);
  });

  it('seeds one Space on first use and never reseeds', async () => {
    const app = await start();
    const first = await get(app);
    expect(first.revision).toBe(0);
    expect(first.state.spaces).toHaveLength(1);
    expect(first.state.tabs).toEqual([]);
    const second = await get(app);
    expect(second.state.spaces[0]?.id).toBe(first.state.spaces[0]?.id);
  });

  it('applies commands, bumps the revision, and replays are no-ops', async () => {
    const app = await start();
    const { state } = await get(app);
    const space = state.spaces[0]?.id ?? '';
    const open: WorkspaceCommandInput = {
      type: 'tab.open',
      id: id(1),
      spaceId: space,
      kind: 'mesh',
      title: 'Mesh',
    };
    const res = await post(app, [open]);
    expect(res.statusCode).toBe(200);
    const after = WorkspaceSnapshotSchema.parse(res.json());
    expect(after.revision).toBe(1);
    expect(groupTabs(after.state, space).today.map((t) => t.title)).toEqual(['Mesh']);

    const replay = WorkspaceSnapshotSchema.parse((await post(app, [open])).json());
    expect(replay.revision).toBe(1);
    expect(replay.state.tabs).toHaveLength(1);
  });

  it('applies a batch atomically and reports why it refused', async () => {
    const app = await start();
    const space = (await get(app)).state.spaces[0]?.id ?? '';
    const res = await post(app, [
      { type: 'tab.open', id: id(1), spaceId: space, kind: 'mesh', title: 'Mesh' },
      { type: 'tab.update', id: id(404), title: 'missing' },
    ]);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'not_found' });
    const after = await get(app);
    expect(after.revision).toBe(0);
    expect(after.state.tabs).toEqual([]);
  });

  it('maps rule violations to 409 and bad bodies to 400', async () => {
    const app = await start();
    const space = (await get(app)).state.spaces[0]?.id ?? '';
    const last = await post(app, [{ type: 'space.delete', id: space }]);
    expect(last.statusCode).toBe(409);
    expect(last.json()).toMatchObject({ error: 'last_space' });

    for (const payload of [
      { commands: [] },
      { commands: [{ type: 'nope' }] },
      { commands: [{ type: 'tab.close', id: 'not-a-uuid' }] },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: WORKSPACE_API.commands,
        headers: auth,
        payload: payload as never,
      });
      expect(res.statusCode).toBe(400);
    }

    const malformed = await app.inject({
      method: 'POST',
      url: WORKSPACE_API.commands,
      headers: { ...auth, 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(malformed.statusCode).toBe(400);
    // A text body is parsed as a string and then refused by the schema, never half-applied.
    const notJson = await app.inject({
      method: 'POST',
      url: WORKSPACE_API.commands,
      headers: { ...auth, 'content-type': 'text/plain' },
      payload: 'garbage',
    });
    expect(notJson.statusCode).toBe(400);
  });

  it('archives stale Today tabs when read, and persists that', async () => {
    let t = Date.parse('2026-03-01T08:00:00.000Z');
    const app = await start({ now: () => new Date(t) });
    const space = (await get(app)).state.spaces[0]?.id ?? '';
    await post(app, [
      { type: 'tab.open', id: id(1), spaceId: space, kind: 'mesh', title: 'Stale' },
      { type: 'tab.open', id: id(2), spaceId: space, kind: 'mesh', title: 'Kept', tier: 'pinned' },
    ]);
    t += 13 * 3_600_000;
    const swept = await get(app);
    const groups = groupTabs(swept.state, space);
    expect(groups.archived.map((x) => x.title)).toEqual(['Stale']);
    expect(groups.pinned.map((x) => x.title)).toEqual(['Kept']);
    expect(swept.revision).toBe(2); // the open batch, then the sweep
    expect((await get(app)).revision).toBe(2); // not swept twice
  });

  it('survives a restart: the layout is read back from disk', async () => {
    const dbFile = join(mkdtempSync(join(tmpdir(), 'ws-')), 'a.db');
    const first = await start({ dbFile });
    const space = (await get(first)).state.spaces[0]?.id ?? '';
    await post(first, [
      { type: 'space.create', id: id(7), name: 'Lab', icon: 'flask', accent: 'teal' },
      {
        type: 'tab.open',
        id: id(1),
        spaceId: space,
        kind: 'settings',
        title: 'Settings',
        tier: 'pinned',
      },
    ]);
    await first.close();
    apps.pop();

    const second = await start({ dbFile });
    const again = await get(second);
    expect(again.revision).toBe(1);
    expect(again.state.spaces.map((s) => s.name)).toEqual(['Home', 'Lab']);
    expect(again.state.tabs[0]).toMatchObject({ kind: 'settings', tier: 'pinned' });
  });

  it('reads a layout stored before folders existed, and keeps it working', async () => {
    const dbFile = join(mkdtempSync(join(tmpdir(), 'ws-')), 'old.db');
    const first = await start({ dbFile });
    await get(first); // seed the table
    await first.close();
    apps.pop();

    // Exactly the shape the previous release wrote: no `folders`, no `folderId` on tabs.
    const now = '2026-12-01T09:00:00.000Z';
    const oldLayout = {
      spaces: [{ id: id(1), name: 'Home', icon: 'home', accent: 'cobalt' }],
      tabs: [
        {
          id: id(11),
          spaceId: id(1),
          kind: 'mesh',
          title: 'Mesh',
          params: {},
          tier: 'pinned',
          createdAt: now,
          lastActiveAt: now,
          archivedAt: null,
        },
      ],
      settings: { archiveAfterHours: null },
    };
    const raw = new DatabaseSync(dbFile);
    raw
      .prepare('UPDATE workspace_state SET state_json = ? WHERE id = 1')
      .run(JSON.stringify(oldLayout));
    raw.close();

    const second = await start({ dbFile });
    const loaded = await get(second);
    expect(loaded.state.folders).toEqual([]);
    expect(loaded.state.tabs[0]).toMatchObject({ title: 'Mesh', tier: 'pinned', folderId: null });

    // And it can be changed: the first write upgrades the stored shape.
    const res = await post(second, [
      { type: 'folder.create', id: id(21), spaceId: id(1), name: 'Docs' },
      { type: 'tab.move', id: id(11), tier: 'pinned', folderId: id(21) },
    ]);
    expect(res.statusCode).toBe(200);
    const after = await get(second);
    expect(after.state.folders).toMatchObject([{ id: id(21), name: 'Docs', collapsed: false }]);
    expect(after.state.tabs[0]?.folderId).toBe(id(21));
    expect(groupTabs(after.state, id(1)).folders[0]?.tabs.map((t) => t.title)).toEqual(['Mesh']);
  });

  it('keeps folders across a restart and maps folder rule violations to 404 and 409', async () => {
    const dbFile = join(mkdtempSync(join(tmpdir(), 'ws-')), 'f.db');
    const first = await start({ dbFile });
    const space = (await get(first)).state.spaces[0]?.id ?? '';
    expect(
      (
        await post(first, [
          { type: 'folder.create', id: id(31), spaceId: space, name: 'Docs' },
          {
            type: 'tab.open',
            id: id(32),
            spaceId: space,
            kind: 'mesh',
            title: 'Mesh',
            tier: 'pinned',
          },
          { type: 'tab.move', id: id(32), tier: 'pinned', folderId: id(31) },
          { type: 'folder.update', id: id(31), collapsed: true },
        ])
      ).statusCode,
    ).toBe(200);
    const missing = await post(first, [{ type: 'folder.update', id: id(99), name: 'Nope' }]);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: 'not_found' });
    const wrongTier = await post(first, [
      { type: 'tab.move', id: id(32), tier: 'today', folderId: id(31) },
    ]);
    expect(wrongTier.statusCode).toBe(409);
    expect(wrongTier.json()).toMatchObject({ error: 'invalid_request' });
    await first.close();
    apps.pop();

    const second = await start({ dbFile });
    const again = await get(second);
    expect(again.state.folders).toMatchObject([{ name: 'Docs', collapsed: true }]);
    expect(again.state.tabs[0]).toMatchObject({ tier: 'pinned', folderId: id(31) });
  });

  it('leaves an unreadable saved workspace untouched instead of resetting it', async () => {
    const dbFile = join(mkdtempSync(join(tmpdir(), 'ws-')), 'b.db');
    const first = await start({ dbFile });
    await get(first); // seed
    await first.close();
    apps.pop();

    const raw = new DatabaseSync(dbFile);
    raw
      .prepare('UPDATE workspace_state SET state_json = ? WHERE id = 1')
      .run('{"spaces": "from the future"}');
    raw.close();

    const second = await start({ dbFile });
    const res = await second.inject({ method: 'GET', url: WORKSPACE_API.snapshot, headers: auth });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ error: 'workspace_corrupt' });
    const check = new DatabaseSync(dbFile);
    const row = check.prepare('SELECT state_json FROM workspace_state WHERE id = 1').get() as {
      state_json: string;
    };
    check.close();
    expect(row.state_json).toBe('{"spaces": "from the future"}');
  });
});
