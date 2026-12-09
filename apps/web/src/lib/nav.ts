import { VIEWS, type Capability, type ViewDefinition } from '@aetheros/shared';

export interface NavEntry extends ViewDefinition {
  /** True only when the daemon reports the capability AND this build ships the view module. */
  available: boolean;
  /** Why a view is unavailable, shown to the user instead of a dead control. */
  reason?: string;
}

/**
 * Resolves sidebar entries. A view is enabled only when both halves exist, so navigation can
 * never lead to a hollow screen: the backend must advertise the capability and the frontend
 * must have registered a component for it.
 */
export function resolveNav(
  capabilities: readonly Capability[] | undefined,
  implemented: ReadonlySet<Capability>,
): NavEntry[] {
  const reported = new Set(capabilities ?? []);
  return VIEWS.map((view) => {
    const available = reported.has(view.id) && implemented.has(view.id);
    if (available) return { ...view, available };
    const reason = !implemented.has(view.id)
      ? 'Not implemented yet'
      : 'The running daemon does not provide this capability';
    return { ...view, available, reason };
  });
}
