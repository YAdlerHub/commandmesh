import { z } from 'zod';

/**
 * The workspace: Spaces (projects), and the tabs inside them, arranged in Arc-style tiers.
 *
 * Every change is a *command*. {@link applyCommand} is the one implementation of the rules; the
 * daemon uses it to persist and the web app uses the very same function to update optimistically,
 * so ordering, tier and archive behaviour cannot drift between the two.
 */

export const WORKSPACE_API = {
  snapshot: '/api/v1/workspace',
  commands: '/api/v1/workspace/commands',
} as const;

export const WORKSPACE_LIMITS = {
  spaces: 12,
  favorites: 12,
  /** Open (non-archived) tabs per Space. */
  tabsPerSpace: 200,
  /** Pinned folders per Space. */
  foldersPerSpace: 12,
  /** Archived tabs kept in total; the oldest are dropped beyond this. */
  archived: 300,
  commandsPerRequest: 20,
} as const;

export const SPACE_ACCENTS = ['cobalt', 'teal', 'green', 'amber', 'rose', 'slate'] as const;
export type SpaceAccent = (typeof SPACE_ACCENTS)[number];

/**
 * Flat accents only (AGENTS.md forbids neon and gradients). Each keeps at least 4.5:1 contrast
 * against Obsidian #0B0F14 so it can be used for small text and indicators.
 */
export const SPACE_ACCENT_HEX: Record<SpaceAccent, string> = {
  cobalt: '#3b82f6',
  teal: '#2dd4bf',
  green: '#3fb950',
  amber: '#d29922',
  rose: '#f47067',
  slate: '#8b98a9',
};

export const SPACE_ICONS = [
  'home',
  'code',
  'terminal',
  'server',
  'book',
  'flask',
  'globe',
  'layers',
] as const;
export type SpaceIcon = (typeof SPACE_ICONS)[number];

/** Hours before an untouched Today tab is archived; `null` means never. */
export const ARCHIVE_CHOICES = [12, 24, 168, 720, null] as const;
export const ArchiveAfterHoursSchema = z.union([
  z.literal(12),
  z.literal(24),
  z.literal(168),
  z.literal(720),
  z.null(),
]);
export type ArchiveAfterHours = z.infer<typeof ArchiveAfterHoursSchema>;
export const DEFAULT_ARCHIVE_AFTER_HOURS: ArchiveAfterHours = 12;

const Id = z.uuid();
const Timestamp = z.iso.datetime();

export const SpaceSchema = z.object({
  id: Id,
  name: z.string().trim().min(1).max(40),
  icon: z.enum(SPACE_ICONS),
  accent: z.enum(SPACE_ACCENTS),
});
export type Space = z.infer<typeof SpaceSchema>;

/**
 * A folder inside a Space's Pinned area. One level deep, Pinned only: a folder holds pinned tabs
 * and nothing else. Folders list above the loose pinned tabs, in the order they were made.
 */
export const FolderSchema = z.object({
  id: Id,
  spaceId: Id,
  name: z.string().trim().min(1).max(40),
  collapsed: z.boolean(),
});
export type Folder = z.infer<typeof FolderSchema>;

export const TabTierSchema = z.enum(['favorite', 'pinned', 'today', 'archived']);
export type TabTier = z.infer<typeof TabTierSchema>;

/**
 * Tab kinds are open strings so a newer client can store a kind an older build does not know; the
 * UI then shows that tab as unavailable instead of failing to load the whole workspace.
 */
export const TabKindSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const TabTitleSchema = z.string().trim().min(1).max(80);
const TabParamsSchema = z
  .record(z.string().min(1).max(32), z.string().max(256))
  .refine((p) => Object.keys(p).length <= 8, 'At most 8 params');

export const TabSchema = z.object({
  id: Id,
  /** `null` exactly when the tab is a Favorite (Favorites belong to no single Space). */
  spaceId: Id.nullable(),
  kind: TabKindSchema,
  title: TabTitleSchema,
  params: TabParamsSchema,
  tier: TabTierSchema,
  /**
   * The folder this tab sits in. Only a pinned tab can be in a folder, and only one of its own
   * Space. Absent in layouts stored before folders existed, which read as "no folder".
   */
  folderId: Id.nullable().default(null),
  createdAt: Timestamp,
  lastActiveAt: Timestamp,
  archivedAt: Timestamp.nullable(),
});
export type Tab = z.infer<typeof TabSchema>;

