import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

export interface SpawnSpec {
  file: string;
  args: readonly string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

export type SupervisorState = 'stopped' | 'running' | 'backoff' | 'failed';

export interface SupervisorStatus {
  state: SupervisorState;
  pid: number | null;
  restarts: number;
  /** How the last process ended, for the UI: an exit code, a signal, or a spawn error. */
  lastExit: string | null;
}

export interface SupervisorOptions {
  name: string;
  /** Evaluated on every (re)start, so it can pick up changed settings. */
  spec: () => SpawnSpec;
  backoff?: { baseMs: number; maxMs: number };
  /** Exit codes that mean "do not retry" (the process explained itself and restarting cannot help). */
  fatalExitCodes?: readonly number[];
  /** A process that stayed up this long resets the backoff. */
  stableAfterMs?: number;
  /** Give up after this many restarts in a row without a stable run. */
  maxRapidRestarts?: number;
  graceMs?: number;
  onLine?(line: string, stream: 'stdout' | 'stderr'): void;
  onChange?(status: SupervisorStatus): void;
}

/**
 * Runs one child process and keeps it running: restarts it with exponential backoff when it dies
 * on its own, never restarts it after a deliberate stop(), and never retries a fatal exit code.
 * The child gets an IPC channel so it can notice if this process disappears and exit with it.
 */
export class Supervisor {
  private child: ChildProcess | undefined;
  private state: SupervisorState = 'stopped';
  private restarts = 0;
  private rapid = 0;
  private lastExit: string | null = null;
  private startedAt = 0;
  private timer: NodeJS.Timeout | undefined;
  private wanted = false;
  private exited: Promise<void> = Promise.resolve();

  constructor(private readonly options: SupervisorOptions) {}

  status(): SupervisorStatus {
    return {
      state: this.state,
      pid: this.child?.pid ?? null,
      restarts: this.restarts,
      lastExit: this.lastExit,
    };
  }

  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.rapid = 0;
    this.launch();
  }

  async stop(): Promise<void> {
    this.wanted = false;
    clearTimeout(this.timer);
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      await this.kill(child);
      await this.exited;
    }
    this.setState('stopped');
  }

  private launch(): void {
    const spec = this.options.spec();
    let child: ChildProcess;
    try {
      child = spawn(spec.file, [...spec.args], {
        cwd: spec.cwd,
        env: spec.env ?? process.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      });
    } catch (error) {
      this.lastExit = `could not start: ${error instanceof Error ? error.message : String(error)}`;
      this.setState('failed');
      return;
    }
    this.child = child;
    this.startedAt = Date.now();
    this.setState('running');

    this.pipeLines(child, 'stdout');
    this.pipeLines(child, 'stderr');

    this.exited = new Promise<void>((resolve) => {
      let done = false;
      const finish = (code: number | null, signal: NodeJS.Signals | null, error?: Error): void => {
        if (done) return;
        done = true;
        if (this.child === child) this.child = undefined;
        this.lastExit = error
          ? `could not start: ${error.message}`
          : signal
            ? `killed by ${signal}`
            : `exited with code ${code ?? '?'}`;
        resolve();
        if (!this.wanted) return;
        const fatal = code !== null && (this.options.fatalExitCodes ?? []).includes(code);
        if (fatal || error) return this.giveUp();
        this.scheduleRestart();
      };
      child.once('error', (error) => finish(null, null, error));
      child.once('close', (code, signal) => finish(code, signal));
    });
  }

  private scheduleRestart(): void {
    const { baseMs, maxMs } = this.options.backoff ?? { baseMs: 500, maxMs: 15_000 };
    if (Date.now() - this.startedAt >= (this.options.stableAfterMs ?? 30_000)) this.rapid = 0;
    if (this.rapid >= (this.options.maxRapidRestarts ?? 6)) return this.giveUp();
    const delay = Math.min(maxMs, baseMs * 2 ** this.rapid);
    this.rapid += 1;
    this.setState('backoff');
    this.timer = setTimeout(() => {
      if (!this.wanted) return;
      this.restarts += 1;
      this.launch();
    }, delay);
  }

  /** Stops supervising: the process failed for good, so a later start() must launch it afresh. */
  private giveUp(): void {
    this.wanted = false;
    this.setState('failed');
  }

  private pipeLines(child: ChildProcess, stream: 'stdout' | 'stderr'): void {
    const source = child[stream];
    if (!source) return;
    const decoder = new StringDecoder('utf8');
    let pending = '';
    const emit = (line: string): void => {
      if (line.trim()) this.options.onLine?.(line.replace(/\r$/, ''), stream);
    };
    source.on('data', (chunk: Buffer) => {
      pending += decoder.write(chunk);
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      lines.forEach(emit);
    });
    source.once('end', () => {
      pending += decoder.end();
      emit(pending);
      pending = '';
    });
  }

  private async kill(child: ChildProcess): Promise<void> {
    const pid = child.pid;
    if (pid === undefined) return;
    if (process.platform === 'win32') {
      // No signals on Windows: take the whole tree down so dispatched jobs do not outlive the agent.
      await new Promise<void>((resolve) => {
        execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () =>
          resolve(),
        );
      });
      return;
    }
    child.kill('SIGTERM'); // the daemon and the agent shut down cleanly on SIGTERM
    const timer = setTimeout(() => child.kill('SIGKILL'), this.options.graceMs ?? 4000);
    await this.exited;
    clearTimeout(timer);
  }

  private setState(state: SupervisorState): void {
    this.state = state;
    this.options.onChange?.(this.status());
  }
}
