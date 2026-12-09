import type { FastifyInstance, RawServerBase } from 'fastify';
import { ZodError } from 'zod';

export class ControlError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export function installErrors<S extends RawServerBase>(app: FastifyInstance<S>) {
  app.setErrorHandler((error: unknown, _req, reply) => {
    if (error instanceof ControlError)
      return reply.code(error.status).send({ error: error.code, message: error.message });
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      return reply
        .code(400)
        .send({
          error: 'invalid_input',
          message: `Invalid ${issue?.path.join('.') || 'request'}.`,
        });
    }
    if (
      error &&
      typeof error === 'object' &&
      'statusCode' in error &&
      typeof error.statusCode === 'number' &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    )
      return reply
        .code(error.statusCode)
        .send({ error: 'invalid_request', message: 'Request could not be accepted.' });
    return reply
      .code(500)
      .send({ error: 'internal_error', message: 'The operation could not be completed.' });
  });
}
