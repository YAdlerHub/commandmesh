import {
  AGENT_API,
  AGENT_RESYNC_EVENT,
  AgentDefinitionSchema,
  AgentSessionDetailSchema,
  AgentSessionSchema,
  AnswerPermissionSchema,
  AuthenticateSchema,
  CreateAgentDefinitionSchema,
  CreateAgentSessionSchema,
  SendPromptSchema,
} from '@aetheros/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z, type ZodType } from 'zod';
import type { Auth } from '../auth.js';
import { AgentError, type AgentRegistry } from './registry.js';
import type { AgentService } from './service.js';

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

const SessionParam = z.object({ id: z.uuid() });
const AnswerParams = z.object({ id: z.uuid(), requestId: z.string().min(1).max(200) });

interface Deps {
  service: AgentService;
  registry: AgentRegistry;
  auth: Auth;
}

export function registerAgentRoutes(root: FastifyInstance, deps: Deps): void {
  // A scope of its own, so this module's error handler does not replace the mesh's.
  root.register((app, _options, done) => {
    addRoutes(app, deps);
    done();
  });
}

function addRoutes(app: FastifyInstance, { service, registry, auth }: Deps): void {
  const owner = { preHandler: auth.requireOwner };

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AgentError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: 'bad_request', message: (error as Error).message });
    }
    app.log.error(error);
    return reply.code(500).send({ error: 'internal_error', message: 'Unexpected server error.' });
  });

  const sessionId = (params: unknown, reply: FastifyReply): string | undefined => {
    const id = SessionParam.safeParse(params);
    if (id.success) return id.data.id;
    void reply.code(404).send({ error: 'session_not_found', message: 'No such agent session.' });
    return undefined;
  };

  /* ── agents ── */
  app.get(AGENT_API.agents, owner, (_request, reply) =>
    reply.send(AgentDefinitionSchema.array().parse(registry.list())),
  );

  app.post(AGENT_API.agents, owner, (request, reply) => {
    const body = parse(CreateAgentDefinitionSchema, request.body, reply);
    if (!body) return reply;
    return reply.code(201).send(AgentDefinitionSchema.parse(registry.add(body)));
  });

  app.delete<{ Params: { id: string } }>(`${AGENT_API.agents}/:id`, owner, (request, reply) => {
    if (!registry.remove(request.params.id)) {
      throw new AgentError(404, 'agent_not_found', 'No such agent.');
    }
    return reply.code(204).send();
  });

  /* ── sessions ── */
  app.get(AGENT_API.sessions, owner, (_request, reply) =>
    reply.send(AgentSessionSchema.array().parse(service.list())),
  );

  app.post(AGENT_API.sessions, owner, (request, reply) => {
    const body = parse(CreateAgentSessionSchema, request.body, reply);
    if (!body) return reply;
    return reply.code(201).send(AgentSessionDetailSchema.parse(service.create(body)));
  });

  app.get<{ Params: { id: string } }>(`${AGENT_API.sessions}/:id`, owner, (request, reply) => {
    const id = sessionId(request.params, reply);
    if (!id) return reply;
    return reply.send(AgentSessionDetailSchema.parse(service.get(id)));
  });

  /** Ends the agent but keeps the transcript. */
  app.post<{ Params: { id: string } }>(
    `${AGENT_API.sessions}/:id/stop`,
    owner,
    (request, reply) => {
      const id = sessionId(request.params, reply);
      if (!id) return reply;
      return reply.send(AgentSessionSchema.parse(service.stop(id)));
    },
  );

  app.delete<{ Params: { id: string } }>(`${AGENT_API.sessions}/:id`, owner, (request, reply) => {
    const id = sessionId(request.params, reply);
    if (!id) return reply;
    if (!service.remove(id)) {
      throw new AgentError(404, 'session_not_found', 'No such agent session.');
    }
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>(
    `${AGENT_API.sessions}/:id/authenticate`,
    owner,
    (request, reply) => {
      const id = sessionId(request.params, reply);
      if (!id) return reply;
      const body = parse(AuthenticateSchema, request.body, reply);
      if (!body) return reply;
      return reply
        .code(202)
        .send(AgentSessionSchema.parse(service.authenticate(id, body.methodId)));
    },
  );

  app.post<{ Params: { id: string } }>(
    `${AGENT_API.sessions}/:id/prompts`,
    owner,
    (request, reply) => {
      const id = sessionId(request.params, reply);
      if (!id) return reply;
      const body = parse(SendPromptSchema, request.body, reply);
      if (!body) return reply;
      const { duplicate } = service.send(id, body);
      return reply.code(duplicate ? 200 : 202).send({ id: body.id });
    },
  );

  app.post<{ Params: { id: string } }>(
    `${AGENT_API.sessions}/:id/cancel`,
    owner,
    (request, reply) => {
      const id = sessionId(request.params, reply);
      if (!id) return reply;
      return reply.code(202).send(service.cancel(id));
    },
  );

  app.post<{ Params: { id: string; requestId: string } }>(
    `${AGENT_API.sessions}/:id/approvals/:requestId`,
    owner,
    (request, reply) => {
      const params = AnswerParams.safeParse(request.params);
      if (!params.success) {
        return reply.code(404).send({ error: 'approval_not_found', message: 'No such approval.' });
      }
      const body = parse(AnswerPermissionSchema, request.body, reply);
      if (!body) return reply;
      const { item, duplicate } = service.answer(
        params.data.id,
        params.data.requestId,
        body.optionId,
      );
      return reply.code(duplicate ? 200 : 202).send(item);
    },
  );

  /** Server-sent events: `id:` is the event's sequence, so a browser resumes with Last-Event-ID. */
  app.get<{ Params: { id: string }; Querystring: { after?: string } }>(
    `${AGENT_API.sessions}/:id/events`,
    owner,
    (request, reply) => {
      const id = sessionId(request.params, reply);
      if (!id) return reply;
      const header = request.headers['last-event-id'];
      const after = Math.max(
        0,
        Number(request.query.after ?? (typeof header === 'string' ? header : '0')) || 0,
      );
      service.get(id); // a 404 must be answered normally, before the stream takes over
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
      const unsubscribe = service.subscribe(id, after, {
        send: (event) => {
          write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        },
        gone: () => {
          write(`event: ${AGENT_RESYNC_EVENT}\ndata: {}\n\n`);
          closed = true;
          raw.end();
        },
      });
      if (!unsubscribe) {
        write(`event: ${AGENT_RESYNC_EVENT}\ndata: {}\n\n`);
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
