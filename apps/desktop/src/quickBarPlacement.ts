import type { Rect } from './windowState.js';

export const QUICK_BAR_SIZE = { width: 680, height: 340 } as const;

/**
 * Top-centre of the display the pointer is on, like a launcher, never partly off-screen even on
 * a small display.
 */
export function quickBarBounds(
  work: Rect,
  size: { width: number; height: number } = QUICK_BAR_SIZE,
): Rect {
  const width = Math.min(size.width, work.width);
  const height = Math.min(size.height, work.height);
  return {
    width,
    height,
    x: Math.round(work.x + (work.width - width) / 2),
    y: Math.round(work.y + Math.min(work.height * 0.14, work.height - height)),
  };
}