export const WorkspaceSettingsSchema = z.object({ archiveAfterHours: ArchiveAfterHoursSchema });
export type WorkspaceSettings = z.infer<typeof WorkspaceSettingsSchema>;

export const WorkspaceStateSchema = z
  .object({
    spaces: z.array(SpaceSchema).min(1).max(WORKSPACE_LIMITS.spaces),
    tabs: z.array(TabSchema),
    /** Defaults to none, so a layout stored before folders existed still loads unchanged. */
    folders: z.array(FolderSchema).default([]),
    settings: WorkspaceSettingsSchema,
  })
  .superRefine((state, ctx) => {
    const spaceIds = new Set(state.spaces.map((s) => s.id));
    if (spaceIds.size !== state.spaces.length) {
      ctx.addIssue({ code: 'custom', message: 'Duplicate space id' });
    }
    const folderSpace = new Map<string, string>();
    state.folders.forEach((folder, i) => {
      const at = ['folders', i];
      if (folderSpace.has(folder.id))
        ctx.addIssue({ code: 'custom', path: at, message: 'Duplicate folder id' });
      folderSpace.set(folder.id, folder.spaceId);
      if (!spaceIds.has(folder.spaceId)) {
        ctx.addIssue({ code: 'custom', path: at, message: 'Folder refers to a missing space' });
      }
    });
    const tabIds = new Set<string>();
    state.tabs.forEach((tab, i) => {
      const at = ['tabs', i];
      if (tabIds.has(tab.id))
        ctx.addIssue({ code: 'custom', path: at, message: 'Duplicate tab id' });
      tabIds.add(tab.id);
      if ((tab.tier === 'favorite') !== (tab.spaceId === null)) {
        ctx.addIssue({ code: 'custom', path: at, message: 'Only favorites have no space' });
      }
      if (tab.spaceId !== null && !spaceIds.has(tab.spaceId)) {
        ctx.addIssue({ code: 'custom', path: at, message: 'Tab refers to a missing space' });
      }
      if ((tab.tier === 'archived') !== (tab.archivedAt !== null)) {
        ctx.addIssue({ code: 'custom', path: at, message: 'archivedAt must match the tier' });
      }
      if (tab.folderId !== null) {
        if (tab.tier !== 'pinned') {
          ctx.addIssue({
            code: 'custom',
            path: at,
            message: 'Only pinned tabs can be in a folder',
          });
        }
        if (folderSpace.get(tab.folderId) !== tab.spaceId) {
          ctx.addIssue({
            code: 'custom',
            path: at,
            message: 'A tab must be in a folder of its own space',
          });
        }
      }
    });
  });
export type WorkspaceState = z.infer<typeof WorkspaceStateSchema>;

export const WorkspaceSnapshotSchema = z.object({
  /** Increases by one for every accepted change; used to notice that another client changed things. */
  revision: z.number().int().min(0),
  state: WorkspaceStateSchema,
  serverTime: Timestamp,
});
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>;

/* ── Commands ── */

const MovableTier = z.enum(['favorite', 'pinned', 'today']);

