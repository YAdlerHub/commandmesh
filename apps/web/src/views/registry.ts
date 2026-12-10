import type { Tab } from '@aetheros/shared';
import type { ComponentType } from 'react';
import { AgentView } from './agent/AgentView.tsx';
import { GitView } from './git/GitView.tsx';
import { HubView } from './hub/HubView.tsx';
import { SessionView } from './hub/SessionView.tsx';
import { MeshView } from './mesh/MeshView.tsx';
import { SettingsView } from './settings/SettingsView.tsx';
import { TerminalView } from './terminal/TerminalView.tsx';

/** What a tab's view receives. The view reads and updates its own tab; the shell persists it. */
export interface TabViewProps {
  tab: Tab;
  /** Replaces the tab's params (for example the selected node). Saved by the daemon. */
  onParams: (params: Record<string, string>) => void;
}

/**
 * Frontend modules that exist in this build, keyed by tab kind. Each phase registers its view here;
 * until then the Space home shows that kind as unavailable instead of a dead tile.
 */
export const TAB_COMPONENTS: Readonly<Record<string, ComponentType<TabViewProps>>> = {
  hub: HubView,
  session: SessionView,
  agent: AgentView,
  terminal: TerminalView,
  git: GitView,
  mesh: MeshView,
  settings: SettingsView,
};

export const IMPLEMENTED_KINDS: ReadonlySet<string> = new Set(Object.keys(TAB_COMPONENTS));
