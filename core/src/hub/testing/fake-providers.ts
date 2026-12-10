import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for the five model providers, speaking each one's streaming wire format (Anthropic
 * Messages SSE, OpenAI and OpenRouter chat-completion SSE, Gemini streamGenerateContent SSE,
 * Ollama NDJSON). It exists because real providers need keys and a network this project's tests
 * do not have. It is written from each provider's public documentation and has NOT been checked
 * against the live services, so passing against it proves the daemon's own behaviour (parsing,
 * routing, cancelling, storing), not that a provider still speaks exactly this dialect.
 *
 * What a conversation does is chosen by words in the last user message:
 *   [fail:429] [fail:500] [fail:401]  answer with that HTTP error before any output
 *   [empty]                           stream no text at all
 *   [slow]                            send words slowly (about 2 per second), so Stop can be tried
 *   [break]                           send some text, then drop the connection
 *   [long] or the words "code example"  a longer answer with a fenced code block
 *   the word "slowly" (same as [slow])
 */

export type FakeProviderId = 'anthropic' | 'openai' | 'gemini' | 'openrouter' | 'ollama';

export interface FakeRequest {
  provider: FakeProviderId;
  method: string;
  path: string;
  /** Lower-cased header names. The credential headers are kept so tests can check where they go. */
  headers: Record<string, string>;
  body: unknown;
}

export interface FakeProviders {
  readonly origin: string;
  /** Base URL to give the daemon for each provider. */
  readonly baseUrls: Record<FakeProviderId, string>;
  readonly requests: FakeRequest[];
  /** Replace what the server accepts as a key (default: any non-empty key). */
  setKey(provider: FakeProviderId, key: string | null): void;
  /** Number of open response streams (to prove Stop closes them). */
  openStreams(): number;
  close(): Promise<void>;
}

export interface FakeOptions {
  /** Delay between words. Default 12 ms. */
  wordDelayMs?: number;
  port?: number;
}

const MODELS: Record<FakeProviderId, string[]> = {
  anthropic: ['fake-opus', 'fake-sonnet'],
  openai: ['fake-gpt', 'fake-mini'],
  gemini: ['fake-flash', 'fake-pro'],
  openrouter: ['fake/router-a', 'fake/router-b'],
  ollama: ['fake-llama:latest', 'fake-qwen:7b'],
};

const LONG_REPLY = [
  'Here is a small example you can run:',
  '',
  '```ts',
  'export function add(a: number, b: number): number {',
  '  return a + b;',
  '}',
  '```',
  '',
  'It adds two numbers and returns the sum.',
].join('\n');

function wordsOf(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        resolve(undefined);
      }
    });
  });
}

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

function lastUserText(provider: FakeProviderId, body: unknown): string {
  const b = rec(body);
  if (provider === 'gemini') {
    const contents = Array.isArray(b['contents']) ? (b['contents'] as unknown[]) : [];
    const last = rec(contents[contents.length - 1]);
    const parts = Array.isArray(last['parts']) ? (last['parts'] as unknown[]) : [];
    const text = rec(parts[0])['text'];
    return typeof text === 'string' ? text : '';
  }
  const messages = Array.isArray(b['messages']) ? (b['messages'] as unknown[]) : [];
  const users = messages.map(rec).filter((m) => m['role'] === 'user');
  const content = users[users.length - 1]?.['content'];
  return typeof content === 'string' ? content : '';
}

function turnCount(provider: FakeProviderId, body: unknown): number {
  const b = rec(body);
  const list = provider === 'gemini' ? b['contents'] : b['messages'];
  return Array.isArray(list) ? list.length : 0;
}

