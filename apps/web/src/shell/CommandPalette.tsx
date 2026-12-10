import { useEffect, useMemo, useRef, useState } from 'react';
import { PaletteBox } from '../components/PaletteBox.tsx';
import { errorMessage } from '../lib/api.ts';
import { useMesh } from '../lib/mesh/useMesh.ts';
import { buildQuickItems, type QuickItem } from '../lib/quick.ts';
import { runOnNode } from '../lib/runOnNode.ts';
import { displayKeys } from './keymap.ts';
import { ModalDialog } from './ModalDialog.tsx';
import { NEW_SPACE, useShell } from './ShellContext.tsx';
import { useActions } from './useActions.ts';
import { useCurrent } from './useCurrent.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';

/** The in-app command bar: find a tab, open a view, switch Space, or run a command on a node. */
export function CommandPalette({
  onClose,
  initialQuery = '',
}: {
  onClose: () => void;
  /** Text the bar opens with, such as "split with ". */
  initialQuery?: string;
}) {
  const { state, dispatch } = useWorkspace();
  const { kinds, kindsReady, toggleSidebar, editSpace, openArchive } = useShell();
  const { space, tab: focused, panes } = useCurrent();
  const actions = useActions();
  const { state: mesh } = useMesh();
  const inputRef = useRef<HTMLInputElement>(null);
  const spaceId = space?.id ?? state.spaces[0]?.id ?? '';

  const [query, setQuery] = useState(initialQuery);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A bar that opens with text in it starts with the caret after it, ready to type the rest.
  useEffect(() => {
    const input = inputRef.current;
    if (input) input.setSelectionRange(input.value.length, input.value.length);
  }, []);

  const paneIds = useMemo(() => panes.map((p) => p.id), [panes]);
  const focusedId = focused?.id;
  const { items, notice } = useMemo(
    () =>
      buildQuickItems(query, {
        kinds,
        kindsReady,
        devices: mesh.devices,
        workspace: { state, spaceId, focusedId, paneIds },
      }),
    [query, kinds, kindsReady, mesh.devices, state, spaceId, focusedId, paneIds],
  );

  const choose = async (item: QuickItem): Promise<void> => {
    if (busy) return;
    switch (item.kind) {
      case 'tab':
        onClose();
        actions.goToTab(item.tab, spaceId);
        return;
      case 'open':
        onClose();
        actions.openKind(item.tabKind);
        return;
      case 'restore':
        onClose();
        await actions.restore(item.tab);
        return;
      case 'split':
        onClose();
        actions.addToSplit(item.tab);
        return;
      case 'space':
        onClose();
        actions.goToSpace(item.spaceId);
        return;
      case 'action':
        onClose();
        if (item.action === 'new-space') editSpace(NEW_SPACE);
        else if (item.action === 'toggle-sidebar') toggleSidebar();
        else if (item.action === 'open-archive') openArchive();
        else if (item.action === 'close-split') actions.closeSplit();
        else void dispatch({ type: 'archive.clear', spaceId });
        return;
      case 'run':
        setBusy(true);
        setError(null);
        try {
          await runOnNode(item);
          onClose();
          actions.openKind('mesh', { params: { node: item.device.id } });
        } catch (e) {
          setError(errorMessage(e));
        } finally {
          setBusy(false);
        }
    }
  };

  return (
    <ModalDialog
      label="Command bar"
      onClose={onClose}
      className="mt-[14vh] w-[40rem] max-w-[92vw]"
      testId="command-palette"
    >
      <div className="flex max-h-[70vh] min-h-48 flex-col">
        <PaletteBox
          testIdPrefix="palette"
          label="Command bar"
          placeholder="Search tabs, open a view, or type > to run a command on a node"
          query={query}
          onQuery={(q) => {
            setQuery(q);
            setError(null);
          }}
          items={items}
          notice={notice}
          onChoose={(item) => void choose(item)}
          onEscape={onClose}
          inputRef={inputRef}
          footer={
            error ? (
              <span role="alert" className="text-danger" data-testid="palette-error">
                {error}
              </span>
            ) : (
              <span className="text-muted">
                ↑↓ choose · Enter confirm · Esc close · {displayKeys('Mod+K')} opens this ·{' '}
                <code className="font-mono">&gt;</code> runs a command
              </span>
            )
          }
        />
      </div>
    </ModalDialog>
  );
}
