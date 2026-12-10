import {
  CommitBodySchema,
  CwdBodySchema,
  DiffQuerySchema,
  GIT_API,
  GitBranchesSchema,
  GitCommitResultSchema,
  GitDiffSchema,
  GitInfoSchema,
  GitPullRequestResultSchema,
  GitPushResultSchema,
  GitStatusSchema,
  PathsBodySchema,
  PullRequestBodySchema,
  StatusQuerySchema,
  SwitchBodySchema,
} from '@aetheros/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodType } from 'zod';
import type { Auth } from '../auth.js';
import { GitError, type GitService } from './service.js';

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

export function registerGitRoutes(
  root: FastifyInstance,
  deps: { service: GitService; auth: Auth },
): void {
  root.register((app, _options, done) => {
    const { service, auth } = deps;
    const owner = { preHandler: auth.requireOwner };

    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof GitError) {
        return reply.code(error.status).send({ error: error.code, message: error.message });
      }
      const status = (error as { statusCode?: number }).statusCode;
      if (status && status < 500) {
        return reply.code(status).send({ error: 'bad_request', message: (error as Error).message });
      }
      app.log.error(error);
      return reply.code(500).send({ error: 'internal_error', message: 'Unexpected server error.' });
    });

    app.get(GIT_API.info, owner, async (_request, reply) =>
      reply.send(GitInfoSchema.parse(await service.info())),
    );

    app.get(GIT_API.status, owner, async (request, reply) => {
      const q = parse(StatusQuerySchema, request.query, reply);
      if (!q) return reply;
      return reply.send(GitStatusSchema.parse(await service.status(q.cwd)));
    });

    app.get(GIT_API.diff, owner, async (request, reply) => {
      const q = parse(DiffQuerySchema, request.query, reply);
      if (!q) return reply;
      return reply.send(GitDiffSchema.parse(await service.diff(q.cwd, q.path, q.area)));
    });

    app.post(GIT_API.stage, owner, async (request, reply) => {
      const b = parse(PathsBodySchema, request.body, reply);
      if (!b) return reply;
      await service.stage(b.cwd, b.paths);
      return reply.code(204).send();
    });

    app.post(GIT_API.unstage, owner, async (request, reply) => {
      const b = parse(PathsBodySchema, request.body, reply);
      if (!b) return reply;
      await service.unstage(b.cwd, b.paths);
      return reply.code(204).send();
    });

    app.post(GIT_API.commit, owner, async (request, reply) => {
      const b = parse(CommitBodySchema, request.body, reply);
      if (!b) return reply;
      return reply
        .code(201)
        .send(GitCommitResultSchema.parse(await service.commit(b.cwd, b.message)));
    });

    app.get(GIT_API.branches, owner, async (request, reply) => {
      const q = parse(StatusQuerySchema, request.query, reply);
      if (!q) return reply;
      return reply.send(GitBranchesSchema.parse(await service.branches(q.cwd)));
    });

    app.post(GIT_API.switchBranch, owner, async (request, reply) => {
      const b = parse(SwitchBodySchema, request.body, reply);
      if (!b) return reply;
      await service.switchBranch(b.cwd, b.name, b.create);
      return reply.code(204).send();
    });

    app.post(GIT_API.push, owner, async (request, reply) => {
      const b = parse(CwdBodySchema, request.body, reply);
      if (!b) return reply;
      return reply.send(GitPushResultSchema.parse({ output: await service.push(b.cwd) }));
    });

    app.post(GIT_API.pullRequest, owner, async (request, reply) => {
      const b = parse(PullRequestBodySchema, request.body, reply);
      if (!b) return reply;
      const url = await service.pullRequest(b.cwd, {
        title: b.title,
        body: b.body,
        draft: b.draft,
      });
      return reply.code(201).send(GitPullRequestResultSchema.parse({ url }));
    });

    done();
  });
}
