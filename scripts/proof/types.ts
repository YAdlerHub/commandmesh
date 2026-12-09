import type { Locator, Page } from '@playwright/test';
import type { DaemonHandle } from './lib/daemon.ts';

export interface ProofContext {
  readonly page: Page;
  readonly baseURL: string;
  readonly daemon: DaemonHandle;
  /** Shows a short on-screen caption describing the current step (cosmetic annotation). */
  caption(this: void, text: string): Promise<void>;
  click(this: void, target: Locator): Promise<void>;
  type(this: void, target: Locator, text: string): Promise<void>;
  key(this: void, name: string): Promise<void>;
  pause(this: void, ms: number): Promise<void>;
  /** Saves a 2x PNG screenshot and returns its file name. */
  shot(this: void, name: string): Promise<string>;
  /** Marks where the interesting part begins so blank lead-in frames are trimmed from the video. */
  start(this: void): void;
}

export interface Scenario {
  readonly slug: string;
  readonly title: string;
  /** Console/network failures that are EXPECTED in this scenario (e.g. a deliberately stopped daemon). */
  readonly allowedErrors?: readonly RegExp[];
  /** Override port/network behavior while retaining a fresh disposable data directory. */
  readonly daemonEnv?: Record<string, string>;
  run(ctx: ProofContext): Promise<void>;
}
