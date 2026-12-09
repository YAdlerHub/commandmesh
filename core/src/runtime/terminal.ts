import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { findExecutable, processEnvironment } from '@aetheros/local-runtime';
import type { FastifyInstance } from 'fastify';
import type * as NodePty from 'node-pty';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { ControlError } from '../control-errors.js';

type PtyApi = Pick<typeof NodePty, 'spawn'>;
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const message = z.discriminatedUnion('type', [
  z.object({ type: z.literal('input'), data: z.string().max(8000) }),
  z.object({
    type: z.literal('resize'),
    cols: z.number().int().min(2).max(400),
    rows: z.number().int().min(2).max(160),
  }),
]);
type Session = {
  id: string;
  workspace: string;
  shell: string;
  pty?: NodePty.IPty;
  ws?: WebSocket;
  timer?: NodeJS.Timeout;
  buffer: string;
};

function isApp(req: IncomingMessage): boolean {
  const host = req.headers.host ?? '';
  return (
    loopback.has(req.socket.remoteAddress ?? '') &&
    /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(host) &&
    req.headers.origin === 'http://' + host &&
    req.headers['sec-fetch-site'] !== 'cross-site'
  );
}

export function registerTerminal(app: FastifyInstance, workspace: () => string) {
  let api: PtyApi | undefined;
  try {
    api = createRequire(import.meta.url)('node-pty') as PtyApi;
  } catch {
    // Optional native module not built on this platform.
  }
  const selectShell = async () => {
    if (process.platform === 'win32') {
      return (
        (await findExecutable('powershell')) ??
        join(
          process.env['SystemRoot'] ?? 'C:\\Windows',
          'System32',
          'WindowsPowerShell',
          'v1.0',
          'powershell.exe',
        )
      );
    }
    const preferred = process.env['SHELL'];
    return preferred && isAbsolute(preferred) ? preferred : '/bin/sh';
  };
  const wss = new WebSocketServer({ noServer: true, maxPayload: 12_000, perMessageDeflate: false });
  const sessions = new Map<string, Session>();

  function close(id: string) {
    const item = sessions.get(id);
    if (!item) return;
    sessions.delete(id);
    clearTimeout(item.timer);
    try {
      item.pty?.kill();
    } catch {
      /* Already stopped. */
    }
    item.ws?.close(1000);
  }

  function send(ws: WebSocket | undefined, payload: object) {
    if (ws?.readyState === WebSocket.OPEN) {
      if (ws.bufferedAmount > 512_000) ws.terminate();
      else ws.send(JSON.stringify(payload));
    }
  }

  app.post('/api/v1/runtime/terminal', async () => {
    if (!api)
      throw new ControlError(
        503,
        'pty_unavailable',
        'The native terminal is not available on this build.',
      );
    if (sessions.size >= 4)
      throw new ControlError(429, 'pty_limit', 'Close a terminal before opening another one.');
    const id = randomUUID();
    const item: Session = { id, workspace: workspace(), shell: await selectShell(), buffer: '' };
    item.timer = setTimeout(() => close(id), 20_000);
    item.timer.unref();
    sessions.set(id, item);
    return { id };
  });
  app.delete<{ Params: { id: string } }>('/api/v1/runtime/terminal/:id', (req) => {
    close(req.params.id);
    return { ok: true };
  });

  app.server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/ws/terminal/')) return;
    const match = /^\/ws\/terminal\/([a-f0-9-]{36})$/.exec(req.url);
    const item = match?.[1] ? sessions.get(match[1]) : undefined;
    if (!item || !isApp(req) || item.ws?.readyState === WebSocket.OPEN) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clearTimeout(item.timer);
      item.ws = ws;
      ws.on('error', () => undefined);
      ws.on('close', () => {
        if (!sessions.has(item.id) || item.ws !== ws) return;
        item.ws = undefined;
        item.timer = setTimeout(() => close(item.id), 90_000);
        item.timer.unref();
      });
      if (item.buffer) send(ws, { type: 'output', data: item.buffer });
      try {
        if (!item.pty && api) {
          item.pty = api.spawn(
            item.shell,
            process.platform === 'win32' ? ['-NoLogo', '-NoProfile'] : [],
            {
              cwd: item.workspace,
              env: { ...processEnvironment(), TERM: 'xterm-256color' },
              cols: 100,
              rows: 26,
              name: 'xterm-256color',
            },
          );
          item.pty.onData((data) => {
            item.buffer = (item.buffer + data).slice(-40_000);
            send(item.ws, { type: 'output', data });
          });
          item.pty.onExit(({ exitCode }) => {
            send(item.ws, { type: 'exit', code: exitCode });
            sessions.delete(item.id);
            clearTimeout(item.timer);
            item.ws?.close(1000);
          });
        }
      } catch {
        send(ws, {
          type: 'output',
          data: '\r\nCould not start the local shell. Check the workspace and shell.\r\n',
        });
        send(ws, { type: 'exit', code: 1 });
        close(item.id);
      }
      ws.on('message', (raw, binary) => {
        if (binary || item.ws !== ws || !item.pty) return;
        try {
          const text = Array.isArray(raw)
            ? Buffer.concat(raw).toString('utf8')
            : raw instanceof ArrayBuffer
              ? Buffer.from(raw).toString('utf8')
              : raw.toString('utf8');
          const data = message.parse(JSON.parse(text));
          if (data.type === 'input') item.pty.write(data.data);
          else item.pty.resize(data.cols, data.rows);
        } catch {
          /* Ignore malformed frames and races with process exit. */
        }
      });
    });
  });
  app.addHook('preClose', (done) => {
    for (const id of sessions.keys()) close(id);
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    done();
  });
  return Boolean(api);
}
