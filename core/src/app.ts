import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import { APP_VERSION, HEALTH_PATH, HealthSchema, type Capability } from '@aetheros/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ControlOptions } from './control.js';

export interface BuildAppOptions {
  /** Directory holding the built web UI. When omitted (or missing) only the API is served. */
  webDir?: string;
  /** Views this daemon can actually serve. Drives which navigation entries the UI enables. */
  capabilities?: readonly Capability[];
  logger?: boolean;
  /** Opt-in production modules. Tests can still use the minimal read-only shell. */
  control?: ControlOptions;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const now = options.now ?? (() => new Date());
  const startedAt = now();
  const production: Capability[] = ['hub', 'workflows', 'tasks', 'memory', 'mesh', 'utilities'];
  const capabilities = [...(options.capabilities ?? (options.control ? production : []))];

  const app = Fastify({ logger: options.logger ?? false });
  if (options.control) {
    const { registerControl } = await import('./control.js');
    await registerControl(app, options.control);
  }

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

  const webDir = options.webDir;
  if (webDir && existsSync(join(webDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDir, wildcard: false });
    // Client-side routing: any non-API GET that is not a file serves the SPA entry point.
    app.setNotFoundHandler((request, reply) => {
      const isApi = request.url.startsWith('/api/') || request.url.startsWith('/ws/');
      if (request.method === 'GET' && !isApi) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ error: 'not_found', message: 'No such route.' });
    });
  }

  return app;
}
