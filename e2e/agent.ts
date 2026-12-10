import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { E2E_BASE_URL, E2E_OWNER_TOKEN } from './constants.ts';

const AGENT_CLI = fileURLToPath(new URL('../node-agent/dist/cli.js', import.meta.url));

export interface OwnerResponse<T> {
  status: number;
  body: T;
}

/** Calls the daemon as the owner (bearer token), the way a script or the desktop shell would. */
export async function ownerApi<T = unknown>(
  path: string,
  init: { method?: string; body?: unknown; base?: string; token?: string } = {},
): Promise<OwnerResponse<T>> {
  const res = await fetch(`${init.base ?? E2E_BASE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      authorization: `Bearer ${init.token ?? E2E_OWNER_TOKEN}`,
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
}

export function tempDir(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

/** A real node-agent process, driven only through its public CLI. */
export class AgentProcess {
  readonly home = tempDir('aeos-agent-home-');
  readonly root = tempDir('aeos-agent-root-');
  readonly output: string[] = [];
  private child: ChildProcess | undefined;
  exitCode: number | null = null;

  constructor(
    readonly name: string,
    private readonly extraEnv: Record<string, string> = {},
    private readonly base: string = E2E_BASE_URL,
  ) {}

  private env(): NodeJS.ProcessEnv {
    return { ...process.env, AETHEROS_AGENT_HOME: this.home, ...this.extraEnv };
  }

  /** Runs `commandmesh-agent pair …` to completion. */
  async pair(code: string, allow: string[] = [this.root]): Promise<void> {
    const args = [AGENT_CLI, 'pair', '--url', this.base, '--code', code, '--name', this.name];
    for (const dir of allow) args.push('--allow', dir);
    const child = spawn(process.execPath, args, {
      env: this.env(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d: Buffer) => this.output.push(d.toString()));
    child.stderr.on('data', (d: Buffer) => this.output.push(d.toString()));
    const code2 = await new Promise<number | null>((resolve) => child.once('exit', resolve));
    if (code2 !== 0) throw new Error(`agent pair failed (${code2}): ${this.output.join('')}`);
  }

  /** Starts `commandmesh-agent run` in the background. */
  run(): void {
    this.exitCode = null;
    const child = spawn(process.execPath, [AGENT_CLI, 'run'], {
      env: this.env(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    child.stdout.on('data', (d: Buffer) => this.output.push(d.toString()));
    child.stderr.on('data', (d: Buffer) => this.output.push(d.toString()));
    child.once('exit', (code) => (this.exitCode = code));
  }

  get running(): boolean {
    return this.child !== undefined && this.exitCode === null && this.child.exitCode === null;
  }

  /** Kills the running process but keeps the pairing, so `run()` can bring it back. */
  async terminate(): Promise<void> {
    const child = this.child;
    if (child && child.exitCode === null) {
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.kill('SIGTERM');
      await exited;
    }
  }

  /** Kills the process and deletes its pairing and working folder. */
  async stop(): Promise<void> {
    await this.terminate();
    rmSync(this.home, { recursive: true, force: true });
    rmSync(this.root, { recursive: true, force: true });
  }
}
