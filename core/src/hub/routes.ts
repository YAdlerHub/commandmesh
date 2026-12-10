import {
  CreateSessionSchema,
  HUB_API,
  ModelListSchema,
  PriceListSchema,
  PriceSchema,
  ProviderIdSchema,
  ProviderUpdateSchema,
  SendMessageSchema,
  SessionSchema,
  UsageTotalsSchema,
  UpdateSessionSchema,
  type ProviderId,
} from '@aetheros/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z, type ZodType } from 'zod';
import type { Auth } from '../auth.js';
import type { HubService } from './service.js';
import { HubError, type HubStore } from './store.js';

function parse<T>(schema: ZodType<T>, body: unknown, reply: FastifyReply): T | undefined {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  void reply.code(400).send({
    error: 'invalid_request',
    message: result.error.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; '),
  });
  return undefined;
}

const IdParam = z.object({ id: z.uuid() });

/** Marks the point where a client must read the session again instead of following events. */
export const HUB_RESYNC_EVENT = 'resync';

export function registerHubRoutes(
  root: FastifyInstance,
  deps: { service: HubService; store: HubStore; auth: Auth },
): void {
  // A scope of its own, so the hub's error handler does not replace the mesh's.
  root.register((app, _options, done) => {
    addRoutes(app, deps);
    done();
  });
}

