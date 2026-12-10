import { execFile } from 'node:child_process';
import { batchInvocation, isBatchFile } from '../batch.js';

export interface ExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/** Runs a short probe command. `ok` is false for any failure, including a timeout. */
export type Probe = (
  file: string,
  args: readonly string[],
  timeoutMs?: number,
) => Promise<ExecResult>;

/**
 * Runs a short probe command without a shell. Never throws; failure is `ok: false`. That includes
 * the synchronous errors `execFile` raises on Windows for batch files (handled via `cmd.exe`) and
 * for arguments that are unsafe to hand to it.
 */
export const createProbe =
  (platform: NodeJS.Platform = process.platform): Probe =>
  (file, args, timeoutMs = 5000) =>
    new Promise((resolve) => {
      const done = (error: unknown, stdout: unknown, stderr: unknown): void =>
        resolve({
          ok: error === null,
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
        });
      try {
        const options = { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 };
        if (isBatchFile(file, platform)) {
          const batch = batchInvocation(file, args);
          execFile(
            batch.file,
            batch.args,
            { ...options, windowsVerbatimArguments: batch.verbatim },
            done,
          );
        } else {
          execFile(file, [...args], options, done);
        }
      } catch (error) {
        resolve({ ok: false, stdout: '', stderr: error instanceof Error ? error.message : '' });
      }
    });

export const probe: Probe = createProbe();
