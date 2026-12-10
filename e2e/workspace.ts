import { expect, type Page } from '@playwright/test';
import {
  WORKSPACE_LIMITS,
  WorkspaceSnapshotSchema,
  type WorkspaceCommandInput,
  type WorkspaceSnapshot,
} from '@aetheros/shared';
import { ownerApi } from './agent.ts';
import { E2E_OWNER_TOKEN } from './constants.ts';

const WORKSPACE = '/api/v1/workspace';

export async function workspace(): Promise<WorkspaceSnapshot> {
  const { body } = await ownerApi<unknown>(WORKSPACE);
  return WorkspaceSnapshotSchema.parse(body);
}

export async function send(...commands: WorkspaceCommandInput[]): Promise<WorkspaceSnapshot> {
  const { status, body } = await ownerApi<unknown>(`${WORKSPACE}/commands`, {
    method: 'POST',
    body: { commands },
  });
  if (status !== 200)
    throw new Error(`workspace command failed: ${status} ${JSON.stringify(body)}`);
  return WorkspaceSnapshotSchema.parse(body);
}

/**
 * Puts the shared daemon's workspace back to one empty Space. The daemon (and so the workspace) is
 * shared by every spec, so each test that cares starts from this.
 */
export async function resetWorkspace(): Promise<{ spaceId: string }> {
  const { state } = await workspace();
  const [keep, ...rest] = state.spaces;
  if (!keep) throw new Error('the daemon has no Space');
  const clearing: WorkspaceCommandInput[] = [
    ...state.tabs.map((t) => ({ type: 'tab.delete' as const, id: t.id })),
    ...state.folders.map((f) => ({ type: 'folder.delete' as const, id: f.id })),
    ...rest.map((s) => ({ type: 'space.delete' as const, id: s.id })),
    { type: 'space.update', id: keep.id, name: 'Home', icon: 'home', accent: 'cobalt' },
    { type: 'settings.update', archiveAfterHours: 12 },
  ];
  // A request carries at most WORKSPACE_LIMITS.commandsPerRequest commands.
  for (let i = 0; i < clearing.length; i += WORKSPACE_LIMITS.commandsPerRequest) {
    await send(...clearing.slice(i, i + WORKSPACE_LIMITS.commandsPerRequest));
  }
  return { spaceId: keep.id };
}

/** Signs the browser in (the daemon sets the session cookie) and lands on a path. */
export async function signIn(page: Page, path = '/'): Promise<void> {
  await page.goto(`${path}${path.includes('?') ? '&' : '?'}token=${E2E_OWNER_TOKEN}`);
}

let counter = 0;
/** A valid, unique UUID for commands the tests send directly. */
export const uuid = (): string =>
  `00000000-0000-4000-8000-${(Date.now() % 1e9).toString(16).padStart(9, '0')}${(counter++).toString(16).padStart(3, '0')}`;

/**
 * Waits until the page has finished saving. The screen shows a change at once and the daemon gets
 * it a moment later (the header says "Saving…" in between, in the same render as the change), so a
 * test that reloads, or reads the stored layout, right after clicking can get there first on a slow
 * machine. A person waits for "Saving…" to go; so does this.
 */
export async function saved(page: Page): Promise<void> {
  await expect(page.getByTestId('saving')).toHaveCount(0);
}
