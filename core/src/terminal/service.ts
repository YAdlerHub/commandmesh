import {
  TERMINAL_LIMITS,
  replayFor,
  type CreateTerminal,
  type ShellList,
  type TerminalServerMessage,
  type TerminalSession,
} from '@aetheros/shared';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import type { PtyModule, PtyProcess } from './pty.js';
import { detectShells, type ShellChoice, type ShellDeps } from './shells.js';

export class TerminalError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Someone following a terminal: a page's socket. */
export interface TerminalSubscriber {
  send(message: TerminalServerMessage): void;
  /** The terminal was removed while this subscriber was attached. */
  gone(): void;
}

export interface TerminalServiceOptions {
  pty: PtyModule;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  maxSessions?: number;
  /** How long a terminal that ignored the first hang-up is given before it is killed outright. */
  killGraceMs?: number;
  shellDeps?: Partial<ShellDeps>;
}

interface Entry {
  meta: TerminalSession;
  pty: PtyProcess;
  /** The most recent output, and where it starts and ends in the terminal's whole output. */
  text: string;
  start: number;
  end: number;
  subscribers: Set<TerminalSubscriber>;
  killTimer?: NodeJS.Timeout;
}

/** The daemon's own settings must not leak into what a person runs in a terminal. */
export function terminalEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (key.startsWith('AETHEROS_') || key === 'ELECTRON_RUN_AS_NODE') continue;
    out[key] = value;
  }
  out['TERM'] = 'xterm-256color';
  out['COLORTERM'] = 'truecolor';
  return out;
}

/** Drops a lone trailing half of a surrogate pair left at the start of a trimmed buffer. */
function trimTo(text: string, keep: number): { text: string; cut: number } {
  let cut = text.length - keep;
  const code = text.charCodeAt(cut);
  if (code >= 0xdc00 && code <= 0xdfff) cut += 1;
  return { text: text.slice(cut), cut };
}

/**
 * Terminals that run on the daemon's own machine, in memory. A terminal outlives the page that
 * started it (reload, close the tab, open another window) and ends only when its process does or it
 * is removed. It does not outlive the daemon: the shells are its children.
 */
export class TerminalService {
  private readonly entries = new Map<string, Entry>();
  private readonly now: () => Date;
  private readonly env: NodeJS.ProcessEnv;
  private readonly home: string;
  private readonly maxSessions: number;
  private readonly killGraceMs: number;
  private readonly shellList: { shells: ShellChoice[]; defaultId: string };

  constructor(private readonly options: TerminalServiceOptions) {
    this.now = options.now ?? (() => new Date());
    this.env = options.env ?? process.env;
    this.home = options.home ?? homedir();
    this.maxSessions = options.maxSessions ?? TERMINAL_LIMITS.sessions;
    this.killGraceMs = options.killGraceMs ?? 2000;
    this.shellList = detectShells({
      platform: options.platform ?? process.platform,
      env: this.env,
      exists: existsSync,
      readFile: (path) => {
        try {
          return readFileSync(path, 'utf8');
        } catch {
          return null;
        }
      },
      ...options.shellDeps,
    });
  }

  shells(): ShellList {
    return {
      shells: this.shellList.shells.map(({ id, label }) => ({ id, label })),
      defaultShell: this.shellList.defaultId,
      home: this.home,
    };
  }

