import type { ModelInfo, ProviderId, Usage } from '@aetheros/shared';
import { parseNdjson, parseSse } from './stream.js';

/** One turn sent to a model. */
export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface StreamRequest {
  model: string;
  system: string | null;
  turns: readonly ChatTurn[];
  signal: AbortSignal;
}

/** What a provider produces while it answers. Usage may arrive before, between or after text. */
export type ProviderChunk =
  { type: 'text'; text: string } | { type: 'usage'; usage: Usage; costUsd?: number | null };

export type ProviderErrorKind =
  | 'not_configured'
  | 'auth'
  | 'rate_limit'
  | 'server'
  | 'network'
  | 'bad_request'
  | 'protocol'
  | 'empty'
  | 'timeout';

/** A failure with a stable kind, so the router can describe it without parsing messages. */
export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface ProviderContext {
  baseUrl: string;
  apiKey: string | undefined;
  fetch: typeof fetch;
}

export interface Adapter {
  readonly id: ProviderId;
  readonly defaultBaseUrl: string;
  readonly needsKey: boolean;
  listModels(ctx: ProviderContext, signal: AbortSignal): Promise<ModelInfo[]>;
  stream(ctx: ProviderContext, request: StreamRequest): AsyncGenerator<ProviderChunk>;
}

const trimSlash = (url: string): string => url.replace(/\/+$/, '');

function requireKey(adapter: Adapter, ctx: ProviderContext): string {
  if (ctx.apiKey) return ctx.apiKey;
  throw new ProviderError('not_configured', `No ${adapter.id} API key is saved.`);
}

/** Removes the key from text that came back from a server, in case it echoed the request. */
function scrub(text: string, secret: string | undefined): string {
  return secret ? text.split(secret).join('[key]') : text;
}

function kindForStatus(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server';
  return 'bad_request';
}

async function failure(response: Response, secret: string | undefined): Promise<ProviderError> {
  const raw = (await response.text().catch(() => '')).slice(0, 2000);
  let detail = raw.trim();
  try {
    const json = JSON.parse(raw) as { error?: unknown; message?: unknown };
    const err = json.error;
    if (typeof err === 'string') detail = err;
    else if (err && typeof err === 'object' && 'message' in err) {
      detail = text(err.message, '');
    } else if (typeof json.message === 'string') detail = json.message;
  } catch {
    /* plain text body */
  }
  const shown = scrub(detail, secret).slice(0, 300);
  return new ProviderError(
    kindForStatus(response.status),
    `HTTP ${response.status}${shown ? `: ${shown}` : ''}`,
    response.status,
  );
}

