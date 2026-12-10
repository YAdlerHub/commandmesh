import {
  TERMINAL_CLOSE,
  TerminalServerMessageSchema,
  terminalSocketPath,
  type TerminalClientMessage,
} from '@aetheros/shared';

/** What the page shows about the link to the daemon. `gone`: the terminal no longer exists there. */
export type TerminalLink = 'connecting' | 'live' | 'reconnecting' | 'gone';

export interface TerminalHandlers {
  /** Clear the screen and draw `data`: everything the daemon still holds. */
  snapshot: (data: string) => void;
  /** Append `data` to what is drawn. */
  output: (data: string) => void;
  exit: (exitCode: number | null, signal: number | null) => void;
  link: (link: TerminalLink) => void;
}

/** The part of the browser WebSocket this module uses, so tests can supply a scripted one. */
export interface SocketLike {
  readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  send(data: string): void;
  close(): void;
}
export type SocketFactory = (url: string) => SocketLike;

const OPEN = 1;

/** Exponential backoff with jitter, capped. Same curve as the mesh socket. */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(10_000, 500 * 2 ** attempt);
  return Math.round(500 + random() * (ceiling - 500));
}

export interface TerminalConnection {
  /** Sends a message if the socket is open. Returns false when it was not (the input is dropped). */
  send: (message: TerminalClientMessage) => boolean;
  close: () => void;
}

export interface ConnectOptions {
  id: string;
  handlers: TerminalHandlers;
  socket?: SocketFactory;
  /** Where the socket lives; defaults to the page's own address. */
  origin?: { protocol: string; host: string };
  random?: () => number;
  /** Timer functions, replaceable so tests can step time by hand. */
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

/**
 * Follows one terminal. It remembers the offset it has drawn (`end`) and, after a dropped socket,
 * reconnects asking only for what it missed; the daemon answers with the missing output or, if it
 * no longer holds that far back, a snapshot that replaces the screen. Output is never drawn twice
 * and never skipped: each message is applied only if it continues from the offset already drawn.
 */
export function connectTerminal(options: ConnectOptions): TerminalConnection {
  const { id, handlers } = options;
  const origin = options.origin ?? location;
  const make: SocketFactory =
    options.socket ?? ((url) => new WebSocket(url) as unknown as SocketLike);
  const random = options.random ?? Math.random;
  const schedule = options.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = options.cancel ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let socket: SocketLike | null = null;
  let timer: unknown;
  let attempt = 0;
  let disposed = false;
  /** Offset of the last output drawn; undefined until the first snapshot or output arrives. */
  let drawn: number | undefined;

  const open = (): void => {
    const scheme = origin.protocol === 'https:' ? 'wss' : 'ws';
    const after = drawn === undefined ? '' : `?after=${drawn}`;
    const current = make(`${scheme}://${origin.host}${terminalSocketPath(id)}${after}`);
    socket = current;
    current.onopen = () => {
      if (current !== socket) return;
      attempt = 0;
      handlers.link('live');
    };
    current.onmessage = (event) => {
      if (current !== socket) return;
      let json: unknown;
      try {
        json = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const parsed = TerminalServerMessageSchema.safeParse(json);
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.type === 'snapshot') {
        drawn = message.end;
        handlers.snapshot(message.data);
      } else if (message.type === 'output') {
        // Output continues from what is drawn: `end` is where it stops, so it started at
        // `end - length`. A message that does not line up is a gap or a repeat; ask again from
        // the offset we hold rather than draw something wrong.
        const start = message.end - message.data.length;
        if (drawn !== undefined && start !== drawn) {
          current.onclose = null;
          current.close();
          reconnect(true);
          return;
        }
        drawn = message.end;
        handlers.output(message.data);
      } else {
        handlers.exit(message.exitCode, message.signal);
      }
    };
    current.onclose = (event) => {
      if (current !== socket || disposed) return;
      socket = null;
      if (event.code === TERMINAL_CLOSE.gone) {
        handlers.link('gone');
        return;
      }
      reconnect(event.code === TERMINAL_CLOSE.slow);
    };
  };

  /** `now`: ask again at once (the daemon asked us to, or an output message did not line up). */
  const reconnect = (now: boolean): void => {
    socket = null;
    handlers.link('reconnecting');
    cancel(timer);
    timer = schedule(
      () => {
        if (!disposed) open();
      },
      now ? 0 : reconnectDelay(attempt++, random),
    );
  };

  handlers.link('connecting');
  open();

  return {
    send: (message) => {
      if (!socket || socket.readyState !== OPEN) return false;
      socket.send(JSON.stringify(message));
      return true;
    },
    close: () => {
      disposed = true;
      cancel(timer);
      const last = socket;
      socket = null;
      if (last) {
        last.onclose = null;
        last.onmessage = null;
        last.close();
      }
    },
  };
}
