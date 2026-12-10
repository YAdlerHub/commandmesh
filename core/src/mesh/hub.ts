import { randomInt, randomUUID } from 'node:crypto';
import { posix, win32 } from 'node:path';
import {
  decodeFrame,
  MESH_CLOSE,
  NodeInfoSchema,
  NodeToCoreSchema,
  TERMINAL_JOB_STATUSES,
  type CoreToNode,
  type CreatePairingResponse,
  type DeviceView,
  type Job,
  type JobEvent,
  type JobSpec,
  type JobStatus,
  type NodeInfo,
  type NodeToCore,
  type PairRequest,
  type PairResponse,
  type Telemetry,
  type UiEvent,
} from '@aetheros/shared';
import type { WebSocket } from 'ws';
import { all, one, type Db } from '../db.js';
import { newDeviceToken, sha256Hex } from '../security.js';

export class MeshError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface DeviceRow {
  id: string;
  name: string;
  kind: string;
  token_hash: string;
  created_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
  info_json: string | null;
}

interface JobRow {
  id: string;
  node_id: string;
  spec_json: string;
  status: string;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  exit_code: number | null;
  cancel_requested: number;
  idempotency_key: string | null;
}

interface LiveNode {
  readonly deviceId: string;
  readonly socket: WebSocket;
  hello: boolean;
  lastHeard: number;
  heartbeat: NodeJS.Timeout | undefined;
}