function addRoutes(
  app: FastifyInstance,
  deps: { service: HubService; store: HubStore; auth: Auth },
): void {
  const { service, store, auth } = deps;
  const owner = { preHandler: auth.requireOwner };

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HubError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: 'bad_request', message: (error as Error).message });
    }
    app.log.error(error);
    return reply.code(500).send({ error: 'internal_error', message: 'Unexpected server error.' });
  });

  const providerOf = (raw: unknown, reply: FastifyReply): ProviderId | undefined => {
    const id = ProviderIdSchema.safeParse(raw);
    if (id.success) return id.data;
    void reply.code(404).send({ error: 'provider_not_found', message: 'No such provider.' });
    return undefined;
  };
  const sessionIdOf = (params: unknown, reply: FastifyReply): string | undefined => {
    const id = IdParam.safeParse(params);
    if (id.success) return id.data.id;
    void reply.code(404).send({ error: 'session_not_found', message: 'No such conversation.' });
    return undefined;
  };

  /* ── providers ── */
  app.get(HUB_API.providers, owner, (_request, reply) => reply.send(service.providerViews()));

  app.put<{ Params: { provider: string } }>(
    `${HUB_API.providers}/:provider`,
    owner,
    (request, reply) => {
      const id = providerOf(request.params.provider, reply);
      if (!id) return reply;
      const body = parse(ProviderUpdateSchema, request.body, reply);
      if (!body) return reply;
      return reply.send(service.updateProvider(id, body));
    },
  );

  app.delete<{ Params: { provider: string } }>(
    `${HUB_API.providers}/:provider/key`,
    owner,
    (request, reply) => {
      const id = providerOf(request.params.provider, reply);
      if (!id) return reply;
      return reply.send(service.clearKey(id));
    },
  );

  app.get<{ Params: { provider: string } }>(
    `${HUB_API.providers}/:provider/models`,
    owner,
    async (request, reply) => {
      const id = providerOf(request.params.provider, reply);
      if (!id) return reply;
      const abort = new AbortController();
      request.raw.once('close', () => abort.abort());
      return reply.send(
        ModelListSchema.parse({ models: await service.listModels(id, abort.signal) }),
      );
    },
  );

  /* ── prices and telemetry ── */
  app.get(HUB_API.prices, owner, (_request, reply) =>
    reply.send(PriceListSchema.parse(store.listPrices())),
  );
  app.put(HUB_API.prices, owner, (request, reply) => {
    const body = parse(PriceSchema, request.body, reply);
    if (!body) return reply;
    store.putPrice(body);
    return reply.send(PriceListSchema.parse(store.listPrices()));
  });
  app.delete<{ Querystring: { provider?: string; model?: string } }>(
    HUB_API.prices,
    owner,
    (request, reply) => {
      const provider = providerOf(request.query.provider, reply);
      if (!provider) return reply;
      const model = request.query.model;
      if (!model)
        return reply.code(400).send({ error: 'invalid_request', message: 'model is required.' });
      store.deletePrice(provider, model);
      return reply.send(PriceListSchema.parse(store.listPrices()));
    },
  );
  app.get(HUB_API.usage, owner, (_request, reply) =>
    reply.send(UsageTotalsSchema.parse(store.telemetry())),
  );

  /* ── sessions ── */
  app.get(HUB_API.sessions, owner, (_request, reply) => reply.send(service.list()));

  app.post(HUB_API.sessions, owner, (request, reply) => {
    const body = parse(CreateSessionSchema, request.body, reply);
    if (!body) return reply;
    const created = service.create(body);
    return reply.code(201).send(SessionSchema.parse(service.get(created.id)));
  });

  app.get<{ Params: { id: string } }>(`${HUB_API.sessions}/:id`, owner, (request, reply) => {
    const id = sessionIdOf(request.params, reply);
    if (!id) return reply;
    return reply.send(SessionSchema.parse(service.get(id)));
  });

  app.patch<{ Params: { id: string } }>(`${HUB_API.sessions}/:id`, owner, (request, reply) => {
    const id = sessionIdOf(request.params, reply);
    if (!id) return reply;
    const body = parse(UpdateSessionSchema, request.body, reply);
    if (!body) return reply;
    service.update(id, body);
    return reply.send(SessionSchema.parse(service.get(id)));
  });

  app.delete<{ Params: { id: string } }>(`${HUB_API.sessions}/:id`, owner, (request, reply) => {
    const id = sessionIdOf(request.params, reply);
    if (!id) return reply;
    if (!service.remove(id)) throw new HubError(404, 'session_not_found', 'No such conversation.');
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>(
    `${HUB_API.sessions}/:id/messages`,
    owner,
    (request, reply) => {
      const id = sessionIdOf(request.params, reply);
      if (!id) return reply;
      const body = parse(SendMessageSchema, request.body, reply);
      if (!body) return reply;
      const { message, duplicate } = service.send(id, body);
      return reply.code(duplicate ? 200 : 202).send(message);
    },
  );

  app.post<{ Params: { id: string } }>(
    `${HUB_API.sessions}/:id/cancel`,
    owner,
    (request, reply) => {
      const id = sessionIdOf(request.params, reply);
      if (!id) return reply;
      return reply.code(202).send({ cancelled: service.cancel(id) });
    },
  );

  /** Server-sent events: `id:` is the event's sequence, so a browser resumes with Last-Event-ID. */
  app.get<{ Params: { id: string }; Querystring: { after?: string } }>(
    `${HUB_API.sessions}/:id/events`,
    owner,
    (request, reply) => {
      const id = sessionIdOf(request.params, reply);
      if (!id) return reply;
      const header = request.headers['last-event-id'];
      const after = Math.max(
        0,
        Number(request.query.after ?? (typeof header === 'string' ? header : '0')) || 0,
      );
      store.getSession(id); // a 404 must be answered normally, before the stream takes over
      const raw = reply.raw;
      let closed = false;
      const write = (chunk: string): void => {
        if (!closed) raw.write(chunk);
      };

      // Headers first: replayed events are written the moment we subscribe.
      reply.hijack();
      raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      const unsubscribe = service.subscribe(id, after, (event) => {
        write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      });
      if (!unsubscribe) {
        write(`event: ${HUB_RESYNC_EVENT}\ndata: {}\n\n`);
        closed = true;
        raw.end();
        return reply;
      }
      write(': connected\n\n');
      const heartbeat = setInterval(() => write(': keep-alive\n\n'), 15_000);
      raw.once('close', () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
      });
      return reply;
    },
  );
}
