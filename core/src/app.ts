import { randomBytes } from 'node:crypto';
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
import { HubService } from './hub/service.js';
import { registerHubRoutes } from './hub/routes.js';
import { AgentRegistry } from './agent/registry.js';
import { registerGitRoutes } from './git/routes.js';
import { GitService, type GitServiceOptions } from './git/service.js';
import { registerAgentRoutes } from './agent/routes.js';
import { AgentService, type AgentServiceOptions } from './agent/service.js';
import { realLaunchDeps, type LaunchDeps } from './agent/launch.js';
import { loadPty, type PtyModule } from './terminal/pty.js';
import { registerTerminalRoutes } from './terminal/routes.js';
import { TerminalService, type TerminalServiceOptions } from './terminal/service.js';
import { HubStore } from './hub/store.js';
import { Vault, VaultError, loadOrCreateVaultKey } from './hub/vault.js';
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
  /**
   * The AI & CLI Hub's collaborators. `fetch` and `adapters` let tests stand in for the providers;
   * `vaultKey` replaces the key file (tests, and in-memory daemons that must not write to disk).
   */
  ai?: {
    fetch?: typeof fetch;
    adapters?: ConstructorParameters<typeof HubService>[0]['adapters'];
    vaultKey?: Buffer;
    firstOutputTimeoutMs?: number;
  };
  /**
   * Terminals on this machine. `pty` is the pseudo-terminal library; omit it to load the real one,
   * or pass `null` for a daemon that cannot host terminals (they are then not advertised).
   */
  terminal?: { pty?: PtyModule | null } & Partial<Omit<TerminalServiceOptions, 'pty'>>;
  /**
   * Coding agents (ACP). `launchDeps` changes how programs are found on this machine (tests);
   * the rest tunes the service.
   */
  agent?: { launchDeps?: Partial<LaunchDeps> } & Partial<Omit<AgentServiceOptions, 'registry'>>;
  /** Git controls. `gitCommand`/`ghCommand` change which programs are run (tests). */
  git?: GitServiceOptions;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const now = options.now ?? (() => new Date());
  const startedAt = now();
  const { pty: ptyOption, ...terminalOptions } = options.terminal ?? {};
  const pty = ptyOption === undefined ? await loadPty() : ptyOption;
  const terminalService = pty ? new TerminalService({ pty, now, ...terminalOptions }) : null;
  // A capability is advertised only when it works here: terminals need a pseudo-terminal library
  // that loaded on this machine.
  const gitService = new GitService(options.git);
  const gitInfo = options.capabilities ? null : await gitService.info();
  const capabilities = [
    ...(options.capabilities ??
      ([
        'mesh',
        'hub',
        'agent',
        ...(terminalService ? ['terminal'] : []),
        ...(gitInfo?.git.available ? ['git'] : []),
      ] as const)),
  ];

  const dataDir = options.dataDir ?? resolveDataDir();
  const ownerToken = options.ownerToken ?? loadOrCreateOwnerToken(dataDir);
  const db = openDb(options.dbFile ?? join(dataDir, 'aetheros.db'));
  const policy = createHostPolicy(options.allowedHosts ?? []);
  const auth = createAuth(ownerToken, policy);
  const hub = new MeshHub({ db, now, ...options.hub });

  // The vault key lives beside the database. A daemon with no database file (tests) gets a key that
  // exists only in memory, so it never writes into the person's home directory.
  let vaultKey: Buffer | null = options.ai?.vaultKey ?? null;
  let vaultProblem: string | null = null;
  if (!vaultKey) {
    if (options.dbFile === ':memory:' && !options.dataDir) {
      vaultKey = randomBytes(32);
    } else {
      try {
        vaultKey = loadOrCreateVaultKey(dataDir);
      } catch (error) {
        if (!(error instanceof VaultError)) throw error;
        vaultProblem = error.message;
      }
    }
  }
  const hubStore = new HubStore(db, now);
  const hubService = new HubService({
    store: hubStore,
    vault: new Vault(db, vaultKey, vaultProblem, now),
    now,
    ...(options.ai?.fetch ? { fetch: options.ai.fetch } : {}),
    ...(options.ai?.adapters ? { adapters: options.ai.adapters } : {}),
    ...(options.ai?.firstOutputTimeoutMs
      ? { firstOutputTimeoutMs: options.ai.firstOutputTimeoutMs }
      : {}),
  });

  const { launchDeps, ...agentOptions } = options.agent ?? {};
  const agentRegistry = new AgentRegistry(db, () => ({ ...realLaunchDeps(), ...launchDeps }), now);
  const agentService = new AgentService({ registry: agentRegistry, now, ...agentOptions });

  const app = Fastify({ logger: options.logger ?? false });
  app.decorate('ownerToken', ownerToken);
  app.decorate('meshHub', hub);
  app.addHook('onClose', async () => {
    terminalService?.close();
    agentService.close();
    await hubService.close();
    hub.close();
    db.close();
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
  registerHubRoutes(app, { service: hubService, store: hubStore, auth });
  if (terminalService) registerTerminalRoutes(app, { service: terminalService, auth, policy });
  registerAgentRoutes(app, { service: agentService, registry: agentRegistry, auth });
  registerGitRoutes(app, { service: gitService, auth });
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
