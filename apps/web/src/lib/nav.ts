import { VIEWS, type Capability } from '@aetheros/shared';

/** Something that can be opened as a tab: one of the six views, or the settings page. */
export interface KindEntry {
  /** Stable id; also the tab `kind` stored in the workspace. */
  id: string;
  label: string;
  /** One-line description shown on the Space home. */
  summary: string;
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
 * Resolves what can be opened. A kind is enabled only when both halves exist, so a tab can never
 * lead to a hollow screen: the backend must advertise the capability (when the kind needs one) and
 * the frontend must have registered a component for it.
 */
export function resolveKinds(
  capabilities: readonly Capability[] | undefined,
  implemented: ReadonlySet<string>,
): KindEntry[] {
  const reported = new Set<string>(capabilities ?? []);
  const entries: (Omit<KindEntry, 'available'> & { needsCapability: boolean })[] = [
    ...VIEWS.map((v) => ({ id: v.id, label: v.label, summary: v.summary, needsCapability: true })),
    { ...SETTINGS, needsCapability: false },
  ];
  return entries.map(({ needsCapability, ...entry }) => {
    if (!implemented.has(entry.id)) {
      return { ...entry, available: false, reason: 'Not implemented yet' };
    }
    if (needsCapability && !reported.has(entry.id)) {
      return {
        ...entry,
        available: false,
        reason: 'The running daemon does not provide this capability',
      };
    }
    return { ...entry, available: true };
  });
}
