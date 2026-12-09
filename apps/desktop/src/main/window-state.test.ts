import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bestDisplayFor,
  fitInside,
  loadWindowState,
  parseWindowState,
  rescueBounds,
  resolveWindowState,
  saveWindowState,
  type DisplayArea,
} from './window-state.js';

const defaults = { width: 1360, height: 860, minWidth: 960, minHeight: 600 };
// Primary 1920x1080 (taskbar 40px) and a 2560x1440 monitor to its left at negative x.
const primary: DisplayArea = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const left: DisplayArea = { id: 2, workArea: { x: -2560, y: -200, width: 2560, height: 1400 } };
const both = [primary, left];

describe('resolveWindowState', () => {
  it('centres default size on the primary display when nothing is saved', () => {
    expect(resolveWindowState(undefined, both, primary, defaults)).toEqual({
      bounds: { x: 280, y: 90, width: 1360, height: 860 },
      maximized: false,
    });
  });

  it('restores a window on a secondary monitor with negative coordinates', () => {
    const saved = { bounds: { x: -2000, y: 0, width: 1400, height: 900 }, maximized: true };
    expect(resolveWindowState(saved, both, primary, defaults)).toEqual(saved);
  });

  it('recentres on the primary display when the saved monitor is gone', () => {
    const saved = { bounds: { x: -2000, y: 0, width: 1400, height: 900 }, maximized: false };
    expect(resolveWindowState(saved, [primary], primary, defaults)).toEqual({
      bounds: { x: 260, y: 70, width: 1400, height: 900 },
      maximized: false,
    });
  });

  it('pulls a mostly off-screen window fully inside its display', () => {
    const saved = { bounds: { x: 1500, y: 700, width: 1200, height: 800 }, maximized: false };
    const result = resolveWindowState(saved, both, primary, defaults);
    expect(result.bounds).toEqual({ x: 720, y: 240, width: 1200, height: 800 });
  });

  it('treats a sliver of overlap as off-screen', () => {
    const saved = { bounds: { x: 1900, y: 100, width: 1200, height: 800 }, maximized: false };
    const result = resolveWindowState(saved, [primary], primary, defaults);
    expect(result.bounds.x).toBe(360);
  });

  it('shrinks a window larger than the display (resolution decreased)', () => {
    const small: DisplayArea = { id: 3, workArea: { x: 0, y: 0, width: 1280, height: 680 } };
    const saved = { bounds: { x: 0, y: 0, width: 2400, height: 1300 }, maximized: false };
    expect(resolveWindowState(saved, [small], small, defaults).bounds).toEqual({
      x: 0,
      y: 0,
      width: 1280,
      height: 680,
    });
  });

  it('ignores corrupt state', () => {
    for (const bad of [
      null,
      'x',
      { bounds: { x: 'a' } },
      { bounds: { x: 0, y: 0, width: -5, height: 10 } },
    ]) {
      expect(resolveWindowState(bad, both, primary, defaults).bounds.width).toBe(1360);
    }
  });
});

describe('geometry helpers', () => {
  it('picks the display with the largest overlap', () => {
    expect(bestDisplayFor({ x: -100, y: 0, width: 400, height: 400 }, both)?.id).toBe(1);
    expect(bestDisplayFor({ x: -300, y: 0, width: 400, height: 400 }, both)?.id).toBe(2);
    expect(bestDisplayFor({ x: 9000, y: 9000, width: 10, height: 10 }, both)).toBeUndefined();
  });

  it('fitInside respects minimum size when there is room', () => {
    expect(
      fitInside({ x: 10, y: 10, width: 100, height: 100 }, primary.workArea, 960, 600),
    ).toEqual({
      x: 10,
      y: 10,
      width: 960,
      height: 600,
    });
  });

  it('rescueBounds leaves visible windows alone and recovers lost ones', () => {
    expect(
      rescueBounds({ x: 100, y: 100, width: 800, height: 600 }, both, primary),
    ).toBeUndefined();
    expect(rescueBounds({ x: -2000, y: 0, width: 800, height: 600 }, [primary], primary)).toEqual({
      x: 560,
      y: 220,
      width: 800,
      height: 600,
    });
  });

  it('parseWindowState rounds fractional DIPs', () => {
    expect(parseWindowState({ bounds: { x: 1.4, y: 2.6, width: 800.5, height: 600 } })).toEqual({
      bounds: { x: 1, y: 3, width: 801, height: 600 },
      maximized: false,
    });
  });
});

describe('persistence', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips through disk atomically', () => {
    dir = mkdtempSync(join(tmpdir(), 'aether-ws-'));
    const file = join(dir, 'nested', 'window-state.json');
    const state = { bounds: { x: -2000, y: 10, width: 1000, height: 700 }, maximized: true };
    saveWindowState(file, state);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(state);
    expect(loadWindowState(file)).toEqual(state);
    expect(loadWindowState(join(dir, 'missing.json'))).toBeUndefined();
  });
});
