import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Supervisor, type SupervisorOptions, type SupervisorStatus } from './supervisor.js';

const NODE = process.execPath;
const live: Supervisor[] = [];
/** What the child scripts have appended so far; empty until the first run writes anything. */
const runs = (file: string): string => (existsSync(file) ? readFileSync(file, 'utf8') : '');
afterEach(async () => {
  for (const s of live.splice(0)) await s.stop();
});

async function until(cond: () => boolean, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

function make(script: string, extra: Partial<SupervisorOptions> = {}) {
  const lines: string[] = [];
  const states: SupervisorStatus['state'][] = [];
  const sup = new Supervisor({
    name: 't',
    spec: () => ({ file: NODE, args: ['-e', script] }),
    backoff: { baseMs: 20, maxMs: 80 },
    onLine: (l, s) => lines.push(`${s}:${l}`),
    onChange: (st) => states.push(st.state),
    ...extra,
  });
  live.push(sup);
  return { sup, lines, states };
}

describe('Supervisor', () => {
  it('runs a process, captures complete lines from both streams, and stops it', async () => {
    const { sup, lines } = make(
      "process.stdout.write('hello\\nwor'); setTimeout(()=>{process.stdout.write('ld\\n');console.error('oops')},60); setInterval(()=>{},1000)",
    );
    sup.start();
    await until(() => lines.length >= 3, 'three lines');
    expect(lines).toContain('stdout:hello');
    expect(lines).toContain('stdout:world'); // a line split across chunks arrives whole
    expect(lines).toContain('stderr:oops');
    expect(sup.status()).toMatchObject({ state: 'running' });
    expect(sup.status().pid).toBeGreaterThan(0);
    await sup.stop();
    expect(sup.status()).toMatchObject({ state: 'stopped', pid: null });
  });

  it('restarts a process that dies, with backoff, and counts the restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sup-'));
    const log = join(dir, 'runs.txt');
    const { sup } = make(
      `require('fs').appendFileSync(${JSON.stringify(log)}, 'x'); process.exit(1)`,
    );
    sup.start();
    await until(() => runs(log).length >= 3, 'three runs');
    expect(sup.status().restarts).toBeGreaterThanOrEqual(2);
  });

  it('does not restart a process after a deliberate stop()', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sup-'));
    const log = join(dir, 'runs.txt');
    const { sup } = make(
      `require('fs').appendFileSync(${JSON.stringify(log)}, 'x'); setInterval(()=>{},1000)`,
    );
    sup.start();
    await until(() => runs(log).length === 1, 'first run');
    await sup.stop();
    await new Promise((r) => setTimeout(r, 300));
    expect(runs(log)).toBe('x');
    expect(sup.status().state).toBe('stopped');
  });

  it('stops retrying on a fatal exit code and says how it ended', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sup-'));
    const log = join(dir, 'runs.txt');
    const { sup } = make(
      `require('fs').appendFileSync(${JSON.stringify(log)}, 'x'); process.exit(2)`,
      {
        fatalExitCodes: [2],
      },
    );
    sup.start();
    await until(() => sup.status().state === 'failed', 'failed');
    await new Promise((r) => setTimeout(r, 250));
    expect(runs(log)).toBe('x'); // exactly one run
    expect(sup.status().lastExit).toBe('exited with code 2');
  });

  it('can be started again after it failed for good', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sup-'));
    const log = join(dir, 'runs.txt');
    const { sup } = make(
      `require('fs').appendFileSync(${JSON.stringify(log)}, 'x'); process.exit(2)`,
      {
        fatalExitCodes: [2],
      },
    );
    sup.start();
    await until(() => sup.status().state === 'failed', 'failed');
    sup.start(); // an explicit start after a fatal exit must launch it again
    await until(() => runs(log).length === 2, 'second run');
    await until(() => sup.status().state === 'failed', 'failed again');
  });

  it('gives up after too many rapid restarts instead of spinning forever', async () => {
    const { sup } = make('process.exit(1)', { maxRapidRestarts: 3 });
    sup.start();
    await until(() => sup.status().state === 'failed', 'gave up');
    expect(sup.status().restarts).toBe(3);
  });

  it('reports a command that cannot be started', async () => {
    const sup = new Supervisor({
      name: 'missing',
      spec: () => ({ file: join(tmpdir(), 'definitely-not-a-binary-xyz'), args: [] }),
    });
    live.push(sup);
    sup.start();
    await until(() => sup.status().state === 'failed', 'failed');
    expect(sup.status().lastExit).toMatch(/could not start/);
  });

  it('re-reads its command on every restart, so changed settings take effect', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sup-'));
    const log = join(dir, 'runs.txt');
    let n = 0;
    const sup = new Supervisor({
      name: 'dyn',
      spec: () => {
        n += 1;
        return {
          file: NODE,
          args: [
            '-e',
            `require('fs').appendFileSync(${JSON.stringify(log)}, '${n}'); process.exit(1)`,
          ],
        };
      },
      backoff: { baseMs: 10, maxMs: 20 },
    });
    live.push(sup);
    sup.start();
    await until(() => runs(log).length >= 3, 'three runs');
    expect(runs(log).startsWith('123')).toBe(true);
  });

  it('terminates a child that ignores SIGTERM after the grace period', async () => {
    if (process.platform === 'win32') return; // Windows uses taskkill; no signals to ignore
    const { sup, lines } = make(
      "process.on('SIGTERM',()=>{}); console.log('ready'); setInterval(()=>{},1000)",
      { graceMs: 200 },
    );
    sup.start();
    await until(() => lines.includes('stdout:ready'), 'ready');
    const started = Date.now();
    await sup.stop();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(sup.status().state).toBe('stopped');
  });

  it('start() is idempotent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sup-'));
    const log = join(dir, 'runs.txt');
    const { sup } = make(
      `require('fs').appendFileSync(${JSON.stringify(log)}, 'x'); setInterval(()=>{},1000)`,
    );
    sup.start();
    sup.start();
    await until(() => runs(log).length >= 1, 'run');
    await new Promise((r) => setTimeout(r, 150));
    expect(runs(log)).toBe('x');
  });
});