export async function startFakeProviders(options: FakeOptions = {}): Promise<FakeProviders> {
  const wordDelay = options.wordDelayMs ?? 12;
  const requests: FakeRequest[] = [];
  const keys: Partial<Record<FakeProviderId, string | null>> = {};
  let open = 0;

  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  const keyOf = (provider: FakeProviderId, headers: Record<string, string>): string | undefined => {
    if (provider === 'anthropic') return headers['x-api-key'];
    if (provider === 'gemini') return headers['x-goog-api-key'];
    if (provider === 'ollama') return 'none';
    return headers['authorization']?.replace(/^Bearer\s+/i, '');
  };

  const sendError = (res: ServerResponse, provider: FakeProviderId, status: number): void => {
    const message =
      status === 401
        ? 'invalid api key'
        : status === 429
          ? 'rate limit reached'
          : 'upstream failure';
    const payload =
      provider === 'ollama' ? { error: message } : { error: { type: 'fake_error', message } };
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(payload));
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://fake');
      const provider = url.pathname.split('/')[1] as FakeProviderId;
      if (!(provider in MODELS)) {
        res.writeHead(404).end();
        return;
      }
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) headers[k] = String(v);
      const body = req.method === 'POST' ? await readJson(req) : undefined;
      requests.push({ provider, method: req.method ?? 'GET', path: url.pathname, headers, body });

      const expected = keys[provider];
      const given = keyOf(provider, headers);
      const keyOk = provider === 'ollama' || (expected ? given === expected : Boolean(given));
      if (!keyOk) return sendError(res, provider, 401);

      // Model lists.
      if (req.method === 'GET') {
        const ids = MODELS[provider];
        let payload: unknown;
        if (provider === 'gemini') {
          payload = {
            models: ids.map((id) => ({
              name: `models/${id}`,
              supportedGenerationMethods: ['generateContent'],
            })),
          };
        } else if (provider === 'ollama') payload = { models: ids.map((name) => ({ name })) };
        else payload = { data: ids.map((id) => ({ id })) };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
        return;
      }

      const prompt = lastUserText(provider, body);
      const fail = /\[fail:(\d{3})\]/.exec(prompt);
      if (fail) return sendError(res, provider, Number(fail[1]));

      const reply = prompt.includes('[empty]')
        ? ''
        : /\[long\]|code example/i.test(prompt)
          ? LONG_REPLY
          : `You said: ${prompt.replace(/\[[a-z:0-9]+\]/g, '').trim() || '(nothing)'}`;
      const words = wordsOf(reply);
      const slow = /\[slow\]|slowly/i.test(prompt);
      const breakAfter = prompt.includes('[break]')
        ? Math.max(2, Math.floor(words.length / 2))
        : -1;
      const turns = turnCount(provider, body);
      const usage = {
        input: 8 + turns * 4,
        output: words.length,
        cached: turns >= 3 ? 8 : 0,
      };

      const sse = provider !== 'ollama';
      res.writeHead(200, {
        'content-type': sse ? 'text/event-stream' : 'application/x-ndjson',
        'cache-control': 'no-cache',
      });
      open++;
      let closed = false;
      res.on('close', () => {
        closed = true;
        open--;
      });
      const write = (data: unknown, event?: string): void => {
        if (closed) return;
        if (provider === 'ollama') res.write(`${JSON.stringify(data)}\n`);
        else res.write(`${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`);
      };

      if (provider === 'anthropic') {
        write(
          {
            type: 'message_start',
            message: {
              id: 'msg_fake',
              role: 'assistant',
              usage: {
                input_tokens: usage.input - usage.cached,
                cache_read_input_tokens: usage.cached,
                cache_creation_input_tokens: 0,
                output_tokens: 1,
              },
            },
          },
          'message_start',
        );
        write(
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          'content_block_start',
        );
        write({ type: 'ping' }, 'ping');
      }

      for (const [i, word] of words.entries()) {
        if (closed) return;
        if (i === breakAfter) {
          res.destroy();
          return;
        }
        await sleep(slow ? 500 : wordDelay);
        if (provider === 'anthropic') {
          write(
            { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: word } },
            'content_block_delta',
          );
        } else if (provider === 'gemini') {
          write({ candidates: [{ content: { role: 'model', parts: [{ text: word }] } }] });
        } else if (provider === 'ollama') {
          write({ model: 'fake', message: { role: 'assistant', content: word }, done: false });
        } else {
          write({ choices: [{ index: 0, delta: { content: word } }] });
        }
      }

      if (provider === 'anthropic') {
        write({ type: 'content_block_stop', index: 0 }, 'content_block_stop');
        write(
          {
            type: 'message_delta',
            delta: { stop_reason: 'end_turn' },
            usage: { output_tokens: usage.output },
          },
          'message_delta',
        );
        write({ type: 'message_stop' }, 'message_stop');
      } else if (provider === 'gemini') {
        write({
          candidates: [{ content: { role: 'model', parts: [{ text: '' }] }, finishReason: 'STOP' }],
          usageMetadata: {
            promptTokenCount: usage.input,
            candidatesTokenCount: usage.output,
            cachedContentTokenCount: usage.cached || undefined,
            totalTokenCount: usage.input + usage.output,
          },
        });
      } else if (provider === 'ollama') {
        write({
          model: 'fake',
          message: { role: 'assistant', content: '' },
          done: true,
          prompt_eval_count: usage.input,
          eval_count: usage.output,
        });
      } else {
        write({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
        write({
          choices: [],
          usage: {
            prompt_tokens: usage.input,
            completion_tokens: usage.output,
            prompt_tokens_details: { cached_tokens: usage.cached },
            // OpenRouter reports what the reply cost; OpenAI does not.
            ...(provider === 'openrouter' ? { cost: 0.000123 } : {}),
          },
        });
        if (!closed) res.write('data: [DONE]\n\n');
      }
      res.end();
    })();
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    baseUrls: {
      anthropic: `${origin}/anthropic`,
      openai: `${origin}/openai/v1`,
      gemini: `${origin}/gemini`,
      openrouter: `${origin}/openrouter/api/v1`,
      ollama: `${origin}/ollama`,
    },
    requests,
    setKey: (provider, key) => {
      keys[provider] = key;
    },
    openStreams: () => open,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
