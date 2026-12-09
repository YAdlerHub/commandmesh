import { useEffect } from 'react';
import { currentPlatform, matchShortcut, type ShortcutAction } from './keymap.ts';
import { useShell } from './ShellContext.tsx';
import { useActions, type Actions } from './useActions.ts';
import { useCurrent } from './useCurrent.ts';
import { useWorkspace } from './WorkspaceProvider.tsx';

/** Whether a key press is going into a text box, where letters and arrows mean something else. */
function isEditing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(target.type))
  );
}

/** Whether a modal dialog (the command bar, a form) is open and has the keyboard. */
const modalOpen = (): boolean => document.querySelector('dialog[open]') !== null;

/**
 * Registers the window's keyboard shortcuts. It renders nothing; it lives inside the shell so it can
 * use the same actions as the sidebar and the command bar.
 */
export function Shortcuts() {
  const actions = useActions();
  const { openPalette, toggleSidebar } = useShell();
  const { tab, panes } = useCurrent();
  const { notify } = useWorkspace();

  useEffect(() => {
    /** Carries out the action; false when the key press was not used and should be left alone. */
    const run = (action: ShortcutAction, a: Actions): boolean => {
      switch (action.type) {
        case 'palette':
          openPalette(action.query);
          return true;
        case 'toggle-sidebar':
          toggleSidebar();
          return true;
        case 'step-tab':
          a.stepTabBy(action.delta);
          return true;
        case 'step-space':
          a.stepSpaceBy(action.delta);
          return true;
        case 'nth-tab':
          // A number with no tab behind it does nothing, but the chord is still ours: a browser
          // would otherwise switch its own tabs.
          a.goToNthTab(action.n);
          return true;
        case 'close-pane':
          // Alt+W only means something in a split view; elsewhere leave the key alone.
          if (!tab || panes.length === 0) return false;
          a.closePane(tab);
          return true;
        case 'close-tab':
          if (!tab) return true;
          if (tab.tier === 'today') a.closeTab(tab);
          else notify('Only tabs in Today can be closed. Unpin it first, or leave it where it is.');
          return true;
        case 'restore-tab':
          void a.restoreLatest();
          return true;
      }
    };

    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing || modalOpen()) return;
      const action = matchShortcut(e, {
        platform: currentPlatform(),
        editing: isEditing(e.target),
      });
      if (action && run(action, actions)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, openPalette, toggleSidebar, tab, panes, notify]);

  return null;
}
