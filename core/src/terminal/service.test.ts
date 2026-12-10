import { TERMINAL_LIMITS, type TerminalServerMessage } from '@aetheros/shared';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PtyModule } from './pty.js';
import { FakePty } from './testing/fake-pty.js';
import { TerminalError, TerminalService, terminalEnv } from './service.js';

const made: FakePty[] = [];
const fakeModule: PtyModule = {
  spawn(file, args, options) {
    const p = new FakePty(file, args, options);
    made.push(p);
    return p;
  },
};
const last = (): FakePty => {
  const p = made.at(-1);
  if (!p) throw new Error('nothing spawned');
  return p;
};

const home = mkdtempSync(join(tmpdir(), 'term-home-'));
const services: TerminalService[] = [];
function service(over: Partial<ConstructorParameters<typeof TerminalService>[0]> = {}) {
  const s = new TerminalService({
    pty: fakeModule,
    home,
    platform: 'linux',
    env: { SHELL: '/bin/sh', HOME: home },
    shellDeps: { exists: (p) => p === '/bin/sh', readFile: () => null },
    killGraceMs: 30,
    ...over,
  });
  services.push(s);
  return s;
}
afterEach(() => {
  for (const s of services.splice(0)) s.close();
  made.length = 0;
});

function follow(s: TerminalService, id: string, after?: number) {
  const messages: TerminalServerMessage[] = [];
  let gone = false;
  const stop = s.subscribe(id, after, {
    send: (m) => messages.push(m),
    gone: () => (gone = true),
  });
  return { messages, stop, isGone: () => gone };
}

describe('terminalEnv', () => {
  it("keeps the person's environment, drops the daemon's own settings, and sets the terminal type", () => {
    const env = terminalEnv({
      PATH: '/usr/bin',
      HOME: '/home/me',
      AETHEROS_OWNER_TOKEN: 'secret-owner-token',
      AETHEROS_DATA_DIR: '/x',
      ELECTRON_RUN_AS_NODE: '1',
      TERM: 'dumb',
    });
    expect(env['PATH']).toBe('/usr/bin');
    expect(env['HOME']).toBe('/home/me');
    expect(env['AETHEROS_OWNER_TOKEN']).toBeUndefined();
    expect(env['AETHEROS_DATA_DIR']).toBeUndefined();
    expect(env['ELECTRON_RUN_AS_NODE']).toBeUndefined();
    expect(env['TERM']).toBe('xterm-256color');
    expect(env['COLORTERM']).toBe('truecolor');
  });
});

describe('starting a terminal', () => {
  it('starts the default shell in the home folder at the default size', () => {
    const s = service();
    const t = s.create({});
    expect(t).toMatchObject({
      shell: 'sh',
      cwd: home,
      cols: TERMINAL_LIMITS.cols.default,
      rows: TERMINAL_LIMITS.rows.default,
      status: 'running',
      exitCode: null,
    });
    expect(last().file).toBe('/bin/sh');
    expect(last().options.cwd).toBe(home);
    expect(last().options.env['AETHEROS_OWNER_TOKEN']).toBeUndefined();
  });

  it('does not hand the daemon owner token to the shell', () => {
    const s = service({ env: { SHELL: '/bin/sh', AETHEROS_OWNER_TOKEN: 'tok' } });
    s.create({});
    expect(Object.keys(last().options.env)).not.toContain('AETHEROS_OWNER_TOKEN');
  });

  it('refuses a folder that is relative, missing, or a file, and says why', () => {
    const s = service();
    const file = join(home, 'a-file');
    writeFileSync(file, 'x');
    for (const cwd of ['relative/dir', join(home, 'nope'), file]) {
      expect(() => s.create({ cwd })).toThrow(TerminalError);
    }
    // A relative path is refused as such even when it happens to exist from where the daemon runs.
    expect(() => s.create({ cwd: '.' })).toThrow(/full folder path/);
    try {
      s.create({ cwd: 'relative/dir' });
    } catch (e) {
      expect((e as TerminalError).code).toBe('invalid_cwd');
      expect((e as TerminalError).status).toBe(400);
    }
    expect(made).toHaveLength(0); // nothing was started for any of them
  });

  it('understands ~ as the home folder', () => {
    const s = service();
    expect(s.create({ cwd: '~' }).cwd).toBe(home);
  });

  it('refuses a shell this machine does not have', () => {
    const s = service();
    expect(() => s.create({ shell: 'powershell' })).toThrow(/no shell "powershell"/);
  });

  it('refuses past the limit, and says to remove one', () => {
    const s = service({ maxSessions: 2 });
    s.create({});
    const second = s.create({});
    expect(() => s.create({})).toThrow(/Remove one/);
    s.remove(second.id);
    expect(() => s.create({})).not.toThrow();
  });

  it('turns a failure to start into an explained error, not a crash', () => {
    const s = service({
      pty: {
        spawn() {
          throw new Error('posix_spawnp failed');
        },
      },
    });
    expect(() => s.create({})).toThrow(/Could not start sh: posix_spawnp failed/);
    expect(s.list()).toEqual([]);
  });
});

