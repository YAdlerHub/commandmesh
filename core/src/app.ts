import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { APP_VERSION, HEALTH_PATH, HealthSchema, type Capability } from '@aetheros/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { createAuth } from './auth.js';
import { loadOrCreateOwnerToken, resolveDataDir } from './config.js';
import { openDb } from './db.js';
import { MeshHub } from './mesh/hub.js';
import { registerMeshRoutes } from './mesh/routes.js';
import { registerWorkspaceRoutes } from './workspace/routes.js';
import { WorkspaceStore } from './workspace/store.js';
import { AttemptLimiter, SESSION_COOKIE, createHostPolicy } from './security.js';

declare module 'fastify' {
  interface FastifyInstance {
    ownerToken: string;
    meshHub: MeshHub;
  }
}

export interface BuildAppOptions {
  /** Directory holding the built web UI. When omitted (or missing) only the API is served. */
  webDir?: string;
  dataDir?: string;
  /** SQLite file. Defaults to <dataDir>/aetheros.db; use ':memory:' in tests. */
  dbFile?: string;
  /** Defaults to the persisted owner token in the data dir. */
  ownerToken?: string;
  /** Extra hostnames this daemon may be addressed by (e.g. a Tailscale name). */
  allowedHosts?: readonly string[];
  /** Views this daemon can actually serve. Defaults to the modules compiled in. */
  capabilities?: readonly Capability[];
  logger?: boolean;
  now?: () => Date;
  hub?: { pairingTtlMs?: number; heartbeatMs?: number; staleMs?: number };
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const now = options.now ?? (() => new Date());
  const startedAt = now();
  const capabilities = [...(options.capabilities ?? (['mesh'] as const))];

  const dataDir = options.dataDir ?? resolveDataDir();
  const ownerToken = options.ownerToken ?? loadOrCreateOwnerToken(dataDir);
  const db = openDb(options.dbFile ?? join(dataDir, 'aetheros.db'));
  const policy = createHostPolicy(options.allowedHosts ?? []);
  const auth = createAuth(ownerToken, policy);
  const hub = new MeshHub({ db, now, ...options.hub });

  const app = Fastify({ logger: options.logger ?? false });
  app.decorate('ownerToken', ownerToken);
  app.decorate('meshHub', hub);
  app.addHook('onClose', (_instance, done) => {
    hub.close();
    db.close();
    done();
  });

  await app.register(fastifyCookie);
  await app.register(fastifyWebsocket);

  // DNS-rebinding defence: only answer requests addressed to this machine (or an allowed name).
  app.addHook('onRequest', async (request, reply) => {
    if (!policy.isAllowedHost(request.headers.host)) {
      return reply.code(421).send({ error: 'misdirected_request', message: 'Host not allowed.' });
    }
  });

  // First-run bootstrap (Jupyter-style): /?token=<owner token> sets a session cookie, then redirects.
  app.addHook('onRequest', async (request, reply) => {
    const token = (request.query as Record<string, unknown> | undefined)?.['token'];
    const isApi = request.url.startsWith('/api/') || request.url.startsWith('/ws/');
    if (request.method !== 'GET' || isApi || typeof token !== 'string' || !auth.checkToken(token))
      return;
    const url = new URL(request.url, 'http://placeholder');
    url.searchParams.delete('token');
    void reply.setCookie(SESSION_COOKIE, auth.sessionCookie(), {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      maxAge: 60 * 60 * 24 * 30,
    });
    return reply.redirect(`${url.pathname}${url.search}`, 303);
  });

  app.get(HEALTH_PATH, async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    return HealthSchema.parse({
      status: 'ok',
      name: 'aetheros-core',
      version: APP_VERSION,
      startedAt: startedAt.toISOString(),
      uptimeSeconds: Math.max(0, (now().getTime() - startedAt.getTime()) / 1000),
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.versions.node,
      capabilities,
    });
  });

  app.get('/api/v1/auth/status', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    return { authenticated: auth.isOwner(request) };
  });

  registerMeshRoutes(app, { hub, auth, policy, pairLimiter: new AttemptLimiter(5, 60_000) });
  registerWorkspaceRoutes(app, { store: new WorkspaceStore(db, now), auth });

  const webDir = options.webDir;
  if (webDir && existsSync(join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDir, wildcard: false });
    // Client-side routing: any non-API GET that is not a file serves the SPA entry point.
    app.setNotFoundHandler((request, reply) => {
      const isApi = request.url.startsWith('/api/') || request.url.startsWith('/ws/');
      if (request.method === 'GET' && !isApi) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not_found', message: 'No such route.' });
    });
  }

  return app;
}
