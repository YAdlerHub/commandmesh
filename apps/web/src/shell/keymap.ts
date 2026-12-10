/**
 * Every shortcut the shell handles, in one table: the Settings page prints it, `matchShortcut`
 * reads it, and the tests check it, so what is documented and what works cannot drift apart.
 *
 * Each shortcut says where it can work. A browser keeps some chords for itself (Ctrl+T, Ctrl+W,
 * Ctrl+Tab, Ctrl+1…9, Ctrl+Shift+T and friends) and never lets a page see them; those are marked
 * `desktop`, because only the desktop app receives them. Nothing marked `everywhere` uses one.
 */

export type Platform = 'mac' | 'other';

/** What a shortcut asks the shell to do. */
export type ShortcutAction =
  | { type: 'palette'; query?: string }
  | { type: 'toggle-sidebar' }
  | { type: 'step-tab'; delta: -1 | 1 }
  | { type: 'step-space'; delta: -1 | 1 }
  | { type: 'nth-tab'; n: number }
  | { type: 'close-pane' }
  | { type: 'close-tab' }
  | { type: 'restore-tab' };

/** The part of a keyboard event the matcher reads, so tests can pass plain objects. */
export interface KeyEventLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * One key chord. `mod` is Cmd on a Mac and Ctrl elsewhere; `ctrl` is the Ctrl key itself. Modifiers
 * must match exactly: Ctrl+K is not Ctrl+Shift+K. A chord names its key by `key` (what the key
 * types, for mnemonics such as K) or by `code` (which physical key, for chords with Alt, which on
 * a Mac types a different character).
 */
export interface Chord {
  mod?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  /** Matched against `event.key`, ignoring case. */
  key?: readonly string[];
  /** Matched against `event.code`. */
  code?: string;
  /** How the key is written in the table. */
  name: string;
}

export type Reach = 'everywhere' | 'desktop';

export interface Shortcut {
  id: string;
  chords: readonly Chord[];
  /** Written in the table, with "Mod" for Cmd/Ctrl. Defaults to the chords joined with " / ". */
  keys?: string;
  does: string;
  reach: Reach;
  /** Not handled while a text box has focus (the key means something there). */
  unlessEditing?: boolean;
  /**
   * Still handled while a terminal has focus. A terminal hands every other key to the program in
   * it (Ctrl+K, Ctrl+W, Ctrl+L and Ctrl+B all mean something to a shell), so only chords that no
   * common shell program uses may be marked.
   */
  inTerminal?: boolean;
  /** Only on this platform; elsewhere another application or the system owns the chord. */
  only?: Platform;
  /** Null for entries the table lists but another part of the shell handles (a focused row, typing). */
  action: ShortcutAction | ((event: KeyEventLike) => ShortcutAction) | null;
}

const arrow = (name: '↑' | '↓' | '←' | '→'): Pick<Chord, 'key' | 'name'> => ({
  key: [{ '↑': 'ArrowUp', '↓': 'ArrowDown', '←': 'ArrowLeft', '→': 'ArrowRight' }[name]],
  name,
});

export const SHORTCUTS: readonly Shortcut[] = [
  {
    id: 'palette',
    chords: [{ mod: true, key: ['k'], name: 'K' }],
    does: 'Open the command bar: search tabs, open a view, switch Space, run a command',
    reach: 'everywhere',
    action: { type: 'palette' },
  },
  {
    id: 'palette-terminal',
    chords: [{ alt: true, code: 'KeyK', name: 'K' }],
    does: 'Same as Mod+K, and the one that works inside a terminal (which keeps Ctrl+K for the shell)',
    reach: 'everywhere',
    inTerminal: true,
    action: { type: 'palette' },
  },
  {
    id: 'palette-desktop',
    chords: [
      { mod: true, key: ['t'], name: 'T' },
      { mod: true, key: ['l'], name: 'L' },
    ],
    does: 'Same as Mod+K',
    reach: 'desktop',
    action: { type: 'palette' },
  },
  {
    id: 'sidebar',
    chords: [{ mod: true, key: ['b'], name: 'B' }],
    does: 'Show or hide the sidebar',
    reach: 'everywhere',
    action: { type: 'toggle-sidebar' },
  },
  {
    id: 'tab-step',
    chords: [
      { alt: true, ...arrow('↑') },
      { alt: true, ...arrow('↓') },
    ],
    does: 'Go to the previous or next tab (Favorites, folders, Pinned, then Today)',
    reach: 'everywhere',
    unlessEditing: true,
    inTerminal: true,
    action: (e) => ({ type: 'step-tab', delta: e.key === 'ArrowUp' ? -1 : 1 }),
  },
  {
    id: 'space-step',
    chords: [
      { alt: true, shift: true, ...arrow('←') },
      { alt: true, shift: true, ...arrow('→') },
    ],
    does: 'Go to the previous or next Space',
    reach: 'everywhere',
    unlessEditing: true,
    inTerminal: true,
    action: (e) => ({ type: 'step-space', delta: e.key === 'ArrowLeft' ? -1 : 1 }),
  },
  {
    id: 'split',
    chords: [{ mod: true, code: 'Backslash', name: '\\' }],
    does: 'Split view: choose a tab to show beside this one',
    reach: 'everywhere',
    action: { type: 'palette', query: 'split with ' },
  },
  {
    id: 'close-pane',
    chords: [{ alt: true, code: 'KeyW', name: 'W' }],
    does: 'Close the focused pane of a split view (the tab stays open)',
    reach: 'everywhere',
    unlessEditing: true,
    inTerminal: true,
    action: { type: 'close-pane' },
  },
  {
    id: 'reorder',
    chords: [
      { mod: true, shift: true, ...arrow('↑') },
      { mod: true, shift: true, ...arrow('↓') },
    ],
    keys: 'Mod+Shift+↑ / ↓',
    does: 'On a focused tab in the sidebar: move it up or down',
    reach: 'everywhere',
    action: null, // the focused row handles it, see dnd.ts
  },
  {
    id: 'close-tab',
    chords: [{ ctrl: true, key: ['w'], name: 'W' }],
    does: 'Close the tab (Today tabs are archived)',
    reach: 'desktop',
    only: 'other', // on a Mac, Cmd+W belongs to the window menu
    action: { type: 'close-tab' },
  },
  {
    id: 'restore-tab',
    chords: [{ mod: true, shift: true, key: ['t'], name: 'T' }],
    does: 'Bring back the tab you closed last',
    reach: 'desktop',
    action: { type: 'restore-tab' },
  },
  {
    id: 'nth-tab',
    chords: [{ mod: true, key: ['1', '2', '3', '4', '5', '6', '7', '8', '9'], name: '1…9' }],
    does: 'Go to the nth tab; 9 is the last one',
    reach: 'desktop',
    unlessEditing: true,
    action: (e) => ({ type: 'nth-tab', n: Number(e.key) }),
  },
  {
    id: 'tab-cycle',
    chords: [
      { ctrl: true, key: ['tab'], name: 'Tab' },
      { ctrl: true, shift: true, key: ['tab'], name: 'Tab' },
    ],
    keys: 'Ctrl+Tab / Ctrl+Shift+Tab',
    does: 'Go to the next or previous tab',
    reach: 'desktop',
    unlessEditing: true,
    action: (e) => ({ type: 'step-tab', delta: e.shiftKey ? -1 : 1 }),
  },
  {
    id: 'run',
    chords: [],
    keys: '>  or  run ',
    does: 'In the command bar: run the rest on an online node',
    reach: 'everywhere',
    action: null,
  },
  {
    id: 'escape',
    chords: [],
    keys: 'Esc',
    does: 'Close the command bar, a menu or a dialog; cancel a drag',
    reach: 'everywhere',
    action: null,
  },
  {
    id: 'quick-bar',
    chords: [],
    keys: 'Ctrl+Shift+Space',
    does: 'The quick command bar, from anywhere on the computer',
    reach: 'desktop',
    action: null, // registered by the desktop app with the operating system
  },
];