export const WorkspaceCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('space.create'),
    id: Id,
    name: SpaceSchema.shape.name,
    icon: SpaceSchema.shape.icon,
    accent: SpaceSchema.shape.accent,
  }),
  z.object({
    type: z.literal('space.update'),
    id: Id,
    name: SpaceSchema.shape.name.optional(),
    icon: SpaceSchema.shape.icon.optional(),
    accent: SpaceSchema.shape.accent.optional(),
  }),
  z.object({ type: z.literal('space.delete'), id: Id }),
  z.object({ type: z.literal('space.move'), id: Id, index: z.number().int().min(0) }),
  z.object({
    type: z.literal('tab.open'),
    id: Id,
    spaceId: Id,
    kind: TabKindSchema,
    title: TabTitleSchema,
    params: TabParamsSchema.default({}),
    tier: z.enum(['pinned', 'today']).default('today'),
  }),
  z.object({
    type: z.literal('tab.update'),
    id: Id,
    title: TabTitleSchema.optional(),
    params: TabParamsSchema.optional(),
  }),
  z.object({
    type: z.literal('tab.move'),
    id: Id,
    tier: MovableTier,
    /** Required when the tab is currently a Favorite (it has no Space to fall back to). */
    spaceId: Id.optional(),
    /**
     * Into a folder of the destination Space (pinned only), or `null` for loose in Pinned. Omitted
     * keeps the tab where it is when it stays in the same Pinned list, and otherwise means loose.
     */
    folderId: Id.nullable().optional(),
    /** Position inside the destination group. Omitted means the natural end for that tier. */
    index: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal('folder.create'),
    id: Id,
    spaceId: Id,
    name: FolderSchema.shape.name,
  }),
  z.object({
    type: z.literal('folder.update'),
    id: Id,
    name: FolderSchema.shape.name.optional(),
    collapsed: z.boolean().optional(),
  }),
  /** The tabs in it go back to loose in Pinned; no tab is ever closed by deleting a folder. */
  z.object({ type: z.literal('folder.delete'), id: Id }),
  z.object({ type: z.literal('tab.close'), id: Id }),
  z.object({ type: z.literal('tab.restore'), id: Id }),
  z.object({ type: z.literal('tab.delete'), id: Id }),
  z.object({ type: z.literal('tab.touch'), id: Id }),
  z.object({ type: z.literal('archive.clear'), spaceId: Id }),
  z.object({ type: z.literal('settings.update'), archiveAfterHours: ArchiveAfterHoursSchema }),
]);
export type WorkspaceCommand = z.infer<typeof WorkspaceCommandSchema>;
/** What a caller writes; schema defaults (`params`, `tier`) are filled in on parse. */
export type WorkspaceCommandInput = z.input<typeof WorkspaceCommandSchema>;

export const WorkspaceCommandRequestSchema = z.object({
  commands: z.array(WorkspaceCommandSchema).min(1).max(WORKSPACE_LIMITS.commandsPerRequest),
});
export type WorkspaceCommandRequest = z.infer<typeof WorkspaceCommandRequestSchema>;

export type WorkspaceErrorCode =
  'not_found' | 'limit_reached' | 'last_space' | 'not_closable' | 'invalid_request';

export type ApplyResult =
  { ok: true; state: WorkspaceState } | { ok: false; code: WorkspaceErrorCode; message: string };

const ok = (state: WorkspaceState): ApplyResult => ({ ok: true, state });
const fail = (code: WorkspaceErrorCode, message: string): ApplyResult => ({
  ok: false,
  code,
  message,
});

/** A new workspace: one Space, no tabs. */
export function createInitialWorkspace(spaceId: string): WorkspaceState {
  return {
    spaces: [{ id: spaceId, name: 'Home', icon: 'home', accent: 'cobalt' }],
    tabs: [],
    folders: [],
    settings: { archiveAfterHours: DEFAULT_ARCHIVE_AFTER_HOURS },
  };
}

/* ── Selectors ── */

export interface FolderGroup {
  folder: Folder;
  tabs: Tab[];
}

export interface TabGroups {
  favorites: Tab[];
  /** Pinned tabs that are in no folder. */
  pinned: Tab[];
  /** The Space's folders, in order, each with its tabs in order. */
  folders: FolderGroup[];
  today: Tab[];
  /** Newest first. */
  archived: Tab[];
}

/** The tabs a Space shows. Favorites are global and appear in every Space. */
export function groupTabs(state: WorkspaceState, spaceId: string): TabGroups {
  const inSpace = (t: Tab): boolean => t.spaceId === spaceId;
  return {
    favorites: state.tabs.filter((t) => t.tier === 'favorite'),
    pinned: state.tabs.filter((t) => t.tier === 'pinned' && inSpace(t) && t.folderId === null),
    folders: state.folders
      .filter((f) => f.spaceId === spaceId)
      .map((folder) => ({ folder, tabs: state.tabs.filter((t) => t.folderId === folder.id) })),
    today: state.tabs.filter((t) => t.tier === 'today' && inSpace(t)),
    archived: state.tabs
      .filter((t) => t.tier === 'archived' && inSpace(t))
      .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '')),
  };
}

export function findTab(state: WorkspaceState, id: string): Tab | undefined {
  return state.tabs.find((t) => t.id === id);
}

/* ── Rules ── */

const iso = (now: Date): string => now.toISOString();

/**
 * Same group = same tier, Space and folder. Order inside a group is the order in `tabs`. A folder
 * is its own group, so an index given with a folder means a place inside that folder.
 */
