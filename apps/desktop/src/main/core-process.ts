import { existsSync } from 'node:fs';
import { utilityProcess, type UtilityProcess } from 'electron';
import { HEALTH_PATH, HealthSchema, type Health } from '@aetheros/shared';
import { createRawSink, type Logger } from './logger.js';
import { LOOPBACK_HOST } from './ports.js';

export interface CoreStartOptions {
  entry: string;
  port: number;
  webDir: string;
  dataDir: string;
  workspaceDir: string;
  logsDir: string;
  /** How long to wait for /api/v1/health before giving up. */
  timeoutMs?: number;
}

export interface CoreRunning {
  url: string;
  port: number;
  pid: number | undefined;
  health: Health;
}

/** A failure with a message meant for humans plus technical detail for the logs/expander. */
export class CoreStartError extends Error {
  constructor(
    message: string,
    readonly detail: string,
  ) {
    super(message);
    this.name = 'CoreStartError';
  }
}

const TAIL_LINES = 40;

/**
 * Runs the bundled core daemon (core/src/main.ts, esbuild ESM bundle) in an Electron utility
 * process: same Node runtime as Electron (node:sqlite available), isolated from the UI process,
 * and it lets the packaged app disable the RunAsNode fuse.
 */
export class CoreProcess {
  private child: UtilityProcess | undefined;
  private tail: string[] = [];
  private stopping = false;
  private exitListeners = new Set<(code: number) => void>();

  constructor(private readonly log: Logger) {}

  get running(): boolean {
    return this.child !== undefined;
  }

  /** Called when the core exits on its own after a successful start. */
  onUnexpectedExit(listener: (code: number) => void): () => void {
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  async start(options: CoreStartOptions): Promise<CoreRunning> {
    if (this.child) throw new Error('core already running');
    if (!existsSync(options.entry)) {
      throw new CoreStartError(
        'AetherOS is missing its control-plane files. Reinstalling the app should fix this.',
        `core entry not found: ${options.entry}`,
      );
    }
    if (!existsSync(options.webDir)) {
      throw new CoreStartError(
        'AetherOS is missing its interface files. Reinstalling the app should fix this.',
        `web UI not found: ${options.webDir}`,
      );
    }

    const sink = createRawSink(options.logsDir, 'core');
    this.tail = [];
    this.stopping = false;
    const url = `http://${LOOPBACK_HOST}:${options.port}`;
    this.log.info(`starting core: ${options.entry} on ${url}`);

    const child = utilityProcess.fork(options.entry, [], {
      serviceName: 'AetherOS Core',
      stdio: 'pipe',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        AETHEROS_HOST: LOOPBACK_HOST,
        AETHEROS_PORT: String(options.port),
        AETHEROS_WEB_DIR: options.webDir,
        AETHEROS_DATA_DIR: options.dataDir,
        AETHEROS_WORKSPACE_DIR: options.workspaceDir,
        AETHEROS_DESKTOP: '1',
      },
    });
    this.child = child;

    const capture = (chunk: Buffer): void => {
      const text = chunk.toString('utf8');
      sink.write(text);
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) this.tail.push(line);
      }
      if (this.tail.length > TAIL_LINES) this.tail.splice(0, this.tail.length - TAIL_LINES);
    };
    child.stdout?.on('data', capture);
    child.stderr?.on('data', capture);

    let exitCode: number | undefined;
    let started = false;
    child.once('exit', (code) => {
      exitCode = code;
      this.child = undefined;
      this.log[this.stopping ? 'info' : 'warn'](`core exited with code ${code}`);
      if (started && !this.stopping) for (const listener of this.exitListeners) listener(code);
    });

    const deadline = Date.now() + (options.timeoutMs ?? 30_000);
    while (Date.now() < deadline) {
      if (exitCode !== undefined) {
        throw new CoreStartError(
          'The AetherOS control plane stopped while starting.',
          `exit code ${exitCode}\n${this.tail.join('\n')}`,
        );
      }
      const health = await probeHealth(url);
      if (health) {
        started = true;
        this.log.info(`core healthy at ${url} (capabilities: ${health.capabilities.join(',')})`);
        return { url, port: options.port, pid: child.pid, health };
      }
      await delay(150);
    }
    this.stop();
    throw new CoreStartError(
      'The AetherOS control plane did not respond in time.',
      `no healthy response from ${url}${HEALTH_PATH}\n${this.tail.join('\n')}`,
    );
  }

  lastOutput(): string {
    return this.tail.join('\n');
  }

  stop(): void {
    const child = this.child;
    if (!child) return;
    this.stopping = true;
    this.log.info('stopping core');
    child.kill();
  }
}

export async function probeHealth(baseUrl: string): Promise<Health | undefined> {
  try {
    const response = await fetch(`${baseUrl}${HEALTH_PATH}`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return undefined;
    const parsed = HealthSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
