import { execFile } from 'node:child_process';

export interface ExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/** Runs a short probe command without a shell. Never throws; failure is `ok: false`. */
export type Probe = (
  file: string,
  args: readonly string[],
  timeoutMs?: number,
) => Promise<ExecResult>;

export const probe: Probe = (file, args, timeoutMs = 5000) =>
  new Promise((resolve) => {
    execFile(
      file,
      [...args],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 },
      (error, stdout, stderr) => {
        resolve({ ok: error === null, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
