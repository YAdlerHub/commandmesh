import { ollamaModels, ollamaOrigin, resolveCommand, runCommand } from '@aetheros/local-runtime';
import type {
  ChatInput,
  CloudProviderId,
  Message,
  ProviderId,
  ProviderInfo,
} from '@aetheros/shared';
import { ControlError } from '../control-errors.js';
import { Vault } from './vault.js';

type Context = { notes: number; tasks: number; pending: number; history?: Message[] };
type Settings = { mobile?: boolean; signal?: AbortSignal };
type Turn = { role: 'user' | 'assistant'; content: string };
type Result = { provider: ProviderId; model?: string; text: string; usage?: Message['usage'] };

const cloud = {
  openai: ['OpenAI API', 'gpt-6.2-sol', 'https://api.openai.com/v1/responses'],
  anthropic: ['Anthropic API', 'claude-sonnet-5-5', 'https://api.anthropic.com/v1/messages'],
  gemini: [
    'Gemini API',
    'gemini-3.8-flash',
    'https://generativelanguage.googleapis.com/v1beta/models/',
  ],
  openrouter: ['OpenRouter', 'openai/gpt-5-mini', 'https://openrouter.ai/api/v1/chat/completions'],
} as const satisfies Record<CloudProviderId, readonly [string, string, string]>;

const cli = {
  'codex-cli': ['codex', 'Codex CLI', 'Uses your signed-in Codex CLI in read-only mode.'],
  'claude-cli': [
    'claude',
    'Claude Code',
    'Uses your installed Claude Code with tools disabled in chat.',
  ],
  'gemini-cli': [
    'gemini',
    'Gemini CLI',
    'Legacy client in plan mode; personal sign-in may require Antigravity.',
  ],
  'antigravity-cli': [
    'agy',
    'Antigravity CLI',
    'Uses installed agy in plan mode with its sandbox requested.',
  ],
} as const;
type CliId = keyof typeof cli;

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? (v as unknown[]) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const count = (v: unknown) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined;
function usage(i: unknown, o: unknown, c?: unknown): Message['usage'] {
  const inputTokens = count(i);
  const outputTokens = count(o);
  return inputTokens === undefined || outputTokens === undefined
    ? undefined
    : { inputTokens, outputTokens, cachedInputTokens: count(c) };
}
const texts = (content: unknown) =>
  arr(content)
    .map((part) => str(obj(part)['text']))
    .filter(Boolean)
    .join('\n');

function answer(
  id: ProviderId,
  text: string,
  model?: string,
  observedUsage?: Message['usage'],
): Result {
  if (!text.trim())
    throw new ControlError(502, 'provider_empty', 'The selected runtime returned no text.');
  return { provider: id, model, text: text.trim().slice(0, 60_000), usage: observedUsage };
}

function offline(prompt: string, ctx: Context): string {
  const query = prompt.toLowerCase();
  if (/\b(task|tasks|approval|approve|queue|pending|status)\b/.test(query)) {
    return (
      'Workspace status: ' +
      ctx.tasks +
      ' task records and ' +
      ctx.pending +
      ' awaiting approval. Open Tasks to inspect, approve, or cancel a run.'
    );
  }
  if (/\b(note|notes|memory|capture|search)\b/.test(query)) {
    return (
      'Memory has ' +
      ctx.notes +
      ' saved Markdown notes. Open Memory to add a note or search text without sending it to a model.'
    );
  }
  if (/\b(phone|pair|android|mesh|node)\b/.test(query)) {
    return 'Open Mesh, then select Pair Android on your PC. Scan the expiring QR on the same trusted Wi-Fi. You can revoke the device from Mesh at any time.';
  }
  if (/\b(model|models|ollama|provider|key|cli)\b/.test(query)) {
    return 'Select Ollama for a downloaded local model, a signed-in CLI for your subscription, or add an API key in the Hub. No external provider is selected on your behalf.';
  }
  return 'I am the built-in workspace helper, not a language model. Ask about tasks, memory, pairing, or model runtimes. Choose Ollama, a CLI, or a cloud provider for general chat.';
}

async function post(
  fetcher: typeof fetch,
  url: string,
  body: object,
  headers: Record<string, string>,
  parent?: AbortSignal,
): Promise<Record<string, unknown>> {
  const timeout = AbortSignal.timeout(115_000);
  let res: Response;
  try {
    res = await fetcher(url, {
      method: 'POST',
      body: JSON.stringify(body),
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...headers },
      signal: parent ? AbortSignal.any([parent, timeout]) : timeout,
    });
  } catch {
    throw new ControlError(
      502,
      'provider_connection',
      'Could not reach the selected provider, or the request timed out.',
    );
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new ControlError(
      502,
      'provider_request',
      'Provider returned HTTP ' +
        res.status +
        (res.status === 401 || res.status === 403
          ? '. Check the key and its model permissions.'
          : '. Check the model, rate limit, and provider status.'),
    );
  }
  const reader = res.body?.getReader();
  if (!reader)
    throw new ControlError(502, 'provider_empty', 'The provider returned an empty response.');
  const buffers: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = (await reader.read()) as { value?: unknown; done: boolean };
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new Error('Invalid response chunk.');
      size += value.byteLength;
      if (size > 1_500_000) throw new Error('Oversize response.');
      buffers.push(value);
    }
    return obj(JSON.parse(Buffer.concat(buffers).toString('utf8')));
  } catch {
    await reader.cancel().catch(() => undefined);
    throw new ControlError(
      502,
      'provider_response',
      'Provider response was invalid, interrupted, or too large.',
    );
  }
}

