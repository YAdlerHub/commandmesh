import {
  CoreToNodeSchema,
  decodeFrame,
  MESH_CLOSE,
  MESH_WS_PATH,
  type NodeInfo,
  type NodeToCore,
} from '@aetheros/shared';
import WebSocket from 'ws';
import { toWebSocketUrl } from './config.js';
import { JobRunner, type RunnerDeps } from './jobs/runner.js';
import type { TelemetrySampler } from './telemetry.js';

export interface AgentClientOptions {
  serverUrl: string;
  token: string;
  /** Collects hardware/tool facts. Called on connect and on a rescan request. */
  scan(): Promise<NodeInfo>;
  runner: Omit<RunnerDeps, 'send' | 'isConnected' | 'onToolsChanged'>;
  sampler: TelemetrySampler;
  telemetryMs?: number;
  /** A silent socket this long is treated as dead (the core pings every 15 s). */
  staleMs?: number;
  backoffMs?: { min: number; max: number };
  /** Test seam. */
  random?: () => number;
  log?: (line: string) => void;
  onFatal?: (reason: string) => void;
  /** Every state change, so callers (and tests) can observe short-lived states. */
  onState?: (state: ClientState) => void;
}

export type ClientState = 'idle' | 'connecting' | 'online' | 'offline' | 'stopped';

const FATAL: Record<number, string> = {
  [MESH_CLOSE.REVOKED]: 'This node was revoked by the control plane. Pair it again to reconnect.',
  [MESH_CLOSE.UNAUTHORIZED]: 'The control plane rejected this node’s token. Pair it again.',
  [MESH_CLOSE.REPLACED]: 'Another agent connected with the same identity, so this one stopped.',
};

/** Exponential backoff with full jitter, capped. */
export function backoffDelay(
  attempt: number,
  range: { min: number; max: number },
  random: () => number,
): number {
  const ceiling = Math.min(range.max, range.min * 2 ** attempt);
  return Math.round(range.min + random() * (ceiling - range.min));
}

export class AgentClient {
  readonly runner: JobRunner;
  private ws: WebSocket | undefined;
  private ready = false;
  private attempt = 0;
  private stopped = false;
  private current: ClientState = 'idle';
  private timers = new Set<NodeJS.Timeout>();
  private lastHeard = Date.now();
  private cachedInfo: { at: number; info: NodeInfo } | undefined;

  constructor(private readonly options: AgentClientOptions) {
    this.runner = new JobRunner({
      ...options.runner,
      send: (message) => this.sendIfReady(message),
      isConnected: () => this.ready,
      onToolsChanged: () => this.pushInfo(true),
    });
  }

  get status(): ClientState {
    return this.current;
  }

  private set state(next: ClientState) {
    if (next === this.current) return;
    this.current = next;
    this.options.onState?.(next);
  }

  private get state(): ClientState {
    return this.current;
  }

  start(): void {
    if (this.state !== 'idle' && this.state !== 'stopped') return;
    this.stopped = false;
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.state = 'stopped';
    this.ready = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    const ws = this.ws;
    this.ws = undefined;
    ws?.removeAllListeners('close');
    ws?.close(1000, 'agent stopping');
    await this.runner.stopAll();
  }

  private log(line: string): void {
    this.options.log?.(line);
  }

  private later(fn: () => void, ms: number, repeat = false): void {
    const timer = repeat ? setInterval(fn, ms) : setTimeout(fn, ms);
    timer.unref();
    this.timers.add(timer);
  }

  private clearTimers(): void {
    for (const t of this.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.timers.clear();
  }

  private sendIfReady(message: NodeToCore): void {
    // Before `welcome` nothing is forwarded: reconcile() resends exactly what the core lacks.
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(message));
  }

