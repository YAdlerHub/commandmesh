import type { Capability, ViewDefinition } from '@aetheros/shared';
import type { QuickCommand } from './ipc.js';

export interface QuickCommandContext {
  views: readonly ViewDefinition[];
  /** Capabilities reported by the running core's health endpoint; undefined while it is down. */
  capabilities: readonly Capability[] | undefined;
  autoLaunch: boolean;
  autoLaunchSupported: boolean;
  closeToTray: boolean;
}

export const VIEW_COMMAND_PREFIX = 'view:';

/** Builds the quick bar's command list. Every entry either works or says why it cannot. */
export function buildQuickCommands(ctx: QuickCommandContext): QuickCommand[] {
  const coreUp = ctx.capabilities !== undefined;
  const commands: QuickCommand[] = [
    {
      id: 'app:show',
      title: 'Open AetherOS',
      subtitle: 'Show the main window',
      group: 'Navigate',
      enabled: true,
      keywords: ['window', 'home', 'overview', 'show'],
    },
    {
      id: 'app:overview',
      title: 'Go to Overview',
      subtitle: 'Control-plane status and health',
      group: 'Navigate',
      enabled: coreUp,
      ...(coreUp ? {} : { disabledReason: 'Core is not running' }),
      keywords: ['home', 'status', 'health'],
    },
  ];

  for (const view of ctx.views) {
    const served = ctx.capabilities?.includes(view.id) ?? false;
    commands.push({
      id: `${VIEW_COMMAND_PREFIX}${view.id}`,
      title: `Go to ${view.label}`,
      subtitle: view.summary,
      group: 'Navigate',
      enabled: served,
      ...(served
        ? {}
        : { disabledReason: coreUp ? 'Not available in this build yet' : 'Core is not running' }),
      keywords: [view.id],
    });
  }

  commands.push(
    {
      id: 'pref:autoLaunch',
      title: 'Launch at login',
      subtitle: 'Start AetherOS in the tray when you sign in',
      group: 'Desktop',
      enabled: ctx.autoLaunchSupported,
      checked: ctx.autoLaunch,
      ...(ctx.autoLaunchSupported ? {} : { disabledReason: 'Not supported on this platform' }),
      keywords: ['startup', 'autostart', 'boot', 'login'],
    },
    {
      id: 'pref:closeToTray',
      title: 'Close to tray',
      subtitle: 'Keep running in the tray when the window is closed',
      group: 'Desktop',
      enabled: true,
      checked: ctx.closeToTray,
      keywords: ['minimize', 'background', 'tray'],
    },
    {
      id: 'app:logs',
      title: 'Open logs folder',
      group: 'Desktop',
      enabled: true,
      keywords: ['diagnostics', 'debug', 'log'],
    },
    {
      id: 'app:quit',
      title: 'Quit AetherOS',
      subtitle: 'Stops the local control plane',
      group: 'Desktop',
      enabled: true,
      keywords: ['exit', 'close', 'stop'],
    },
  );
  return commands;
}

/** Scores a command against a query; 0 means no match. Subsequence match with word bonuses. */
export function scoreCommand(command: QuickCommand, query: string): number {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return 1;
  const haystacks = [command.title, ...(command.keywords ?? []), command.subtitle ?? ''];
  let best = 0;
  for (const [index, raw] of haystacks.entries()) {
    const text = raw.toLowerCase();
    const weight = index === 0 ? 3 : 1;
    if (text.startsWith(q)) best = Math.max(best, 100 * weight);
    else if (text.split(/\s+/).some((word) => word.startsWith(q)))
      best = Math.max(best, 60 * weight);
    else if (text.includes(q)) best = Math.max(best, 30 * weight);
    else if (index === 0 && isSubsequence(q, text)) best = Math.max(best, 10);
  }
  return best;
}

function isSubsequence(needle: string, text: string): boolean {
  let i = 0;
  for (const ch of text) {
    if (ch === needle[i]) i += 1;
    if (i === needle.length) return true;
  }
  return false;
}

/**
 * Empty query: every command in its original (grouped) order. Otherwise a flat ranking by score;
 * enabled commands win ties, then original order (stable).
 */
export function filterCommands(commands: readonly QuickCommand[], query: string): QuickCommand[] {
  if (query.trim().length === 0) return [...commands];
  return commands
    .map((command, order) => ({ command, order, score: scoreCommand(command, query) }))
    .filter((entry) => entry.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.command.enabled) - Number(a.command.enabled) ||
        a.order - b.order,
    )
    .map((entry) => entry.command);
}
