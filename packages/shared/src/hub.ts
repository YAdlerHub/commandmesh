import { z } from 'zod';

/**
 * The AI & CLI Hub contract: providers and their credentials (write-only), conversations, the
 * events of a running reply, and measured usage. One definition, used by the daemon and the web UI.
 *
 * Rules the shapes encode:
 *  - A credential never appears in any response. The UI can only learn that one is saved.
 *  - Usage numbers are `null` when the provider did not report them. A missing number is shown as
 *    missing; it is never turned into a zero.
 *  - A reply is routed `PRE_STREAM → COMMITTED`: the daemon may try the next route only before the
 *    first output arrives. Once a reply is committed to a provider it never changes provider.
 */

export const HUB_API = {
  providers: '/api/v1/hub/providers',
  prices: '/api/v1/hub/prices',
  sessions: '/api/v1/hub/sessions',
  usage: '/api/v1/hub/usage',
} as const;

export const HUB_LIMITS = {
  sessions: 500,
  routeSteps: 4,
  messageChars: 100_000,
  systemChars: 20_000,
  titleChars: 80,
  /** Messages sent to a provider with each request. Older ones stay in the history, not the prompt. */
  contextMessages: 60,
} as const;

/** Cloud and local model providers reached with an API key or a local URL. */
export const ProviderIdSchema = z.enum(['anthropic', 'openai', 'gemini', 'openrouter', 'ollama']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const PROVIDER_LABELS: Readonly<Record<ProviderId, string>> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  openrouter: 'OpenRouter',
  ollama: 'Ollama (local)',
};

const BaseUrlSchema = z
  .url()
  .max(200)
  .refine((u) => /^https?:\/\//i.test(u), 'Must be an http(s) URL')
  .refine((u) => !/[?#]/.test(u) && !new URL(u).username, 'No query, fragment or credentials');

/** What the UI may know about a provider. There is deliberately no field that carries the key. */
export const ProviderViewSchema = z.object({
  id: ProviderIdSchema,
  label: z.string(),
  baseUrl: z.string(),
  defaultBaseUrl: z.string(),
  /** False for a local runtime such as Ollama, which needs no key. */
  needsKey: z.boolean(),
  /** `saved` once a key is stored; `none` when needed but missing; `not-needed` for local runtimes. */
  keyState: z.enum(['saved', 'none', 'not-needed']),
  keySavedAt: z.iso.datetime().nullable(),
  /** The vault could not be unlocked (for example the key file is gone), so saved keys are unusable. */
  vaultProblem: z.string().nullable(),
});
export type ProviderView = z.infer<typeof ProviderViewSchema>;

/** `apiKey` is accepted on the way in only. `baseUrl: null` restores the default. */
export const ProviderUpdateSchema = z
  .object({
    apiKey: z.string().trim().min(8).max(500).optional(),
    baseUrl: BaseUrlSchema.nullable().optional(),
  })
  .refine((v) => v.apiKey !== undefined || v.baseUrl !== undefined, 'Nothing to change');
export type ProviderUpdate = z.infer<typeof ProviderUpdateSchema>;

export const ModelInfoSchema = z.object({ id: z.string().min(1).max(200) });
export type ModelInfo = z.infer<typeof ModelInfoSchema>;
export const ModelListSchema = z.object({ models: z.array(ModelInfoSchema) });

/** One place a reply may come from. Steps after the first are tried only before output starts. */
export const RouteStepSchema = z.object({
  providerId: ProviderIdSchema,
  model: z.string().trim().min(1).max(200),
});
export type RouteStep = z.infer<typeof RouteStepSchema>;
export const RouteSchema = z.array(RouteStepSchema).min(1).max(HUB_LIMITS.routeSteps);

/** Measured by the provider for one reply. `null` means "not reported", never zero. */
export const UsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  cacheReadTokens: z.number().int().nonnegative().nullable(),
  cacheWriteTokens: z.number().int().nonnegative().nullable(),
});
export type Usage = z.infer<typeof UsageSchema>;

export const FallbackSchema = z.object({
  from: RouteStepSchema,
  to: RouteStepSchema,
  /** Why the earlier route was given up. Only ever before any output. */
  reason: z.string(),
});
export type Fallback = z.infer<typeof FallbackSchema>;

export const MessageStatusSchema = z.enum([
  'complete',
  'streaming',
  'error',
  'cancelled',
  /** The daemon stopped while this reply was being written. */
  'interrupted',
]);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

export const MessageSchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  status: MessageStatusSchema,
  /** The route this reply was committed to (set at the first output), or the last one tried. */
  providerId: ProviderIdSchema.nullable(),
  model: z.string().nullable(),
  /** True from the first output on: the reply can no longer move to another provider. */
  committed: z.boolean(),
  usage: UsageSchema.nullable(),
  costUsd: z.number().nonnegative().nullable(),
  /** Where `costUsd` came from: the provider reported it, or tokens × a price the owner entered. */
  costSource: z.enum(['provider', 'price-table']).nullable(),
  fallbacks: z.array(FallbackSchema),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
});
export type Message = z.infer<typeof MessageSchema>;