function inGroup(
  tab: Tab,
  tier: TabTier,
  spaceId: string | null,
  folderId: string | null = null,
): boolean {
  return tab.tier === tier && tab.spaceId === spaceId && tab.folderId === folderId;
}

/** Rebuilds `tabs` with `tab` inserted at `index` (clamped) in its own group. */
function place(tabs: readonly Tab[], tab: Tab, index: number | undefined, atStart: boolean): Tab[] {
  const others = tabs.filter((t) => t.id !== tab.id);
  const group = others.filter((t) => inGroup(t, tab.tier, tab.spaceId, tab.folderId));
  const rest = others.filter((t) => !inGroup(t, tab.tier, tab.spaceId, tab.folderId));
  const at = Math.min(Math.max(index ?? (atStart ? 0 : group.length), 0), group.length);
  return [...rest, ...group.slice(0, at), tab, ...group.slice(at)];
}

function replaceTab(state: WorkspaceState, next: Tab): WorkspaceState {
  return { ...state, tabs: state.tabs.map((t) => (t.id === next.id ? next : t)) };
}

function openCount(state: WorkspaceState, spaceId: string): number {
  return state.tabs.filter((t) => t.spaceId === spaceId && t.tier !== 'archived').length;
}

function archiveTab(tab: Tab, now: Date): Tab {
  return { ...tab, tier: 'archived', archivedAt: iso(now) };
}

/**
 * Applies one command. Pure: it never mutates `state` and never reads the clock. Commands are
 * idempotent where a retry is plausible (creating something that exists, deleting something that is
 * gone), so a client may safely resend after a network error.
 */