function cliArgs(id: CliId, prompt: string, model?: string): [string[], string] {
  const modelArgs = model ? ['--model', model] : [];
  if (id === 'codex-cli') {
    return [
      [
        '--ask-for-approval',
        'never',
        'exec',
        '--sandbox',
        'read-only',
        '--skip-git-repo-check',
        '--ephemeral',
        ...modelArgs,
        '-',
      ],
      prompt,
    ];
  }
  if (id === 'claude-cli') {
    return [
      [
        '-p',
        '--output-format',
        'json',
        '--tools',
        '',
        '--strict-mcp-config',
        '--mcp-config',
        '{"mcpServers":{}}',
        '--permission-mode',
        'dontAsk',
        '--disable-slash-commands',
        '--no-session-persistence',
        ...modelArgs,
      ],
      prompt,
    ];
  }
  if (id === 'gemini-cli') {
    return [['--approval-mode', 'plan', '--output-format', 'json', ...modelArgs], prompt];
  }
  return [
    [
      '--mode',
      'plan',
      '--sandbox',
      '--disable-slash-commands',
      '--output-format',
      'json',
      ...modelArgs,
      '-p',
      'User request:\n' + prompt,
    ],
    '',
  ];
}

function cliOutput(id: CliId, stdout: string): string {
  if (id === 'codex-cli') return stdout;
  try {
    const data = obj(JSON.parse(stdout));
    if (data['is_error'] || data['error']) return '';
    return str(data['response']) || str(data['result']) || str(data['text']);
  } catch {
    return '';
  }
}

