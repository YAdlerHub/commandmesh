import type { Capability } from '@aetheros/shared';
import { lazy, type ComponentType } from 'react';
import { HubView } from './Hub.tsx';
import { MemoryView } from './Memory.tsx';
import { MeshView } from './Mesh.tsx';
import { TasksView } from './Tasks.tsx';
import { UtilitiesView } from './Utilities.tsx';

/**
 * Frontend modules that exist in this build. A view is enabled only when the daemon also reports
 * the capability (see lib/nav.ts), so navigation can never lead to a hollow screen.
 */
/** React Flow is large, so the canvas loads only when the Workflows view is opened. */
const WorkflowsView = lazy(() =>
  import('./Workflows.tsx').then((m) => ({ default: m.WorkflowsView })),
);

export const VIEW_COMPONENTS: Partial<Record<Capability, ComponentType>> = {
  hub: HubView,
  tasks: TasksView,
  memory: MemoryView,
  mesh: MeshView,
  workflows: WorkflowsView,
  utilities: UtilitiesView,
};

export const IMPLEMENTED_VIEWS: ReadonlySet<Capability> = new Set(
  Object.keys(VIEW_COMPONENTS) as Capability[],
);
