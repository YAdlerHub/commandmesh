import type { PtyProcess, PtySpawnOptions } from '../pty.js';

/** A pseudo-terminal the test drives by hand. */
export class FakePty implements PtyProcess {
  readonly pid = 4242;
  readonly written: string[] = [];
  readonly kills: (string | undefined)[] = [];
  size = { cols: 0, rows: 0 };
  private data: ((d: string) => void)[] = [];
  private exit: ((e: { exitCode: number; signal?: number }) => void)[] = [];
  constructor(
    readonly file: string,
    readonly args: string[],
    readonly options: PtySpawnOptions,
  ) {
    this.size = { cols: options.cols, rows: options.rows };
  }
  onData(l: (d: string) => void): void {
    this.data.push(l);
  }
  onExit(l: (e: { exitCode: number; signal?: number }) => void): void {
    this.exit.push(l);
  }
  write(d: string): void {
    this.written.push(d);
  }
  resize(cols: number, rows: number): void {
    this.size = { cols, rows };
  }
  kill(signal?: string): void {
    this.kills.push(signal);
  }
  emit(d: string): void {
    for (const l of this.data) l(d);
  }
  end(exitCode: number, signal?: number): void {
    for (const l of this.exit) l(signal === undefined ? { exitCode } : { exitCode, signal });
  }
}
