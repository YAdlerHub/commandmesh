import { describe, expect, it } from 'vitest';
import {
  connectTerminal,
  reconnectDelay,
  type SocketLike,
  type TerminalHandlers,
  type TerminalLink,
} from './connection.ts';

class ScriptedSocket implements SocketLike {
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  sent: string[] = [];
  closed = false;
  constructor(readonly url: string) {}
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  dropWith(code: number): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

const ID = '11111111-1111-4111-8111-111111111111';

function harness() {
  const sockets: ScriptedSocket[] = [];
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const log: string[] = [];
  const links: TerminalLink[] = [];
  const handlers: TerminalHandlers = {
    snapshot: (d) => log.push(`snapshot:${d}`),
    output: (d) => log.push(`output:${d}`),
    exit: (c, s) => log.push(`exit:${String(c)}:${String(s)}`),
    link: (l) => links.push(l),
  };
  const connection = connectTerminal({
    id: ID,
    handlers,
    origin: { protocol: 'https:', host: 'daemon.test:7777' },
    random: () => 0,
    socket: (url) => {
      const s = new ScriptedSocket(url);
      sockets.push(s);
      return s;
    },
    schedule: (fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return t;
    },
    cancel: (h) => {
      if (h) (h as { live: boolean }).live = false;
    },
  });
  const fire = (): void => {
    const t = timers.filter((x) => x.live).at(-1);
    if (!t) throw new Error('no timer');
    t.live = false;
    t.fn();
  };
  return { sockets, timers, log, links, connection, fire };
}

describe('connectTerminal', () => {
  it('connects to the terminal socket on the page address, with wss on https', () => {
    const h = harness();
    expect(h.sockets[0]?.url).toBe(`wss://daemon.test:7777/ws/terminal/${ID}`);
    expect(h.links).toEqual(['connecting']);
    h.sockets[0]?.open();
    expect(h.links).toEqual(['connecting', 'live']);
  });

  it('draws a snapshot, then output that continues from it', () => {
    const h = harness();
    const s = h.sockets[0]!;
    s.open();
    s.receive({ type: 'snapshot', data: 'hello ', end: 6 });
    s.receive({ type: 'output', data: 'world', end: 11 });
    expect(h.log).toEqual(['snapshot:hello ', 'output:world']);
  });

  it('after a dropped socket asks only for what it missed, and draws the delta', () => {
    const h = harness();
    const first = h.sockets[0]!;
    first.open();
    first.receive({ type: 'snapshot', data: 'abc', end: 3 });
    first.dropWith(1006);
    expect(h.links.at(-1)).toBe('reconnecting');
    h.fire();
    const second = h.sockets[1]!;
    expect(second.url.endsWith(`?after=3`)).toBe(true);
    second.open();
    second.receive({ type: 'output', data: 'def', end: 6 });
    expect(h.log).toEqual(['snapshot:abc', 'output:def']);
    expect(h.links.at(-1)).toBe('live');
  });

  it('replaces the screen when the daemon answers with a snapshot instead', () => {
    const h = harness();
    const first = h.sockets[0]!;
    first.open();
    first.receive({ type: 'output', data: 'abc', end: 3 });
    first.dropWith(1006);
    h.fire();
    const second = h.sockets[1]!;
    second.open();
    second.receive({ type: 'snapshot', data: 'tail', end: 900 });
    second.receive({ type: 'output', data: 'x', end: 901 });
    expect(h.log).toEqual(['output:abc', 'snapshot:tail', 'output:x']);
  });

  it('never draws output that does not continue from what is drawn: it asks again', () => {
    const h = harness();
    const s = h.sockets[0]!;
    s.open();
    s.receive({ type: 'snapshot', data: 'abc', end: 3 });
    // A message that starts at 5 would skip 3..5.
    s.receive({ type: 'output', data: 'xy', end: 7 });
    expect(h.log).toEqual(['snapshot:abc']);
    expect(s.closed).toBe(true);
    h.fire();
    expect(h.sockets[1]?.url.endsWith('?after=3')).toBe(true);
    // A repeat of output already drawn is refused the same way.
    const t = h.sockets[1]!;
    t.open();
    t.receive({ type: 'output', data: 'abc', end: 3 });
    expect(h.log).toEqual(['snapshot:abc']);
  });

  it('stops for good when the daemon says the terminal is gone', () => {
    const h = harness();
    h.sockets[0]?.open();
    h.sockets[0]?.dropWith(4404);
    expect(h.links.at(-1)).toBe('gone');
    expect(h.timers).toHaveLength(0);
    expect(h.sockets).toHaveLength(1);
  });

  it('reconnects at once when the daemon says it fell behind', () => {
    const h = harness();
    h.sockets[0]?.open();
    h.sockets[0]?.receive({ type: 'output', data: 'abc', end: 3 });
    h.sockets[0]?.dropWith(4408);
    expect(h.timers.at(-1)?.ms).toBe(0);
    h.fire();
    expect(h.sockets[1]?.url.endsWith('?after=3')).toBe(true);
  });

  it('backs off between failed attempts and resets after a success', () => {
    const h = harness();
    h.sockets[0]?.dropWith(1006);
    expect(h.timers.at(-1)?.ms).toBe(reconnectDelay(0, () => 0));
    h.fire();
    h.sockets[1]?.dropWith(1006);
    expect(h.timers.at(-1)?.ms).toBe(reconnectDelay(1, () => 0));
    h.fire();
    h.sockets[2]?.open();
    h.sockets[2]?.dropWith(1006);
    expect(h.timers.at(-1)?.ms).toBe(reconnectDelay(0, () => 0));
  });

  it('forwards the exit', () => {
    const h = harness();
    h.sockets[0]?.open();
    h.sockets[0]?.receive({ type: 'exit', exitCode: 7, signal: null });
    expect(h.log).toEqual(['exit:7:null']);
  });

  it('ignores malformed and unknown messages', () => {
    const h = harness();
    const s = h.sockets[0]!;
    s.open();
    s.onmessage?.({ data: 'not json' });
    s.receive({ type: 'surprise' });
    s.receive({ type: 'output', data: 5, end: 'x' });
    expect(h.log).toEqual([]);
  });

  it('sends input only while the socket is open', () => {
    const h = harness();
    const s = h.sockets[0]!;
    expect(h.connection.send({ type: 'input', data: 'a' })).toBe(false);
    s.open();
    expect(h.connection.send({ type: 'input', data: 'ls\r' })).toBe(true);
    expect(s.sent).toEqual([JSON.stringify({ type: 'input', data: 'ls\r' })]);
    s.dropWith(1006);
    expect(h.connection.send({ type: 'resize', cols: 80, rows: 24 })).toBe(false);
  });

  it('close() stops everything: no reconnect, no more drawing', () => {
    const h = harness();
    const s = h.sockets[0]!;
    s.open();
    h.connection.close();
    expect(s.closed).toBe(true);
    s.receive({ type: 'output', data: 'late', end: 4 });
    s.dropWith(1006);
    expect(h.log).toEqual([]);
    expect(h.timers).toHaveLength(0);
  });

  it('ignores events from a socket that has been replaced', () => {
    const h = harness();
    const first = h.sockets[0]!;
    first.open();
    first.dropWith(1006);
    h.fire();
    // The old socket speaking after its replacement exists must not be drawn.
    first.receive({ type: 'output', data: 'stale', end: 5 });
    expect(h.log).toEqual([]);
  });
});

describe('reconnectDelay', () => {
  it('grows and is capped at ten seconds', () => {
    expect(reconnectDelay(0, () => 1)).toBe(500);
    expect(reconnectDelay(2, () => 1)).toBe(2000);
    expect(reconnectDelay(20, () => 1)).toBe(10_000);
    expect(reconnectDelay(20, () => 0)).toBe(500);
  });
});
