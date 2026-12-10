import { z } from 'zod';

/**
 * Capabilities are advertised by the daemon via `/api/v1/health`. A view is only enabled in the UI
 * when the backend actually reports its capability, so navigation can never promise something the
 * running daemon cannot do (AGENTS.md: no hollow stubs).
 */
export const CapabilitySchema = z.enum([
  'hub',
  'workflows',
  'tasks',
  'memory',
  'mesh',
  'utilities',
  /** Terminals on the daemon's own machine (a pseudo-terminal library that loaded). */
  'terminal',
  /** Coding agents that speak the Agent Client Protocol, run by the daemon as child processes. */
  'agent',
  /** Git controls for a folder on the daemon's machine (the `git` program was found). */
  'git',
]);
export type Capability = z.infer<typeof CapabilitySchema>;

export interface ViewDefinition {
  /** Stable route segment and capability id. */
  readonly id: Capability;
  readonly label: string;
  readonly path: `/${string}`;
  /** One-line description shown on the overview. */
  readonly summary: string;
}

/** The six working views of the control plane, in sidebar order. */
export const VIEWS: readonly ViewDefinition[] = [
  {
    id: 'hub',
    label: 'AI & CLI Hub',
    path: '/hub',
    summary: 'Multi-model chat, live terminal, diffs and Git/PR controls.',
  },
  {
    id: 'workflows',
    label: 'Workflows',
    path: '/workflows',
    summary: 'Visual multi-agent DAG canvas with approval gates.',
  },
  {
    id: 'tasks',
    label: 'Tasks',
    path: '/tasks',
    summary: 'Queued, running, pending-approval and done work across nodes.',
  },
  {
    id: 'memory',
    label: 'Memory',
    path: '/memory',
    summary: 'Searchable Markdown second brain with a knowledge graph.',
  },
  {
    id: 'mesh',
    label: 'Mesh',
    path: '/mesh',
    summary: 'Paired machines, telemetry, environment scanner and remote jobs.',
  },
  {
    id: 'utilities',
    label: 'Utilities',
    path: '/utilities',
    summary: 'Scraper, secret scanner, prompt library, sandboxed browser, integrations.',
  },
] as const;
