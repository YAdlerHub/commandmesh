import {
  RequestError,
  client,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ClientConnection,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionUpdate,
} from '@agentclientprotocol/sdk';
import type { AuthMethod } from '@aetheros/shared';
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { killTree, type Launch } from './launch.js';

export interface EndInfo {
  code: number | null;
  signal: string | null;
  stderr: string;
  spawnError?: string;
}

/** What the agent process tells us. Called in the order the agent sent things. */
export interface AcpHandlers {
  /** A `session/update`: the agent said or did something. */
  update(sessionId: string, update: SessionUpdate): void;
  /**
   * The agent wants permission. Resolves when the person has answered. `signal` aborts when the
   * agent withdraws the request or the connection ends; answer `cancelled` then.
   */
  permission(
    request: RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<RequestPermissionResponse['outcome']>;
  /** The process ended (or could not start). Called once. */
  closed(info: EndInfo): void;
}

/** The agent says a sign-in is needed before it can do that (JSON-RPC -32000). */
export class AuthRequiredError extends Error {}

/** The agent answered with an error. `message` is the agent's own words. */
export class AcpRequestError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

export class AcpTimeoutError extends Error {}

export interface AgentHello {
  agentName: string | null;
  authMethods: AuthMethod[];
}

export interface AcpProcessOptions {
  launch: Launch;
  cwd: string;
  env: Record<string, string>;
  handlers: AcpHandlers;
  /** Test seam. */
  spawnFn?: (file: string, args: string[], options: SpawnOptions) => ChildProcess;
  platform?: NodeJS.Platform;
  /** How long the handshake, a new session or a sign-in may take. */
  setupTimeoutMs?: number;
  signInTimeoutMs?: number;
  clientName: string;
  clientVersion: string;
}

const STDERR_TAIL = 4096;

/**
 * One agent: a child process we speak the Agent Client Protocol with over its stdin and stdout.
 *
 * What we tell the agent about ourselves is deliberately small. We do not offer to read or write
 * files or to run terminals for it (`fs` and `terminal` are false), so the agent uses its own tools
 * in its own working folder, and asks the person through `session/request_permission` before it
 * does anything it considers risky. That is what the approval cards in the page are.
 */
export class AcpProcess {
  private readonly child: ChildProcess;
  private readonly connection: ClientConnection;
  private stderr = '';
  private ended = false;
  private endInfo: EndInfo | undefined;
  private readonly endWaiters = new Set<(info: EndInfo) => void>();
  private readonly platform: NodeJS.Platform;