describe('input, resize and exit', () => {
  it('passes typed input and a new size to the process', () => {
    const s = service();
    const t = s.create({});
    s.write(t.id, 'ls\r');
    s.resize(t.id, 120, 40);
    expect(last().written).toEqual(['ls\r']);
    expect(last().size).toEqual({ cols: 120, rows: 40 });
    expect(s.get(t.id)).toMatchObject({ cols: 120, rows: 40 });
  });

  it('does not resize to the size it already has', () => {
    const s = service();
    const t = s.create({ cols: 90, rows: 20 });
    const pty = last();
    let calls = 0;
    pty.resize = () => void (calls += 1);
    s.resize(t.id, 90, 20);
    expect(calls).toBe(0);
  });

  it('records an exit code, and the process ending is final', () => {
    const s = service();
    const t = s.create({});
    last().end(7);
    expect(s.get(t.id)).toMatchObject({ status: 'exited', exitCode: 7, signal: null });
    expect(s.get(t.id)?.exitedAt).not.toBeNull();
    last().end(9); // a second report changes nothing
    expect(s.get(t.id)?.exitCode).toBe(7);
    s.write(t.id, 'ignored');
    expect(last().written).toEqual([]);
  });

  it('a process ended by a signal has a signal and no exit code', () => {
    const s = service();
    const t = s.create({});
    last().end(0, 15);
    expect(s.get(t.id)).toMatchObject({ status: 'exited', exitCode: null, signal: 15 });
  });
});