async function send(
  ctx: ProviderContext,
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Response> {
  let response: Response;
  try {
    response = await ctx.fetch(url, { ...init, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    const cause = (error as { cause?: { code?: string } }).cause;
    throw new ProviderError(
      'network',
      `Could not reach ${new URL(url).host}${cause?.code ? ` (${cause.code})` : ''}.`,
    );
  }
  if (!response.ok) throw await failure(response, ctx.apiKey);
  return response;
}

function bodyOf(response: Response): ReadableStream<Uint8Array> {
  if (!response.body) throw new ProviderError('protocol', 'The provider sent no body.');
  return response.body;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** A string value, or the fallback. Never stringifies objects. */
const text = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : fallback;

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;

function parseJson(text: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(text));
  } catch {
    throw new ProviderError('protocol', 'The provider sent a chunk that is not valid JSON.');
  }
}

async function listModelData(
  ctx: ProviderContext,
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  pick: (json: Record<string, unknown>) => string[],
): Promise<ModelInfo[]> {
  const response = await send(ctx, url, { headers }, signal);
  const json = asRecord(await response.json().catch(() => ({})));
  return [...new Set(pick(json))].sort().map((id) => ({ id }));
}

/* ── Anthropic Messages API ── */
export const anthropic: Adapter = {
  id: 'anthropic',
  defaultBaseUrl: 'https://api.anthropic.com',
  needsKey: true,
  listModels(ctx, signal) {
    const key = requireKey(anthropic, ctx);
    return listModelData(
      ctx,
      `${trimSlash(ctx.baseUrl)}/v1/models?limit=1000`,
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      signal,
      (json) => asArray(json['data']).flatMap((m) => str(asRecord(m)['id'])),
    );
  },
  async *stream(ctx, request) {
    const key = requireKey(anthropic, ctx);
    const response = await send(
      ctx,
      `${trimSlash(ctx.baseUrl)}/v1/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: request.model,
          // Required by the API. 8192 fits every current model; a longer reply is cut, not failed.
          max_tokens: 8192,
          stream: true,
          ...(request.system ? { system: request.system } : {}),
          messages: request.turns.map((t) => ({ role: t.role, content: t.content })),
        }),
      },
      request.signal,
    );
    let input: number | null = null;
    let cacheRead: number | null = null;
    let cacheWrite: number | null = null;
    let output: number | null = null;
    for await (const message of parseSse(bodyOf(response))) {
      const json = parseJson(message.data);
      const type = message.event ?? json['type'];
      if (type === 'error') {
        const err = asRecord(json['error']);
        throw new ProviderError(
          err['type'] === 'overloaded_error' ? 'server' : 'bad_request',
          `Provider error: ${scrub(text(err['message'], 'unknown'), ctx.apiKey).slice(0, 300)}`,
        );
      }
      if (type === 'message_start') {
        const usage = asRecord(asRecord(json['message'])['usage']);
        const fresh = num(usage['input_tokens']);
        cacheRead = num(usage['cache_read_input_tokens']);
        cacheWrite = num(usage['cache_creation_input_tokens']);
        // Anthropic reports fresh input apart from cache reads and writes; the total prompt is the sum.
        input = fresh === null ? null : fresh + (cacheRead ?? 0) + (cacheWrite ?? 0);
        output = num(usage['output_tokens']);
      } else if (type === 'content_block_delta') {
        const delta = asRecord(json['delta']);
        if (delta['type'] === 'text_delta' && typeof delta['text'] === 'string' && delta['text']) {
          yield { type: 'text', text: delta['text'] };
        }
      } else if (type === 'message_delta') {
        const out = num(asRecord(json['usage'])['output_tokens']);
        if (out !== null) output = out;
      }
    }
    if (input !== null || output !== null) {
      yield {
        type: 'usage',
        usage: {
          inputTokens: input,
          outputTokens: output,
          cacheReadTokens: cacheRead,
          cacheWriteTokens: cacheWrite,
        },
      };
    }
  },
};

/* ── OpenAI Chat Completions, also spoken by OpenRouter ── */
function openAiCompatible(
  id: 'openai' | 'openrouter',
  defaultBaseUrl: string,
  extraBody: Record<string, unknown>,
): Adapter {
  const adapter: Adapter = {
    id,
    defaultBaseUrl,
    needsKey: true,
    listModels(ctx, signal) {
      const key = requireKey(adapter, ctx);
      return listModelData(
        ctx,
        `${trimSlash(ctx.baseUrl)}/models`,
        { authorization: `Bearer ${key}` },
        signal,
        (json) => asArray(json['data']).flatMap((m) => str(asRecord(m)['id'])),
      );
    },
    async *stream(ctx, request) {
      const key = requireKey(adapter, ctx);
      const messages = [
        ...(request.system ? [{ role: 'system', content: request.system }] : []),
        ...request.turns.map((t) => ({ role: t.role, content: t.content })),
      ];
      const response = await send(
        ctx,
        `${trimSlash(ctx.baseUrl)}/chat/completions`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model: request.model,
            stream: true,
            stream_options: { include_usage: true },
            messages,
            ...extraBody,
          }),
        },
        request.signal,
      );
      for await (const message of parseSse(bodyOf(response))) {
        if (message.data === '[DONE]') break;
        const json = parseJson(message.data);
        const err = json['error'];
        if (err) {
          throw new ProviderError(
            'server',
            `Provider error: ${scrub(text(asRecord(err)['message'], 'unknown'), ctx.apiKey).slice(0, 300)}`,
          );
        }
        const choice = asRecord(asArray(json['choices'])[0]);
        const content = asRecord(choice['delta'])['content'];
        if (typeof content === 'string' && content) yield { type: 'text', text: content };
        const usage = json['usage'];
        if (usage && typeof usage === 'object') {
          const u = asRecord(usage);
          const cost = u['cost'];
          yield {
            type: 'usage',
            usage: {
              inputTokens: num(u['prompt_tokens']),
              outputTokens: num(u['completion_tokens']),
              cacheReadTokens: num(asRecord(u['prompt_tokens_details'])['cached_tokens']),
              cacheWriteTokens: num(asRecord(u['prompt_tokens_details'])['cache_write_tokens']),
            },
            // Only OpenRouter reports what a reply cost; the others have no such field.
            ...(typeof cost === 'number' && cost >= 0 ? { costUsd: cost } : {}),
          };
        }
      }
    },
  };
  return adapter;
}

export const openai = openAiCompatible('openai', 'https://api.openai.com/v1', {});
export const openrouter = openAiCompatible('openrouter', 'https://openrouter.ai/api/v1', {
  usage: { include: true },
});

/* ── Google Gemini (Generative Language API) ── */
export const gemini: Adapter = {
  id: 'gemini',
  defaultBaseUrl: 'https://generativelanguage.googleapis.com',
  needsKey: true,
  listModels(ctx, signal) {
    const key = requireKey(gemini, ctx);
    return listModelData(
      ctx,
      `${trimSlash(ctx.baseUrl)}/v1beta/models?pageSize=1000`,
      { 'x-goog-api-key': key },
      signal,
      (json) =>
        asArray(json['models']).flatMap((m) => {
          const rec = asRecord(m);
          const methods = asArray(rec['supportedGenerationMethods']);
          if (methods.length > 0 && !methods.includes('generateContent')) return [];
          return str(rec['name']).map((n) => n.replace(/^models\//, ''));
        }),
    );
  },
  async *stream(ctx, request) {
    const key = requireKey(gemini, ctx);
    const response = await send(
      ctx,
      `${trimSlash(ctx.baseUrl)}/v1beta/models/${encodeURIComponent(request.model)}:streamGenerateContent?alt=sse`,
      {
        method: 'POST',
        // The key goes in a header, never the URL, so it cannot end up in an access log.
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          ...(request.system ? { systemInstruction: { parts: [{ text: request.system }] } } : {}),
          contents: request.turns.map((t) => ({
            role: t.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: t.content }],
          })),
        }),
      },
      request.signal,
    );
    let latest: Usage | undefined;
    for await (const message of parseSse(bodyOf(response))) {
      const json = parseJson(message.data);
      if (json['error']) {
        throw new ProviderError(
          'server',
          `Provider error: ${scrub(text(asRecord(json['error'])['message'], 'unknown'), ctx.apiKey).slice(0, 300)}`,
        );
      }
      const candidate = asRecord(asArray(json['candidates'])[0]);
      for (const part of asArray(asRecord(candidate['content'])['parts'])) {
        const text = asRecord(part)['text'];
        if (typeof text === 'string' && text) yield { type: 'text', text };
      }
      const meta = asRecord(json['usageMetadata']);
      if (Object.keys(meta).length > 0) {
        latest = {
          inputTokens: num(meta['promptTokenCount']),
          // Thinking tokens are billed as output but reported separately.
          outputTokens:
            num(meta['candidatesTokenCount']) === null && num(meta['thoughtsTokenCount']) === null
              ? null
              : (num(meta['candidatesTokenCount']) ?? 0) + (num(meta['thoughtsTokenCount']) ?? 0),
          cacheReadTokens: num(meta['cachedContentTokenCount']),
          cacheWriteTokens: null,
        };
      }
    }
    if (latest) yield { type: 'usage', usage: latest };
  },
};

/* ── Ollama native API (local) ── */
export const ollama: Adapter = {
  id: 'ollama',
  defaultBaseUrl: 'http://127.0.0.1:11434',
  needsKey: false,
  listModels(ctx, signal) {
    return listModelData(ctx, `${trimSlash(ctx.baseUrl)}/api/tags`, {}, signal, (json) =>
      asArray(json['models']).flatMap((m) => str(asRecord(m)['name'])),
    );
  },
  async *stream(ctx, request) {
    const response = await send(
      ctx,
      `${trimSlash(ctx.baseUrl)}/api/chat`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: request.model,
          stream: true,
          messages: [
            ...(request.system ? [{ role: 'system', content: request.system }] : []),
            ...request.turns.map((t) => ({ role: t.role, content: t.content })),
          ],
        }),
      },
      request.signal,
    );
    for await (const raw of parseNdjson(bodyOf(response))) {
      const json = asRecord(raw);
      if (typeof json['error'] === 'string') {
        throw new ProviderError('server', `Provider error: ${json['error'].slice(0, 300)}`);
      }
      const content = asRecord(json['message'])['content'];
      if (typeof content === 'string' && content) yield { type: 'text', text: content };
      if (json['done'] === true) {
        yield {
          type: 'usage',
          usage: {
            inputTokens: num(json['prompt_eval_count']),
            outputTokens: num(json['eval_count']),
            cacheReadTokens: null,
            cacheWriteTokens: null,
          },
        };
      }
    }
  },
};

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function str(value: unknown): string[] {
  return typeof value === 'string' && value ? [value] : [];
}

export const ADAPTERS: Readonly<Record<ProviderId, Adapter>> = {
  anthropic,
  openai,
  gemini,
  openrouter,
  ollama,
};
