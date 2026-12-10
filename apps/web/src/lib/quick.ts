import type { DeviceView, Tab, WorkspaceState } from '@aetheros/shared';
import { MAX_PANES } from '../shell/split.ts';
import { splitArgs } from './format.ts';
import type { KindEntry } from './nav.ts';

export type QuickItem =
  | { kind: 'open'; id: string; label: string; detail: string; tabKind: string }
  | { kind: 'tab'; id: string; label: string; detail: string; tab: Tab }
  | { kind: 'restore'; id: string; label: string; detail: string; tab: Tab }
  | { kind: 'split'; id: string; label: string; detail: string; tab: Tab }
  | { kind: 'space'; id: string; label: string; detail: string; spaceId: string }
  | {
      kind: 'action';
      id: string;
      label: string;
      detail: string;
      action: 'new-space' | 'toggle-sidebar' | 'open-archive' | 'clear-today' | 'close-split';
    }
  | {
      kind: 'run';
      id: string;
      label: string;
      detail: string;
      device: DeviceView;
      command: string;
      args: string[];
      cwd: string;
    };

export interface QuickResult {
  items: QuickItem[];
  /** Shown instead of results when there is nothing to pick, so the bar never looks broken. */
  notice: string | null;
}

export interface QuickContext {
  kinds: readonly KindEntry[];
  /**
   * False until the daemon has said what it can do. Until then `kinds` lists nothing that needs a
   * capability, so an empty result means "not known yet", not "there is no such view".
   */
  kindsReady?: boolean;
  devices: readonly DeviceView[];
  /**
   * Present inside the shell (open tabs, Spaces, archive); absent in the small quick-bar window,
   * which can only open a view or run a command.
   */
  workspace?: {
    state: WorkspaceState;
    spaceId: string;
    /** The tab in view and the tabs of the split view it is part of (empty when there is none). */
    focusedId?: string;
    paneIds?: readonly string[];
  };
}

/** `> node --version` or `run node --version` means "run this on a node"; anything else filters views. */
const RUN_PREFIX = /^(?:>\s*|run\s+)/i;

export function isRunQuery(query: string): boolean {
  return RUN_PREFIX.test(query.trim());
}

const MAX_ITEMS = 14;

/** Prefix matches first, then other matches; stable inside each group. */
function rank<T extends { label: string; detail: string }>(items: T[], needle: string): T[] {
  if (needle === '') return items;
  const starts: T[] = [];
  const contains: T[] = [];
  for (const item of items) {
    const label = item.label.toLowerCase();
    if (label.startsWith(needle) || label.split(/\s+/).some((w) => w.startsWith(needle))) {
      starts.push(item);
    } else if (label.includes(needle) || item.detail.toLowerCase().includes(needle)) {
      contains.push(item);
    }
  }
  return [...starts, ...contains];
}

/**
 * Turns what was typed into the actions that can really be performed right now. Only views that
 * are available are offered, and a command is offered only for nodes that are online and have an
 * allowed folder to run it in, so every listed action works when chosen.
 */
export function buildQuickItems(query: string, context: QuickContext): QuickResult {
  const typed = query.trim();

  if (isRunQuery(typed)) {
    const body = typed.replace(RUN_PREFIX, '');
    if (!body) {
      return { items: [], notice: 'Type a command after “>”, for example: > node --version' };
    }
    const { args, error } = splitArgs(body);
    if (error) return { items: [], notice: error };
    const [command, ...rest] = args;
    if (!command) return { items: [], notice: 'Type a command after “>”.' };

    const online = context.devices.filter((d) => d.online);
    if (online.length === 0) return { items: [], notice: 'No node is online to run this on.' };
    const items = online.flatMap((device): QuickItem[] => {
      const cwd = device.info?.allowedRoots[0];
      if (!cwd) return [];
      return [
        {
          kind: 'run',
          id: `run:${device.id}`,
          label: `Run on ${device.name}`,
          detail: `${body}  ·  in ${cwd}`,
          device,
          command,
          args: rest,
          cwd,
        },
      ];
    });
    return items.length > 0
      ? { items, notice: null }
      : {
          items: [],
          notice: 'No online node has an allowed folder yet, so it would refuse every command.',
        };
  }

  const needle = typed.toLowerCase();
  const candidates: QuickItem[] = [];
  const ws = context.workspace;

  if (ws) {
    const { state, spaceId, focusedId } = ws;
    const paneIds = ws.paneIds ?? [];
    const splits: QuickItem[] = [];
    for (const tab of state.tabs) {
      const here = tab.tier === 'favorite' || tab.spaceId === spaceId;
      if (!here || tab.tier === 'archived') continue;
      candidates.push({
        kind: 'tab',
        id: `tab:${tab.id}`,
        label: `Switch to ${tab.title}`,
        detail: tab.tier === 'favorite' ? 'Favorite' : tab.tier === 'pinned' ? 'Pinned' : 'Today',
        tab,
      });
      // Split view needs a tab in view to put this one next to, and room for another pane.
      const room = paneIds.length === 0 || paneIds.length < MAX_PANES;
      if (focusedId !== undefined && tab.id !== focusedId && !paneIds.includes(tab.id) && room) {
        splits.push({
          kind: 'split',
          id: `split:${tab.id}`,
          label: `Split with ${tab.title}`,
          detail: 'Open beside the current tab',
          tab,
        });
      }
    }
    candidates.push(...splits);
    if (paneIds.length > 0) {
      candidates.push({
        kind: 'action',
        id: 'action:close-split',
        label: 'Close split view',
        detail: 'Back to one tab',
        action: 'close-split',
      });
    }
  }

  for (const entry of context.kinds) {
    if (!entry.available) continue;
    candidates.push({
      kind: 'open',
      id: `open:${entry.id}`,
      label: `Open ${entry.label}`,
      detail: entry.summary,
      tabKind: entry.id,
    });
  }

  if (ws) {
    const { state, spaceId } = ws;
    for (const space of state.spaces) {
      if (space.id === spaceId) continue;
      candidates.push({
        kind: 'space',
        id: `space:${space.id}`,
        label: `Go to Space ${space.name}`,
        detail: 'Switch Space',
        spaceId: space.id,
      });
    }
    candidates.push(
      {
        kind: 'action',
        id: 'action:new-space',
        label: 'New Space',
        detail: 'Create a project Space',
        action: 'new-space',
      },
      {
        kind: 'action',
        id: 'action:toggle-sidebar',
        label: 'Toggle sidebar',
        detail: 'Show or hide the sidebar',
        action: 'toggle-sidebar',
      },
      {
        kind: 'action',
        id: 'action:open-archive',
        label: 'Show archive',
        detail: 'Closed and expired tabs',
        action: 'open-archive',
      },
      {
        kind: 'action',
        id: 'action:clear-today',
        label: 'Archive all Today tabs',
        detail: 'Clear this Space’s Today list',
        action: 'clear-today',
      },
    );
    // Archived tabs are only worth listing once you search for something.
    if (needle !== '') {
      for (const tab of state.tabs) {
        if (tab.tier !== 'archived' || tab.spaceId !== spaceId) continue;
        candidates.push({
          kind: 'restore',
          id: `restore:${tab.id}`,
          label: `Restore ${tab.title}`,
          detail: 'From the archive',
          tab,
        });
      }
    }
  }

  const items = rank(candidates, needle).slice(0, MAX_ITEMS);
  if (items.length > 0) return { items, notice: null };
  return {
    items,
    notice:
      context.kindsReady === false
        ? 'Still checking what this daemon can open…'
        : `Nothing matches “${typed}”.`,
  };
}