  list(): TerminalSession[] {
    return [...this.entries.values()]
      .map((e) => ({ ...e.meta }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id: string): TerminalSession | undefined {
    const entry = this.entries.get(id);
    return entry ? { ...entry.meta } : undefined;
  }

  create(input: CreateTerminal): TerminalSession {
    if (this.entries.size >= this.maxSessions) {
      throw new TerminalError(
        409,
        'too_many_terminals',
        `${this.maxSessions} terminals are open. Remove one before starting another.`,
      );
    }
    const shell = input.shell
      ? this.shellList.shells.find((s) => s.id === input.shell)
      : this.shellList.shells.find((s) => s.id === this.shellList.defaultId);
    if (!shell)
      throw new TerminalError(400, 'unknown_shell', `This machine has no shell "${input.shell}".`);

    const cwd = this.resolveCwd(input.cwd);
    const cols = input.cols ?? TERMINAL_LIMITS.cols.default;
    const rows = input.rows ?? TERMINAL_LIMITS.rows.default;

    let pty: PtyProcess;
    try {
      pty = this.options.pty.spawn(shell.path, shell.args, {
        name: 'xterm-256color',
        cols,
        rows,
        cwd,
        env: terminalEnv(this.env),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message.slice(0, 200) : 'unknown error';
      throw new TerminalError(500, 'spawn_failed', `Could not start ${shell.label}: ${detail}`);
    }

    const meta: TerminalSession = {
      id: randomUUID(),
      title: `${shell.label} · ${basename(cwd) || cwd}`.slice(0, TERMINAL_LIMITS.titleChars),
      shell: shell.id,
      cwd,
      cols,
      rows,
      status: 'running',
      exitCode: null,
      signal: null,
      createdAt: this.now().toISOString(),
      exitedAt: null,
    };
    const entry: Entry = { meta, pty, text: '', start: 0, end: 0, subscribers: new Set() };
    this.entries.set(meta.id, entry);

    pty.onData((data) => this.output(entry, data));
    pty.onExit((event) => this.exited(entry, event.exitCode, event.signal));
    return { ...meta };
  }

  /** Sends what the person typed to the process. Ignored once it has ended. */
  write(id: string, data: string): void {
    const entry = this.entries.get(id);
    if (entry?.meta.status === 'running') entry.pty.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const entry = this.entries.get(id);
    if (entry?.meta.status !== 'running') return;
    if (entry.meta.cols === cols && entry.meta.rows === rows) return;
    entry.pty.resize(cols, rows);
    entry.meta.cols = cols;
    entry.meta.rows = rows;
  }

  /** Ends the process (hang-up first, then killed if it ignores that). Its output stays readable. */
  kill(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (entry.meta.status === 'running') this.terminate(entry);
    return true;
  }

  /** Ends the process if it is running and forgets the terminal, output included. */
  remove(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (entry.meta.status === 'running') this.terminate(entry);
    if (entry.killTimer) clearTimeout(entry.killTimer);
    this.entries.delete(id);
    for (const subscriber of entry.subscribers) subscriber.gone();
    entry.subscribers.clear();
    return true;
  }

  /**
   * Starts following a terminal. `after` is the last offset the page drew (absent for a new page).
   * The subscriber is first sent what it is missing, then everything new, in order.
   */
  subscribe(
    id: string,
    after: number | undefined,
    subscriber: TerminalSubscriber,
  ): (() => void) | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    const replay = replayFor({ text: entry.text, start: entry.start, end: entry.end }, after);
    if (replay) subscriber.send({ type: replay.kind, data: replay.data, end: replay.end });
    if (entry.meta.status === 'exited') {
      subscriber.send({ type: 'exit', exitCode: entry.meta.exitCode, signal: entry.meta.signal });
    }
    entry.subscribers.add(subscriber);
    return () => {
      entry.subscribers.delete(subscriber);
    };
  }

  /** Ends every running terminal. Called when the daemon stops. */
  close(): void {
    for (const entry of this.entries.values()) {
      if (entry.killTimer) clearTimeout(entry.killTimer);
      if (entry.meta.status === 'running') {
        try {
          entry.pty.kill('SIGKILL');
        } catch {
          /* already gone */
        }
      }
      entry.subscribers.clear();
    }
    this.entries.clear();
  }

  private resolveCwd(requested: string | undefined): string {
    if (requested === undefined) return this.home;
    const cwd = requested === '~' ? this.home : requested.replace(/^~[\\/]/, `${this.home}/`);
    if (!isAbsolute(cwd) && !/^[A-Za-z]:[\\/]/.test(cwd)) {
      throw new TerminalError(
        400,
        'invalid_cwd',
        'Use a full folder path, such as /home/me/project.',
      );
    }
    try {
      if (!statSync(cwd).isDirectory()) throw new Error('not a folder');
    } catch {
      throw new TerminalError(400, 'invalid_cwd', `${join(cwd)} is not a folder that exists.`);
    }
    return cwd;
  }

  private output(entry: Entry, data: string): void {
    entry.text += data;
    entry.end += data.length;
    // Trim in larger steps than one chunk, so a busy terminal does not copy its buffer every time.
    if (entry.text.length > TERMINAL_LIMITS.replayChars * 1.25) {
      const { text, cut } = trimTo(entry.text, TERMINAL_LIMITS.replayChars);
      entry.text = text;
      entry.start += cut;
    }
    for (const subscriber of entry.subscribers) {
      subscriber.send({ type: 'output', data, end: entry.end });
    }
  }

  private exited(entry: Entry, exitCode: number, signal: number | undefined): void {
    if (entry.meta.status === 'exited') return;
    if (entry.killTimer) clearTimeout(entry.killTimer);
    // A process ended by a signal has no exit code of its own.
    const bySignal = signal !== undefined && signal !== 0;
    entry.meta.status = 'exited';
    entry.meta.exitCode = bySignal ? null : exitCode;
    entry.meta.signal = bySignal ? signal : null;
    entry.meta.exitedAt = this.now().toISOString();
    for (const subscriber of entry.subscribers) {
      subscriber.send({ type: 'exit', exitCode: entry.meta.exitCode, signal: entry.meta.signal });
    }
  }

  private terminate(entry: Entry): void {
    try {
      entry.pty.kill();
    } catch {
      /* the process just ended */
    }
    if (entry.killTimer) return;
    entry.killTimer = setTimeout(() => {
      if (entry.meta.status === 'running') {
        try {
          entry.pty.kill('SIGKILL');
        } catch {
          /* gone */
        }
      }
    }, this.killGraceMs);
    entry.killTimer.unref();
  }
}
