/**
 * The part of a pseudo-terminal library the daemon uses. `@lydell/node-pty` satisfies it; tests
 * substitute their own. The library is a native module, so it is loaded on demand and a machine
 * where it does not load simply does not offer terminals (the capability is not advertised).
 */
export interface PtyProcess {
  readonly pid: number;
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (event: { exitCode: number; signal?: number | undefined }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

export interface PtySpawnOptions {
  name: string;
  cols: number;
  rows: number;
  cwd: string;
  env: Record<string, string>;
}

export interface PtyModule {
  spawn(file: string, args: string[], options: PtySpawnOptions): PtyProcess;
}

/** The pseudo-terminal library, or `null` when it is not installed or has no build for this machine. */
export async function loadPty(): Promise<PtyModule | null> {
  try {
    const mod = (await import('@lydell/node-pty')) as unknown as {
      spawn?: PtyModule['spawn'];
      default?: { spawn?: PtyModule['spawn'] };
    };
    const spawn = mod.spawn ?? mod.default?.spawn;
    return spawn ? { spawn } : null;
  } catch {
    return null;
  }
}
