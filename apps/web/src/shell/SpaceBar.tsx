import { SPACE_ACCENT_HEX, type Space } from '@aetheros/shared';
import { Icon } from './icons.tsx';
import { NEW_SPACE, useShell } from './ShellContext.tsx';
import type { Actions } from './useActions.ts';

/** Space switcher: one button per Space, plus add. Double-click or press Enter on the active one to edit. */
export function SpaceBar({
  spaces,
  currentId,
  actions,
}: {
  spaces: readonly Space[];
  currentId: string;
  actions: Actions;
}) {
  const { editSpace } = useShell();
  return (
    <div className="flex items-center gap-1" role="toolbar" aria-label="Spaces">
      {spaces.map((space) => {
        const active = space.id === currentId;
        return (
          <button
            key={space.id}
            type="button"
            data-testid="space-button"
            aria-label={space.name}
            aria-pressed={active}
            title={active ? `${space.name} (click to edit)` : space.name}
            onClick={() => (active ? editSpace(space.id) : actions.goToSpace(space.id))}
            style={{ color: SPACE_ACCENT_HEX[space.accent] }}
            className={`relative grid size-8 place-items-center rounded-md ${
              active ? 'bg-line' : 'hover:bg-line/60'
            }`}
          >
            <Icon name={space.icon} size={16} />
            {active && (
              <span
                aria-hidden
                className="absolute right-1.5 bottom-0.5 left-1.5 h-0.5 rounded-full bg-current"
              />
            )}
          </button>
        );
      })}
      <button
        type="button"
        aria-label="New Space"
        title="New Space"
        data-testid="new-space"
        onClick={() => editSpace(NEW_SPACE)}
        className="grid size-8 place-items-center rounded-md text-muted hover:bg-line/60 hover:text-titanium"
      >
        <Icon name="plus" size={14} />
      </button>
    </div>
  );
}
