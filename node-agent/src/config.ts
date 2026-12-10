import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

/** Persisted pairing state for this node. The token is a secret, so the file is owner-only. */
export const AgentConfigSchema = z.object({
  /** Control plane base URL, e.g. http://127.0.0.1:4317 or https://core.tailnet.ts.net */
  serverUrl: z.url(),
  deviceId: z.string().min(1),
  token: z.string().min(1),
  name: z.string().min(1),
  /** Directories jobs may run in. Empty means: refuse every job. */
  allowedRoots: z.array(z.string()),
  ollamaUrl: z.url().optional(),
});
export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export function resolveAgentHome(env: NodeJS.ProcessEnv = process.env): string {
  return env['AETHEROS_AGENT_HOME'] || join(homedir(), '.aetheros-agent');
}

export function configPath(home: string): string {
  return join(home, 'config.json');
}

export function loadConfig(home: string): AgentConfig | undefined {
  const file = configPath(home);
  if (!existsSync(file)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`${file} is not valid JSON. Delete it and pair again.`);
  }
  const parsed = AgentConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `${file} is not a valid agent config (${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}). Delete it and pair again.`,
    );
  }
  return parsed.data;
}

/** Atomic write (temp + rename) with 0600 so a half-written file never holds a token. */
export function saveConfig(home: string, config: AgentConfig): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = configPath(home);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    /* Windows has no POSIX modes; the user profile ACL applies. */
  }
  renameSync(tmp, file);
}

/** http(s) base URL → ws(s) mesh URL. */
export function toWebSocketUrl(serverUrl: string, path: string): string {
  const url = new URL(path, serverUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}
