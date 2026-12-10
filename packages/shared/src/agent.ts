import { z } from 'zod';

/**
 * Agent sessions (S4c): coding agents that speak the Agent Client Protocol (ACP), run by the daemon
 * as child processes, with every tool use the agent wants to make waiting for the person's answer.
 *
 * One contract for the daemon (validates, emits events) and the web app (reads them). The session
 * a client reads is a list of `items` (what the person sees) plus the sequence number of the last
 * event folded into it; a client then follows events after that number. `applyAgentEvent` is the one
 * function that folds an event into a session, so the daemon's own state and every viewer's state
 * are built the same way and cannot drift.
 *
 * Rules the shapes encode:
 *  - An approval is a first-class item. The agent's request stays pending until the person picks one
 *    of the options the agent offered; nothing is ever approved on the person's behalf.
 *  - Credentials are not part of this contract. An agent signs in with its own login or environment;
 *    the AI Hub's key vault is never shared with it.
 */

export const AGENT_API = {
  agents: '/api/v1/agent/agents',
  sessions: '/api/v1/agent/sessions',
} as const;

export const AGENT_LIMITS = {
  /** Agent processes the daemon runs at once. */
  sessions: 8,
  customAgents: 12,
  labelChars: 40,
  commandChars: 1024,
  args: 16,
  argChars: 512,
  cwdChars: 1024,
  titleChars: 80,
  promptChars: 100_000,
  /** Text kept in one item (a reply, a thought, a diff side). Longer text is cut and marked. */
  itemChars: 200_000,
  /** Items kept in a session. The oldest answered ones are dropped first. */
  items: 2000,
  detailChars: 4000,
  toolContent: 8,
  locations: 10,
  options: 8,
  planEntries: 50,
  /** Events kept so a page that reconnects can catch up without re-reading the whole session. */
  replayEvents: 1500,
} as const;

/* ── agents ── */

export const AgentIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'Not an agent id.');

export const AgentDefinitionSchema = z.object({
  id: AgentIdSchema,
  label: z.string(),
  /** Built in (Gemini CLI, Claude) or added by the owner. */
  builtin: z.boolean(),
  command: z.string(),
  args: z.array(z.string()),
  /** Whether the command was found on this machine just now. */
  available: z.boolean(),
  /** Why it is not available, in words a person can act on. Null when it is available. */
  reason: z.string().nullable(),
});
export type AgentDefinition = z.infer<typeof AgentDefinitionSchema>;

const CommandSchema = z
  .string()
  .trim()
  .min(1)
  .max(AGENT_LIMITS.commandChars)
  .refine((c) => !/[\0\r\n]/.test(c), 'A command is one line.')
  .refine(
    (c) => /^[A-Za-z]:[\\/]/.test(c) || c.startsWith('/') || !/[\\/]/.test(c),
    'Use a full path, or just a name found on PATH.',
  );

export const CreateAgentDefinitionSchema = z.object({
  label: z.string().trim().min(1).max(AGENT_LIMITS.labelChars),
  command: CommandSchema,
  args: z
    .array(z.string().max(AGENT_LIMITS.argChars))
    .max(AGENT_LIMITS.args)
    .refine((args) => args.every((a) => !a.includes('\0')), 'Arguments cannot contain NUL.')
    .default([]),
});
export type CreateAgentDefinition = z.infer<typeof CreateAgentDefinitionSchema>;

/* ── sessions ── */

export const AgentStatusSchema = z.enum([
  /** The process is starting and the protocol handshake is running. */
  'starting',
  /** The agent needs the person to sign in before it can start a session. */
  'auth_required',
  'authenticating',
  /** Idle: waiting for the next prompt. */
  'ready',
  /** A prompt is being worked on. */
  'running',
  /** It could not start, or it stopped on an error. `error` says why. */
  'failed',
  /** The person ended it, or the process ended. */
  'closed',
]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const AuthMethodSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
});
export type AuthMethod = z.infer<typeof AuthMethodSchema>;

export const ToolKindSchema = z.enum([
  'read',
  'edit',
  'delete',
  'move',
  'search',
  'execute',
  'think',
  'fetch',
  'switch_mode',
  'other',
]);
export type ToolKind = z.infer<typeof ToolKindSchema>;

export const ToolStatusSchema = z.enum(['pending', 'in_progress', 'completed', 'failed']);
export type ToolStatus = z.infer<typeof ToolStatusSchema>;

export const ToolContentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string(), truncated: z.boolean() }),
  z.object({
    type: z.literal('diff'),
    path: z.string(),
    /** Null when the file is new. */
    oldText: z.string().nullable(),
    newText: z.string(),
    truncated: z.boolean(),
  }),
]);
export type ToolContent = z.infer<typeof ToolContentSchema>;

