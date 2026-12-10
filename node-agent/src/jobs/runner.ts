import { tmpdir } from 'node:os';
import { isAbsolute } from 'node:path';
import type { JobEvent, JobSpec, NodeToCore } from '@aetheros/shared';
import { z } from 'zod';
import { probe, type Probe } from '../discovery/exec.js';
import { DEFAULT_OLLAMA_URL } from '../discovery/ollama.js';
import { npmGlobalBinDirs } from '../discovery/tools.js';
import { pathDirs, which } from '../discovery/which.js';
import { TOOL_CATALOG, findMethod, type ToolDef } from '../registry.js';
import { resolveInsideRoots, resolveRoots, SandboxError } from './sandbox.js';
import { spawnJob, type RunningProc } from './proc.js';
import { createWorktree, settleWorktree, type Worktree } from './worktree.js';

type FinalStatus = 'succeeded' | 'failed' | 'cancelled';
interface Outcome {
  status: FinalStatus;
  exitCode: number | null;
}

interface JobState {
  readonly id: string;
  readonly spec: JobSpec;
  readonly startedAt: string;
  seq: number;
  events: JobEvent[];
  outputBytes: number;
  truncated: boolean;
  cancelRequested: boolean;
  proc: RunningProc | undefined;
  abort: AbortController | undefined;
  result: (Outcome & { at: string }) | undefined;
}

export interface RunnerDeps {
  roots: readonly string[];
  send(message: NodeToCore): void;
  isConnected?(): boolean;
  catalog?: readonly ToolDef[];
  platform?: NodeJS.Platform;
  ollamaUrl?: string;
  /** Called after a successful install so the node can rescan and report the new tool. */
  onToolsChanged?(): Promise<void> | void;
  probe?: Probe;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  maxOutputBytes?: number;
  retentionMs?: number;
}

const SLICE = 16_000;
const PullLine = z.object({
  status: z.string().optional(),
  completed: z.number().optional(),
  total: z.number().optional(),
  error: z.string().optional(),
});

export class JobRunner {
  private readonly jobs = new Map<string, JobState>();
  private binDirs: string[] | undefined;

  constructor(private readonly deps: RunnerDeps) {}

  private now(): string {
    return (this.deps.now?.() ?? new Date()).toISOString();
  }

  /** Idempotent: a re-sent dispatch for a job we already hold is ignored. */
  start(jobId: string, spec: JobSpec): void {
    if (this.jobs.has(jobId)) return;
    const state: JobState = {
      id: jobId,
      spec,
      startedAt: this.now(),
      seq: 0,
      events: [],
      outputBytes: 0,
      truncated: false,
      cancelRequested: false,
      proc: undefined,
      abort: undefined,
      result: undefined,
    };
    this.jobs.set(jobId, state);
    void this.execute(state);
  }

  cancel(jobId: string): void {
    const state = this.jobs.get(jobId);
    if (!state || state.result) return;
    state.cancelRequested = true;
    state.abort?.abort();
    void state.proc?.kill();
  }

  runningJobIds(): string[] {
    return [...this.jobs.values()].filter((s) => !s.result).map((s) => s.id);
  }

  resumeInfo(): { jobId: string; lastSeq: number }[] {
    return [...this.jobs.values()].map((s) => ({ jobId: s.id, lastSeq: s.seq }));
  }

  /** After (re)connect: resend exactly what the core is missing, then results. */
  reconcile(ackedSeq: Readonly<Record<string, number>>): void {
    for (const state of [...this.jobs.values()]) {
      const acked = ackedSeq[state.id];
      if (acked === undefined) {
        if (state.result) this.jobs.delete(state.id); // the core does not know this job; nothing to deliver
        continue;
      }
      if (!state.result)
        this.deps.send({ type: 'job.started', jobId: state.id, at: state.startedAt });
      for (const event of state.events) {
        if (event.seq > acked) this.deps.send({ type: 'job.event', event });
      }
      if (state.result) {
        this.deps.send({
          type: 'job.finished',
          jobId: state.id,
          status: state.result.status,
          exitCode: state.result.exitCode,
          at: state.result.at,
        });
        if (acked >= state.seq) this.jobs.delete(state.id);
      } else {
        state.events = state.events.filter((e) => e.seq > acked);
      }
    }
  }

  async stopAll(): Promise<void> {
    await Promise.all(
      [...this.jobs.values()].map(async (s) => {
        s.cancelRequested = true;
        s.abort?.abort();
        await s.proc?.kill(500);
      }),
    );
  }

