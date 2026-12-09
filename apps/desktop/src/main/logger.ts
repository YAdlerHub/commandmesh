import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 5 * 1024 * 1024;

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
  readonly file: string;
}

function rotateIfLarge(file: string): void {
  try {
    if (statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`);
  } catch {
    /* missing file is fine */
  }
}

/** Append-only file logger with one rotation generation. Never throws. */
export function createLogger(dir: string, name: string, echo: boolean): Logger {
  const file = join(dir, `${name}.log`);
  try {
    mkdirSync(dir, { recursive: true });
    rotateIfLarge(file);
  } catch {
    /* logging must never break startup */
  }

  function write(level: string, message: string): void {
    const line = `${new Date().toISOString()} [${level}] ${message}\n`;
    try {
      appendFileSync(file, line);
    } catch {
      /* ignore */
    }
    if (echo) {
      if (level === 'ERROR') console.error(line.trimEnd());
      else console.warn(line.trimEnd());
    }
  }

  return {
    file,
    info: (message) => write('INFO', message),
    warn: (message) => write('WARN', message),
    error: (message, error) =>
      write(
        'ERROR',
        error === undefined
          ? message
          : `${message}: ${error instanceof Error ? (error.stack ?? error.message) : JSON.stringify(error)}`,
      ),
  };
}

/** Appends raw child-process output to a log file (core stdout/stderr). */
export function createRawSink(
  dir: string,
  name: string,
): { file: string; write(chunk: string): void } {
  const file = join(dir, `${name}.log`);
  try {
    mkdirSync(dir, { recursive: true });
    rotateIfLarge(file);
  } catch {
    /* ignore */
  }
  return {
    file,
    write(chunk) {
      try {
        appendFileSync(file, chunk);
      } catch {
        /* ignore */
      }
    },
  };
}
