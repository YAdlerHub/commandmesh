import {
  CreatePairingResponseSchema,
  DispatchRequestSchema,
  MESH_API,
  MESH_WS_PATH,
  PairRequestSchema,
  UI_WS_PATH,
} from '@aetheros/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodType } from 'zod';
import type { Auth } from '../auth.js';
import { parseBearer, type AttemptLimiter, type HostPolicy } from '../security.js';
import { MeshError, type DeviceRow, type MeshHub } from './hub.js';

export interface MeshRouteDeps {
  hub: MeshHub;
  auth: Auth;
  policy: HostPolicy;
  pairLimiter: AttemptLimiter;
}

function fail(reply: FastifyReply, status: number, error: string, message: string): FastifyReply {
  return reply.code(status).send({ error, message });
}

function parse<T>(schema: ZodType<T>, body: unknown, reply: FastifyReply): T | undefined {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  void fail(
    reply,
    400,
    'invalid_request',
    result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
  );
  return undefined;
}

const nodeOf = new WeakMap<FastifyRequest, DeviceRow>();

export function registerMeshRoutes(app: FastifyInstance, deps: MeshRouteDeps): void {
  const { hub, auth, policy, pairLimiter } = deps;
  const owner = { preHandler: auth.requireOwner };

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof MeshError) return fail(reply, error.status, error.code, error.message);
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) return fail(reply, status, 'bad_request', (error as Error).message);
    app.log.error(error);
    return fail(reply, 500, 'internal_error', 'Unexpected server error.');
  });

  /* ── owner REST ── */
  app.get(MESH_API.devices, owner, (_request, reply) => reply.send(hub.listDevices()));

  app.delete<{ Params: { id: string } }>(
    `${MESH_API.devices}/:id`,
    owner,
    async (request, reply) => {
      if (!hub.revoke(request.params.id))
        return fail(reply, 404, 'device_not_found', 'No such device.');
      return reply.code(204).send();
    },
  );

  app.post<{ Body: { baseUrl?: string } | undefined }>(
    MESH_API.pairing,
    owner,
    async (request, reply) => {
      let base = `${request.protocol}://${request.headers.host ?? '127.0.0.1'}`;
      const requested = request.body?.baseUrl;
      if (requested !== undefined) {
        try {
          const url = new URL(requested);
          if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) throw new Error('scheme');
          base = url.origin;
        } catch {
          return fail(reply, 400, 'invalid_request', 'baseUrl must be an http(s) URL.');
        }
      }
      return reply.code(201).send(CreatePairingResponseSchema.parse(hub.createPairingCode(base)));
    },
  );

  app.post(MESH_API.jobs, owner, async (request, reply) => {
    const body = parse(DispatchRequestSchema, request.body, reply);
    if (!body) return reply;
    const { job, created } = hub.dispatch(body.nodeId, body.spec, body.idempotencyKey);
    return reply.code(created ? 201 : 200).send(job);
  });

  app.get<{ Querystring: { nodeId?: string; limit?: string } }>(
    MESH_API.jobs,
    owner,
    (request, reply) =>
      reply.send(
        hub.listJobs({
          ...(request.query.nodeId ? { nodeId: request.query.nodeId } : {}),
          ...(request.query.limit ? { limit: Number(request.query.limit) } : {}),
        }),
      ),
  );

  app.get<{ Params: { id: string } }>(`${MESH_API.jobs}/:id`, owner, (request, reply) =>
    reply.send(hub.getJob(request.params.id)),
  );

  app.post<{ Params: { id: string } }>(
    `${MESH_API.jobs}/:id/cancel`,
    owner,
    async (request, reply) => reply.code(202).send(hub.cancel(request.params.id)),
  );

  app.get<{ Params: { id: string }; Querystring: { afterSeq?: string } }>(
    `${MESH_API.jobs}/:id/events`,
    owner,
    (request, reply) => {
      hub.getJob(request.params.id); // 404 if unknown
      return reply.send(
        hub.listEvents(request.params.id, Number(request.query.afterSeq ?? 0) || 0),
      );
    },
  );

  app.post<{ Params: { id: string } }>(
    `${MESH_API.devices}/:id/rescan`,
    owner,
    async (request, reply) => {
      if (!hub.rescan(request.params.id))
        return fail(reply, 409, 'node_offline', 'The node is offline.');
      return reply.code(202).send({ ok: true });
    },
  );

  /* ── public pairing exchange (single-use code, rate limited) ── */
  app.post(MESH_API.pair, async (request, reply) => {
    const key = request.ip;
    if (pairLimiter.isBlocked(key)) {
      return fail(
        reply,
        429,
        'too_many_attempts',
        'Too many failed attempts. Try again in a minute.',
      );
    }
    const body = parse(PairRequestSchema, request.body, reply);
    if (!body) return reply;
    try {
      return reply.code(201).send(hub.pair(body));
    } catch (error) {
      if (error instanceof MeshError && error.code === 'invalid_code')
        pairLimiter.recordFailure(key);
      throw error;
    }
  });

  /* ── sockets ── */
  app.get(
    UI_WS_PATH,
    {
      websocket: true,
      preValidation: async (request, reply) => {
        if (!auth.isOwner(request))
          return fail(reply, 401, 'unauthorized', 'Owner authentication required.');
        if (!policy.isSameAllowedOrigin(request.headers.origin, request.headers.host)) {
          return fail(reply, 403, 'bad_origin', 'Cross-origin socket refused.');
        }
      },
    },
    (socket) => {
      const unsubscribe = hub.subscribeUi((event) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
      });
      socket.on('close', unsubscribe);
      socket.on('error', () => socket.terminate());
    },
  );

  app.get(
    MESH_WS_PATH,
    {
      websocket: true,
      preValidation: async (request, reply) => {
        const token = parseBearer(request.headers.authorization);
        const device = token ? hub.authenticate(token) : undefined;
        if (!device) return fail(reply, 401, 'unauthorized', 'Valid device token required.');
        if (device.kind !== 'node') {
          return fail(reply, 403, 'wrong_device_kind', 'Only nodes may connect to this socket.');
        }
        nodeOf.set(request, device);
      },
    },
    (socket, request) => {
      const device = nodeOf.get(request);
      if (!device) {
        socket.close(4401, 'unauthorized');
        return;
      }
      hub.attachNode(device, socket);
    },
  );
}
