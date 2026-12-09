import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import {
  ChatInputSchema,
  NoteInputSchema,
  TaskDecisionSchema,
  TaskInputSchema,
  WorkflowInputSchema,
  type ControlState,
  type Message,
  type NodeInfo,
  type Note,
  type Task,
  type Workflow,
} from '@aetheros/shared';
import type { FastifyInstance, RawServerBase } from 'fastify';
import { z } from 'zod';
import { ControlError, installErrors } from './control-errors.js';
import { Jobs } from './control-jobs.js';
import { Mesh, type MeshOptions } from './mesh.js';
import { scanInventory } from './runtime/inventory.js';
import { createProviders } from './runtime/providers.js';
import { registerRuntime } from './runtime/routes.js';
import { Store } from './store.js';

export interface ControlOptions extends MeshOptions {
  workspaceDir: string;
  inventory?: () => Promise<NodeInfo>;
}
const now = () => new Date().toISOString();
const runInput = z.object({ nodeId: z.string().min(1).max(128).optional() });

/** Desktop is an OS-local authority. Never rely on a Host string alone (DNS rebinding), nor on
 * CORS alone (cross-site form submissions can otherwise trigger privileged actions). */
export function guardDesktop(app: FastifyInstance) {
  app.addHook('onRequest', (req, reply, done) => {
    const host = req.headers.host ?? '';
    const address = req.raw.socket.remoteAddress;
    if (
      (address && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) ||
      !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(host)
    )
      return done(
        new ControlError(403, 'desktop_only', 'Desktop API requires a loopback connection.'),
      );
    if (req.headers.origin !== undefined && req.headers.origin !== 'http://' + host)
      return done(new ControlError(403, 'cross_origin', 'Cross-origin access is disabled.'));
    if (req.headers['sec-fetch-site'] === 'cross-site')
      return done(new ControlError(403, 'cross_origin', 'Cross-site access is disabled.'));
    if (
      ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) &&
      req.method !== 'DELETE' &&
      !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')
    )
      return done(new ControlError(415, 'json_required', 'Send an application/json body.'));
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    reply
      .header('x-content-type-options', 'nosniff')
      .header('x-frame-options', 'DENY')
      .header('referrer-policy', 'no-referrer');
    done();
  });
}

