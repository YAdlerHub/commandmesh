import type {
  ControlState,
  DeviceInfo,
  Message,
  Note,
  Pairing,
  ProviderInfo,
  Task,
  TaskInput,
  Workflow,
} from './contract.ts';
import type { RuntimeConfig, RuntimeDiff, RuntimeJob, ScrapeResult } from './contract.ts';

/** Error with the daemon's `{error, message}` envelope, or a transport-level description. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export function isOffline(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Unknown error';
}

const BASE = '/api/v1';

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      signal,
      cache: 'no-store',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(
      'unreachable',
      'No response from the daemon. It may not be running, or the port is blocked.',
      0,
    );
  }
  const text = await res.text();
  let json: unknown;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  if (!res.ok) {
    const env = (json ?? {}) as { error?: unknown; message?: unknown };
    const code = typeof env.error === 'string' ? env.error : 'http_error';
    const message =
      typeof env.message === 'string' && env.message
        ? env.message
        : `The daemon answered HTTP ${res.status}.`;
    throw new ApiError(code, message, res.status);
  }
  return json as T;
}

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/** Tolerates missing collections so a partially implemented daemon never crashes the UI. */
export function normalizeState(raw: unknown): ControlState {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    nodes: asArray(r['nodes']),
    tasks: asArray(r['tasks']),
    notes: asArray(r['notes']),
    messages: asArray(r['messages']),
    workflows: asArray(r['workflows']),
    devices: asArray(r['devices']),
  };
}

export const api = {
  async state(signal?: AbortSignal): Promise<ControlState> {
    return normalizeState(await request<unknown>('GET', '/state', undefined, signal));
  },
  pairing: () => request<Pairing>('POST', '/pairing', {}),
  revokeDevice: (id: string) =>
    request<unknown>('POST', `/devices/${encodeURIComponent(id)}/revoke`, {}),
  async providers(signal?: AbortSignal): Promise<ProviderInfo[]> {
    const res = await request<{ providers?: unknown }>('GET', '/providers', undefined, signal);
    return asArray<ProviderInfo>(res.providers).map((p) => ({
      ...p,
      models: asArray<string>(p.models),
    }));
  },
  chat: (input: { provider?: string; model?: string; prompt: string }) =>
    request<{ message: Message }>('POST', '/chat', input),
  createTask: (input: TaskInput) =>
    request<{ task?: Task } & Partial<Task>>('POST', '/tasks', input),
  decideTask: (id: string, decision: 'approve' | 'reject') =>
    request<unknown>('POST', `/tasks/${encodeURIComponent(id)}/decision`, { decision }),
  cancelTask: (id: string) =>
    request<unknown>('POST', `/tasks/${encodeURIComponent(id)}/cancel`, {}),
  createNote: (input: { title: string; body: string; sourceUrl?: string }) =>
    request<unknown>('POST', '/notes', input),
  async searchNotes(q: string, signal?: AbortSignal): Promise<Note[]> {
    const res = await request<unknown>(
      'GET',
      `/notes?q=${encodeURIComponent(q)}`,
      undefined,
      signal,
    );
    if (Array.isArray(res)) return res as Note[];
    return asArray<Note>((res as { notes?: unknown } | undefined)?.notes);
  },
  deleteNote: (id: string) => request<unknown>('DELETE', `/notes/${encodeURIComponent(id)}`),
  saveWorkflow: (input: Pick<Workflow, 'name' | 'nodes' | 'edges'> & { id?: string }) =>
    request<{ workflow?: Workflow } & Partial<Workflow>>('POST', '/workflows', input),
  runWorkflow: (id: string, nodeId?: string) =>
    request<unknown>('POST', `/workflows/${encodeURIComponent(id)}/run`, nodeId ? { nodeId } : {}),
  runtimeConfig: (signal?: AbortSignal) =>
    request<RuntimeConfig>('GET', '/runtime/config', undefined, signal),
  setProviderKey: (provider: string, key: string) =>
    request<unknown>('POST', `/runtime/keys/${encodeURIComponent(provider)}`, { key }),
  runtimeDiff: (signal?: AbortSignal) =>
    request<RuntimeDiff>('GET', '/runtime/diff', undefined, signal),
  runtimeAction: (id: string, action: 'install' | 'update') =>
    request<{ job: RuntimeJob }>('POST', '/runtime/actions', { id, action, confirmed: true }),
  runtimeJob: (id: string, signal?: AbortSignal) =>
    request<{ job: RuntimeJob }>(
      'GET',
      `/runtime/actions/${encodeURIComponent(id)}`,
      undefined,
      signal,
    ),
  pullModel: (name: string) =>
    request<{ job: RuntimeJob }>('POST', '/runtime/models/pull', { name, confirmed: true }),
  setWorkspace: (path: string) => request<unknown>('PUT', '/runtime/workspace', { path }),
  scrape: (url: string) => request<ScrapeResult>('POST', '/runtime/scrape', { url }),
};

export type { DeviceInfo };
