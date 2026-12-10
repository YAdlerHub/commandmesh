import { describe, expect, it } from 'vitest';
import { QUICK_BAR_SIZE, quickBarBounds } from './quickBarPlacement.js';

describe('quickBarBounds', () => {
  it('sits top-centre of the display the pointer is on', () => {
    const b = quickBarBounds({ x: 1920, y: 0, width: 2560, height: 1400 });
    expect(b.width).toBe(QUICK_BAR_SIZE.width);
    expect(b.x).toBe(1920 + (2560 - QUICK_BAR_SIZE.width) / 2);
    expect(b.y).toBeGreaterThan(0);
    expect(b.y).toBeLessThan(400);
  });

  it('works on a display with negative coordinates', () => {
    const b = quickBarBounds({ x: -1280, y: 100, width: 1280, height: 720 });
    expect(b.x).toBeGreaterThanOrEqual(-1280);
    expect(b.x + b.width).toBeLessThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(100);
  });

  it('shrinks to fit a tiny display instead of hanging off it', () => {
    const work = { x: 0, y: 0, width: 500, height: 300 };
    const b = quickBarBounds(work);
    expect(b).toEqual({ x: 0, y: 0, width: 500, height: 300 });
  });
});
