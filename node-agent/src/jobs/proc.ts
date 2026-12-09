import { execFile, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

export interface ProcResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
}

export interface RunningProc {
  readonly pid: number | undefined;
  /** Terminates the whole process tree: SIGTERM then SIGKILL after a grace period (taskkill /T on Windows). */
  kill(graceMs?: number): Promise<void>;
  readonly done: Promise<ProcResult>;
}

export interface SpawnOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  onStdout(text: string): void;
  onStderr(text: string): void;
}

const SAFE_CMD_ARG = /^[\w@.,:=+/\\ -]*$/;

/**
 * Windows cannot spawn .cmd/.bat directly without a shell, and shell metacharacters in arguments
 * would then be interpreted by cmd.exe. We therefore only allow a conservative argument alphabet
 * for batch targets and refuse everything else.
 */
export function assertSafeForCmd(args: readonly string[]): void {
  for (const arg of args) {
    if (!SAFE_CMD_ARG.test(arg)) {
      throw new Error(
        `Argument ${JSON.stringify(arg)} contains characters that are unsafe for a Windows batch command.`,
      );
    }
  }
}

export function spawnJob(
  file: string,
  args: readonly string[],
  options: SpawnOptions,
): RunningProc {
  const isWin = process.platform === 'win32';
  const batch = isWin && /\.(cmd|bat)$/i.test(file);
  if (batch) assertSafeForCmd(args);

  const child = batch
    ? spawn(
        process.env['ComSpec'] ?? 'cmd.exe',
        ['/d', '/s', '/c', `"${[file, ...args].map((a) => `"${a}"`).join(' ')}"`],
        {
          cwd: options.cwd,
          env: options.env ?? process.env,
          windowsHide: true,
          windowsVerbatimArguments: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
    : spawn(file, [...args], {
        cwd: options.cwd,
        env: options.env ?? process.env,
        windowsHide: true,
        // POSIX: own process group so the whole tree can be signalled.
        detached: !isWin,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

  const out = new StringDecoder('utf8');
  const err = new StringDecoder('utf8');
  child.stdout.on('data', (chunk: Buffer) => options.onStdout(out.write(chunk)));
  child.stderr.on('data', (chunk: Buffer) => options.onStderr(err.write(chunk)));

  const done = new Promise<ProcResult>((resolve) => {
    let settled = false;
    const finish = (result: ProcResult): void => {
      if (settled) return;
      settled = true;
      const restOut = out.end();
      const restErr = err.end();
      if (restOut) options.onStdout(restOut);
      if (restErr) options.onStderr(restErr);
      resolve(result);
    };
    child.once('error', (error) => finish({ code: null, signal: null, error }));
    child.once('close', (code, signal) => finish({ code, signal }));
  });

  const kill = async (graceMs = 3000): Promise<void> => {
    const pid = child.pid;
    if (pid === undefined || child.exitCode !== null) return;
    if (isWin) {
      await new Promise<void>((resolve) => {
        execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () =>
          resolve(),
        );
      });
      return;
    }
    const signalGroup = (signal: NodeJS.Signals): void => {
      try {
        process.kill(-pid, signal);
      } catch {
        /* already gone */
      }
    };
    signalGroup('SIGTERM');
    const timer = setTimeout(() => signalGroup('SIGKILL'), graceMs);
    await done;
    clearTimeout(timer);
    signalGroup('SIGKILL'); // sweep any stragglers that ignored SIGTERM after the leader exited
  };

  return { pid: child.pid, kill, done };
}
