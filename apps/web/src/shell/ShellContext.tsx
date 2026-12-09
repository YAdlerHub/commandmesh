import { createContext, useContext } from 'react';
import type { KindEntry } from '../lib/nav.ts';
import type { HealthState } from '../lib/useHealth.ts';

/** Passed to `editSpace` to create a Space. Real Space ids are UUIDs, so this cannot collide. */
export const NEW_SPACE = 'new';

export interface ShellUi {
  /** What can be opened right now (capability AND module). */
  kinds: readonly KindEntry[];
  /** False until the daemon has answered once, since what is available depends on its capabilities. */
  kindsReady: boolean;
  health: HealthState;
  refreshHealth: () => void;
  /** Open the command bar, optionally with text already typed in it. */
  openPalette: (query?: string) => void;
  toggleSidebar: () => void;
  sidebarHidden: boolean;
  /** Open the Space editor: a Space id to edit, or NEW_SPACE to create one. */
  editSpace: (target: string) => void;
  openArchive: () => void;
}

export const ShellContext = createContext<ShellUi | null>(null);

export function useShell(): ShellUi {
  const value = useContext(ShellContext);
  if (!value) throw new Error('useShell must be used inside the shell frame.');
  return value;
}
