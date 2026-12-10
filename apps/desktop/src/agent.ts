import { spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { MESH_API, type LocalAgentStatus } from '@aetheros/shared';
import type { DaemonInfo } from './daemon.js';
import { Supervisor, type SupervisorStatus } from './supervisor.js';

/** The agent's exit code for "I will not reconnect" (revoked, token rejected, replaced). */
const AGENT_FATAL_EXIT = 2;

export interface AgentDeps {
  execPath: string;
  script: string;
  /** Where the agent keeps its pairing (a token). Owned by the desktop app, separate from `~/.aetheros-agent`. */
  agentHome: string;
  daemon: () => DaemonInfo;
  roots: () => readonly string[];
  nodeName: () => string;
  onStatus: (status: LocalAgentStatus) => void;
  env?: NodeJS.ProcessEnv;
}

const ConfigShape = z.object({ name: z.string(), serverUrl: z.string() }).loose();

/**
 * Runs the local node agent for the desktop app: pairs it with the app's own daemon on first use,
 * keeps it running, and reports an honest status. Pairing uses the same single-use code flow as
 * any other computer, so the local node shows up in the Mesh view like every other node.
 */
export class AgentController {
  private readonly supervisor: Supervisor;
  private state: LocalAgentStatus['state'] = 'stopped';
  private detail: string | null = null;
  private autoRepaired = false;
  private busy: Promise<void> = Promise.resolve();
  private recentErr: string[] = [];

  constructor(private readonly deps: AgentDeps) {
    this.supervisor = new Supervisor({
      name: 'agent',
      spec: () => this.spec(['run']),
      fatalExitCodes: [AGENT_FATAL_EXIT],
      onLine: (line, stream) => this.onLine(line, stream),
      onChange: (s) => this.onSupervisor(s),
    });
  }

  private configFile(): string {
    return join(this.deps.agentHome, 'config.json');
  }

  private readConfig():
    { name: string; serverUrl: string; raw: Record<string, unknown> } | undefined {
    try {
      const raw: unknown = JSON.parse(readFileSync(this.configFile(), 'utf8'));
      const parsed = ConfigShape.safeParse(raw);
      return parsed.success
        ? { name: parsed.data.name, serverUrl: parsed.data.serverUrl, raw: parsed.data }
        : undefined;
    } catch {
      return undefined;
    }
  }

  status(): LocalAgentStatus {
    const config = this.readConfig();
    return {
      state: this.state,
      pid: this.supervisor.status().pid,
      detail: this.detail,
      paired: config !== undefined,
      // Before pairing this is the name the node WILL have, so the UI never has to guess it.
      nodeName: config?.name ?? this.deps.nodeName(),
    };
  }

  private publish(): void {
    this.deps.onStatus(this.status());
  }

  private spec(args: string[]) {
    return {
      file: this.deps.execPath,
      args: ['--disable-warning=ExperimentalWarning', this.deps.script, ...args],
      env: {
        ...process.env,
        ...this.deps.env,
        ELECTRON_RUN_AS_NODE: '1',
        AETHEROS_AGENT_HOME: this.deps.agentHome,
      },
    };
  }

  /** Serialises start/stop/sync so quick clicks cannot interleave pairing and spawning. */
  private serial(task: () => Promise<void>): Promise<void> {
    const next = this.busy.then(task, task);
    this.busy = next.catch(() => undefined);
    return next;
  }

  start(): Promise<void> {
    return this.serial(async () => {
      if (this.supervisor.status().state === 'running') return;
      this.state = 'starting';
      this.detail = 'Preparing…';
      this.publish();
      try {
        await this.ensurePairing();
        this.recentErr = [];
        this.detail = 'Connecting…';
        this.publish();
        this.supervisor.start();
      } catch (error) {
        this.state = 'failed';
        this.detail = error instanceof Error ? error.message : String(error);
        this.publish();
      }
    });
  }

  stop(): Promise<void> {
    return this.serial(async () => {
      await this.supervisor.stop();
      this.state = 'stopped';
      this.detail = null;
      this.publish();
    });
  }

  /** Applies the allowed-folder setting to the agent's config, restarting it if it is running. */
  syncRoots(): Promise<void> {
    return this.serial(async () => {
      if (!this.readConfig()) return; // not paired yet: pairing will use the current folders
      const wasRunning = this.supervisor.status().state !== 'stopped';
      if (wasRunning) await this.supervisor.stop();
      await this.runOnce(['allow', '--replace', ...this.deps.roots()]);
      if (wasRunning) {
        this.state = 'starting';
        this.detail = 'Applying folder changes…';
        this.publish();
        this.supervisor.start();
      }
    });
  }

  /** Called on app quit. */
  shutdown(): Promise<void> {
    return this.stop();
  }

  private async ensurePairing(): Promise<void> {
    const daemon = this.deps.daemon();
    const config = this.readConfig();
    if (config && config.serverUrl === daemon.url) return;
    if (config) {
      // Same data directory, different port (the preferred one was busy this time): the token is
      // still valid, so point the pairing at the daemon's current address.
      this.writeConfig({ ...config.raw, serverUrl: daemon.url });
      return;
    }
    const res = await fetch(`${daemon.url}${MESH_API.pairing}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${daemon.token}`, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok)
      throw new Error(`The daemon refused to create a pairing code (HTTP ${res.status}).`);
    const { code } = z.object({ code: z.string().min(4) }).parse(await res.json());
    const roots = this.deps.roots().flatMap((r) => ['--allow', r]);
    const result = await this.runOnce([
      'pair',
      '--url',
      daemon.url,
      '--code',
      code,
      '--name',
      this.deps.nodeName(),
      ...roots,
    ]);
    if (result.code !== 0 || !this.readConfig()) {
      throw new Error(result.output.trim().split('\n').pop() || 'Pairing the local agent failed.');
    }
  }

  private writeConfig(config: Record<string, unknown>): void {
    const file = this.configFile();
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    try {
      chmodSync(tmp, 0o600);
    } catch {
      /* Windows has no POSIX modes; the user profile ACL applies. */
    }
    renameSync(tmp, file);
  }

  private runOnce(args: string[]): Promise<{ code: number | null; output: string }> {
    const spec = this.spec(args);
    return new Promise((resolve) => {
      const child = spawn(spec.file, spec.args, { env: spec.env, windowsHide: true });
      let output = '';
      child.stdout.on('data', (d: Buffer) => (output += d.toString()));
      child.stderr.on('data', (d: Buffer) => (output += d.toString()));
      child.once('error', (e) => resolve({ code: null, output: e.message }));
      child.once('close', (code) => resolve({ code, output }));
    });
  }

  private onLine(line: string, stream: 'stdout' | 'stderr'): void {
    if (stream === 'stderr') this.recentErr = [...this.recentErr.slice(-5), line];
    if (line === 'online') {
      this.state = 'running';
      this.detail = 'Connected to the control plane.';
    } else if (line.startsWith('disconnected')) {
      this.state = 'starting';
      this.detail = 'Connection lost; reconnecting…';
    } else if (this.state !== 'running') {
      this.detail = line;
    }
    this.publish();
  }

  private onSupervisor(s: SupervisorStatus): void {
    if (s.state === 'backoff') {
      this.state = 'starting';
      this.detail = `The agent stopped (${s.lastExit ?? 'unknown'}); restarting…`;
    } else if (s.state === 'failed') {
      this.onFailed(s);
      return;
    } else if (s.state === 'stopped' && this.state !== 'stopped') {
      return; // stop() publishes its own status
    }
    this.publish();
  }

  private onFailed(s: SupervisorStatus): void {
    const reason = this.recentErr.at(-1) ?? s.lastExit ?? 'The agent stopped.';
    const fatal = s.lastExit === `exited with code ${AGENT_FATAL_EXIT}`;
    if (fatal && /revoked/i.test(reason)) {
      // Someone revoked this node on purpose. Forget the pairing; the next explicit start pairs anew.
      rmSync(this.configFile(), { force: true });
      this.state = 'stopped';
      this.detail = 'This node was revoked. Start the agent to pair it again.';
      this.publish();
      return;
    }
    if (fatal && /rejected|token/i.test(reason) && !this.autoRepaired) {
      // The daemon no longer knows this token (its data was reset), so pair again, once.
      this.autoRepaired = true;
      rmSync(this.configFile(), { force: true });
      this.state = 'starting';
      this.detail = 'The control plane forgot this node; pairing again…';
      this.publish();
      void this.supervisor.stop().then(() => this.start());
      return;
    }
    this.state = 'failed';
    this.detail = reason;
    this.publish();
  }

  /** For tests and the status pane: does a pairing exist? */
  isPaired(): boolean {
    return existsSync(this.configFile());
  }
}
