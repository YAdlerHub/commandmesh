import { useEffect, useLayoutEffect, useRef } from 'react';
import { currentPlatform, matchShortcut, type ShortcutAction } from './keymap.ts';
import { useShell } from './ShellContext.tsx';
import { useActions } from './useActions.ts';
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

/** Whether a key press is going into a terminal (see `inTerminal` in the key table). */
function inTerminal(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-terminal]') !== null;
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

  /**
   * What a key press acts on, kept current as part of every commit. The listener is registered once
   * and reads this when a key arrives, rather than being re-registered after each render: effects
   * run after the browser has painted, so a listener re-registered that way can still hold the
   * previous tab for a moment after the sidebar shows the new one, and a quick second press (or a
   * held key) would step from the wrong place.
   */
  const latest = useRef({ actions, openPalette, toggleSidebar, tab, panes, notify });
  useLayoutEffect(() => {
    latest.current = { actions, openPalette, toggleSidebar, tab, panes, notify };
  });

  useEffect(() => {
    /** Carries out the action; false when the key press was not used and should be left alone. */
    const run = (action: ShortcutAction): boolean => {
      const { actions: a, openPalette, toggleSidebar, tab, panes, notify } = latest.current;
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
        terminal: inTerminal(e.target),
      });
      if (action && run(action)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return null;
}
