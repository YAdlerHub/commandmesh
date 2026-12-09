import type { Capability } from '@aetheros/shared';
import type { ComponentType } from 'react';
import { MeshView } from './mesh/MeshView.tsx';

/**
 * Frontend modules that exist in this build. Each phase registers its view here; until then the
 * navigation shows the view as "Not implemented yet" instead of a dead link.
 */
export const VIEW_COMPONENTS: Partial<Record<Capability, ComponentType>> = {
  mesh: MeshView,
};

export const IMPLEMENTED_VIEWS: ReadonlySet<Capability> = new Set(
  Object.keys(VIEW_COMPONENTS) as Capability[],
);
