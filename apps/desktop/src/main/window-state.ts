import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Multi-monitor window-state persistence. Pure geometry lives here (no Electron import) so it is
 * covered by unit tests; the Electron glue in `windows.ts` only feeds it `screen` data.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayArea {
  id: number;
  /** Usable area excluding the taskbar, in DIPs. */
  workArea: Rect;
}

export interface WindowState {
  bounds: Rect;
  maximized: boolean;
}

export interface WindowDefaults {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}

/** A saved window must overlap a display by at least this much to be restored where it was. */
export const MIN_VISIBLE_WIDTH = 160;
export const MIN_VISIBLE_HEIGHT = 120;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function parseRect(value: unknown): Rect | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const r = value as Record<string, unknown>;
  const { x, y, width, height } = r;
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) return undefined;
  if (!isFiniteNumber(width) || !isFiniteNumber(height)) return undefined;
  if (width <= 0 || height <= 0) return undefined;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

export function parseWindowState(value: unknown): WindowState | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const raw = value as Record<string, unknown>;
  const bounds = parseRect(raw['bounds']);
  if (!bounds) return undefined;
  return { bounds, maximized: raw['maximized'] === true };
}

export function intersectionArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function overlapSize(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)),
  };
}

/** The display a rectangle overlaps the most, or undefined when it is entirely off-screen. */
export function bestDisplayFor(
  bounds: Rect,
  displays: readonly DisplayArea[],
): DisplayArea | undefined {
  let best: DisplayArea | undefined;
  let bestArea = 0;
  for (const display of displays) {
    const area = intersectionArea(bounds, display.workArea);
    if (area > bestArea) {
      best = display;
      bestArea = area;
    }
  }
  return best;
}

export function centerIn(area: Rect, width: number, height: number): Rect {
  const w = Math.min(width, area.width);
  const h = Math.min(height, area.height);
  return {
    x: Math.round(area.x + (area.width - w) / 2),
    y: Math.round(area.y + (area.height - h) / 2),
    width: w,
    height: h,
  };
}

/** Shrinks `bounds` to fit `area` (respecting minimums where possible) and moves it fully inside. */
export function fitInside(bounds: Rect, area: Rect, minWidth = 0, minHeight = 0): Rect {
  const width = Math.min(Math.max(bounds.width, Math.min(minWidth, area.width)), area.width);
  const height = Math.min(Math.max(bounds.height, Math.min(minHeight, area.height)), area.height);
  const x = Math.min(Math.max(bounds.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(bounds.y, area.y), area.y + area.height - height);
  return { x, y, width, height };
}

/**
 * Decides where the main window opens. A saved position is honoured when it is still meaningfully
 * visible on a connected display (monitor unplugged, resolution or DPI changed, etc. are handled by
 * falling back to the primary display).
 */
export function resolveWindowState(
  saved: unknown,
  displays: readonly DisplayArea[],
  primary: DisplayArea,
  defaults: WindowDefaults,
): WindowState {
  const parsed = parseWindowState(saved);
  if (parsed) {
    const display = bestDisplayFor(parsed.bounds, displays);
    if (display) {
      const visible = overlapSize(parsed.bounds, display.workArea);
      if (visible.width >= MIN_VISIBLE_WIDTH && visible.height >= MIN_VISIBLE_HEIGHT) {
        return {
          bounds: fitInside(parsed.bounds, display.workArea, defaults.minWidth, defaults.minHeight),
          maximized: parsed.maximized,
        };
      }
    }
    // Off-screen: keep the user's size but recentre on the primary display.
    return {
      bounds: centerIn(primary.workArea, parsed.bounds.width, parsed.bounds.height),
      maximized: parsed.maximized,
    };
  }
  return { bounds: centerIn(primary.workArea, defaults.width, defaults.height), maximized: false };
}

/**
 * Called after display topology changes. Returns new bounds when the window is no longer usefully
 * visible, otherwise undefined (leave it alone).
 */
export function rescueBounds(
  bounds: Rect,
  displays: readonly DisplayArea[],
  primary: DisplayArea,
): Rect | undefined {
  const display = bestDisplayFor(bounds, displays);
  if (display) {
    const visible = overlapSize(bounds, display.workArea);
    if (visible.width >= MIN_VISIBLE_WIDTH && visible.height >= MIN_VISIBLE_HEIGHT)
      return undefined;
  }
  return centerIn(primary.workArea, bounds.width, bounds.height);
}

export function loadWindowState(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}

export function saveWindowState(file: string, state: WindowState): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, file);
}
