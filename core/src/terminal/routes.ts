import {
  CreateTerminalSchema,
  ShellListSchema,
  TERMINAL_API,
  TERMINAL_CLOSE,
  TerminalClientMessageSchema,
  TerminalListSchema,
  TerminalSessionSchema,
} from '@aetheros/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z, type ZodType } from 'zod';
import type { Auth } from '../auth.js';
import type { HostPolicy } from '../security.js';
import { TerminalError, type TerminalService } from './service.js';

const IdParam = z.object({ id: z.uuid() });

/** A page this far behind is closed and asked to reconnect, rather than buffered without limit. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;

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

export function registerTerminalRoutes(
  root: FastifyInstance,
  deps: { service: TerminalService; auth: Auth; policy: HostPolicy },
): void {
  // A scope of its own, so this error handler does not replace the others.
  root.register((app, _options, done) => {
    addRoutes(app, deps);
    done();
  });
}

function addRoutes(
  app: FastifyInstance,
  deps: { service: TerminalService; auth: Auth; policy: HostPolicy },
): void {
  const { service, auth, policy } = deps;
  const owner = { preHandler: auth.requireOwner };

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof TerminalError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.code(status).send({ error: 'bad_request', message: (error as Error).message });
    }
    app.log.error(error);
    return reply.code(500).send({ error: 'internal_error', message: 'Unexpected server error.' });
  });

  const idOf = (params: unknown, reply: FastifyReply): string | undefined => {
    const id = IdParam.safeParse(params);
    if (id.success) return id.data.id;
    void reply.code(404).send({ error: 'terminal_not_found', message: 'No such terminal.' });
    return undefined;
  };

  app.get(TERMINAL_API.shells, owner, (_request, reply) =>
    reply.send(ShellListSchema.parse(service.shells())),
  );

  app.get(TERMINAL_API.sessions, owner, (_request, reply) =>
    reply.send(TerminalListSchema.parse(service.list())),
  );

  app.post(TERMINAL_API.sessions, owner, (request, reply) => {
    const body = parse(CreateTerminalSchema, request.body ?? {}, reply);
    if (!body) return reply;
    return reply.code(201).send(TerminalSessionSchema.parse(service.create(body)));
  });

  app.get<{ Params: { id: string } }>(`${TERMINAL_API.sessions}/:id`, owner, (request, reply) => {
    const id = idOf(request.params, reply);
    if (!id) return reply;
    const session = service.get(id);
    if (!session) {
      return reply.code(404).send({ error: 'terminal_not_found', message: 'No such terminal.' });
    }
    return reply.send(TerminalSessionSchema.parse(session));
  });

  /** Ends the process; the terminal stays, with its output, until it is removed. */
  app.post<{ Params: { id: string } }>(
    `${TERMINAL_API.sessions}/:id/kill`,
    owner,
    (request, reply) => {
      const id = idOf(request.params, reply);
      if (!id) return reply;
      if (!service.kill(id)) {
        return reply.code(404).send({ error: 'terminal_not_found', message: 'No such terminal.' });
      }
      return reply.code(202).send(TerminalSessionSchema.parse(service.get(id)));
    },
  );

  app.delete<{ Params: { id: string } }>(
    `${TERMINAL_API.sessions}/:id`,
    owner,
    (request, reply) => {
      const id = idOf(request.params, reply);
      if (!id) return reply;
      if (!service.remove(id)) {
        return reply.code(404).send({ error: 'terminal_not_found', message: 'No such terminal.' });
      }
      return reply.code(204).send();
    },
  );

  /* ── the socket: one per page following a terminal ── */
  app.get<{ Params: { id: string }; Querystring: { after?: string } }>(
    '/ws/terminal/:id',
    {
      websocket: true,
      preValidation: async (request, reply) => {
        // The same two checks as the UI socket: the owner, and a page from this very address.
        if (!auth.isOwner(request)) {
          return reply
            .code(401)
            .send({ error: 'unauthorized', message: 'Owner authentication required.' });
        }
        if (!policy.isSameAllowedOrigin(request.headers.origin, request.headers.host)) {
          return reply
            .code(403)
            .send({ error: 'bad_origin', message: 'Cross-origin socket refused.' });
        }
      },
    },
    (socket, request) => {
      const id = IdParam.safeParse(request.params);
      const afterRaw = request.query.after;
      const after =
        afterRaw !== undefined && /^\d{1,15}$/.test(afterRaw) ? Number(afterRaw) : undefined;

      const unsubscribe = id.success
        ? service.subscribe(id.data.id, after, {
            send: (message) => {
              if (socket.readyState !== socket.OPEN) return;
              if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
                socket.close(TERMINAL_CLOSE.slow, 'Too far behind; reconnect.');
                return;
              }
              socket.send(JSON.stringify(message));
            },
            gone: () => socket.close(TERMINAL_CLOSE.gone, 'Terminal removed.'),
          })
        : undefined;

      if (!id.success || !unsubscribe) {
        socket.close(TERMINAL_CLOSE.gone, 'No such terminal.');
        return;
      }
      const terminalId = id.data.id;

      socket.on('message', (raw: Buffer) => {
        let json: unknown;
        try {
          json = JSON.parse(raw.toString('utf8'));
        } catch {
          socket.close(1008, 'Not JSON.');
          return;
        }
        const message = TerminalClientMessageSchema.safeParse(json);
        if (!message.success) {
          socket.close(1008, 'Unknown message.');
          return;
        }
        if (message.data.type === 'input') service.write(terminalId, message.data.data);
        else service.resize(terminalId, message.data.cols, message.data.rows);
      });
      socket.on('close', unsubscribe);
      socket.on('error', () => socket.terminate());
    },
  );
}