export const ToolLocationSchema = z.object({ path: z.string(), line: z.number().int().nullable() });

export const PermissionOptionKindSchema = z.enum([
  'allow_once',
  'allow_always',
  'reject_once',
  'reject_always',
]);
export type PermissionOptionKind = z.infer<typeof PermissionOptionKindSchema>;

export const PermissionOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: PermissionOptionKindSchema,
});
export type PermissionOption = z.infer<typeof PermissionOptionSchema>;

export const PlanEntrySchema = z.object({
  content: z.string(),
  priority: z.enum(['high', 'medium', 'low']),
  status: z.enum(['pending', 'in_progress', 'completed']),
});
export type PlanEntry = z.infer<typeof PlanEntrySchema>;

const ItemId = z.string().min(1).max(200);

export const ToolItemSchema = z.object({
  kind: z.literal('tool'),
  id: ItemId,
  title: z.string(),
  tool: ToolKindSchema,
  status: ToolStatusSchema,
  content: z.array(ToolContentSchema),
  locations: z.array(ToolLocationSchema),
  /** What the agent passed the tool, as compact JSON, cut when long. Null when it sent none. */
  input: z.string().nullable(),
});

export const PermissionItemSchema = z.object({
  kind: z.literal('permission'),
  id: ItemId,
  /** The tool call this approval is about. */
  toolCallId: z.string(),
  title: z.string(),
  tool: ToolKindSchema,
  input: z.string().nullable(),
  options: z.array(PermissionOptionSchema),
  status: z.enum(['pending', 'selected', 'cancelled']),
  /** The option that was chosen, once it was. */
  optionId: z.string().nullable(),
});

export const AgentItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), id: ItemId, text: z.string(), truncated: z.boolean() }),
  z.object({ kind: z.literal('agent'), id: ItemId, text: z.string(), truncated: z.boolean() }),
  z.object({ kind: z.literal('thought'), id: ItemId, text: z.string(), truncated: z.boolean() }),
  ToolItemSchema,
  PermissionItemSchema,
  z.object({
    kind: z.literal('notice'),
    id: ItemId,
    level: z.enum(['info', 'error']),
    text: z.string(),
  }),
]);
export type AgentItem = z.infer<typeof AgentItemSchema>;
export type PermissionItem = z.infer<typeof PermissionItemSchema>;
export type ToolItem = z.infer<typeof ToolItemSchema>;

