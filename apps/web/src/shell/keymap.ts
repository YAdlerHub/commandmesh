/** Every shortcut the shell handles, in one place so the Settings page and the docs cannot drift. */
export interface Shortcut {
  /** Display text, using "Mod" for Ctrl on Windows/Linux and Command on macOS. */
  keys: string;
  does: string;
}

export const SHORTCUTS: readonly Shortcut[] = [
  {
    keys: 'Mod+K',
    does: 'Open the command bar: search tabs, open a view, switch Space, run a command',
  },
  {
    keys: 'Mod+T',
    does: 'Same as Mod+K (the desktop app receives it; a browser keeps it for itself)',
  },
  { keys: 'Mod+B', does: 'Show or hide the sidebar' },
  { keys: '>  or  run ', does: 'In the command bar: run the rest on an online node' },
  { keys: 'Esc', does: 'Close the command bar, a menu or a dialog' },
  { keys: 'Ctrl+Shift+Space', does: 'Desktop app only: the quick command bar, from anywhere' },
];

export const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function displayKeys(keys: string): string {
  return keys.replaceAll('Mod', isMac() ? '⌘' : 'Ctrl');
}
