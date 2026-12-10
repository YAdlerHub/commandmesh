import {
  AGENT_LIMITS,
  UNTITLED_TOOL,
  applyAgentEvent,
  clip,
  type AgentEvent,
  type AgentItem,
  type AgentSession,
  type AgentSessionDetail,
  type AgentStatus,
  type AuthMethod,
  type CreateAgentSession,
  type PermissionItem,
  type SendPrompt,
  type ToolContent,
  type ToolItem,
} from '@aetheros/shared';
import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate,
} from '@agentclientprotocol/sdk';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { withoutDaemonSettings } from '../child-env.js';
import { FolderError, resolveFolder } from '../folder.js';
import { AcpProcess, AcpTimeoutError, AuthRequiredError, type AcpProcessOptions } from './acp.js';
import { launchSpec, UnsafeArgumentError } from './launch.js';
import { AgentError, type AgentRegistry } from './registry.js';

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
type EventInput = DistributiveOmit<AgentEvent, 'seq'>;
type Outcome = RequestPermissionResponse['outcome'];

/** Someone following a session: a page's event stream. */
export interface AgentSubscriber {
  send(event: AgentEvent): void;
  /** The session was removed while this subscriber was attached. */
  gone(): void;
}

export interface AgentServiceOptions {
  registry: AgentRegistry;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  /** Agent processes running at once. */
  maxSessions?: number;
  /** Sessions kept in all, running or ended. The oldest ended ones go first. */
  maxKept?: number;
  /** Events kept per session for a page that reconnects. */
  replayEvents?: number;
  /** After Stop: how long an agent that keeps working is given before it is ended outright. */
  cancelGraceMs?: number;
  /** After an agent is asked to end: how long before it is killed. */
  killGraceMs?: number;
  setupTimeoutMs?: number;
  signInTimeoutMs?: number;
  spawnFn?: AcpProcessOptions['spawnFn'];
  version?: string;
}

interface Pending {
  options: ReadonlySet<string>;
  resolve: (outcome: Outcome) => void;
}

interface Entry {
  detail: AgentSessionDetail;
  agentCommand: string;
  process: AcpProcess | null;
  /** The agent's own id for the session; ours is `detail.id`. */
  remoteId: string | null;
  log: AgentEvent[];
  subscribers: Set<AgentSubscriber>;
  pending: Map<string, Pending>;
  /** The reply or thought being streamed, so the next chunk of the same message joins it. */
  streaming: { kind: 'agent' | 'thought'; id: string; messageId: string | null } | null;
  counter: number;
  closing: boolean;
  turnRunning: boolean;
  cancelTimer: NodeJS.Timeout | undefined;
  hello: { authMethods: AuthMethod[] } | null;
}

const ENDED: readonly AgentStatus[] = ['failed', 'closed'];

