import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export interface DaemonHandle {
  readonly port: number;
  readonly baseURL: string;
  start(): Promise<void>;
  /** Terminates the real daemon process (SIGTERM) and waits for it to exit. */
  stop(): Promise<void>;
  isRunning(): boolean;
}

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export function createDaemon(options: {
  port: number;
  env?: Record<string, string>;
  entry?: string;
}): DaemonHandle {
  const { port } = options;
  const baseURL = `http://127.0.0.1:${port}`;
  const entry = options.entry ?? 'core/dist/main.js';
  let child: ChildProcess | undefined;

  async function waitHealthy(timeoutMs = 15_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${baseURL}/api/v1/health`);
        if (res.ok) return;
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`daemon did not become healthy on ${baseURL} within ${timeoutMs}ms`);
  }

  return {
    port,
    baseURL,
    isRunning: () => child !== undefined && child.exitCode === null && !child.killed,
    async start() {
      if (child && child.exitCode === null) throw new Error('daemon already running');
      child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', entry], {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          AETHEROS_HOST: '127.0.0.1',
          AETHEROS_PORT: String(port),
          ...options.env,
        },
        stdio: 'ignore',
      });
      await waitHealthy();
    },
    async stop() {
      const proc = child;
      if (!proc || proc.exitCode !== null) return;
      const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
      proc.kill('SIGTERM');
      await exited;
      child = undefined;
    },
  };
}
