import {
  SPACE_ACCENTS,
  SPACE_ACCENT_HEX,
  SPACE_ICONS,
  type Space,
  type SpaceAccent,
  type SpaceIcon,
} from '@aetheros/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, inputClass } from '../components/ui.tsx';
import { Icon } from './icons.tsx';
import { ModalDialog } from './ModalDialog.tsx';
import { spacePath } from './paths.ts';
import { NEW_SPACE } from './ShellContext.tsx';
import { useWorkspace } from './WorkspaceProvider.tsx';

/** Create or edit a Space: a name, an icon and a flat accent colour. */
export function SpaceDialog({ target, onClose }: { target: string; onClose: () => void }) {
  const { state, dispatch } = useWorkspace();
  const navigate = useNavigate();
  const existing = target === NEW_SPACE ? undefined : state.spaces.find((s) => s.id === target);
  const [name, setName] = useState(existing?.name ?? '');
  const [icon, setIcon] = useState<SpaceIcon>(existing?.icon ?? 'layers');
  const [accent, setAccent] = useState<SpaceAccent>(existing?.accent ?? 'teal');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const valid = name.trim().length > 0;
  const tabCount = existing ? state.tabs.filter((t) => t.spaceId === existing.id).length : 0;

  const save = (): void => {
    if (!valid) return;
    if (existing) {
      void dispatch({ type: 'space.update', id: existing.id, name: name.trim(), icon, accent });
    } else {
      const id = crypto.randomUUID();
      void dispatch({ type: 'space.create', id, name: name.trim(), icon, accent });
      void navigate(spacePath(id));
    }
    onClose();
  };

  const remove = (space: Space): void => {
    const other = state.spaces.find((s) => s.id !== space.id);
    void dispatch({ type: 'space.delete', id: space.id });
    if (other) void navigate(spacePath(other.id));
    onClose();
  };

  return (
    <ModalDialog
      label={existing ? `Edit Space ${existing.name}` : 'New Space'}
      onClose={onClose}
      className="w-[26rem]"
      testId="space-dialog"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="p-4"
      >
        <h2 className="m-0 mb-3 text-[14px] font-semibold">
          {existing ? 'Edit Space' : 'New Space'}
        </h2>
        <p className="mt-0 mb-3 text-muted">
          A Space is a project. It keeps its own pinned and recent tabs.
        </p>

        <label htmlFor="space-name" className="mb-1 block text-muted">
          Name
        </label>
        <input
          id="space-name"
          className={inputClass}
          value={name}
          maxLength={40}
          autoFocus
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
        />

        <fieldset className="m-0 mt-3 border-0 p-0">
          <legend className="mb-1 p-0 text-muted">Icon</legend>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Icon">
            {SPACE_ICONS.map((name) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={icon === name}
                aria-label={name}
                onClick={() => setIcon(name)}
                className={`grid size-8 place-items-center rounded border ${
                  icon === name ? 'border-cobalt bg-cobalt-dim' : 'border-line hover:bg-line'
                }`}
              >
                <Icon name={name} />
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="m-0 mt-3 border-0 p-0">
          <legend className="mb-1 p-0 text-muted">Accent</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Accent">
            {SPACE_ACCENTS.map((name) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={accent === name}
                aria-label={name}
                onClick={() => setAccent(name)}
                className={`grid size-7 place-items-center rounded-full border ${
                  accent === name ? 'border-titanium' : 'border-line'
                }`}
              >
                <span
                  className="size-4 rounded-full"
                  style={{ background: SPACE_ACCENT_HEX[name] }}
                />
              </button>
            ))}
          </div>
        </fieldset>

        {confirmDelete && existing && (
          <div role="alert" className="mt-4 rounded border border-danger/60 p-3">
            <p className="m-0 mb-2">
              Delete <strong>{existing.name}</strong>
              {tabCount > 0 ? ` and its ${tabCount} tab${tabCount === 1 ? '' : 's'}` : ''}? This
              cannot be undone.
            </p>
            <div className="flex gap-2">
              <Button
                variant="danger"
                onClick={() => remove(existing)}
                data-testid="confirm-delete-space"
              >
                Delete Space
              </Button>
              <Button onClick={() => setConfirmDelete(false)}>Keep it</Button>
            </div>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-2">
          <div>
            {existing && state.spaces.length > 1 && !confirmDelete && (
              <Button
                variant="danger"
                onClick={() => setConfirmDelete(true)}
                data-testid="delete-space"
              >
                Delete…
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={!valid} data-testid="save-space">
              {existing ? 'Save' : 'Create Space'}
            </Button>
          </div>
        </div>
      </form>
    </ModalDialog>
  );
}
