import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of a display windows may use (excludes the taskbar/dock). */
export interface Display {
  id: number;
  workArea: Rect;
}

const finite = z.number().refine(Number.isFinite);
export const SavedWindowStateSchema = z.object({
  x: finite,
  y: finite,
  width: finite.refine((n) => n > 0),
  height: finite.refine((n) => n > 0),
  maximized: z.boolean(),
  fullscreen: z.boolean(),
});
export type SavedWindowState = z.infer<typeof SavedWindowStateSchema>;

export const DEFAULT_SIZE = { width: 1280, height: 800 } as const;
export const MIN_SIZE = { width: 900, height: 600 } as const;
/** How much of a saved window must still be on a display before we trust its position. */
const MIN_VISIBLE = { width: 160, height: 80 } as const;

export type Placement =
  /** Restored where the person left it (possibly nudged to fit entirely on its display). */
  | 'saved'
  /** Its display is gone or it was left unreachable, so it was brought to the primary display. */
  | 'moved'
  /** First run: nothing saved yet. */
  | 'default';

export interface ResolvedWindow {
  bounds: Rect;
  maximized: boolean;
  fullscreen: boolean;
  placement: Placement;
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { width: Math.max(0, width), height: Math.max(0, height) };
}

const area = (o: { width: number; height: number }): number => o.width * o.height;
const clamp = (n: number, lo: number, hi: number): number =>
  Math.min(Math.max(n, lo), Math.max(lo, hi));

function fitInto(size: { width: number; height: number }, work: Rect): Rect {
  const width = clamp(Math.round(size.width), Math.min(MIN_SIZE.width, work.width), work.width);
  const height = clamp(
    Math.round(size.height),
    Math.min(MIN_SIZE.height, work.height),
    work.height,
  );
  return { width, height, x: 0, y: 0 };
}

function centred(size: { width: number; height: number }, work: Rect): Rect {
  const fitted = fitInto(size, work);
  return {
    ...fitted,
    x: Math.round(work.x + (work.width - fitted.width) / 2),
    y: Math.round(work.y + (work.height - fitted.height) / 2),
  };
}

/**
 * Decides where the main window opens. A window saved on a monitor that has since been unplugged
 * (or left mostly off-screen after a resolution change) must never open where nobody can reach it.
 * `displays` must include the primary display.
 */
export function resolveWindow(
  saved: SavedWindowState | undefined,
  displays: readonly Display[],
  primary: Display,
): ResolvedWindow {
  if (!saved) {
    return {
      bounds: centred(DEFAULT_SIZE, primary.workArea),
      maximized: false,
      fullscreen: false,
      placement: 'default',
    };
  }

  // The display holding the largest part of the saved window.
  let best: Display | undefined;
  let bestArea = 0;
  let bestOverlap = { width: 0, height: 0 };
  for (const display of displays) {
    const o = overlap(saved, display.workArea);
    if (area(o) > bestArea) {
      best = display;
      bestArea = area(o);
      bestOverlap = o;
    }
  }

  const reachable =
    best !== undefined &&
    bestOverlap.width >= Math.min(MIN_VISIBLE.width, saved.width) &&
    bestOverlap.height >= Math.min(MIN_VISIBLE.height, saved.height);

  if (!best || !reachable) {
    return {
      bounds: centred(saved, primary.workArea),
      maximized: saved.maximized,
      fullscreen: saved.fullscreen,
      placement: 'moved',
    };
  }

  const fitted = fitInto(saved, best.workArea);
  const work = best.workArea;
  return {
    bounds: {
      ...fitted,
      x: Math.round(clamp(saved.x, work.x, work.x + work.width - fitted.width)),
      y: Math.round(clamp(saved.y, work.y, work.y + work.height - fitted.height)),
    },
    maximized: saved.maximized,
    fullscreen: saved.fullscreen,
    placement: 'saved',
  };
}

/** Persists the window state as JSON next to the other per-user app data. */
export class WindowStateStore {
  constructor(private readonly file: string) {}

  load(): SavedWindowState | undefined {
    try {
      const parsed = SavedWindowStateSchema.safeParse(JSON.parse(readFileSync(this.file, 'utf8')));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined; // missing or corrupt: start from the defaults
    }
  }

  save(state: SavedWindowState): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
    renameSync(tmp, this.file);
  }
}