export async function registerControl(app: FastifyInstance, options: ControlOptions) {
  installErrors(app);
  guardDesktop(app);
  mkdirSync(options.workspaceDir, { recursive: true });
  const store = new Store(options.dataDir);
  const scan = options.inventory ?? (() => scanInventory(true));
  let cached: { at: number; value: Promise<NodeInfo> } | undefined;
  const local = () => {
    if (!cached || Date.now() - cached.at > 15_000) {
      cached = {
        at: Date.now(),
        value: scan().catch((err: unknown) => {
          cached = undefined;
          throw err;
        }),
      };
    }
    return cached.value;
  };
  const providers = createProviders(options);
  const mesh = new Mesh(store, options, (mobile) => common(mobile, true));
  const jobs = new Jobs(store, mesh, scan);
  let mobileChats = 0,
    desktopChats = 0;
  const history = (mobile: boolean) =>
    store
      .list<Message>('messages')
      .filter(
        (message) => !mobile || message.provider === 'local' || message.provider === 'ollama',
      );
  async function state(mobile: boolean): Promise<ControlState> {
    return {
      nodes: [
        { ...(await local()), online: true },
        ...store.list<NodeInfo>('nodes').map((n) => ({ ...n, online: mesh.online(n.id) })),
      ],
      tasks: store.list<Task>('tasks'),
      notes: store.list<Note>('notes'),
      messages: history(mobile),
      workflows: store.list<Workflow>('workflows'),
      devices: mobile ? [] : store.devices(),
    };
  }
  function common<S extends RawServerBase>(server: FastifyInstance<S>, mobile: boolean) {
    const p = mobile ? '/api/v1/mobile' : '/api/v1';
    server.get(p + '/state', () => state(mobile));
    server.post(p + '/chat', async (req) => {
      const input = ChatInputSchema.parse(req.body);
      if (mobile && !['local', 'ollama'].includes(input.provider ?? 'local'))
        throw new ControlError(403, 'provider_scope', 'Mobile chat is limited to local providers.');
      if (mobile && input.prompt.length > 4000)
        throw new ControlError(
          400,
          'prompt_limit',
          'Mobile prompts are limited to 4,000 characters.',
        );
      if (mobile ? mobileChats >= 1 : desktopChats >= 4)
        throw new ControlError(429, 'busy', 'Another chat is in progress; try again shortly.');
      if (mobile) mobileChats++;
      else desktopChats++;
      try {
        const tasks = store.list<Task>('tasks');
        const result = await providers.chat(
          input,
          {
            notes: store.list('notes').length,
            tasks: tasks.length,
            pending: tasks.filter((t) => t.status === 'pending_approval').length,
            history: history(mobile).slice(-24),
          },
          { mobile, signal: AbortSignal.timeout(120_000) },
        );
        const question: Message = {
          id: randomUUID(),
          role: 'user',
          text: input.prompt,
          provider: result.provider,
          model: result.model,
          createdAt: now(),
        };
        const message: Message = {
          id: randomUUID(),
          role: 'assistant',
          text: result.text,
          provider: result.provider,
          model: result.model,
          usage: result.usage,
          createdAt: now(),
        };
        store.transaction(() => {
          store.put('messages', question);
          store.put('messages', message);
        });
        mesh.changed();
        return { message };
      } finally {
        if (mobile) mobileChats--;
        else desktopChats--;
      }
    });
    server.post(p + '/tasks', async (req) => ({
      task: await jobs.create(TaskInputSchema.parse(req.body)),
    }));
    server.post<{ Params: { id: string } }>(p + '/tasks/:id/decision', (req) => ({
      task: jobs.decide(req.params.id, TaskDecisionSchema.parse(req.body).decision),
    }));
    server.post<{ Params: { id: string } }>(p + '/tasks/:id/cancel', (req) => ({
      task: jobs.cancel(req.params.id),
    }));
    server.post<{ Params: { id: string } }>(p + '/workflows/:id/run', async (req) => ({
      task: await jobs.run(req.params.id, runInput.parse(req.body ?? {}).nodeId),
    }));
    server.get(p + '/notes', (req) => ({
      notes: store.search(z.object({ q: z.string().max(512).optional() }).parse(req.query).q ?? ''),
    }));
    server.post(p + '/notes', (req) => {
      const note: Note = {
        ...NoteInputSchema.parse(req.body),
        id: randomUUID(),
        createdAt: now(),
        updatedAt: now(),
      };
      store.note(note);
      mesh.changed();
      return { note };
    });
  }
  common(app, false);
  app.get('/api/v1/providers', () => providers.list());
  app.post('/api/v1/workflows', (req) => ({
    workflow: jobs.workflow(WorkflowInputSchema.parse(req.body)),
  }));
  app.delete<{ Params: { id: string } }>('/api/v1/notes/:id', (req) => {
    if (!store.deleteNote(req.params.id))
      throw new ControlError(404, 'not_found', 'Note not found.');
    mesh.changed();
    return { ok: true };
  });
  app.post('/api/v1/pairing', () => mesh.bundle('mobile'));
  app.post('/api/v1/node/pairing', () => mesh.bundle('node'));
  app.post<{ Params: { id: string } }>('/api/v1/devices/:id/revoke', (req) => {
    mesh.revoke(req.params.id);
    return { ok: true };
  });
  await registerRuntime(app, {
    providers,
    workspaceDir: options.workspaceDir,
    dataDir: options.dataDir,
  });
  app.addHook('onClose', async () => {
    await jobs.close();
    await mesh.close();
    store.close();
  });
  // Persist previous opt-in across restarts only when there are still paired clients. If an
  // address is temporarily unavailable the desktop still starts; issuing a bundle retries.
  if (store.devices().length) await mesh.start().catch(() => undefined);
}
