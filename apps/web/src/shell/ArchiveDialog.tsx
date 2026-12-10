import { groupTabs } from '@aetheros/shared';
import { Button } from '../components/ui.tsx';
import { formatRelative } from '../lib/format.ts';
import { Icon } from './icons.tsx';
import { ModalDialog } from './ModalDialog.tsx';
import { useActions } from './useActions.ts';
import { useCurrent } from './useCurrent.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';

/** Closed and expired tabs of this Space. Restoring puts one back on top of Today. */
export function ArchiveDialog({ onClose }: { onClose: () => void }) {
  const { state } = useWorkspace();
  const { space } = useCurrent();
  const actions = useActions();
  const archived = space ? groupTabs(state, space.id).archived : [];
  const hours = state.settings.archiveAfterHours;

  return (
    <ModalDialog label="Archive" onClose={onClose} className="w-[30rem]" testId="archive-dialog">
      <div className="p-4">
        <h2 className="m-0 mb-1 text-[14px] font-semibold">
          Archive{space ? ` · ${space.name}` : ''}
        </h2>
        <p className="mt-0 mb-3 text-muted">
          {hours === null
            ? 'Tabs are never archived automatically.'
            : `Tabs you have not used for ${hours >= 24 ? `${hours / 24} day${hours === 24 ? '' : 's'}` : `${hours} hours`} are archived. Closing a tab archives it too.`}
        </p>
        {archived.length === 0 ? (
          <p className="m-0 rounded border border-line p-3 text-muted" data-testid="archive-empty">
            Nothing archived in this Space.
          </p>
        ) : (
          <ul className="m-0 flex max-h-80 list-none flex-col gap-1 overflow-y-auto p-0">
            {archived.map((tab) => (
              <li
                key={tab.id}
                data-testid="archive-row"
                className="flex items-center gap-2 rounded border border-line px-2 py-1.5"
              >
                <Icon name={tab.kind} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate">{tab.title}</span>
                <span className="shrink-0 text-[12px] text-muted">
                  {formatRelative(tab.archivedAt)}
                </span>
                <Button
                  onClick={() => {
                    void actions.restore(tab);
                    onClose();
                  }}
                >
                  Restore
                </Button>
                <Button
                  variant="danger"
                  aria-label={`Delete ${tab.title} permanently`}
                  onClick={() => void actions.remove(tab)}
                >
                  Delete
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      </div>
    </ModalDialog>
  );
}
