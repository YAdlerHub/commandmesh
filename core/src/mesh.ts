import { randomBytes, randomUUID } from 'node:crypto';
import type { Server as HttpsServer } from 'node:https';
import {
  NodeMessageSchema,
  PairInputSchema,
  type NodeInfo,
  type PairBundle,
} from '@aetheros/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { ControlError, installErrors } from './control-errors.js';
import { lanHost, tlsIdentity } from './mesh-tls.js';
import type { Identity, Scope, Store } from './store.js';

type LanServer = FastifyInstance<HttpsServer>;
export interface MeshOptions {
  dataDir: string;
  meshHost?: string;
  meshPort?: number;
  meshAdvertiseHost?: string;
}
const unauthorized = () =>
  new ControlError(401, 'unauthorized', 'Pair a device to access the mesh.');
const nowIso = () => new Date().toISOString();
export function decodeFrame(data: RawData) {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  return Buffer.from(data).toString('utf8');
}
export class Mesh {
  private readonly codes = new Map<string, { scope: Scope; expiresAt: number }>();
  private readonly clients = new Map<WebSocket, Identity>();
  private readonly nodes = new Map<string, WebSocket>();
  private readonly jobs = new Map<
    string,
    { id: string; socket: WebSocket; finish: (output?: string, error?: Error) => void }
  >();
  private server?: LanServer;
  private opening?: Promise<{ url: string; fingerprint: string }>;
  private closed = false;
  constructor(
    private store: Store,
    private opts: MeshOptions,
    private registerMobile: (app: LanServer) => void,
  ) {}
  async bundle(scope: Scope): Promise<PairBundle> {
    let address;
    try {
      address = await this.start();
    } catch {
      throw new ControlError(
        503,
        'mesh_unavailable',
        'Could not open the LAN listener. Check the mesh port and address.',
      );
    }
    const now = Date.now();
    for (const [code, ticket] of this.codes)
      if (ticket.expiresAt <= now || ticket.scope === scope) this.codes.delete(code);
    const code = randomBytes(18).toString('base64url');
    const expiresAt = now + 5 * 60_000;
    this.codes.set(code, { scope, expiresAt });
    return { ...address, code, expiresAt: new Date(expiresAt).toISOString() };
  }
  start() {
    if (this.closed) return Promise.reject(new Error('Mesh closed.'));
    this.opening ??= this.open().catch((err: unknown) => {
      this.opening = undefined;
      throw err;
    });
    return this.opening;
  }
  private async open() {
    const host = this.opts.meshAdvertiseHost ?? lanHost();
    const tls = tlsIdentity(this.opts.dataDir, host);
    const app = Fastify({
      https: { cert: tls.cert, key: tls.key, minVersion: 'TLSv1.2' },
      bodyLimit: 96 * 1024,
      requestTimeout: 30_000,
      logger: false,
    });
    const wss = new WebSocketServer({
      noServer: true,
      maxPayload: 64 * 1024,
      perMessageDeflate: false,
    });
    installErrors(app);
    app.addHook('onRequest', (req, reply, done) => {
      reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff');
      if (req.headers.origin !== undefined)
        return done(
          new ControlError(403, 'native_only', 'Browser access to the LAN API is disabled.'),
        );
      done();
    });
    // Authorize by the matched route, not the raw URL, so encoded or normalized paths cannot
    // accidentally select a different security policy from Fastify's router.
    app.addHook('onRequest', (req, _reply, done) => {
      const path = req.routeOptions.url;
      if (path === '/api/v1/mobile/pair' || path === '/api/v1/node/pair') return done();
      if (!path?.startsWith('/api/v1/mobile/'))
        return done(new ControlError(404, 'not_found', 'No such route.'));
      if (this.identity(req.headers.authorization)?.scope !== 'mobile') return done(unauthorized());
      done();
    });
    for (const scope of ['mobile', 'node'] as const) {
      app.post('/api/v1/' + scope + '/pair', (req) => {
        const { code, deviceName } = PairInputSchema.parse(req.body);
        const ticket = this.codes.get(code);
        if (!ticket || ticket.scope !== scope || ticket.expiresAt <= Date.now())
          throw unauthorized();
        this.codes.delete(code);
        const pair = this.store.enroll(scope, deviceName, nowIso());
        this.changed();
        return pair;
      });
    }
    app.post('/api/v1/mobile/unpair', (req) => {
      const identity = this.identity(req.headers.authorization);
      if (!identity || identity.scope !== 'mobile') throw unauthorized();
      this.revoke(identity.id);
      return { ok: true };
    });
    this.registerMobile(app);
    app.server.on('upgrade', (req, socket, head) => {
      const identity = this.identity(req.headers.authorization);
      if (req.url !== '/ws/mesh' || req.headers.origin !== undefined || !identity) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => this.attach(ws, identity));
    });
    try {
      await app.listen({ host: this.opts.meshHost ?? '0.0.0.0', port: this.opts.meshPort ?? 4318 });
    } catch (error) {
      await app.close();
      wss.close();
      throw error;
    }
    this.server = app;
    const bound = app.server.address();
    if (!bound || typeof bound === 'string') throw new Error('No TCP port.');
    return {
      url: `https://${host.includes(':') ? '[' + host + ']' : host}:${bound.port}`,
      fingerprint: tls.fingerprint,
    };
  }
  private identity(header: string | undefined) {
    return this.store.identify(header, nowIso());
  }
  private attach(ws: WebSocket, identity: Identity) {
    this.clients.set(ws, identity);
    if (identity.scope === 'node') {
      this.nodes.get(identity.id)?.terminate();
      this.nodes.set(identity.id, ws);
    }
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      this.clients.delete(ws);
      if (this.nodes.get(identity.id) === ws) this.nodes.delete(identity.id);
      for (const job of this.jobs.values())
        if (job.socket === ws) job.finish(undefined, new Error('Node disconnected.'));
      this.changed();
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary || identity.scope !== 'node' || this.nodes.get(identity.id) !== ws)
        return ws.close(1008, 'Invalid message');
      try {
        const msg = NodeMessageSchema.parse(JSON.parse(decodeFrame(data)));
        if (msg.type === 'node.inventory') {
          this.store.put('nodes', {
            ...msg.node,
            id: identity.id,
            online: true,
            lastSeenAt: nowIso(),
          } as NodeInfo);
          this.changed();
        } else {
          const job = this.jobs.get(msg.jobId);
          if (job?.socket === ws && job.id === identity.id) job.finish(msg.output);
        }
      } catch {
        ws.close(1008, 'Invalid message');
      }
    });
    this.changed();
  }
  changed() {
    if (this.closed) return;
    for (const [ws, identity] of this.clients)
      if (identity.scope === 'mobile' && ws.readyState === WebSocket.OPEN) {
        if (ws.bufferedAmount > 64 * 1024) ws.terminate();
        else ws.send('{"type":"state.changed"}');
      }
  }
  online(id: string) {
    return this.nodes.get(id)?.readyState === WebSocket.OPEN;
  }
  inventory(id: string, signal: AbortSignal): Promise<string> {
    const ws = this.nodes.get(id);
    if (!ws || ws.readyState !== WebSocket.OPEN)
      return Promise.reject(new Error('Target node is offline.'));
    return new Promise((resolve, reject) => {
      const jobId = randomUUID();
      const finish = (output?: string, error?: Error) => {
        this.jobs.delete(jobId);
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        if (error) reject(error);
        else resolve(output ?? '');
      };
      const cancel = () => {
        if (ws.readyState === WebSocket.OPEN)
          ws.send(JSON.stringify({ type: 'node.cancel', jobId }));
        finish(undefined, new Error('Inventory cancelled or timed out.'));
      };
      const timeout = setTimeout(cancel, 30_000);
      this.jobs.set(jobId, { id, socket: ws, finish });
      if (signal.aborted) return cancel();
      signal.addEventListener('abort', cancel, { once: true });
      ws.send(JSON.stringify({ type: 'node.job', jobId, kind: 'inventory' }), (err) => {
        if (err) finish(undefined, err);
      });
    });
  }
  revoke(id: string) {
    if (!this.store.revoke(id)) throw new ControlError(404, 'not_found', 'Device not found.');
    this.nodes.delete(id);
    for (const [ws, identity] of this.clients)
      if (identity.id === id) {
        this.clients.delete(ws);
        ws.terminate();
      }
    this.changed();
  }
  async close() {
    this.closed = true;
    this.codes.clear();
    // Close may race a desktop pairing request while the socket is still being bound.
    await this.opening?.catch(() => undefined);
    for (const ws of this.clients.keys()) ws.terminate();
    await this.server?.close();
  }
}