const toolKinds = new Set([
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

function describeEnd(
  label: string,
  info: { code: number | null; signal: string | null; stderr: string; spawnError?: string },
): string {
  if (info.spawnError) return `Could not start ${label}: ${info.spawnError}`;
  const how = info.signal ? `signal ${info.signal}` : `exit code ${info.code ?? 'unknown'}`;
  const lastLine = info.stderr.split('\n').filter(Boolean).at(-1)?.slice(0, 300);
  return `${label} ended (${how})${lastLine ? `: ${lastLine}` : '.'}`;
}

function compact(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (!text) return null;
  return text.length > AGENT_LIMITS.detailChars
    ? `${text.slice(0, AGENT_LIMITS.detailChars)}…`
    : text;
}

/**
 * Runs coding agents for the owner. Each session is one agent process the daemon talks to over the
 * Agent Client Protocol. The daemon keeps the transcript, so a page that reloads (or a second
 * window) reads it and follows events; closing a page does not stop the agent.
 *
 * Sessions live in memory for as long as the daemon runs: they are not saved, and an agent process
 * does not outlive the daemon. An approval request is never answered by the daemon: it waits for
 * the person, and is cancelled (never approved) if the turn is stopped or the agent goes away.
 */
export class AgentService {
  private readonly entries = new Map<string, Entry>();
  private readonly o: Required<
    Pick<
      AgentServiceOptions,
      'maxSessions' | 'maxKept' | 'cancelGraceMs' | 'killGraceMs' | 'replayEvents'
    >
  > &
    AgentServiceOptions;
  private readonly now: () => Date;
  private readonly env: NodeJS.ProcessEnv;
  private readonly home: string;
  private readonly platform: NodeJS.Platform;

  constructor(options: AgentServiceOptions) {
    this.o = {
      maxSessions: AGENT_LIMITS.sessions,
      maxKept: AGENT_LIMITS.sessions * 4,
      cancelGraceMs: 8000,
      killGraceMs: 1500,
      replayEvents: AGENT_LIMITS.replayEvents,
      ...options,
    };
    this.now = options.now ?? (() => new Date());
    this.env = options.env ?? process.env;
    this.home = options.home ?? homedir();
    this.platform = options.platform ?? process.platform;
  }

  /* ── reading ── */

  list(): AgentSession[] {
    return [...this.entries.values()]
      .map((e) => this.summary(e))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id: string): AgentSessionDetail {
    return structuredClone(this.entry(id).detail);
  }

  private entry(id: string): Entry {
    const entry = this.entries.get(id);
    if (!entry) throw new AgentError(404, 'session_not_found', 'No such agent session.');
    return entry;
  }

  private summary(entry: Entry): AgentSession {
    const d = entry.detail;
    return {
      id: d.id,
      agentId: d.agentId,
      agentLabel: d.agentLabel,
      title: d.title,
      cwd: d.cwd,
      status: d.status,
      error: d.error,
      stopReason: d.stopReason,
      agentName: d.agentName,
      authMethods: d.authMethods,
      waiting: d.waiting,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
  }

  /* ── events ── */

  private emit(entry: Entry, input: EventInput): void {
    const event: AgentEvent = { ...input, seq: entry.detail.eventSeq + 1 };
    entry.detail = { ...applyAgentEvent(entry.detail, event), updatedAt: this.now().toISOString() };
    entry.log.push(event);
    if (entry.log.length > this.o.replayEvents) {
      entry.log.splice(0, entry.log.length - this.o.replayEvents);
    }
    for (const subscriber of entry.subscribers) subscriber.send(event);
  }

  /**
   * Replays events after `after`, then follows new ones. Returns `undefined` when the log no longer
   * reaches back that far; the caller must read the session again.
   */
  subscribe(id: string, after: number, subscriber: AgentSubscriber): (() => void) | undefined {
    const entry = this.entry(id);
    const first = entry.log[0]?.seq ?? entry.detail.eventSeq + 1;
    if (after < first - 1 && after < entry.detail.eventSeq) return undefined;
    for (const event of entry.log) if (event.seq > after) subscriber.send(event);
    entry.subscribers.add(subscriber);
    return () => entry.subscribers.delete(subscriber);
  }

  private setStatus(
    entry: Entry,
    status: AgentStatus,
    extra: { error?: string | null; stopReason?: string | null; authMethods?: AuthMethod[] } = {},
  ): void {
    this.emit(entry, {
      type: 'status.changed',
      status,
      error: extra.error ?? null,
      stopReason: extra.stopReason ?? null,
      agentName: entry.detail.agentName,
      authMethods: extra.authMethods ?? [],
    });
  }

  private addItem(entry: Entry, item: AgentItem): void {
    this.emit(entry, { type: 'item.added', item });
  }

  private nextId(entry: Entry, prefix: string): string {
    entry.counter += 1;
    return `${prefix}${entry.counter}`;
  }

  /* ── starting ── */

  create(input: CreateAgentSession): AgentSessionDetail {
    const live = [...this.entries.values()].filter((e) => !ENDED.includes(e.detail.status)).length;
    if (live >= this.o.maxSessions) {
      throw new AgentError(
        409,
        'too_many_sessions',
        `${this.o.maxSessions} agents are running. End one before starting another.`,
      );
    }
    const { definition, path } = this.o.registry.resolve(input.agentId);
    let cwd: string;
    try {
      cwd = resolveFolder(input.cwd, this.home);
    } catch (error) {
      if (error instanceof FolderError) throw new AgentError(400, 'invalid_cwd', error.message);
      throw error;
    }
    let launch;
    try {
      launch = launchSpec(path, definition.args, { platform: this.platform, env: this.env });
    } catch (error) {
      if (error instanceof UnsafeArgumentError) {
        throw new AgentError(400, 'unsafe_arguments', error.message);
      }
      throw error;
    }

    this.evictEnded();
    const at = this.now().toISOString();
    const detail: AgentSessionDetail = {
      id: randomUUID(),
      agentId: definition.id,
      agentLabel: definition.label,
      title: (input.title ?? `${definition.label} · ${basename(cwd) || cwd}`).slice(
        0,
        AGENT_LIMITS.titleChars,
      ),
      cwd,
      status: 'starting',
      error: null,
      stopReason: null,
      agentName: null,
      authMethods: [],
      waiting: 0,
      createdAt: at,
      updatedAt: at,
      items: [],
      plan: null,
      eventSeq: 0,
    };
    const entry: Entry = {
      detail,
      agentCommand: path,
      process: null,
      remoteId: null,
      log: [],
      subscribers: new Set(),
      pending: new Map(),
      streaming: null,
      counter: 0,
      closing: false,
      turnRunning: false,
      cancelTimer: undefined,
      hello: null,
    };
    this.entries.set(detail.id, entry);
    void this.boot(entry, launch, definition.label);
    return structuredClone(entry.detail);
  }

  /** Makes room for a new session by forgetting the oldest ended ones. */
  private evictEnded(): void {
    while (this.entries.size >= this.o.maxKept) {
      const oldest = [...this.entries.values()].find((e) => ENDED.includes(e.detail.status));
      if (!oldest) return;
      this.entries.delete(oldest.detail.id);
      for (const subscriber of oldest.subscribers) subscriber.gone();
    }
  }

  private async boot(
    entry: Entry,
    launch: ReturnType<typeof launchSpec>,
    label: string,
  ): Promise<void> {
    try {
      const agentProcess = new AcpProcess({
        launch,
        cwd: entry.detail.cwd,
        env: withoutDaemonSettings(this.env),
        platform: this.platform,
        clientName: 'tessera',
        clientVersion: this.o.version ?? '0.1.0',
        ...(this.o.spawnFn ? { spawnFn: this.o.spawnFn } : {}),
        ...(this.o.setupTimeoutMs ? { setupTimeoutMs: this.o.setupTimeoutMs } : {}),
        ...(this.o.signInTimeoutMs ? { signInTimeoutMs: this.o.signInTimeoutMs } : {}),
        handlers: {
          update: (_remoteId, update) => this.onUpdate(entry, update),
          permission: (request, signal) => this.onPermission(entry, request, signal),
          closed: (info) => this.onProcessEnded(entry, describeEnd(label, info)),
        },
      });
      entry.process = agentProcess;
      const hello = await agentProcess.initialize();
      entry.hello = hello;
      entry.detail = { ...entry.detail, agentName: hello.agentName };
      await this.openRemoteSession(entry);
    } catch (error) {
      // A request fails the moment the process goes; the process then says how it ended. Give it a
      // moment, so the person reads "exit code 4: <what it said>" and not "connection closed".
      let reason: unknown = error;
      if (!(error instanceof AgentError || error instanceof AcpTimeoutError) && entry.process) {
        const end = await entry.process.waitForEnd(1000);
        if (end) reason = describeEnd(label, end);
      }
      this.fail(entry, reason, label);
    }
  }

  /** Asks the agent for a session. An agent that wants a sign-in first puts this one on hold. */
  private async openRemoteSession(entry: Entry): Promise<void> {
    const agentProcess = entry.process;
    if (!agentProcess || entry.closing) return;
    try {
      entry.remoteId = await agentProcess.newSession(entry.detail.cwd);
      if (!entry.closing && !ENDED.includes(entry.detail.status)) this.setStatus(entry, 'ready');
    } catch (error) {
      if (!(error instanceof AuthRequiredError)) throw error;
      const methods = entry.hello?.authMethods ?? [];
      if (methods.length === 0) {
        throw new AgentError(
          409,
          'sign_in_unavailable',
          `${entry.detail.agentLabel} says you need to sign in, but it offers no way to do that from here. Sign in with its own command first, then start a new session.`,
        );
      }
      this.setStatus(entry, 'auth_required', { authMethods: methods });
    }
  }

  /** Signs the agent in with one of the methods it offered, then asks again for a session. */
  authenticate(id: string, methodId: string): AgentSession {
    const entry = this.entry(id);
    if (entry.detail.status !== 'auth_required') {
      throw new AgentError(
        409,
        'not_waiting_for_sign_in',
        'This agent is not waiting for a sign-in.',
      );
    }
    if (!entry.detail.authMethods.some((m) => m.id === methodId)) {
      throw new AgentError(400, 'unknown_method', 'The agent did not offer that way to sign in.');
    }
    this.setStatus(entry, 'authenticating');
    void (async () => {
      try {
        await entry.process?.authenticate(methodId);
        await this.openRemoteSession(entry);
      } catch (error) {
        if (entry.closing || ENDED.includes(entry.detail.status)) return;
        if (error instanceof AuthRequiredError || error instanceof Error) {
          this.setStatus(entry, 'auth_required', {
            error: `Sign-in did not work: ${error.message}`,
            authMethods: entry.hello?.authMethods ?? [],
          });
        }
      }
    })();
    return this.summary(entry);
  }

  /* ── prompting ── */

  /**
   * Starts a turn. Sending the same prompt id again returns the existing one and starts nothing, so
   * a retried request cannot send twice.
   */
  send(id: string, input: SendPrompt): { duplicate: boolean } {
    const entry = this.entry(id);
    if (entry.detail.items.some((i) => i.id === input.id)) return { duplicate: true };
    const status = entry.detail.status;
    if (status !== 'ready') {
      const why: Partial<Record<AgentStatus, string>> = {
        running: 'The agent is still working. Stop it first, or wait for it to finish.',
        starting: 'The agent is still starting.',
        auth_required: 'The agent needs you to sign in first.',
        authenticating: 'The agent is signing in.',
        failed: 'This session stopped on an error. Start a new one.',
        closed: 'This session has ended. Start a new one.',
      };
      throw new AgentError(409, 'not_ready', why[status] ?? 'The agent cannot take a prompt now.');
    }
    const [text, truncated] = clip(input.text);
    entry.streaming = null;
    this.addItem(entry, { kind: 'user', id: input.id, text, truncated });
    this.setStatus(entry, 'running', { stopReason: null });
    void this.runTurn(entry, input.text);
    return { duplicate: false };
  }

  private async runTurn(entry: Entry, text: string): Promise<void> {
    const agentProcess = entry.process;
    const remoteId = entry.remoteId;
    if (!agentProcess || !remoteId) return;
    entry.turnRunning = true;
    try {
      const stopReason = await agentProcess.prompt(remoteId, text);
      this.endTurn(entry, { stopReason });
    } catch (error) {
      if (entry.closing || ENDED.includes(entry.detail.status)) return;
      const message =
        error instanceof AuthRequiredError
          ? 'The agent says you need to sign in again.'
          : error instanceof Error
            ? error.message
            : 'The agent failed.';
      this.addItem(entry, {
        kind: 'notice',
        id: this.nextId(entry, 'n'),
        level: 'error',
        text: message,
      });
      this.endTurn(entry, { error: message });
    }
  }

  private endTurn(entry: Entry, result: { stopReason?: string; error?: string }): void {
    entry.turnRunning = false;
    clearTimeout(entry.cancelTimer);
    entry.cancelTimer = undefined;
    entry.streaming = null;
    this.cancelPending(entry);
    if (ENDED.includes(entry.detail.status) || entry.closing) return;
    this.setStatus(entry, 'ready', {
      stopReason: result.stopReason ?? null,
      error: result.error ?? null,
    });
  }

  /** Stop. Pending approvals are cancelled first (never approved); then the agent is asked to stop. */
  cancel(id: string): { cancelled: boolean } {
    const entry = this.entry(id);
    if (!entry.turnRunning || !entry.process || !entry.remoteId) return { cancelled: false };
    this.cancelPending(entry);
    entry.process.cancel(entry.remoteId);
    if (!entry.cancelTimer) {
      entry.cancelTimer = setTimeout(() => {
        if (!entry.turnRunning) return;
        this.addItem(entry, {
          kind: 'notice',
          id: this.nextId(entry, 'n'),
          level: 'error',
          text: 'The agent did not stop when asked, so it was ended.',
        });
        this.shutdown(entry, 'closed', 'The agent did not stop when asked, so it was ended.');
      }, this.o.cancelGraceMs);
      entry.cancelTimer.unref();
    }
    return { cancelled: true };
  }

  /* ── approvals ── */

  private onPermission(
    entry: Entry,
    request: RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<Outcome> {
    if (entry.closing || ENDED.includes(entry.detail.status)) {
      return Promise.resolve({ outcome: 'cancelled' });
    }
    entry.streaming = null;
    const known = entry.detail.items.find(
      (i): i is ToolItem => i.kind === 'tool' && i.id === request.toolCall.toolCallId,
    );
    const id = this.nextId(entry, 'p');
    const options = request.options.slice(0, AGENT_LIMITS.options).map((o) => ({
      id: o.optionId,
      name: o.name,
      kind: o.kind,
    }));
    const kind = request.toolCall.kind;
    const item: PermissionItem = {
      kind: 'permission',
      id,
      toolCallId: request.toolCall.toolCallId,
      title: request.toolCall.title ?? known?.title ?? UNTITLED_TOOL,
      tool: kind && toolKinds.has(kind) ? kind : (known?.tool ?? 'other'),
      input: compact(request.toolCall.rawInput) ?? known?.input ?? null,
      options,
      status: 'pending',
      optionId: null,
    };
    return new Promise<Outcome>((resolve) => {
      const settle = (outcome: Outcome): void => {
        if (!entry.pending.delete(id)) return;
        resolve(outcome);
      };
      entry.pending.set(id, { options: new Set(options.map((o) => o.id)), resolve: settle });
      signal.addEventListener('abort', () => this.cancelOne(entry, id), { once: true });
      this.addItem(entry, item);
    });
  }

  /** The person's answer. The same answer twice is accepted; a different one is refused. */
  answer(
    id: string,
    permissionId: string,
    optionId: string,
  ): { item: PermissionItem; duplicate: boolean } {
    const entry = this.entry(id);
    const item = entry.detail.items.find(
      (i): i is PermissionItem => i.kind === 'permission' && i.id === permissionId,
    );
    if (!item) throw new AgentError(404, 'approval_not_found', 'No such approval.');
    const pending = entry.pending.get(permissionId);
    if (!pending || item.status !== 'pending') {
      if (item.status === 'selected' && item.optionId === optionId) {
        return { item, duplicate: true };
      }
      throw new AgentError(
        409,
        'already_answered',
        item.status === 'cancelled'
          ? 'That approval was cancelled.'
          : 'That approval was already answered.',
      );
    }
    if (!pending.options.has(optionId)) {
      throw new AgentError(400, 'unknown_option', 'The agent did not offer that option.');
    }
    const updated: PermissionItem = { ...item, status: 'selected', optionId };
    this.emit(entry, { type: 'item.updated', item: updated });
    pending.resolve({ outcome: 'selected', optionId });
    return { item: updated, duplicate: false };
  }

  private cancelOne(entry: Entry, permissionId: string): void {
    const pending = entry.pending.get(permissionId);
    if (!pending) return;
    const item = entry.detail.items.find(
      (i): i is PermissionItem => i.kind === 'permission' && i.id === permissionId,
    );
    if (item && item.status === 'pending') {
      this.emit(entry, { type: 'item.updated', item: { ...item, status: 'cancelled' } });
    }
    pending.resolve({ outcome: 'cancelled' });
  }

  private cancelPending(entry: Entry): void {
    for (const id of [...entry.pending.keys()]) this.cancelOne(entry, id);
  }

  /* ── what the agent sends ── */

  private onUpdate(entry: Entry, update: SessionUpdate): void {
    if (entry.closing) return;
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const kind = update.sessionUpdate === 'agent_message_chunk' ? 'agent' : 'thought';
        const content = update.content;
        const text = content.type === 'text' ? content.text : `[${content.type}]`;
        const messageId = update.messageId ?? null;
        const now = entry.streaming;
        if (now && now.kind === kind && now.messageId === messageId) {
          this.emit(entry, { type: 'item.delta', id: now.id, text });
          return;
        }
        const id = this.nextId(entry, kind === 'agent' ? 'a' : 't');
        const [first, truncated] = clip(text);
        entry.streaming = { kind, id, messageId };
        this.addItem(entry, { kind, id, text: first, truncated });
        return;
      }
      case 'tool_call': {
        entry.streaming = null;
        const existing = entry.detail.items.find(
          (i) => i.kind === 'tool' && i.id === update.toolCallId,
        );
        const item = this.toolItem(
          update.toolCallId,
          existing?.kind === 'tool' ? existing : undefined,
          update,
        );
        if (existing) this.emit(entry, { type: 'item.updated', item });
        else this.addItem(entry, item);
        return;
      }
      case 'tool_call_update': {
        entry.streaming = null;
        const existing = entry.detail.items.find(
          (i): i is ToolItem => i.kind === 'tool' && i.id === update.toolCallId,
        );
        const item = this.toolItem(update.toolCallId, existing, update);
        if (existing) this.emit(entry, { type: 'item.updated', item });
        else this.addItem(entry, item);
        return;
      }
      case 'plan':
        this.emit(entry, {
          type: 'plan.updated',
          plan: update.entries.slice(0, AGENT_LIMITS.planEntries).map((e) => ({
            content: e.content,
            priority: e.priority,
            status: e.status,
          })),
        });
        return;
      case 'notice':
        entry.streaming = null;
        this.addItem(entry, {
          kind: 'notice',
          id: this.nextId(entry, 'n'),
          level: update.severity === 'error' ? 'error' : 'info',
          text: [update.title, update.description].filter(Boolean).join(' — '),
        });
        return;
      default:
        // Modes, commands, usage and other updates are not shown in this version.
        return;
    }
  }

  /** Builds a tool item from a call or an update to one: only what the agent sent replaces what we hold. */
  private toolItem(
    id: string,
    existing: ToolItem | undefined,
    update: {
      title?: string | null;
      kind?: string | null;
      status?: string | null;
      content?: readonly unknown[] | null;
      locations?: readonly { path: string; line?: number | null }[] | null;
      rawInput?: unknown;
    },
  ): ToolItem {
    const kind =
      update.kind && toolKinds.has(update.kind) ? (update.kind as ToolItem['tool']) : undefined;
    const status =
      update.status === 'pending' ||
      update.status === 'in_progress' ||
      update.status === 'completed' ||
      update.status === 'failed'
        ? update.status
        : undefined;
    return {
      kind: 'tool',
      id,
      title: update.title ?? existing?.title ?? UNTITLED_TOOL,
      tool: kind ?? existing?.tool ?? 'other',
      status: status ?? existing?.status ?? 'pending',
      content: update.content ? mapContent(update.content) : (existing?.content ?? []),
      locations: update.locations
        ? update.locations
            .slice(0, AGENT_LIMITS.locations)
            .map((l) => ({ path: l.path, line: l.line ?? null }))
        : (existing?.locations ?? []),
      input: compact(update.rawInput) ?? existing?.input ?? null,
    };
  }

  /* ── ending ── */

  private onProcessEnded(entry: Entry, message: string): void {
    entry.turnRunning = false;
    clearTimeout(entry.cancelTimer);
    this.cancelPending(entry);
    if (entry.closing || ENDED.includes(entry.detail.status)) return;
    this.setStatus(entry, 'failed', { error: message });
  }

  private fail(entry: Entry, error: unknown, label: string): void {
    if (entry.closing || ENDED.includes(entry.detail.status)) return;
    const message = error instanceof Error ? error.message : `${label} failed to start.`;
    entry.closing = true;
    entry.process?.close(this.o.killGraceMs);
    this.cancelPending(entry);
    this.setStatus(entry, 'failed', { error: message });
  }

  /** Ends the agent's process and records why. */
  private shutdown(entry: Entry, status: 'closed' | 'failed', error: string | null): void {
    entry.closing = true;
    entry.turnRunning = false;
    clearTimeout(entry.cancelTimer);
    this.cancelPending(entry);
    entry.process?.close(this.o.killGraceMs);
    if (!ENDED.includes(entry.detail.status)) this.setStatus(entry, status, { error });
  }

  /** Ends the agent if it is running and forgets the session, transcript included. */
  remove(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.closing = true;
    clearTimeout(entry.cancelTimer);
    this.cancelPending(entry);
    entry.process?.close(this.o.killGraceMs);
    this.entries.delete(id);
    for (const subscriber of entry.subscribers) subscriber.gone();
    entry.subscribers.clear();
    return true;
  }

  /** Ends the agent but keeps the transcript to read. */
  stop(id: string): AgentSession {
    const entry = this.entry(id);
    if (!ENDED.includes(entry.detail.status)) this.shutdown(entry, 'closed', null);
    return this.summary(entry);
  }

  /** The process ids of the agents that are running. For diagnostics and tests. */
  processIds(): number[] {
    return [...this.entries.values()].flatMap((e) => (e.process?.pid ? [e.process.pid] : []));
  }

  /** The daemon is shutting down: no agent is left running. */
  close(): void {
    for (const entry of this.entries.values()) {
      entry.closing = true;
      clearTimeout(entry.cancelTimer);
      this.cancelPending(entry);
      entry.process?.close(0);
    }
    this.entries.clear();
  }
}

function mapContent(content: readonly unknown[]): ToolContent[] {
  const out: ToolContent[] = [];
  for (const raw of content.slice(0, AGENT_LIMITS.toolContent)) {
    const c = raw as {
      type?: string;
      content?: { type?: string; text?: string };
      path?: string;
      oldText?: string | null;
      newText?: string;
    };
    if (c.type === 'content') {
      const inner = c.content;
      const [text, truncated] = clip(
        inner?.type === 'text' ? (inner.text ?? '') : `[${inner?.type ?? 'content'}]`,
      );
      out.push({ type: 'text', text, truncated });
    } else if (c.type === 'diff' && typeof c.path === 'string' && typeof c.newText === 'string') {
      const [newText, cutNew] = clip(c.newText);
      const [oldText, cutOld] =
        c.oldText === null || c.oldText === undefined ? [null, false] : clip(c.oldText);
      out.push({ type: 'diff', path: c.path, oldText, newText, truncated: cutNew || cutOld });
    } else if (c.type === 'terminal') {
      out.push({ type: 'text', text: '[Terminal output is not shown here.]', truncated: false });
    }
  }
  return out;
}
