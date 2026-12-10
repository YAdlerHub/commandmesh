import { VIEWS, type Capability } from '@aetheros/shared';

/** Something that can be opened as a tab: one of the six views, or the settings page. */
export interface KindEntry {
  /** Stable id; also the tab `kind` stored in the workspace. */
  id: string;
  label: string;
  /** One-line description shown on the Space home. */
  summary: string;
  /** Opening it always makes a new tab (a conversation), instead of focusing the one that exists. */
  multiple?: boolean;
  /** True only when the daemon reports the capability AND this build ships the module. */
  available: boolean;
  /** Why it is unavailable, shown to the user instead of a dead control. */
  reason?: string;
}

const SETTINGS = {
  id: 'settings',
  label: 'Settings',
  summary: 'Daemon status, desktop app options and workspace preferences.',
} as const;

/**
 * Tabs the AI & CLI Hub provides besides its home. Each exists only when the daemon reports the
 * capability it needs (a terminal also needs the daemon to have loaded its PTY library).
 */
const HUB_KINDS = [
  {
    id: 'session',
    label: 'AI chat',
    summary: 'A conversation with a cloud or local model, with measured usage.',
    multiple: true,
    needs: 'hub',
  },
  {
    id: 'agent',
    label: 'Coding agent',
    summary:
      'A coding agent (Gemini CLI, Claude, or your own) that works in a folder and asks before it acts.',
    multiple: true,
    needs: 'agent',
  },
  {
    id: 'git',
    label: 'Git changes',
    summary:
      'What changed in a repository, a diff of each file, commit, branches, push and pull requests.',
    multiple: true,
    needs: 'git',
  },
  {
    id: 'terminal',
    label: 'Terminal',
    summary: 'A shell on the machine the daemon runs on. It keeps running when you close the page.',
    multiple: true,
    needs: 'terminal',
  },
] as const satisfies readonly (Omit<KindEntry, 'available'> & { needs: Capability })[];

/**
 * Resolves what can be opened. A kind is enabled only when both halves exist, so a tab can never
 * lead to a hollow screen: the backend must advertise the capability (when the kind needs one) and
 * the frontend must have registered a component for it.
 */
export function resolveKinds(
  capabilities: readonly Capability[] | undefined,
  implemented: ReadonlySet<string>,
): KindEntry[] {
  const reported = new Set<string>(capabilities ?? []);
  const entries: (Omit<KindEntry, 'available'> & { needs: Capability | null })[] = [
    ...VIEWS.map((v) => ({ id: v.id, label: v.label, summary: v.summary, needs: v.id })),
    ...HUB_KINDS,
    { ...SETTINGS, needs: null },
  ];
  return entries.map(({ needs, ...entry }) => {
    if (!implemented.has(entry.id)) {
      return { ...entry, available: false, reason: 'Not implemented yet' };
    }
    if (needs !== null && !reported.has(needs)) {
      return {
        ...entry,
        available: false,
        reason: 'The running daemon does not provide this capability',
      };
    }
    return { ...entry, available: true };
  });
}