  private rawSend(message: NodeToCore): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private connect(): void {
    if (this.stopped) return;
    this.state = 'connecting';
    const url = toWebSocketUrl(this.options.serverUrl, MESH_WS_PATH);
    this.log(`connecting to ${url}`);
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${this.options.token}` } });
    this.ws = ws;
    this.ready = false;

    ws.on('open', () => {
      this.lastHeard = Date.now();
      void this.sendHello(ws);
    });
    ws.on('message', (raw) => this.onMessage(ws, decodeFrame(raw)));
    ws.on('error', (err) => this.log(`socket error: ${err.message}`));
    // The HTTP upgrade itself can be refused (revoked/unknown token → 401).
    ws.on('unexpected-response', (_req, res) => {
      const code = res.statusCode ?? 0;
      res.resume();
      if (code === 401 || code === 403) this.fatal(FATAL[MESH_CLOSE.UNAUTHORIZED]!);
      else this.log(`upgrade refused: HTTP ${code}`);
    });
    ws.on('close', (code, reason) => this.onClose(ws, code, String(reason)));
  }

  private async sendHello(ws: WebSocket): Promise<void> {
    try {
      const info = await this.scan(false);
      if (ws !== this.ws || ws.readyState !== WebSocket.OPEN) return;
      this.rawSend({
        type: 'hello',
        info,
        resume: this.runner.resumeInfo(),
        runningJobIds: this.runner.runningJobIds(),
      });
    } catch (err) {
      this.log(`scan failed: ${(err as Error).message}`);
      ws.close(1011, 'scan failed');
    }
  }

  private async scan(force: boolean): Promise<NodeInfo> {
    const cached = this.cachedInfo;
    if (!force && cached && Date.now() - cached.at < 30_000) return cached.info;
    const started = Date.now();
    const info = await this.options.scan();
    this.log(`scan finished in ${Date.now() - started} ms`);
    this.cachedInfo = { at: Date.now(), info };
    return info;
  }

  private async pushInfo(force: boolean): Promise<void> {
    const info = await this.scan(force);
    this.sendIfReady({ type: 'info', info });
  }

  private onMessage(ws: WebSocket, raw: string): void {
    if (ws !== this.ws) return;
    this.lastHeard = Date.now();
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return this.log('ignored a non-JSON frame from the control plane');
    }
    const parsed = CoreToNodeSchema.safeParse(json);
    if (!parsed.success) return this.log('ignored an unrecognised message from the control plane');
    const message = parsed.data;
    switch (message.type) {
      case 'welcome':
        this.onWelcome(message.ackedSeq);
        break;
      case 'job.dispatch':
        this.runner.start(message.jobId, message.spec);
        break;
      case 'job.cancel':
        this.runner.cancel(message.jobId);
        break;
      case 'rescan':
        void this.pushInfo(true).catch((e: Error) => this.log(`rescan failed: ${e.message}`));
        break;
      case 'ping':
        this.rawSend({ type: 'pong' });
        break;
    }
  }

  private onWelcome(ackedSeq: Readonly<Record<string, number>>): void {
    this.ready = true;
    this.attempt = 0;
    this.state = 'online';
    this.log('online');
    this.runner.reconcile(ackedSeq);
    const every = this.options.telemetryMs ?? 5000;
    const sample = async (): Promise<void> => {
      try {
        this.sendIfReady({ type: 'telemetry', telemetry: await this.options.sampler.sample() });
      } catch {
        /* a failed sample is simply skipped */
      }
    };
    void sample();
    this.later(() => void sample(), every, true);
    const stale = this.options.staleMs ?? 45_000;
    this.later(
      () => {
        if (Date.now() - this.lastHeard > stale) {
          this.log('control plane went silent; reconnecting');
          this.ws?.terminate();
        }
      },
      Math.max(1000, Math.floor(stale / 3)),
      true,
    );
  }

  private fatal(reason: string): void {
    if (this.stopped) return;
    this.stopped = true;
    this.state = 'stopped';
    this.ready = false;
    this.clearTimers();
    this.log(reason);
    this.options.onFatal?.(reason);
    void this.runner.stopAll();
  }

  private onClose(ws: WebSocket, code: number, reason: string): void {
    if (ws !== this.ws) return;
    this.ws = undefined;
    this.ready = false;
    this.clearTimers();
    const fatal = FATAL[code];
    if (fatal) return this.fatal(fatal);
    if (this.stopped) return;
    this.state = 'offline';
    const range = this.options.backoffMs ?? { min: 500, max: 30_000 };
    const delay = backoffDelay(this.attempt++, range, this.options.random ?? Math.random);
    this.log(`disconnected (${code}${reason ? ` ${reason}` : ''}); retrying in ${delay} ms`);
    this.later(() => this.connect(), delay);
  }
}
