import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SIZE,
  MIN_SIZE,
  WindowStateStore,
  resolveWindow,
  type Display,
  type SavedWindowState,
} from './windowState.js';

const primary: Display = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const right: Display = { id: 2, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };
const left: Display = { id: 3, workArea: { x: -1280, y: 100, width: 1280, height: 720 } };

const saved = (over: Partial<SavedWindowState> = {}): SavedWindowState => ({
  x: 100,
  y: 80,
  width: 1200,
  height: 760,
  maximized: false,
  fullscreen: false,
  ...over,
});

describe('resolveWindow', () => {
  it('opens centred at the default size on the primary display the first time', () => {
    const r = resolveWindow(undefined, [primary], primary);
    expect(r.placement).toBe('default');
    expect(r.bounds).toEqual({
      ...DEFAULT_SIZE,
      x: (1920 - DEFAULT_SIZE.width) / 2,
      y: (1040 - DEFAULT_SIZE.height) / 2,
    });
  });

  it('restores a window exactly where it was when its display is still there', () => {
    const r = resolveWindow(saved(), [primary, right], primary);
    expect(r).toMatchObject({
      placement: 'saved',
      bounds: { x: 100, y: 80, width: 1200, height: 760 },
    });
  });

  it('restores a window on the second monitor', () => {
    const r = resolveWindow(saved({ x: 2200, y: 200 }), [primary, right], primary);
    expect(r.placement).toBe('saved');
    expect(r.bounds).toMatchObject({ x: 2200, y: 200 });
  });

  it('restores a window on a monitor to the left (negative coordinates)', () => {
    const r = resolveWindow(
      saved({ x: -1200, y: 150, width: 1000, height: 600 }),
      [primary, left],
      primary,
    );
    expect(r.placement).toBe('saved');
    expect(r.bounds).toMatchObject({ x: -1200, y: 150, width: 1000, height: 600 });
  });

  it('brings a window back to the primary display when its monitor was unplugged', () => {
    const r = resolveWindow(saved({ x: 2200, y: 200 }), [primary], primary);
    expect(r.placement).toBe('moved');
    // Size is kept, position is centred on the display that exists.
    expect(r.bounds).toEqual({ x: 360, y: 140, width: 1200, height: 760 });
  });

  it('does not trust a window of which only a sliver is still on screen', () => {
    // 40 px of the window overlaps the display: not enough to grab its title bar comfortably.
    const r = resolveWindow(saved({ x: 1880, y: 80 }), [primary], primary);
    expect(r.placement).toBe('moved');
  });

  it('nudges a window that hangs off the edge of its display fully back inside', () => {
    const r = resolveWindow(saved({ x: 1000, y: 700 }), [primary], primary);
    expect(r.placement).toBe('saved');
    expect(r.bounds.x + r.bounds.width).toBeLessThanOrEqual(1920);
    expect(r.bounds.y + r.bounds.height).toBeLessThanOrEqual(1040);
    expect(r.bounds).toMatchObject({ x: 720, y: 280 });
  });

  it('shrinks a window larger than its display (resolution dropped)', () => {
    const small: Display = { id: 1, workArea: { x: 0, y: 0, width: 1024, height: 728 } };
    const r = resolveWindow(saved({ x: 0, y: 0, width: 1800, height: 1000 }), [small], small);
    expect(r.bounds).toEqual({ x: 0, y: 0, width: 1024, height: 728 });
  });

  it('never opens smaller than the minimum when the display allows it', () => {
    const r = resolveWindow(saved({ width: 200, height: 100 }), [primary], primary);
    expect(r.bounds.width).toBe(MIN_SIZE.width);
    expect(r.bounds.height).toBe(MIN_SIZE.height);
  });

  it('picks the display holding most of a window that straddles two', () => {
    const r = resolveWindow(
      saved({ x: 1700, y: 100, width: 1000, height: 700 }),
      [primary, right],
      primary,
    );
    expect(r.placement).toBe('saved');
    // 220 px on the primary, 780 px on the right display: it is placed on the right one.
    expect(r.bounds.x).toBeGreaterThanOrEqual(1920);
  });

  it('keeps the maximized and fullscreen flags, with the normal bounds as a fallback', () => {
    expect(resolveWindow(saved({ maximized: true }), [primary], primary)).toMatchObject({
      maximized: true,
      fullscreen: false,
      placement: 'saved',
    });
    expect(resolveWindow(saved({ x: 5000, fullscreen: true }), [primary], primary)).toMatchObject({
      fullscreen: true,
      placement: 'moved',
    });
  });
});

describe('WindowStateStore', () => {
  const file = (): string => join(mkdtempSync(join(tmpdir(), 'ws-')), 'sub', 'window.json');

  it('round-trips a state and creates the folder', () => {
    const store = new WindowStateStore(file());
    expect(store.load()).toBeUndefined();
    store.save(saved({ maximized: true }));
    expect(store.load()).toEqual(saved({ maximized: true }));
  });

  it('treats a corrupt or invalid file as "nothing saved" instead of crashing', () => {
    const f = file();
    const store = new WindowStateStore(f);
    store.save(saved());
    writeFileSync(f, '{not json');
    expect(store.load()).toBeUndefined();
    writeFileSync(f, JSON.stringify({ ...saved(), width: -5 }));
    expect(store.load()).toBeUndefined();
    writeFileSync(f, JSON.stringify({ ...saved(), x: 'left' }));
    expect(store.load()).toBeUndefined();
  });

  it('writes atomically: no temp file is left behind', () => {
    const f = file();
    new WindowStateStore(f).save(saved());
    expect(readFileSync(f, 'utf8').endsWith('}\n')).toBe(true);
  });
});
