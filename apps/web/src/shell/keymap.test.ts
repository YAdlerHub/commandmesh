import { describe, expect, it } from 'vitest';
import {
  SHORTCUTS,
  displayKeys,
  findShortcut,
  matchShortcut,
  shortcutKeys,
  type Chord,
  type KeyEventLike,
  type Platform,
} from './keymap.ts';

const PLATFORMS: Platform[] = ['mac', 'other'];

/** A key event for `chord` as the given platform would send it. */
function eventFor(chord: Chord, key: string, platform: Platform): KeyEventLike {
  return {
    key,
    code: chord.code ?? '',
    ctrlKey: Boolean(chord.ctrl) || (Boolean(chord.mod) && platform === 'other'),
    metaKey: Boolean(chord.mod) && platform === 'mac',
    shiftKey: Boolean(chord.shift),
    altKey: Boolean(chord.alt),
  };
}

const press = (
  key: string,
  mods: Partial<Omit<KeyEventLike, 'key' | 'code'>> & { code?: string } = {},
): KeyEventLike => ({
  key,
  code: mods.code ?? '',
  ctrlKey: mods.ctrlKey ?? false,
  metaKey: mods.metaKey ?? false,
  shiftKey: mods.shiftKey ?? false,
  altKey: mods.altKey ?? false,
});

describe('the table', () => {
  it('has unique ids and says what every shortcut does', () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of SHORTCUTS) expect(s.does.length).toBeGreaterThan(5);
  });

  it('handles every chord it lists, on both platforms, and no two shortcuts share a chord', () => {
    const seen = new Map<string, string>();
    for (const shortcut of SHORTCUTS) {
      for (const chord of shortcut.chords) {
        for (const key of chord.key ?? ['']) {
          for (const platform of PLATFORMS) {
            if (shortcut.only && shortcut.only !== platform) continue;
            const event = eventFor(chord, key, platform);
            const found = findShortcut(event, { platform });
            // A shortcut with no action is one another part of the shell handles (a focused row);
            // nothing global may claim its chord.
            expect(found?.id, `${shortcut.id} ${platform} ${key}`).toBe(
              shortcut.action === null ? undefined : shortcut.id,
            );
            const id = `${platform}:${JSON.stringify([event.key, event.code, event.ctrlKey, event.metaKey, event.shiftKey, event.altKey])}`;
            expect(seen.get(id) ?? shortcut.id, `chord shared by ${shortcut.id}`).toBe(shortcut.id);
            seen.set(id, shortcut.id);
          }
        }
      }
    }
  });

  it('writes each shortcut the way it appears in Settings', () => {
    const text = Object.fromEntries(SHORTCUTS.map((s) => [s.id, shortcutKeys(s)]));
    expect(text['palette']).toBe('Mod+K');
    expect(text['palette-terminal']).toBe('Alt+K');
    expect(text['palette-desktop']).toBe('Mod+T / Mod+L');
    expect(text['tab-step']).toBe('Alt+↑ / Alt+↓');
    expect(text['space-step']).toBe('Alt+Shift+← / Alt+Shift+→');
    expect(text['split']).toBe('Mod+\\');
    expect(text['close-pane']).toBe('Alt+W');
    expect(text['close-tab']).toBe('Ctrl+W');
    expect(text['restore-tab']).toBe('Mod+Shift+T');
    expect(text['nth-tab']).toBe('Mod+1…9');
    expect(text['tab-cycle']).toBe('Ctrl+Tab / Ctrl+Shift+Tab');
  });
});