export interface HubOptions {
  db: Db;
  now?: () => Date;
  pairingTtlMs?: number;
  heartbeatMs?: number;
  staleMs?: number;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1

export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function newPairingCode(): string {
  let raw = '';
  for (let i = 0; i < 8; i += 1) raw += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** UX pre-check only; the node re-validates with realpath and is the authority. */
export function isInsideAnyRoot(
  target: string,
  roots: readonly string[],
  platform: string,
): boolean {
  const p = platform === 'win32' ? win32 : posix;
  const norm = (v: string): string => {
    const n = p.resolve(v);
    return platform === 'win32' ? n.toLowerCase() : n;
  };
  const t = norm(target);
  return roots.some((root) => {
    const r = norm(root);
    return t === r || t.startsWith(r.endsWith(p.sep) ? r : r + p.sep);
  });
}

export class MeshHub {
  private readonly db: Db;
  private readonly now: () => Date;
  private readonly pairingTtlMs: number;
  private readonly heartbeatMs: number;
  private readonly staleMs: number;
  private readonly live = new Map<string, LiveNode>();
  private readonly telemetry = new Map<string, Telemetry>();
  private readonly uiListeners = new Set<(event: UiEvent) => void>();

  constructor(options: HubOptions) {
    this.db = options.db;
    this.now = options.now ?? (() => new Date());
    this.pairingTtlMs = options.pairingTtlMs ?? 5 * 60_000;
    this.heartbeatMs = options.heartbeatMs ?? 15_000;
    this.staleMs = options.staleMs ?? 45_000;
  }

  private iso(): string {
    return this.now().toISOString();
  }

  /* ───────────────────────────── pairing & devices ───────────────────────────── */

  createPairingCode(baseUrl: string): CreatePairingResponse {
    const code = newPairingCode();
    const expiresAt = new Date(this.now().getTime() + this.pairingTtlMs).toISOString();
    this.db
      .prepare('INSERT INTO pairing_codes (code_hash, expires_at) VALUES (?, ?)')
      .run(sha256Hex(normalizeCode(code)), expiresAt);
    const pairUrl = `commandmesh://pair?u=${encodeURIComponent(baseUrl)}&c=${encodeURIComponent(code)}`;
    return { code, expiresAt, pairUrl };
  }

  /** Redeems a single-use code. Throws a uniform error for unknown/expired/used codes. */
  pair(request: PairRequest): PairResponse {
    if (request.kind === 'mobile') {
      throw new MeshError(501, 'not_implemented', 'Mobile pairing arrives with the Android app.');
    }
    const nowIso = this.iso();
    const redeemed = this.db
      .prepare(
        'UPDATE pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?',
      )
      .run(nowIso, sha256Hex(normalizeCode(request.code)), nowIso);
    if (Number(redeemed.changes) !== 1) {
      throw new MeshError(
        403,
        'invalid_code',
        'That pairing code is invalid, expired or already used.',
      );
    }
    const id = randomUUID();
    const token = newDeviceToken();
    this.db
      .prepare(
        'INSERT INTO devices (id, name, kind, token_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, request.name, request.kind, sha256Hex(token), nowIso);
    this.emit({ type: 'device.upsert', device: this.viewOf(this.mustDevice(id)) });
    return { deviceId: id, token };
  }

  authenticate(token: string): DeviceRow | undefined {
    return one<DeviceRow>(
      this.db,
      'SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL',
      sha256Hex(token),
    );
  }

  listDevices(): DeviceView[] {
    return all<DeviceRow>(
      this.db,
      'SELECT * FROM devices WHERE revoked_at IS NULL ORDER BY created_at',
    ).map((row) => this.viewOf(row));
  }

  /** Revokes a device: token dies, socket closes immediately, queued work is cancelled. */
  revoke(id: string): boolean {
    const row = one<DeviceRow>(
      this.db,
      'SELECT * FROM devices WHERE id = ? AND revoked_at IS NULL',
      id,
    );
    if (!row) return false;
    const nowIso = this.iso();
    this.db.prepare('UPDATE devices SET revoked_at = ? WHERE id = ?').run(nowIso, id);
    const open = all<JobRow>(
      this.db,
      `SELECT * FROM jobs WHERE node_id = ? AND status IN ('queued','running')`,
      id,
    );
    for (const job of open) {
      const status: JobStatus = job.status === 'queued' ? 'cancelled' : 'failed';
      this.appendSystemEvent(job.id, `Device revoked; job ${status}.`);
      this.finishJob(job.id, status, null);
    }
    const live = this.live.get(id);
    if (live) {
      this.live.delete(id);
      this.stopHeartbeat(live);
      live.socket.close(MESH_CLOSE.REVOKED, 'device revoked');
    }
    this.telemetry.delete(id);
    this.emit({ type: 'device.removed', id });
    return true;
  }

  /* ───────────────────────────── node connections ───────────────────────────── */

  attachNode(device: DeviceRow, socket: WebSocket): void {
    const previous = this.live.get(device.id);
    if (previous) {
      this.live.delete(device.id);
      this.stopHeartbeat(previous);
      previous.socket.close(MESH_CLOSE.REPLACED, 'replaced by a newer connection');
    }
    const live: LiveNode = {
      deviceId: device.id,
      socket,
      hello: false,
      lastHeard: Date.now(),
      heartbeat: undefined,
    };
    live.heartbeat = setInterval(() => {
      if (Date.now() - live.lastHeard > this.staleMs) {
        socket.terminate();
        return;
      }
      this.send(live, { type: 'ping' });
    }, this.heartbeatMs);
    live.heartbeat.unref();
    this.live.set(device.id, live);

    socket.on('message', (raw) => {
      live.lastHeard = Date.now();
      let parsed: NodeToCore;
      try {
        parsed = NodeToCoreSchema.parse(JSON.parse(decodeFrame(raw)));
      } catch {
        socket.close(MESH_CLOSE.PROTOCOL, 'invalid message');
        return;
      }
      if (!live.hello && parsed.type !== 'hello') {
        socket.close(MESH_CLOSE.PROTOCOL, 'expected hello');
        return;
      }
      this.onNodeMessage(live, parsed);
    });
    socket.on('close', () => this.onNodeClose(live));
    socket.on('error', () => socket.terminate());
  }

  private onNodeClose(live: LiveNode): void {
    this.stopHeartbeat(live);
    if (this.live.get(live.deviceId) !== live) return; // already replaced or revoked
    this.live.delete(live.deviceId);
    this.telemetry.delete(live.deviceId);
    this.db
      .prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?')
      .run(this.iso(), live.deviceId);
    const row = one<DeviceRow>(this.db, 'SELECT * FROM devices WHERE id = ?', live.deviceId);
    if (row && !row.revoked_at) this.emit({ type: 'device.upsert', device: this.viewOf(row) });
  }

  private onNodeMessage(live: LiveNode, message: NodeToCore): void {
    const id = live.deviceId;
    switch (message.type) {
      case 'hello':
        this.onHello(live, message);
        return;
      case 'info':
        this.storeInfo(id, message.info);
        return;
      case 'telemetry':
        this.telemetry.set(id, message.telemetry);
        this.emit({ type: 'device.telemetry', id, telemetry: message.telemetry });
        return;
      case 'job.started': {
        const res = this.db
          .prepare(
            `UPDATE jobs SET status = 'running', started_at = ? WHERE id = ? AND node_id = ? AND status = 'queued'`,
          )
          .run(message.at, message.jobId, id);
        if (Number(res.changes) === 1) this.emitJob(message.jobId);
        return;
      }
      case 'job.event': {
        const e = message.event;
        if (
          !one<{ id: string }>(
            this.db,
            'SELECT id FROM jobs WHERE id = ? AND node_id = ?',
            e.jobId,
            id,
          )
        )
          return;
        const res = this.db
          .prepare(
            'INSERT OR IGNORE INTO job_events (job_id, seq, at, stream, data) VALUES (?, ?, ?, ?, ?)',
          )
          .run(e.jobId, e.seq, e.at, e.stream, e.data);
        if (Number(res.changes) === 1) this.emit({ type: 'job.event', event: e });
        return;
      }
      case 'job.finished': {
        if (
          !one<{ id: string }>(
            this.db,
            'SELECT id FROM jobs WHERE id = ? AND node_id = ?',
            message.jobId,
            id,
          )
        )
          return;
        this.finishJob(message.jobId, message.status, message.exitCode, message.at);
        return;
      }
      case 'pong':
        return;
    }
  }

  private onHello(live: LiveNode, hello: Extract<NodeToCore, { type: 'hello' }>): void {
    const id = live.deviceId;
    this.storeInfo(id, hello.info, false);
    live.hello = true;

    // Tell the node what we durably hold so it resends only what is missing.
    const ackedSeq: Record<string, number> = {};
    for (const held of hello.resume) {
      if (
        !one<{ id: string }>(
          this.db,
          'SELECT id FROM jobs WHERE id = ? AND node_id = ?',
          held.jobId,
          id,
        )
      )
        continue;
      ackedSeq[held.jobId] = this.maxSeq(held.jobId);
    }
    this.send(live, { type: 'welcome', deviceId: id, ackedSeq, serverTime: this.iso() });

    // Reconcile: a job we think is running that the node neither runs nor holds is lost.
    const known = new Set([...hello.runningJobIds, ...hello.resume.map((r) => r.jobId)]);
    for (const job of all<JobRow>(
      this.db,
      `SELECT * FROM jobs WHERE node_id = ? AND status = 'running'`,
      id,
    )) {
      if (known.has(job.id)) continue;
      this.appendSystemEvent(
        job.id,
        'The node restarted while this job was running; the job was lost.',
      );
      this.finishJob(job.id, 'failed', null);
    }

    // Deliver pending work and outstanding cancellations.
    for (const job of all<JobRow>(
      this.db,
      `SELECT * FROM jobs WHERE node_id = ? AND status IN ('queued','running') ORDER BY created_at`,
      id,
    )) {
      if (job.status === 'queued') {
        this.send(live, {
          type: 'job.dispatch',
          jobId: job.id,
          spec: JSON.parse(job.spec_json) as JobSpec,
        });
      }
      if (job.cancel_requested === 1) this.send(live, { type: 'job.cancel', jobId: job.id });
    }

    const row = this.mustDevice(id);
    this.emit({ type: 'device.upsert', device: this.viewOf(row) });
  }

  private storeInfo(id: string, info: NodeInfo, emit = true): void {
    this.db
      .prepare('UPDATE devices SET info_json = ?, last_seen_at = ? WHERE id = ?')
      .run(JSON.stringify(info), this.iso(), id);
    if (emit) this.emit({ type: 'device.upsert', device: this.viewOf(this.mustDevice(id)) });
  }

  rescan(nodeId: string): boolean {
    const live = this.live.get(nodeId);
    if (!live?.hello) return false;
    this.send(live, { type: 'rescan' });
    return true;
  }

  /* ───────────────────────────────── jobs ───────────────────────────────── */

  dispatch(nodeId: string, spec: JobSpec, idempotencyKey?: string): { job: Job; created: boolean } {
    const device = one<DeviceRow>(
      this.db,
      `SELECT * FROM devices WHERE id = ? AND kind = 'node' AND revoked_at IS NULL`,
      nodeId,
    );
    if (!device) throw new MeshError(404, 'node_not_found', 'No such paired node.');

    if (idempotencyKey) {
      const existing = one<JobRow>(
        this.db,
        'SELECT * FROM jobs WHERE node_id = ? AND idempotency_key = ?',
        nodeId,
        idempotencyKey,
      );
      if (existing) return { job: this.jobOf(existing), created: false };
    }

    if (spec.kind === 'exec') {
      const info = this.infoOf(device);
      const roots = info?.allowedRoots ?? [];
      const platform = info?.platform ?? 'linux';
      const targets = [spec.cwd, ...(spec.worktree ? [spec.worktree.repo] : [])];
      for (const target of targets) {
        if (info && !isInsideAnyRoot(target, roots, platform)) {
          throw new MeshError(
            400,
            'outside_allowed_roots',
            `"${target}" is outside this node's allowed directories.`,
          );
        }
      }
    }

    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO jobs (id, node_id, spec_json, status, created_at, idempotency_key)
         VALUES (?, ?, ?, 'queued', ?, ?)`,
      )
      .run(id, nodeId, JSON.stringify(spec), this.iso(), idempotencyKey ?? null);
    this.emitJob(id);
    const live = this.live.get(nodeId);
    if (live?.hello) this.send(live, { type: 'job.dispatch', jobId: id, spec });
    return { job: this.getJob(id), created: true };
  }

  cancel(jobId: string): Job {
    const row = one<JobRow>(this.db, 'SELECT * FROM jobs WHERE id = ?', jobId);
    if (!row) throw new MeshError(404, 'job_not_found', 'No such job.');
    if (TERMINAL_JOB_STATUSES.has(row.status as JobStatus)) return this.jobOf(row);

    this.db.prepare('UPDATE jobs SET cancel_requested = 1 WHERE id = ?').run(jobId);
    const live = this.live.get(row.node_id);
    if (live?.hello) {
      this.send(live, { type: 'job.cancel', jobId });
    } else if (row.status === 'queued') {
      // Never reached a node: nothing to stop, finish it now.
      this.appendSystemEvent(jobId, 'Cancelled before it started.');
      this.finishJob(jobId, 'cancelled', null);
    }
    this.emitJob(jobId);
    return this.getJob(jobId);
  }

  getJob(id: string): Job {
    const row = one<JobRow>(this.db, 'SELECT * FROM jobs WHERE id = ?', id);
    if (!row) throw new MeshError(404, 'job_not_found', 'No such job.');
    return this.jobOf(row);
  }

  listJobs(options: { nodeId?: string; limit?: number } = {}): Job[] {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
    const rows = options.nodeId
      ? all<JobRow>(
          this.db,
          'SELECT * FROM jobs WHERE node_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
          options.nodeId,
          limit,
        )
      : all<JobRow>(
          this.db,
          'SELECT * FROM jobs ORDER BY created_at DESC, rowid DESC LIMIT ?',
          limit,
        );
    return rows.map((r) => this.jobOf(r));
  }

  listEvents(jobId: string, afterSeq = 0, limit = 2000): JobEvent[] {
    return all<{ job_id: string; seq: number; at: string; stream: string; data: string }>(
      this.db,
      'SELECT * FROM job_events WHERE job_id = ? AND seq > ? ORDER BY seq LIMIT ?',
      jobId,
      afterSeq,
      Math.min(limit, 5000),
    ).map((r) => ({
      jobId: r.job_id,
      seq: r.seq,
      at: r.at,
      stream: r.stream as JobEvent['stream'],
      data: r.data,
    }));
  }

  private finishJob(jobId: string, status: JobStatus, exitCode: number | null, at?: string): void {
    const res = this.db
      .prepare(
        `UPDATE jobs SET status = ?, ended_at = ?, exit_code = ?
         WHERE id = ? AND status NOT IN ('succeeded','failed','cancelled')`,
      )
      .run(status, at ?? this.iso(), exitCode, jobId);
    if (Number(res.changes) === 1) this.emitJob(jobId);
  }

  private maxSeq(jobId: string): number {
    return (
      one<{ m: number | null }>(
        this.db,
        'SELECT MAX(seq) AS m FROM job_events WHERE job_id = ?',
        jobId,
      )?.m ?? 0
    );
  }

  private appendSystemEvent(jobId: string, data: string): void {
    const seq = this.maxSeq(jobId) + 1;
    const event: JobEvent = {
      jobId,
      seq,
      at: this.iso(),
      stream: 'system',
      data: data.endsWith('\n') ? data : `${data}\n`,
    };
    this.db
      .prepare('INSERT INTO job_events (job_id, seq, at, stream, data) VALUES (?, ?, ?, ?, ?)')
      .run(jobId, seq, event.at, event.stream, event.data);
    this.emit({ type: 'job.event', event });
  }

  /* ─────────────────────────────── UI fan-out ─────────────────────────────── */

  subscribeUi(listener: (event: UiEvent) => void): () => void {
    this.uiListeners.add(listener);
    listener({
      type: 'snapshot',
      devices: this.listDevices(),
      jobs: this.listJobs({ limit: 100 }),
    });
    return () => this.uiListeners.delete(listener);
  }

  private emit(event: UiEvent): void {
    for (const listener of this.uiListeners) {
      try {
        listener(event);
      } catch {
        /* a broken subscriber must never break the hub */
      }
    }
  }

  private emitJob(id: string): void {
    this.emit({ type: 'job.upsert', job: this.getJob(id) });
  }

  /* ─────────────────────────────── plumbing ─────────────────────────────── */

  private send(live: LiveNode, message: CoreToNode): void {
    if (live.socket.readyState === live.socket.OPEN) live.socket.send(JSON.stringify(message));
  }

  private stopHeartbeat(live: LiveNode): void {
    if (live.heartbeat) clearInterval(live.heartbeat);
    live.heartbeat = undefined;
  }

  private mustDevice(id: string): DeviceRow {
    const row = one<DeviceRow>(this.db, 'SELECT * FROM devices WHERE id = ?', id);
    if (!row) throw new MeshError(404, 'device_not_found', 'No such device.');
    return row;
  }

  private infoOf(row: DeviceRow): NodeInfo | null {
    if (!row.info_json) return null;
    const parsed = NodeInfoSchema.safeParse(JSON.parse(row.info_json));
    return parsed.success ? parsed.data : null;
  }

  private viewOf(row: DeviceRow): DeviceView {
    const live = this.live.get(row.id);
    const online = live?.hello === true;
    return {
      id: row.id,
      name: row.name,
      kind: row.kind as DeviceView['kind'],
      online,
      createdAt: row.created_at,
      lastSeenAt: online ? this.iso() : row.last_seen_at,
      info: this.infoOf(row),
      telemetry: online ? (this.telemetry.get(row.id) ?? null) : null,
    };
  }

  private jobOf(row: JobRow): Job {
    return {
      id: row.id,
      nodeId: row.node_id,
      spec: JSON.parse(row.spec_json) as JobSpec,
      status: row.status as JobStatus,
      createdAt: row.created_at,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      exitCode: row.exit_code,
      cancelRequested: row.cancel_requested === 1,
      idempotencyKey: row.idempotency_key,
    };
  }

  close(): void {
    for (const live of this.live.values()) {
      this.stopHeartbeat(live);
      live.socket.terminate();
    }
    this.live.clear();
    this.uiListeners.clear();
  }
}
