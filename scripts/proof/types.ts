import type { Locator, Page } from '@playwright/test';
import type { DaemonHandle } from './lib/daemon.ts';

export interface ProofContext {
  readonly page: Page;
  readonly baseURL: string;
  readonly daemon: DaemonHandle;
  /** Owner token of this run's throwaway daemon (random per run, never reused). */
  readonly ownerToken: string;
  /** Registers teardown (stopping agents, deleting temp dirs). Runs in reverse order, even on failure. */
  onCleanup(fn: () => Promise<void> | void): void;
  /** Scrolls with the mouse wheel until the target is comfortably in view. */
  scrollTo(target: Locator): Promise<void>;
  /** Shows a short on-screen caption describing the current step (cosmetic annotation). */
  caption(text: string): Promise<void>;
  click(target: Locator): Promise<void>;
  type(target: Locator, text: string, delayMs?: number): Promise<void>;
  key(name: string): Promise<void>;
  pause(ms: number): Promise<void>;
  /** Saves a 2x PNG screenshot and returns its file name. */
  shot(name: string): Promise<string>;
  /**
   * Starts a chapter. Each chapter becomes its own short GIF clip, so one workflow can be watched
   * at a time; the full MP4 always contains everything.
   */
  chapter(slug: string, title: string): void;
  /** Marks where the interesting part begins so blank lead-in frames are trimmed from the video. */
  start(): void;
}

export interface Scenario {
  readonly slug: string;
  readonly title: string;
  /** Console/network failures that are EXPECTED in this scenario (e.g. a deliberately stopped daemon). */
  readonly allowedErrors?: readonly RegExp[];
  run(ctx: ProofContext): Promise<void>;
}