const chordText = (chord: Chord): string =>
  [chord.mod && 'Mod', chord.ctrl && 'Ctrl', chord.alt && 'Alt', chord.shift && 'Shift', chord.name]
    .filter(Boolean)
    .join('+');

/** The text shown for a shortcut in the table. */
export const shortcutKeys = (shortcut: Shortcut): string =>
  shortcut.keys ?? shortcut.chords.map(chordText).join(' / ');

function chordMatches(chord: Chord, e: KeyEventLike, platform: Platform): boolean {
  const mod = platform === 'mac' ? e.metaKey : e.ctrlKey;
  // `mod` is the platform's primary key; the other of Ctrl/Cmd must not be down. `ctrl` is Ctrl
  // itself, and then Cmd must not be.
  if (chord.mod) {
    if (!mod) return false;
    if (platform === 'mac' ? e.ctrlKey : e.metaKey) return false;
  } else if (chord.ctrl) {
    if (!e.ctrlKey || e.metaKey) return false;
  } else if (e.ctrlKey || e.metaKey) {
    return false;
  }
  if (Boolean(chord.shift) !== e.shiftKey || Boolean(chord.alt) !== e.altKey) return false;
  if (chord.code !== undefined) return e.code === chord.code;
  return chord.key?.some((k) => k.toLowerCase() === e.key.toLowerCase()) ?? false;
}

export interface MatchOptions {
  platform: Platform;
  /** True while a text box has focus, where keys that mean something to the box are left alone. */
  editing?: boolean;
  /** True while a terminal has focus: it keeps every key except the shortcuts marked `inTerminal`. */
  terminal?: boolean;
}

/** The shortcut a key press is, or null. */
export function findShortcut(
  event: KeyEventLike,
  { platform, editing = false, terminal = false }: MatchOptions,
): Shortcut | null {
  for (const shortcut of SHORTCUTS) {
    if (shortcut.action === null) continue;
    if (shortcut.only && shortcut.only !== platform) continue;
    if (terminal) {
      // The terminal's input is a text box to the browser, but the keys that matter here are the
      // marked shortcuts, not the usual "leave text boxes alone" rule.
      if (!shortcut.inTerminal) continue;
    } else if (editing && shortcut.unlessEditing) continue;
    if (shortcut.chords.some((chord) => chordMatches(chord, event, platform))) return shortcut;
  }
  return null;
}

/** The shell action a key press means, or null. */
export function matchShortcut(event: KeyEventLike, options: MatchOptions): ShortcutAction | null {
  const shortcut = findShortcut(event, options);
  if (!shortcut || shortcut.action === null) return null;
  return typeof shortcut.action === 'function' ? shortcut.action(event) : shortcut.action;
}

export const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export const currentPlatform = (): Platform => (isMac() ? 'mac' : 'other');

/** Writes "Mod" as Cmd or Ctrl and "Alt" as Option on a Mac. */
export function displayKeys(keys: string): string {
  const mac = isMac();
  return keys.replaceAll('Mod', mac ? '⌘' : 'Ctrl').replaceAll('Alt', mac ? 'Opt' : 'Alt');
}