describe('following a terminal', () => {
  it('a new page gets what has been written, then everything after it, in order', () => {
    const s = service();
    const t = s.create({});
    last().emit('hello ');
    const page = follow(s, t.id);
    expect(page.messages).toEqual([{ type: 'snapshot', data: 'hello ', end: 6 }]);
    last().emit('world');
    expect(page.messages.at(-1)).toEqual({ type: 'output', data: 'world', end: 11 });
  });

  it('a page that reconnects with its last offset is sent only what it missed', () => {
    const s = service();
    const t = s.create({});
    last().emit('abc');
    last().emit('def');
    const page = follow(s, t.id, 3);
    expect(page.messages).toEqual([{ type: 'output', data: 'def', end: 6 }]);
    expect(follow(s, t.id, 6).messages).toEqual([]);
  });

  it('keeps only the most recent output, and the offsets stay true when it trims', () => {
    const s = service();
    const t = s.create({});
    const chunk = 'x'.repeat(10_000);
    const total = Math.ceil((TERMINAL_LIMITS.replayChars * 1.25) / chunk.length) + 3;
    for (let i = 0; i < total; i += 1) last().emit(chunk);
    const page = follow(s, t.id);
    const first = page.messages[0];
    expect(first?.type).toBe('snapshot');
    if (first?.type !== 'snapshot') return;
    expect(first.end).toBe(total * chunk.length);
    expect(first.data.length).toBeLessThanOrEqual(
      TERMINAL_LIMITS.replayChars * 1.25 + chunk.length,
    );
    expect(first.data.length).toBeGreaterThanOrEqual(TERMINAL_LIMITS.replayChars);
    // A page that last drew right before the trimmed part cannot be resumed: it starts again.
    expect(follow(s, t.id, 5).messages[0]?.type).toBe('snapshot');
  });

  it('does not start the held output with half of a surrogate pair', () => {
    const s = service();
    const t = s.create({});
    // 😀 is two UTF-16 units. Lay the output out so the trim point falls exactly between them:
    // the trim keeps `keep` units, so it cuts at (total - keep), which must be the emoji's index + 1.
    const keep = TERMINAL_LIMITS.replayChars;
    const before = Math.ceil(keep * 0.3);
    last().emit('a'.repeat(before) + '😀' + 'b'.repeat(keep - 1));
    const held = follow(s, t.id).messages[0];
    if (held?.type !== 'snapshot') throw new Error('expected a snapshot');
    expect(held.data.startsWith('b')).toBe(true); // the broken half was dropped, not kept
    expect(held.end).toBe(before + 2 + keep - 1); // and the offsets still count every unit
  });

  it('tells a late page the terminal has ended, after its output', () => {
    const s = service();
    const t = s.create({});
    last().emit('bye\r\n');
    last().end(0);
    const page = follow(s, t.id);
    expect(page.messages).toEqual([
      { type: 'snapshot', data: 'bye\r\n', end: 5 },
      { type: 'exit', exitCode: 0, signal: null },
    ]);
  });

  it('every page following a terminal sees the exit', () => {
    const s = service();
    const t = s.create({});
    const a = follow(s, t.id);
    const b = follow(s, t.id);
    last().end(3);
    expect(a.messages.at(-1)).toEqual({ type: 'exit', exitCode: 3, signal: null });
    expect(b.messages.at(-1)).toEqual({ type: 'exit', exitCode: 3, signal: null });
  });

  it('stops sending to a page that unsubscribed', () => {
    const s = service();
    const t = s.create({});
    const page = follow(s, t.id);
    expect(page.messages).toEqual([{ type: 'snapshot', data: '', end: 0 }]); // where it starts
    page.stop?.();
    last().emit('after');
    expect(page.messages).toHaveLength(1); // nothing since
  });

  it('there is nothing to follow once a terminal is gone', () => {
    const s = service();
    expect(follow(s, '6f1c2f0e-8c1a-4a56-9b53-2f0a3c0d7a11').stop).toBeUndefined();
  });
});

describe('ending and removing', () => {
  it('kill hangs the shell up first, keeps its output, and kills it outright if it ignores that', async () => {
    const s = service({ killGraceMs: 20 });
    const t = s.create({});
    last().emit('still here');
    expect(s.kill(t.id)).toBe(true);
    expect(last().kills).toEqual([undefined]);
    await new Promise((r) => setTimeout(r, 60));
    expect(last().kills).toEqual([undefined, 'SIGKILL']);
    last().end(0, 9);
    expect(follow(s, t.id).messages[0]).toMatchObject({ type: 'snapshot', data: 'still here' });
  });

  it('a shell that obeys the hang-up is not killed again', async () => {
    const s = service({ killGraceMs: 20 });
    const t = s.create({});
    s.kill(t.id);
    last().end(0, 1);
    await new Promise((r) => setTimeout(r, 60));
    expect(last().kills).toEqual([undefined]);
  });

  it('remove forgets the terminal and tells whoever is following it', () => {
    const s = service();
    const t = s.create({});
    const page = follow(s, t.id);
    expect(s.remove(t.id)).toBe(true);
    expect(page.isGone()).toBe(true);
    expect(s.get(t.id)).toBeUndefined();
    expect(last().kills).toEqual([undefined]); // it was running, so it was ended
    expect(s.remove(t.id)).toBe(false);
    expect(s.kill(t.id)).toBe(false);
  });

  it('close ends every running terminal', () => {
    const s = service();
    s.create({});
    s.create({});
    s.close();
    expect(made.map((p) => p.kills)).toEqual([['SIGKILL'], ['SIGKILL']]);
    expect(s.list()).toEqual([]);
  });
});

describe('listing', () => {
  it('lists terminals oldest first, and offers the shells without their paths', () => {
    const s = service();
    const a = s.create({});
    const b = s.create({});
    expect(s.list().map((t) => t.id)).toEqual([a.id, b.id]);
    const shells = s.shells();
    expect(shells).toEqual({ shells: [{ id: 'sh', label: 'sh' }], defaultShell: 'sh', home });
    expect(JSON.stringify(shells)).not.toContain('/bin/sh');
  });
});