  constructor(private readonly o: AcpProcessOptions) {
    this.platform = o.platform ?? process.platform;
    const spawnFn = o.spawnFn ?? spawn;
    this.child = spawnFn(o.launch.file, o.launch.args, {
      cwd: o.cwd,
      env: o.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group on POSIX, so ending the agent ends what the agent started.
      detached: this.platform !== 'win32',
      windowsHide: true,
      windowsVerbatimArguments: o.launch.windowsVerbatimArguments,
    });
    const { stdin, stdout, stderr } = this.child;
    stdin?.on('error', () => undefined); // the agent may exit while we are still writing
    stderr?.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString('utf8')).slice(-STDERR_TAIL);
    });
    this.child.once('error', (error) => this.end(null, null, error.message));
    this.child.once('close', (code, signal) => this.end(code, signal));

    if (!stdin || !stdout) throw new Error('The agent process has no stdio.');
    const app = client({ name: o.clientName })
      .onNotification(methods.client.session.update, ({ params }) => {
        o.handlers.update(params.sessionId, params.update);
      })
      .onRequest(methods.client.session.requestPermission, async ({ params, signal }) => {
        try {
          return { outcome: await o.handlers.permission(params, signal) };
        } catch {
          return { outcome: { outcome: 'cancelled' as const } };
        }
      });
    this.connection = app.connect(ndJsonStream(Writable.toWeb(stdin), Readable.toWeb(stdout)));
    this.connection.closed.catch(() => undefined);
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  private end(code: number | null, signal: string | null, spawnError?: string): void {
    if (this.ended) return;
    this.ended = true;
    this.connection?.close(new Error(spawnError ?? 'The agent process ended.'));
    const info: EndInfo = {
      code,
      signal,
      stderr: this.stderr.trim(),
      ...(spawnError ? { spawnError } : {}),
    };
    this.endInfo = info;
    for (const waiter of this.endWaiters) waiter(info);
    this.endWaiters.clear();
    this.o.handlers.closed(info);
  }

  /**
   * How the process ended, if it ends within `ms`. A request that fails because the process is gone
   * fails a moment before the process reports how it ended; this lets the caller tell the person why.
   */
  waitForEnd(ms: number): Promise<EndInfo | undefined> {
    if (this.endInfo) return Promise.resolve(this.endInfo);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.endWaiters.delete(waiter);
        resolve(undefined);
      }, ms);
      const waiter = (info: EndInfo): void => {
        clearTimeout(timer);
        resolve(info);
      };
      this.endWaiters.add(waiter);
    });
  }

  private async request<T>(run: () => Promise<T>, timeoutMs: number, what: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new AcpTimeoutError(`The agent did not answer ${what} in time.`)),
        timeoutMs,
      );
    });
    try {
      return await Promise.race([run(), timeout]);
    } catch (error) {
      throw translate(error);
    } finally {
      clearTimeout(timer);
    }
  }

  async initialize(): Promise<AgentHello> {
    const response = await this.request(
      () =>
        this.connection.agent.request(methods.agent.initialize, {
          protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: this.o.clientName, version: this.o.clientVersion },
        }),
      this.o.setupTimeoutMs ?? 30_000,
      'the handshake',
    );
    const info = response.agentInfo;
    return {
      agentName: info
        ? `${info.title ?? info.name}${info.version ? ` ${info.version}` : ''}`
        : null,
      authMethods: (response.authMethods ?? []).map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description ?? null,
      })),
    };
  }

  async authenticate(methodId: string): Promise<void> {
    await this.request(
      () => this.connection.agent.request(methods.agent.authenticate, { methodId }),
      this.o.signInTimeoutMs ?? 300_000,
      'the sign-in',
    );
  }

  async newSession(cwd: string): Promise<string> {
    const response = await this.request(
      () => this.connection.agent.request(methods.agent.session.new, { cwd, mcpServers: [] }),
      this.o.setupTimeoutMs ?? 60_000,
      'a new session',
    );
    return response.sessionId;
  }

  /** Runs one turn. Resolves with how it stopped. No timeout: a turn lasts as long as the agent works. */
  async prompt(sessionId: string, text: string): Promise<string> {
    try {
      const response = await this.connection.agent.request(methods.agent.session.prompt, {
        sessionId,
        prompt: [{ type: 'text', text }],
      });
      return response.stopReason;
    } catch (error) {
      throw translate(error);
    }
  }

  /** Asks the agent to stop the current turn. It answers the prompt with `cancelled`. */
  cancel(sessionId: string): void {
    void this.connection.agent
      .notify(methods.agent.session.cancel, { sessionId })
      .catch(() => undefined);
  }

  /** Ends the agent: asks it to stop, and kills what is left after `graceMs`. */
  close(graceMs = 1500): void {
    if (this.ended) return;
    killTree(this.child, 'SIGTERM', this.platform);
    const timer = setTimeout(() => killTree(this.child, 'SIGKILL', this.platform), graceMs);
    timer.unref();
    this.child.once('close', () => clearTimeout(timer));
  }
}

function translate(error: unknown): Error {
  if (error instanceof AcpTimeoutError) return error;
  if (error instanceof RequestError) {
    // -32000 is the protocol's "authentication required".
    if (error.code === -32000) return new AuthRequiredError(error.message);
    return new AcpRequestError(error.message, error.code);
  }
  return error instanceof Error ? error : new Error(String(error));
}