export function applyCommand(
  state: WorkspaceState,
  command: WorkspaceCommand,
  now: Date,
): ApplyResult {
  switch (command.type) {
    case 'space.create': {
      if (state.spaces.some((s) => s.id === command.id)) return ok(state);
      if (state.spaces.length >= WORKSPACE_LIMITS.spaces) {
        return fail('limit_reached', `At most ${WORKSPACE_LIMITS.spaces} Spaces.`);
      }
      const { id, name, icon, accent } = command;
      return ok({ ...state, spaces: [...state.spaces, { id, name, icon, accent }] });
    }

    case 'space.update': {
      const space = state.spaces.find((s) => s.id === command.id);
      if (!space) return fail('not_found', 'No such Space.');
      const next = {
        ...space,
        ...(command.name !== undefined && { name: command.name }),
        ...(command.icon !== undefined && { icon: command.icon }),
        ...(command.accent !== undefined && { accent: command.accent }),
      };
      return ok({ ...state, spaces: state.spaces.map((s) => (s.id === next.id ? next : s)) });
    }

    case 'space.delete': {
      if (!state.spaces.some((s) => s.id === command.id)) return ok(state);
      if (state.spaces.length === 1) return fail('last_space', 'Keep at least one Space.');
      return ok({
        ...state,
        spaces: state.spaces.filter((s) => s.id !== command.id),
        tabs: state.tabs.filter((t) => t.spaceId !== command.id),
        folders: state.folders.filter((f) => f.spaceId !== command.id),
      });
    }

    case 'space.move': {
      const from = state.spaces.findIndex((s) => s.id === command.id);
      if (from < 0) return fail('not_found', 'No such Space.');
      const to = Math.min(command.index, state.spaces.length - 1);
      if (to === from) return ok(state);
      const spaces = [...state.spaces];
      const [moved] = spaces.splice(from, 1);
      if (moved) spaces.splice(to, 0, moved);
      return ok({ ...state, spaces });
    }

    case 'tab.open': {
      if (state.tabs.some((t) => t.id === command.id)) return ok(state);
      if (!state.spaces.some((s) => s.id === command.spaceId)) {
        return fail('not_found', 'No such Space.');
      }
      if (openCount(state, command.spaceId) >= WORKSPACE_LIMITS.tabsPerSpace) {
        return fail(
          'limit_reached',
          `At most ${WORKSPACE_LIMITS.tabsPerSpace} open tabs per Space.`,
        );
      }
      const tab: Tab = {
        id: command.id,
        spaceId: command.spaceId,
        kind: command.kind,
        title: command.title,
        params: command.params,
        tier: command.tier,
        folderId: null,
        createdAt: iso(now),
        lastActiveAt: iso(now),
        archivedAt: null,
      };
      // New Today tabs go on top (newest first); new pinned tabs go to the end.
      return ok({ ...state, tabs: place(state.tabs, tab, undefined, tab.tier === 'today') });
    }

    case 'tab.update': {
      const tab = state.tabs.find((t) => t.id === command.id);
      if (!tab) return fail('not_found', 'No such tab.');
      return ok(
        replaceTab(state, {
          ...tab,
          ...(command.title !== undefined && { title: command.title }),
          ...(command.params !== undefined && { params: command.params }),
        }),
      );
    }

    case 'tab.move': {
      const tab = state.tabs.find((t) => t.id === command.id);
      if (!tab) return fail('not_found', 'No such tab.');
      const spaceId = command.tier === 'favorite' ? null : (command.spaceId ?? tab.spaceId);
      if (spaceId === null && command.tier !== 'favorite') {
        return fail('invalid_request', 'A Space is required to move a favorite out of Favorites.');
      }
      if (spaceId !== null && !state.spaces.some((s) => s.id === spaceId)) {
        return fail('not_found', 'No such Space.');
      }
      const joiningFavorites = command.tier === 'favorite' && tab.tier !== 'favorite';
      if (
        joiningFavorites &&
        state.tabs.filter((t) => t.tier === 'favorite').length >= WORKSPACE_LIMITS.favorites
      ) {
        return fail('limit_reached', `At most ${WORKSPACE_LIMITS.favorites} favorites.`);
      }
      const changesSpace = spaceId !== null && spaceId !== tab.spaceId;
      const wasArchived = tab.tier === 'archived';
      if (
        spaceId !== null &&
        (changesSpace || wasArchived) &&
        openCount(state, spaceId) >= WORKSPACE_LIMITS.tabsPerSpace
      ) {
        return fail(
          'limit_reached',
          `At most ${WORKSPACE_LIMITS.tabsPerSpace} open tabs per Space.`,
        );
      }
      // Folders hold pinned tabs of their own Space. Staying in the same Pinned list keeps the
      // folder; anything else (another tier, another Space) leaves it unless one is named.
      const staysInPlace = tab.tier === 'pinned' && command.tier === 'pinned' && !changesSpace;
      const folderId =
        command.tier !== 'pinned'
          ? null
          : command.folderId !== undefined
            ? command.folderId
            : staysInPlace
              ? tab.folderId
              : null;
      if (folderId !== null) {
        const folder = state.folders.find((f) => f.id === folderId);
        if (!folder) return fail('not_found', 'No such folder.');
        if (folder.spaceId !== spaceId) {
          return fail('invalid_request', 'That folder belongs to another Space.');
        }
      }
      if (
        command.folderId !== undefined &&
        command.folderId !== null &&
        command.tier !== 'pinned'
      ) {
        return fail('invalid_request', 'Only pinned tabs can go in a folder.');
      }
      const moved: Tab = {
        ...tab,
        tier: command.tier,
        spaceId,
        folderId,
        archivedAt: null,
        lastActiveAt: wasArchived ? iso(now) : tab.lastActiveAt,
      };
      return ok({
        ...state,
        tabs: place(state.tabs, moved, command.index, command.tier === 'today'),
      });
    }

    case 'tab.close': {
      const tab = state.tabs.find((t) => t.id === command.id);
      if (!tab || tab.tier === 'archived') return ok(state);
      if (tab.tier !== 'today') return fail('not_closable', 'Unpin it first, then close it.');
      return ok(replaceTab(state, archiveTab(tab, now)));
    }

    case 'tab.restore': {
      const tab = state.tabs.find((t) => t.id === command.id);
      if (!tab) return fail('not_found', 'No such tab.');
      if (tab.tier !== 'archived' || tab.spaceId === null) return ok(state);
      if (openCount(state, tab.spaceId) >= WORKSPACE_LIMITS.tabsPerSpace) {
        return fail(
          'limit_reached',
          `At most ${WORKSPACE_LIMITS.tabsPerSpace} open tabs per Space.`,
        );
      }
      const restored: Tab = {
        ...tab,
        tier: 'today',
        folderId: null,
        archivedAt: null,
        lastActiveAt: iso(now),
      };
      return ok({ ...state, tabs: place(state.tabs, restored, undefined, true) });
    }

    case 'tab.delete': {
      if (!state.tabs.some((t) => t.id === command.id)) return ok(state);
      return ok({ ...state, tabs: state.tabs.filter((t) => t.id !== command.id) });
    }

    case 'tab.touch': {
      const tab = state.tabs.find((t) => t.id === command.id);
      if (!tab) return fail('not_found', 'No such tab.');
      if (tab.tier === 'archived') return ok(state);
      return ok(replaceTab(state, { ...tab, lastActiveAt: iso(now) }));
    }

    case 'archive.clear': {
      if (!state.spaces.some((s) => s.id === command.spaceId)) {
        return fail('not_found', 'No such Space.');
      }
      const today = state.tabs.filter((t) => inGroup(t, 'today', command.spaceId));
      if (today.length === 0) return ok(state);
      const ids = new Set(today.map((t) => t.id));
      return ok({
        ...state,
        tabs: state.tabs.map((t) => (ids.has(t.id) ? archiveTab(t, now) : t)),
      });
    }

    case 'folder.create': {
      if (state.folders.some((f) => f.id === command.id)) return ok(state);
      if (!state.spaces.some((s) => s.id === command.spaceId)) {
        return fail('not_found', 'No such Space.');
      }
      if (
        state.folders.filter((f) => f.spaceId === command.spaceId).length >=
        WORKSPACE_LIMITS.foldersPerSpace
      ) {
        return fail(
          'limit_reached',
          `At most ${WORKSPACE_LIMITS.foldersPerSpace} folders per Space.`,
        );
      }
      const { id, spaceId, name } = command;
      return ok({ ...state, folders: [...state.folders, { id, spaceId, name, collapsed: false }] });
    }

    case 'folder.update': {
      const folder = state.folders.find((f) => f.id === command.id);
      if (!folder) return fail('not_found', 'No such folder.');
      const next = {
        ...folder,
        ...(command.name !== undefined && { name: command.name }),
        ...(command.collapsed !== undefined && { collapsed: command.collapsed }),
      };
      return ok({ ...state, folders: state.folders.map((f) => (f.id === next.id ? next : f)) });
    }

    case 'folder.delete': {
      if (!state.folders.some((f) => f.id === command.id)) return ok(state);
      // The folder's tabs stay pinned, now loose, after the Space's other loose pinned tabs.
      const members = state.tabs.filter((t) => t.folderId === command.id);
      const released = members.map((t) => ({ ...t, folderId: null }));
      const memberIds = new Set(members.map((t) => t.id));
      return ok({
        ...state,
        folders: state.folders.filter((f) => f.id !== command.id),
        tabs: [...state.tabs.filter((t) => !memberIds.has(t.id)), ...released],
      });
    }

    case 'settings.update':
      return ok({ ...state, settings: { archiveAfterHours: command.archiveAfterHours } });
  }
}