export function createProviders(options: {
  dataDir: string;
  workspaceDir: string;
  fetcher?: typeof fetch;
}) {
  const vault = new Vault(options.dataDir);
  const fetcher = options.fetcher ?? globalThis.fetch;
  let workspaceDir = options.workspaceDir;
  let active = 0;

  async function list(): Promise<{ providers: ProviderInfo[] }> {
    const [models, keys, ...bins] = await Promise.all([
      ollamaModels(),
      vault.status(),
      ...Object.values(cli).map(([exe]) => resolveCommand(exe)),
    ]);
    return {
      providers: [
        {
          id: 'local',
          name: 'Workspace helper',
          kind: 'built-in',
          available: true,
          models: [],
          description:
            'Offline workspace help and status. No language model or credentials required.',
        },
        {
          id: 'ollama',
          name: 'Ollama',
          kind: 'local',
          available: Boolean(models?.length),
          models: models ?? [],
          description:
            models === null
              ? 'Start Ollama on this PC.'
              : models.length
                ? 'Run downloaded models.'
                : 'Download an Ollama model in Utilities first.',
        },
        ...(Object.keys(cloud) as CloudProviderId[]).map((id): ProviderInfo => ({
          id,
          name: cloud[id][0],
          kind: 'cloud',
          models: [cloud[id][1]],
          available: keys.configured.includes(id),
          configured: keys.configured.includes(id),
          description: 'Sends this conversation to the selected API. Provider billing applies.',
        })),
        ...(Object.keys(cli) as CliId[]).map((id, i): ProviderInfo => ({
          id,
          name: cli[id][1],
          kind: 'cli',
          models: [],
          available: Boolean(bins[i]),
          description: cli[id][2],
        })),
      ],
    };
  }

  async function chat(input: ChatInput, ctx: Context, settings: Settings = {}): Promise<Result> {
    const id = input.provider ?? 'local';
    if (settings.mobile && id !== 'local' && id !== 'ollama') {
      throw new ControlError(
        403,
        'provider_scope',
        'This provider is only available from the desktop.',
      );
    }
    if (id === 'local') return answer(id, offline(input.prompt, ctx));
    if (input.model && !/^[\w][\w.:/@+-]{0,199}$/.test(input.model)) {
      throw new ControlError(
        400,
        'model_id',
        'Enter a model ID using letters, numbers, and normal ID punctuation.',
      );
    }
    if (active >= 3)
      throw new ControlError(
        429,
        'provider_busy',
        'Three model requests are active. Try again shortly.',
      );
    active++;
    try {
      return await request(id, input, ctx, settings);
    } finally {
      active--;
    }
  }

  async function request(
    id: Exclude<ProviderId, 'local'>,
    input: ChatInput,
    ctx: Context,
    settings: Settings,
  ): Promise<Result> {
    if (
      id === 'codex-cli' ||
      id === 'claude-cli' ||
      id === 'gemini-cli' ||
      id === 'antigravity-cli'
    ) {
      const [exe, label] = cli[id];
      const cmd = await resolveCommand(exe);
      if (!cmd)
        throw new ControlError(409, 'cli_missing', label + ' is not installed or is not on PATH.');
      const [args, stdin] = cliArgs(id, input.prompt, input.model);
      const result = await runCommand(cmd, args, {
        cwd: workspaceDir,
        stdin,
        signal: settings.signal,
        timeout: 115_000,
        maxBytes: 1_000_000,
      }).catch(() => undefined);
      if (!result || result.code !== 0) {
        throw new ControlError(
          502,
          'cli_failed',
          label + ' did not complete. Verify its sign-in, permissions, and CLI version.',
        );
      }
      return answer(id, cliOutput(id, result.stdout), input.model);
    }

    const history: Turn[] = (ctx.history ?? [])
      .filter((line) => line.provider === id)
      .slice(-12)
      .map((line) => ({ role: line.role, content: line.text.slice(0, 6000) }));
    history.push({ role: 'user', content: input.prompt });

    if (id === 'ollama') {
      const models = await ollamaModels();
      const local = models?.filter((name) => !/(?:[:-]cloud)(?:$|[/:])/i.test(name));
      const model = input.model ?? local?.[0];
      if (!model || !local?.includes(model)) {
        throw new ControlError(
          409,
          'ollama_model',
          'Start Ollama and choose a downloaded, local model on this PC.',
        );
      }
      const out = await post(
        fetcher,
        ollamaOrigin() + '/api/chat',
        { model, messages: history, stream: false },
        {},
        settings.signal,
      );
      return answer(
        id,
        str(obj(out['message'])['content']),
        model,
        usage(out['prompt_eval_count'], out['eval_count'], out['prompt_eval_cached_count']),
      );
    }
    const [name, defaultModel, url] = cloud[id];
    const model = input.model ?? defaultModel;
    const key = await vault.get(id);
    if (!key)
      throw new ControlError(409, 'provider_key', 'Add a ' + name + ' key in the Hub first.');
    if (id === 'anthropic') {
      const out = await post(
        fetcher,
        url,
        { model, max_tokens: 4096, messages: history },
        { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        settings.signal,
      );
      const u = obj(out['usage']);
      return answer(
        id,
        texts(out['content']),
        model,
        usage(u['input_tokens'], u['output_tokens'], u['cache_read_input_tokens']),
      );
    }
    if (id === 'gemini') {
      const out = await post(
        fetcher,
        url + encodeURIComponent(model) + ':generateContent',
        {
          contents: history.map((turn) => ({
            role: turn.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: turn.content }],
          })),
        },
        { 'x-goog-api-key': key },
        settings.signal,
      );
      const u = obj(out['usageMetadata']);
      const parts = arr(obj(obj(arr(out['candidates'])[0])['content'])['parts']).filter(
        (part) => obj(part)['thought'] !== true,
      );
      return answer(
        id,
        texts(parts),
        model,
        usage(u['promptTokenCount'], u['candidatesTokenCount'], u['cachedContentTokenCount']),
      );
    }
    const headers = { authorization: 'Bearer ' + key };
    if (id === 'openai') {
      const out = await post(
        fetcher,
        url,
        { model, input: history, store: false },
        headers,
        settings.signal,
      );
      const u = obj(out['usage']);
      const content = arr(out['output'])
        .filter((item) => obj(item)['type'] === 'message')
        .flatMap((item) => arr(obj(item)['content']));
      return answer(
        id,
        texts(content),
        model,
        usage(
          u['input_tokens'],
          u['output_tokens'],
          obj(u['input_tokens_details'])['cached_tokens'],
        ),
      );
    }
    const out = await post(
      fetcher,
      url,
      { model, messages: history, provider: { allow_fallbacks: false } },
      headers,
      settings.signal,
    );
    const u = obj(out['usage']);
    return answer(
      id,
      str(obj(obj(arr(out['choices'])[0])['message'])['content']),
      model,
      usage(
        u['prompt_tokens'],
        u['completion_tokens'],
        obj(u['prompt_tokens_details'])['cached_tokens'],
      ),
    );
  }

  return {
    list,
    chat,
    setWorkspace: (path: string) => {
      workspaceDir = path;
    },
    vaultStatus: () => vault.status(),
    setKey: (id: CloudProviderId, key: string) => vault.set(id, key),
  };
}

export type Providers = ReturnType<typeof createProviders>;
