import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { Supervisor, type SupervisorStatus } from './supervisor.js';

export interface DaemonConfig {
  /** Electron's own executable, run in Node mode (ELECTRON_RUN_AS_NODE) so nothing else is needed. */
  execPath: string;
  script: string;
  webDir: string;
  dataDir: string;
  port: number;
  /** Extra environment for tests; the daemon itself is configured only through these variables. */
  env?: NodeJS.ProcessEnv;
}

export interface DaemonInfo {
  url: string;
  /** The owner token, read from the daemon's data directory. Never sent anywhere but loopback. */
  token: string;
}

/** The preferred port if it is free, otherwise any free one. */
export async function pickPort(preferred: number): Promise<number> {
  const tryListen = (port: number): Promise<number | undefined> =>
    new Promise((resolve) => {
      const server = createServer();
      server.once('error', () => resolve(undefined));
      server.listen(port, '127.0.0.1', () => {
        const address = server.address();
        const actual = typeof address === 'object' && address ? address.port : undefined;
        server.close(() => resolve(actual));
      });
    });
  const wanted = preferred > 0 ? await tryListen(preferred) : undefined;
  if (wanted) return wanted;
  const any = await tryListen(0);
  if (!any) throw new Error('No free local port is available.');
  return any;
}

async function healthy(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/v1/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Runs the control-plane daemon as a supervised child process and waits until it answers. */
export class DaemonController {
  private readonly supervisor: Supervisor;
  private readonly recent: string[] = [];
  readonly url: string;

  constructor(
    private readonly config: DaemonConfig,
    private readonly hooks: { onChange?(status: SupervisorStatus): void } = {},
  ) {
    this.url = `http://127.0.0.1:${config.port}`;
    this.supervisor = new Supervisor({
      name: 'daemon',
      spec: () => ({
        file: config.execPath,
        args: ['--disable-warning=ExperimentalWarning', config.script],
        env: {
          ...process.env,
          ...config.env,
          ELECTRON_RUN_AS_NODE: '1',
          AETHEROS_HOST: '127.0.0.1',
          AETHEROS_PORT: String(config.port),
          AETHEROS_DATA_DIR: config.dataDir,
          AETHEROS_WEB_DIR: config.webDir,
        },
      }),
      onLine: (line) => {
        this.recent.push(line);
        if (this.recent.length > 20) this.recent.shift();
      },
      onChange: (s) => hooks.onChange?.(s),
    });
  }

  status(): SupervisorStatus {
    return this.supervisor.status();
  }

  /** Starts the daemon and resolves once it is serving; rejects with its own output if it cannot. */
  async start(timeoutMs = 25_000): Promise<DaemonInfo> {
    this.supervisor.start();
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (await healthy(this.url)) break;
      if (this.supervisor.status().state === 'failed' || Date.now() > deadline) {
        await this.supervisor.stop();
        const why = this.supervisor.status().lastExit ?? 'did not answer in time';
        const tail = this.recent.slice(-8).join('\n');
        throw new Error(`The AetherOS daemon ${why}.${tail ? `\n${tail}` : ''}`);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    const token = readFileSync(join(this.config.dataDir, 'owner-token'), 'utf8').trim();
    return { url: this.url, token };
  }

  stop(): Promise<void> {
    return this.supervisor.stop();
  }
}
