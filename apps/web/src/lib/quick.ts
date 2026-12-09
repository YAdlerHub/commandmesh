import type { DeviceView } from '@aetheros/shared';
import { splitArgs } from './format.ts';
import type { NavEntry } from './nav.ts';

export type QuickItem =
  | { kind: 'open'; id: string; label: string; detail: string; path: string }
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

/** `> node --version` or `run node --version` means "run this on a node"; anything else filters views. */
const RUN_PREFIX = /^(?:>\s*|run\s+)/i;

export function isRunQuery(query: string): boolean {
  return RUN_PREFIX.test(query.trim());
}

/**
 * Turns what was typed into the actions that can really be performed right now. Only views that
 * are available are offered, and a command is offered only for nodes that are online and have an
 * allowed folder to run it in, so every listed action works when chosen.
 */
export function buildQuickItems(
  query: string,
  context: { nav: readonly NavEntry[]; devices: readonly DeviceView[] },
): QuickResult {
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
  const items = context.nav
    .filter((e) => e.available && (needle === '' || e.label.toLowerCase().includes(needle)))
    .map((e): QuickItem => ({
      kind: 'open',
      id: `open:${e.id}`,
      label: `Open ${e.label}`,
      detail: e.summary,
      path: e.path,
    }));
  return {
    items,
    notice: items.length === 0 ? `Nothing matches “${typed}”.` : null,
  };
}

/** Where the main window should go after a command was sent: the node's page in the Mesh view. */
export function meshPathFor(device: DeviceView): string {
  return `/mesh?node=${encodeURIComponent(device.id)}`;
}
