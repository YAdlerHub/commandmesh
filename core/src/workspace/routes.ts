import {
  WORKSPACE_API,
  WorkspaceCommandRequestSchema,
  WorkspaceSnapshotSchema,
} from '@aetheros/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Auth } from '../auth.js';
import { WorkspaceError, type WorkspaceStore } from './store.js';

export function registerWorkspaceRoutes(
  app: FastifyInstance,
  deps: { store: WorkspaceStore; auth: Auth },
): void {
  const { store, auth } = deps;
  const owner = { preHandler: auth.requireOwner };

  app.get(WORKSPACE_API.snapshot, owner, (_request, reply) => {
    reply.header('cache-control', 'no-store');
    try {
      return reply.send(WorkspaceSnapshotSchema.parse(store.snapshot()));
    } catch (error) {
      return sendError(reply, error);
    }
  });

  app.post(WORKSPACE_API.commands, owner, (request, reply) => {
    const parsed = WorkspaceCommandRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid_request',
        message: parsed.error.issues
          .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
          .join('; '),
      });
    }
    try {
      return reply.send(WorkspaceSnapshotSchema.parse(store.apply(parsed.data.commands)));
    } catch (error) {
      return sendError(reply, error);
    }
  });
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof WorkspaceError) {
    return reply.code(error.status).send({ error: error.code, message: error.message });
  }
  throw error;
}
