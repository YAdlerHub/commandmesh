import type { Locator, Page } from '@playwright/test';
import type { DaemonHandle } from './lib/daemon.ts';

export interface ProofContext {
  readonly page: Page;
  readonly baseURL: string;
  readonly daemon: DaemonHandle;
  /** Shows a short on-screen caption describing the current step (cosmetic annotation). */
  caption(text: string): Promise<void>;
  click(target: Locator): Promise<void>;
  type(target: Locator, text: string): Promise<void>;
  key(name: string): Promise<void>;
  pause(ms: number): Promise<void>;
  /** Saves a 2x PNG screenshot and returns its file name. */
  shot(name: string): Promise<string>;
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