export const SessionSummarySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  route: RouteSchema,
  updatedAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  messageCount: z.number().int().nonnegative(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const SessionSchema = SessionSummarySchema.extend({
  system: z.string().nullable(),
  messages: z.array(MessageSchema),
  /** Sequence of the last event the daemon emitted for this session; subscribe `after` it. */
  eventSeq: z.number().int().nonnegative(),
  /** Id of the reply being written right now, if any. */
  streamingMessageId: z.uuid().nullable(),
});
export type Session = z.infer<typeof SessionSchema>;

export const CreateSessionSchema = z.object({
  title: z.string().trim().min(1).max(HUB_LIMITS.titleChars).optional(),
  route: RouteSchema,
  system: z.string().max(HUB_LIMITS.systemChars).nullable().optional(),
});
export type CreateSession = z.infer<typeof CreateSessionSchema>;

export const UpdateSessionSchema = z
  .object({
    title: z.string().trim().min(1).max(HUB_LIMITS.titleChars).optional(),
    route: RouteSchema.optional(),
    system: z.string().max(HUB_LIMITS.systemChars).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type UpdateSession = z.infer<typeof UpdateSessionSchema>;

/** `id` is chosen by the client, so sending the same message twice is one message (idempotent). */
export const SendMessageSchema = z.object({
  id: z.uuid(),
  text: z.string().trim().min(1).max(HUB_LIMITS.messageChars),
});
export type SendMessage = z.infer<typeof SendMessageSchema>;

/** What happens to a reply while it is written. Delivered over server-sent events. */
export const HubEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message.created'), seq: z.number().int(), message: MessageSchema }),
  z.object({
    type: z.literal('message.delta'),
    seq: z.number().int(),
    messageId: z.uuid(),
    text: z.string(),
  }),
  z.object({
    type: z.literal('message.route'),
    seq: z.number().int(),
    messageId: z.uuid(),
    /** The route being tried: `PRE_STREAM` until output arrives, then `COMMITTED`. */
    state: z.enum(['PRE_STREAM', 'COMMITTED']),
    step: RouteStepSchema,
    attempt: z.number().int().positive(),
  }),
  z.object({
    type: z.literal('message.fallback'),
    seq: z.number().int(),
    messageId: z.uuid(),
    fallback: FallbackSchema,
  }),
  z.object({
    type: z.literal('message.usage'),
    seq: z.number().int(),
    messageId: z.uuid(),
    usage: UsageSchema,
    costUsd: z.number().nonnegative().nullable(),
    costSource: z.enum(['provider', 'price-table']).nullable(),
  }),
  z.object({ type: z.literal('message.done'), seq: z.number().int(), message: MessageSchema }),
]);
export type HubEvent = z.infer<typeof HubEventSchema>;

/** A price the owner entered, per million tokens. Cost is shown only for models that have one. */
export const PriceSchema = z.object({
  providerId: ProviderIdSchema,
  model: z.string().trim().min(1).max(200),
  inputPerMillion: z.number().nonnegative().max(1_000_000),
  outputPerMillion: z.number().nonnegative().max(1_000_000),
  cacheReadPerMillion: z.number().nonnegative().max(1_000_000).nullable(),
});
export type Price = z.infer<typeof PriceSchema>;
export const PriceListSchema = z.array(PriceSchema);

/** Totals over the stored replies, summed only from what providers reported. */
export const UsageTotalsRowSchema = z.object({
  providerId: ProviderIdSchema,
  model: z.string(),
  replies: z.number().int().nonnegative(),
  /** Replies that reported usage; the token sums cover only these. */
  measuredReplies: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  /** Sum over replies that have a cost; `null` when none had one. */
  costUsd: z.number().nonnegative().nullable(),
  costedReplies: z.number().int().nonnegative(),
});
export type UsageTotalsRow = z.infer<typeof UsageTotalsRowSchema>;
export const UsageTotalsSchema = z.object({ rows: z.array(UsageTotalsRowSchema) });
export type UsageTotals = z.infer<typeof UsageTotalsSchema>;

/** Price × tokens, or `null` when the model has no price or the reply did not report both counts. */
export function costFromPrice(usage: Usage, price: Price | undefined): number | null {
  if (!price || usage.inputTokens === null || usage.outputTokens === null) return null;
  const cached = usage.cacheReadTokens ?? 0;
  const fresh = Math.max(0, usage.inputTokens - cached);
  const cachedRate = price.cacheReadPerMillion ?? price.inputPerMillion;
  return (
    (fresh * price.inputPerMillion +
      cached * cachedRate +
      usage.outputTokens * price.outputPerMillion) /
    1_000_000
  );
}

/** Whether the reply may still move to another provider: only until output has begun. */
export function mayFallBack(message: Pick<Message, 'committed'>): boolean {
  return !message.committed;
}