describe('matchShortcut', () => {
  const other = { platform: 'other' } as const;
  const mac = { platform: 'mac' } as const;

  it('opens the command bar with Mod+K, which is Cmd on a Mac and Ctrl elsewhere', () => {
    expect(matchShortcut(press('k', { ctrlKey: true }), other)).toEqual({ type: 'palette' });
    expect(matchShortcut(press('K', { ctrlKey: true }), other)).toEqual({ type: 'palette' });
    expect(matchShortcut(press('k', { metaKey: true }), mac)).toEqual({ type: 'palette' });
    // The other platform's key is not the shortcut: Ctrl+K on a Mac is the terminal's "kill line".
    expect(matchShortcut(press('k', { ctrlKey: true }), mac)).toBeNull();
    expect(matchShortcut(press('k', { metaKey: true }), other)).toBeNull();
  });

  it('needs the modifiers to match exactly', () => {
    expect(matchShortcut(press('k', { ctrlKey: true, shiftKey: true }), other)).toBeNull();
    expect(matchShortcut(press('k', { ctrlKey: true, altKey: true }), other)).toBeNull();
    expect(matchShortcut(press('k'), other)).toBeNull();
    // AltGr arrives as Ctrl+Alt and types a character; it is never a shortcut.
    expect(
      matchShortcut(press('w', { ctrlKey: true, altKey: true, code: 'KeyW' }), other),
    ).toBeNull();
  });

  it('steps tabs with Alt+Up/Down and Spaces with Alt+Shift+Left/Right', () => {
    expect(matchShortcut(press('ArrowUp', { altKey: true }), other)).toEqual({
      type: 'step-tab',
      delta: -1,
    });
    expect(matchShortcut(press('ArrowDown', { altKey: true }), other)).toEqual({
      type: 'step-tab',
      delta: 1,
    });
    expect(matchShortcut(press('ArrowLeft', { altKey: true, shiftKey: true }), other)).toEqual({
      type: 'step-space',
      delta: -1,
    });
    expect(matchShortcut(press('ArrowRight', { altKey: true, shiftKey: true }), mac)).toEqual({
      type: 'step-space',
      delta: 1,
    });
    // Alt+Left/Right alone is "back" and "forward" in a browser: not ours.
    expect(matchShortcut(press('ArrowLeft', { altKey: true }), other)).toBeNull();
    expect(matchShortcut(press('ArrowRight', { altKey: true }), other)).toBeNull();
  });

  it('splits with Mod+\\ by the key position, and closes a pane with Alt+W by the key position', () => {
    expect(matchShortcut(press('\\', { ctrlKey: true, code: 'Backslash' }), other)).toEqual({
      type: 'palette',
      query: 'split with ',
    });
    // On a Mac, Option+W types a different character, so the key is read by position.
    expect(matchShortcut(press('∑', { altKey: true, code: 'KeyW' }), mac)).toEqual({
      type: 'close-pane',
    });
    expect(matchShortcut(press('w', { altKey: true, code: 'KeyW' }), other)).toEqual({
      type: 'close-pane',
    });
  });

  it('has the desktop chords: close, restore, the nth tab and Ctrl+Tab', () => {
    expect(matchShortcut(press('w', { ctrlKey: true }), other)).toEqual({ type: 'close-tab' });
    expect(matchShortcut(press('T', { ctrlKey: true, shiftKey: true }), other)).toEqual({
      type: 'restore-tab',
    });
    expect(matchShortcut(press('T', { metaKey: true, shiftKey: true }), mac)).toEqual({
      type: 'restore-tab',
    });
    expect(matchShortcut(press('3', { ctrlKey: true }), other)).toEqual({ type: 'nth-tab', n: 3 });
    expect(matchShortcut(press('9', { metaKey: true }), mac)).toEqual({ type: 'nth-tab', n: 9 });
    expect(matchShortcut(press('0', { ctrlKey: true }), other)).toBeNull();
    expect(matchShortcut(press('Tab', { ctrlKey: true }), other)).toEqual({
      type: 'step-tab',
      delta: 1,
    });
    expect(matchShortcut(press('Tab', { ctrlKey: true, shiftKey: true }), mac)).toEqual({
      type: 'step-tab',
      delta: -1,
    });
  });

  it('leaves Cmd+W to the window menu on a Mac', () => {
    expect(matchShortcut(press('w', { metaKey: true }), mac)).toBeNull();
    expect(matchShortcut(press('w', { ctrlKey: true }), mac)).toBeNull();
  });

  it('leaves keys alone while a text box has them, except the ones that do not mean anything there', () => {
    const typing = { platform: 'other', editing: true } as const;
    expect(matchShortcut(press('ArrowDown', { altKey: true }), typing)).toBeNull();
    expect(matchShortcut(press('ArrowLeft', { altKey: true, shiftKey: true }), typing)).toBeNull();
    expect(matchShortcut(press('3', { ctrlKey: true }), typing)).toBeNull();
    expect(matchShortcut(press('Tab', { ctrlKey: true }), typing)).toBeNull();
    expect(matchShortcut(press('k', { ctrlKey: true }), typing)).toEqual({ type: 'palette' });
    expect(matchShortcut(press('b', { ctrlKey: true }), typing)).toEqual({
      type: 'toggle-sidebar',
    });
  });

  it('gives a focused terminal every key except the shortcuts made for it', () => {
    const term = { platform: 'other', terminal: true } as const;
    // Ctrl+K, Ctrl+B, Ctrl+W, Ctrl+L, Ctrl+T and Ctrl+\\ all mean something to a shell.
    for (const [key, code] of [
      ['k', 'KeyK'],
      ['b', 'KeyB'],
      ['w', 'KeyW'],
      ['l', 'KeyL'],
      ['t', 'KeyT'],
      ['\\', 'Backslash'],
    ] as const) {
      expect(matchShortcut(press(key, { ctrlKey: true, code }), term), `Ctrl+${key}`).toBeNull();
    }
    expect(matchShortcut(press('3', { ctrlKey: true }), term)).toBeNull();
    expect(matchShortcut(press('Tab', { ctrlKey: true }), term)).toBeNull();
    expect(matchShortcut(press('T', { ctrlKey: true, shiftKey: true }), term)).toBeNull();
    // What stays: a way to the command bar, Alt+Up/Down, Alt+Shift+Left/Right and Alt+W.
    expect(matchShortcut(press('k', { altKey: true, code: 'KeyK' }), term)).toEqual({
      type: 'palette',
    });
    expect(matchShortcut(press('ArrowUp', { altKey: true }), term)).toEqual({
      type: 'step-tab',
      delta: -1,
    });
    expect(matchShortcut(press('ArrowRight', { altKey: true, shiftKey: true }), term)).toEqual({
      type: 'step-space',
      delta: 1,
    });
    expect(matchShortcut(press('w', { altKey: true, code: 'KeyW' }), term)).toEqual({
      type: 'close-pane',
    });
    // Alt+K is also the command bar outside terminals.
    expect(matchShortcut(press('k', { altKey: true, code: 'KeyK' }), other)).toEqual({
      type: 'palette',
    });
  });

  it('does not treat the row-only chord as a global one', () => {
    expect(matchShortcut(press('ArrowUp', { ctrlKey: true, shiftKey: true }), other)).toBeNull();
  });
});