/**
 * Archives Today tabs nobody has touched within the configured window, and trims the archive to its
 * cap. Returns the same object when nothing changed, so callers can cheaply tell.
 */
export function sweepArchive(state: WorkspaceState, now: Date): WorkspaceState {
  const hours = state.settings.archiveAfterHours;
  let changed = false;
  let tabs = state.tabs;

  if (hours !== null) {
    const cutoff = now.getTime() - hours * 3_600_000;
    tabs = tabs.map((t) => {
      if (t.tier !== 'today' || Date.parse(t.lastActiveAt) >= cutoff) return t;
      changed = true;
      return archiveTab(t, now);
    });
  }

  const archived = tabs.filter((t) => t.tier === 'archived');
  if (archived.length > WORKSPACE_LIMITS.archived) {
    const drop = new Set(
      [...archived]
        .sort((a, b) => (a.archivedAt ?? '').localeCompare(b.archivedAt ?? ''))
        .slice(0, archived.length - WORKSPACE_LIMITS.archived)
        .map((t) => t.id),
    );
    tabs = tabs.filter((t) => !drop.has(t.id));
    changed = true;
  }

  return changed ? { ...state, tabs } : state;
}

/** Applies a batch atomically: either every command applies or none do. */
export function applyCommands(
  state: WorkspaceState,
  commands: readonly WorkspaceCommand[],
  now: Date,
): ApplyResult {
  let current = state;
  for (const command of commands) {
    const result = applyCommand(current, command, now);
    if (!result.ok) return result;
    current = result.state;
  }
  return ok(current);
}
