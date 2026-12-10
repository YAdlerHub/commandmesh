#!/usr/bin/env node
import { runCli } from './commands.js';

const stopped = new Promise<void>((resolve) => {
  process.once('SIGINT', resolve);
  process.once('SIGTERM', resolve);
  // Started by a supervising process (the desktop app) over an IPC channel: if it goes away, stop
  // cleanly (which cancels running jobs) instead of lingering as an orphan.
  if (process.send) process.once('disconnect', resolve);
});

runCli(process.argv.slice(2), {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  env: process.env,
  untilStopped: () => stopped,
}).then(
  (code) => process.exit(code),
  (err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