/**
 * Chords a browser keeps for itself: it never lets a page see them (or, for the few it does, the
 * result is not reliable). A shortcut that uses one must be marked desktop-only, so the table never
 * promises something a browser cannot deliver.
 */
describe('browser-reserved chords', () => {
  const reserved: [string, KeyEventLike][] = [
    ['Ctrl+T', press('t', { ctrlKey: true })],
    ['Ctrl+L', press('l', { ctrlKey: true })],
    ['Ctrl+W', press('w', { ctrlKey: true })],
    ['Ctrl+N', press('n', { ctrlKey: true })],
    ['Ctrl+Shift+T', press('T', { ctrlKey: true, shiftKey: true })],
    ['Ctrl+Shift+N', press('N', { ctrlKey: true, shiftKey: true })],
    ['Ctrl+Shift+W', press('W', { ctrlKey: true, shiftKey: true })],
    ['Ctrl+Tab', press('Tab', { ctrlKey: true })],
    ['Ctrl+Shift+Tab', press('Tab', { ctrlKey: true, shiftKey: true })],
    ['Ctrl+PageUp', press('PageUp', { ctrlKey: true })],
    ['Ctrl+PageDown', press('PageDown', { ctrlKey: true })],
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): [string, KeyEventLike] => [
      `Ctrl+${n}`,
      press(String(n), { ctrlKey: true }),
    ]),
    ['Alt+Left (back)', press('ArrowLeft', { altKey: true })],
    ['Alt+Right (forward)', press('ArrowRight', { altKey: true })],
  ];

  it('are only used by shortcuts marked desktop-only', () => {
    for (const [name, event] of reserved) {
      const found = findShortcut(event, { platform: 'other' });
      if (found) expect(found.reach, `${name} is used by ${found.id}`).toBe('desktop');
    }
  });

  it('are used by the desktop-only shortcuts that need them, which is what makes the check mean something', () => {
    const used = reserved
      .map(([name, event]) => [name, findShortcut(event, { platform: 'other' })?.id] as const)
      .filter(([, id]) => id !== undefined)
      .map(([name]) => name);
    expect(used).toEqual(
      expect.arrayContaining([
        'Ctrl+T',
        'Ctrl+L',
        'Ctrl+W',
        'Ctrl+Shift+T',
        'Ctrl+Tab',
        'Ctrl+1',
        'Ctrl+9',
      ]),
    );
  });
});

describe('displayKeys', () => {
  it('writes Mod as Ctrl off a Mac', () => {
    expect(displayKeys('Mod+K')).toBe('Ctrl+K');
    expect(displayKeys('Alt+↑')).toBe('Alt+↑');
  });
});
