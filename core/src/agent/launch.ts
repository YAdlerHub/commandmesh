import { spawn, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import { delimiter as posixDelimiter, posix, win32 } from 'node:path';

/** What launching needs from the machine. Injected so every platform's rules can be tested anywhere. */
export interface LaunchDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** Whether a path is a file a person could run. */
  isRunnable: (path: string) => boolean;
}

export function realLaunchDeps(): LaunchDeps {
  return {
    platform: process.platform,
    env: process.env,
    isRunnable: (path) => {
      try {
        const stat = statSync(path);
        return stat.isFile() && (process.platform === 'win32' || (stat.mode & 0o111) !== 0);
      } catch {
        return false;
      }
    },
  };
}

const isAbsolutePath = (command: string): boolean =>
  command.startsWith('/') || /^[A-Za-z]:[\\/]/.test(command) || command.startsWith('\\\\');

/** The full path of a command as the shell would find it, or null. */
export function findExecutable(command: string, deps: LaunchDeps): string | null {
  const win = deps.platform === 'win32';
  const path = win ? win32 : posix;
  const extensions = win
    ? (deps.env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD')
        .split(';')
        .filter(Boolean)
        .map((e) => e.toLowerCase())
    : [''];
  const hasExtension = win && path.extname(command) !== '';
  const variants = (base: string): string[] =>
    win ? [...(hasExtension ? [base] : []), ...extensions.map((e) => base + e)] : [base];

  if (isAbsolutePath(command)) return variants(command).find((p) => deps.isRunnable(p)) ?? null;

  const dirs = (deps.env[win ? 'Path' : 'PATH'] ?? deps.env['PATH'] ?? '')
    .split(win ? ';' : posixDelimiter)
    .filter(Boolean);
  for (const dir of dirs) {
    const found = variants(path.join(dir, command)).find((p) => deps.isRunnable(p));
    if (found) return found;
  }
  return null;
}

export interface Launch {
  file: string;
  args: string[];
  /** Windows only: pass `args` to the program exactly as written (see `launchSpec`). */
  windowsVerbatimArguments: boolean;
}

export class UnsafeArgumentError extends Error {}

/** Characters that mean something to cmd.exe even inside quotes, or that cannot be quoted. */
const CMD_UNSAFE = /["%^&|<>\r\n\0]/;

/**
 * How to start a program. Windows programs installed by npm are `.cmd` shims, which cannot be
 * started directly; they are run through the command interpreter with every part quoted. An
 * argument cmd.exe could read as something else is refused rather than guessed at.
 */
export function launchSpec(
  resolved: string,
  args: readonly string[],
  deps: Pick<LaunchDeps, 'platform' | 'env'>,
): Launch {
  const shim = deps.platform === 'win32' && /\.(cmd|bat)$/i.test(resolved);
  if (!shim) return { file: resolved, args: [...args], windowsVerbatimArguments: false };
  for (const part of [resolved, ...args]) {
    if (CMD_UNSAFE.test(part)) {
      throw new UnsafeArgumentError(
        'A Windows .cmd program cannot be given a path or argument with " % ^ & | < > in it.',
      );
    }
  }
  const quote = (part: string): string => `"${part}"`;
  const line = [resolved, ...args].map(quote).join(' ');
  return {
    file: deps.env['ComSpec'] ?? deps.env['COMSPEC'] ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    windowsVerbatimArguments: true,
  };
}

/** Ends a child and anything it started. Safe to call twice. */
export function killTree(
  child: ChildProcess,
  signal: NodeJS.Signals = 'SIGTERM',
  platform: NodeJS.Platform = process.platform,
): void {
  const pid = child.pid;
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (platform === 'win32') {
      // `/T` takes the whole tree: a .cmd shim leaves its program as a grandchild.
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        .once('error', () => child.kill(signal))
        .unref();
    } else {
      // The child leads its own process group (see `detached` where it is started).
      process.kill(-pid, signal);
    }
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
  }
}