  /* ───────────────────────────── execution ───────────────────────────── */

  private async execute(state: JobState): Promise<void> {
    this.deps.send({ type: 'job.started', jobId: state.id, at: state.startedAt });
    let outcome: Outcome;
    try {
      const spec = state.spec;
      if (spec.kind === 'exec') outcome = await this.runExec(state, spec);
      else if (spec.kind === 'bootstrap.install')
        outcome = await this.runInstall(state, spec.toolId, spec.methodId);
      else outcome = await this.runPull(state, spec.model);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.emit(state, 'system', `Refused or failed: ${message}`);
      outcome = { status: state.cancelRequested ? 'cancelled' : 'failed', exitCode: null };
    }
    this.finish(state, outcome);
  }

  private async runExec(
    state: JobState,
    spec: Extract<JobSpec, { kind: 'exec' }>,
  ): Promise<Outcome> {
    const realRoots = resolveRoots(this.deps.roots);
    const cwd = resolveInsideRoots(spec.cwd, realRoots);
    let workDir = cwd;
    let worktree: Worktree | undefined;
    try {
      if (spec.worktree) {
        const repo = resolveInsideRoots(spec.worktree.repo, realRoots);
        const root =
          realRoots.find((r) => repo === r || repo.startsWith(r)) ?? realRoots[0] ?? repo;
        worktree = await createWorktree({
          repo,
          cwd,
          root,
          jobId: state.id,
          ...(spec.worktree.ref ? { ref: spec.worktree.ref } : {}),
          ...(this.deps.probe ? { run: this.deps.probe } : {}),
        });
        workDir = worktree.cwd;
        this.emit(state, 'system', `Running in isolated worktree ${worktree.path}`);
      }
      const outcome = await this.spawnAndWait(
        state,
        spec.command,
        spec.args,
        workDir,
        spec.timeoutSeconds,
      );
      return outcome;
    } finally {
      if (worktree) {
        const settled = await settleWorktree(worktree, this.deps.probe);
        this.emit(state, 'system', settled.summary);
      }
    }
  }

  private async runInstall(state: JobState, toolId: string, methodId: string): Promise<Outcome> {
    const platform = this.deps.platform ?? process.platform;
    const method = findMethod(this.deps.catalog ?? TOOL_CATALOG, platform, toolId, methodId);
    if (!method) {
      throw new SandboxError(
        'not_found',
        `No install method "${methodId}" for "${toolId}" on ${platform}.`,
      );
    }
    this.emit(state, 'system', `Running: ${method.command}`);
    const [file, ...args] = method.argv;
    if (!file) throw new Error('Empty install command.');
    const outcome = await this.spawnAndWait(state, file, args, tmpdir());
    if (outcome.status === 'succeeded') {
      this.emit(state, 'system', 'Install finished. Rescanning tools…');
      await this.deps.onToolsChanged?.();
    }
    return outcome;
  }

  private async resolveCommand(command: string): Promise<string> {
    if (isAbsolute(command)) return command;
    if (!this.binDirs) {
      this.binDirs = [
        ...pathDirs(this.deps.env?.['PATH']),
        ...(await npmGlobalBinDirs(this.deps.probe ?? probe, this.deps.platform)),
      ];
    }
    const found = which(command, this.binDirs, this.deps.platform);
    if (!found) throw new Error(`Command not found on this node: ${command}`);
    return found;
  }

  private async spawnAndWait(
    state: JobState,
    command: string,
    args: readonly string[],
    cwd: string,
    timeoutSeconds?: number,
  ): Promise<Outcome> {
    if (state.cancelRequested) return { status: 'cancelled', exitCode: null };
    const file = await this.resolveCommand(command);
    // A cancel that arrived while the command was being resolved has no process to signal yet,
    // so it must be honoured here, before anything is spawned.
    if (state.cancelRequested) return { status: 'cancelled', exitCode: null };
    const proc = spawnJob(file, args, {
      cwd,
      env: { ...(this.deps.env ?? process.env), AETHEROS_JOB_ID: state.id },
      onStdout: (t) => this.emit(state, 'stdout', t),
      onStderr: (t) => this.emit(state, 'stderr', t),
    });
    state.proc = proc;
    let timedOut = false;
    const timer = timeoutSeconds
      ? setTimeout(() => {
          timedOut = true;
          this.emit(state, 'system', `Timed out after ${timeoutSeconds}s; terminating.`);
          void proc.kill();
        }, timeoutSeconds * 1000)
      : undefined;
    const result = await proc.done;
    if (timer) clearTimeout(timer);
    state.proc = undefined;
    if (result.error) {
      this.emit(state, 'system', `Could not run the command: ${result.error.message}`);
      return { status: state.cancelRequested ? 'cancelled' : 'failed', exitCode: null };
    }
    if (state.cancelRequested) return { status: 'cancelled', exitCode: result.code };
    if (timedOut) return { status: 'failed', exitCode: result.code };
    return { status: result.code === 0 ? 'succeeded' : 'failed', exitCode: result.code };
  }