export const AgentSessionSchema = z.object({
  id: z.uuid(),
  agentId: AgentIdSchema,
  agentLabel: z.string(),
  title: z.string(),
  cwd: z.string(),
  status: AgentStatusSchema,
  /** Why the session failed or the last prompt ended in an error. Null otherwise. */
  error: z.string().nullable(),
  /** How the last prompt ended (`end_turn`, `cancelled`, …). Null before the first one ends. */
  stopReason: z.string().nullable(),
  /** The agent's own name and version, once it has said hello. */
  agentName: z.string().nullable(),
  /** Ways to sign in, offered while the status is `auth_required`. */
  authMethods: z.array(AuthMethodSchema),
  /** Approvals waiting for the person. */
  waiting: z.number().int().min(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentSession = z.infer<typeof AgentSessionSchema>;

export const AgentSessionDetailSchema = AgentSessionSchema.extend({
  items: z.array(AgentItemSchema),
  plan: z.array(PlanEntrySchema).nullable(),
  /** The sequence number of the last event folded into this reading. Follow events after it. */
  eventSeq: z.number().int().min(0),
});
export type AgentSessionDetail = z.infer<typeof AgentSessionDetailSchema>;

/* ── requests ── */

export const CreateAgentSessionSchema = z.object({
  agentId: AgentIdSchema,
  /** The folder the agent works in. Defaults to the person's home folder. */
  cwd: z.string().trim().min(1).max(AGENT_LIMITS.cwdChars).optional(),
  title: z.string().trim().min(1).max(AGENT_LIMITS.titleChars).optional(),
});
export type CreateAgentSession = z.infer<typeof CreateAgentSessionSchema>;

export const SendPromptSchema = z.object({
  /** Chosen by the client, so sending the same prompt twice starts one turn. */
  id: z.uuid(),
  text: z.string().min(1).max(AGENT_LIMITS.promptChars),
});
export type SendPrompt = z.infer<typeof SendPromptSchema>;

export const AuthenticateSchema = z.object({ methodId: z.string().min(1).max(200) });
export const AnswerPermissionSchema = z.object({ optionId: z.string().min(1).max(200) });

/* ── events ── */

const Seq = z.number().int().min(1);

export const AgentEventSchema = z.discriminatedUnion('type', [
  z.object({ seq: Seq, type: z.literal('item.added'), item: AgentItemSchema }),
  /** More text for a `user`, `agent` or `thought` item. */
  z.object({ seq: Seq, type: z.literal('item.delta'), id: ItemId, text: z.string() }),
  /** A `tool` or `permission` item changed; this is its whole new state. */
  z.object({ seq: Seq, type: z.literal('item.updated'), item: AgentItemSchema }),
  z.object({ seq: Seq, type: z.literal('plan.updated'), plan: z.array(PlanEntrySchema) }),
  z.object({
    seq: Seq,
    type: z.literal('status.changed'),
    status: AgentStatusSchema,
    error: z.string().nullable(),
    stopReason: z.string().nullable(),
    agentName: z.string().nullable(),
    authMethods: z.array(AuthMethodSchema),
  }),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

/** The names an `EventSource` listens for. */
export const AGENT_EVENT_TYPES = [
  'item.added',
  'item.delta',
  'item.updated',
  'plan.updated',
  'status.changed',
] as const satisfies readonly AgentEvent['type'][];

/** Sent instead of events when the daemon no longer holds that far back: read the session again. */
export const AGENT_RESYNC_EVENT = 'resync';

/* ── folding events into a session ── */

/** Cuts text to the item limit, saying so. Never splits a surrogate pair. */
export function clip(text: string, limit: number = AGENT_LIMITS.itemChars): [string, boolean] {
  if (text.length <= limit) return [text, false];
  let end = limit;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return [text.slice(0, end), true];
}

function waitingIn(items: readonly AgentItem[]): number {
  let n = 0;
  for (const item of items) if (item.kind === 'permission' && item.status === 'pending') n += 1;
  return n;
}

/** Drops the oldest items that are not waiting for an answer until the list fits. */
function fit(items: AgentItem[]): AgentItem[] {
  let over = items.length - AGENT_LIMITS.items;
  if (over <= 0) return items;
  const kept: AgentItem[] = [];
  for (const item of items) {
    const waiting = item.kind === 'permission' && item.status === 'pending';
    if (over > 0 && !waiting) {
      over -= 1;
      continue;
    }
    kept.push(item);
  }
  return kept;
}

/**
 * Folds one event into a session. Pure and idempotent: an event at or below `eventSeq` changes
 * nothing, so replaying overlapping events is harmless.
 */
export function applyAgentEvent(state: AgentSessionDetail, event: AgentEvent): AgentSessionDetail {
  if (event.seq <= state.eventSeq) return state;
  const next = { ...state, eventSeq: event.seq };
  switch (event.type) {
    case 'item.added': {
      if (state.items.some((i) => i.id === event.item.id)) return next;
      const items = fit([...state.items, event.item]);
      return { ...next, items, waiting: waitingIn(items) };
    }
    case 'item.delta': {
      const items = state.items.map((item) => {
        if (item.id !== event.id) return item;
        if (item.kind !== 'user' && item.kind !== 'agent' && item.kind !== 'thought') return item;
        const [text, cut] = clip(item.text + event.text);
        return { ...item, text, truncated: item.truncated || cut };
      });
      return { ...next, items };
    }
    case 'item.updated': {
      const items = state.items.map((item) => (item.id === event.item.id ? event.item : item));
      return { ...next, items, waiting: waitingIn(items) };
    }
    case 'plan.updated':
      return { ...next, plan: event.plan };
    case 'status.changed':
      return {
        ...next,
        status: event.status,
        error: event.error,
        stopReason: event.stopReason,
        agentName: event.agentName,
        authMethods: event.authMethods,
      };
  }
}

/** What a tool call or approval is called when the agent gave no title. */
export const UNTITLED_TOOL = 'Tool call';

/** Words for the status line of a session. */
export function agentStatusLabel(session: Pick<AgentSession, 'status' | 'waiting'>): string {
  if (session.status === 'running' && session.waiting > 0) {
    return session.waiting === 1
      ? 'Waiting for your approval'
      : `Waiting for ${session.waiting} approvals`;
  }
  switch (session.status) {
    case 'starting':
      return 'Starting';
    case 'auth_required':
      return 'Sign-in needed';
    case 'authenticating':
      return 'Signing in';
    case 'ready':
      return 'Ready';
    case 'running':
      return 'Working';
    case 'failed':
      return 'Stopped with an error';
    case 'closed':
      return 'Ended';
  }
}