  private async runPull(state: JobState, model: string): Promise<Outcome> {
    if (!/^[\w.:/-]+$/.test(model)) throw new Error(`"${model}" is not a valid model name.`);
    const base = this.deps.ollamaUrl ?? DEFAULT_OLLAMA_URL;
    const abort = new AbortController();
    state.abort = abort;
    this.emit(state, 'system', `Pulling ${model} from ${base}`);
    let res: Response;
    try {
      res = await fetch(`${base}/api/pull`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, stream: true }),
        signal: abort.signal,
      });
    } catch (error) {
      if (state.cancelRequested) return { status: 'cancelled', exitCode: null };
      throw new Error(
        `Ollama is not reachable at ${base} (${error instanceof Error ? error.message : 'network error'}).`,
        { cause: error },
      );
    }
    if (!res.ok || !res.body) throw new Error(`Ollama answered HTTP ${res.status}.`);

    const reader: ReadableStreamDefaultReader<Uint8Array> = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let lastProgressAt = 0;
    let succeeded = false;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          const parsed = PullLine.safeParse(JSON.parse(line));
          if (!parsed.success) continue;
          const p = parsed.data;
          if (p.error) throw new Error(p.error);
          if (p.status === 'success') succeeded = true;
          const progress = p.total ? ` ${Math.floor(((p.completed ?? 0) / p.total) * 100)}%` : '';
          const now = Date.now();
          if (p.status && (!progress || now - lastProgressAt > 400 || p.completed === p.total)) {
            lastProgressAt = now;
            this.emit(state, 'stdout', `${p.status}${progress}\n`);
          }
        }
      }
    } catch (error) {
      if (state.cancelRequested) return { status: 'cancelled', exitCode: null };
      throw error;
    }
    if (succeeded) await this.deps.onToolsChanged?.();
    return { status: succeeded ? 'succeeded' : 'failed', exitCode: succeeded ? 0 : 1 };
  }

  /* ───────────────────────────── events ───────────────────────────── */

  private emit(state: JobState, stream: JobEvent['stream'], data: string): void {
    if (data.length === 0) return;
    const cap = this.deps.maxOutputBytes ?? 4 * 1024 * 1024;
    if (stream !== 'system') {
      if (state.truncated) return;
      state.outputBytes += Buffer.byteLength(data);
      if (state.outputBytes > cap) {
        state.truncated = true;
        this.push(
          state,
          'system',
          `Output exceeded ${Math.round(cap / 1048576)} MiB; further output is discarded.`,
        );
        return;
      }
    }
    for (let i = 0; i < data.length; i += SLICE) this.push(state, stream, data.slice(i, i + SLICE));
  }

  private push(state: JobState, stream: JobEvent['stream'], rawData: string): void {
    // A status line from us must never run into the program's own output.
    const data = stream === 'system' && !rawData.endsWith('\n') ? `${rawData}\n` : rawData;
    state.seq += 1;
    const event: JobEvent = { jobId: state.id, seq: state.seq, at: this.now(), stream, data };
    state.events.push(event);
    this.deps.send({ type: 'job.event', event });
  }

  private finish(state: JobState, outcome: Outcome): void {
    const at = this.now();
    state.result = { ...outcome, at };
    this.deps.send({
      type: 'job.finished',
      jobId: state.id,
      status: outcome.status,
      exitCode: outcome.exitCode,
      at,
    });
    if (this.deps.isConnected?.() ?? true) {
      const timer = setTimeout(() => {
        const held = this.jobs.get(state.id);
        if (held?.result) this.jobs.delete(state.id);
      }, this.deps.retentionMs ?? 60_000);
      timer.unref();
    }
  }
}
