import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function resolveDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env['AETHEROS_DATA_DIR'] ?? join(homedir(), '.aetheros');
}

export function newOwnerToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * The owner token authorises the local UI and scripts. It lives in the data dir with owner-only
 * permissions (0600 on POSIX; on Windows the file inherits the user-profile ACL).
 */
export function loadOrCreateOwnerToken(dataDir: string): string {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'owner-token');
  if (existsSync(file)) {
    const existing = readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const token = newOwnerToken();
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* best effort on filesystems without POSIX modes */
  }
  return token;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * The daemon is a remote-execution control plane. It binds to loopback unless the operator opts in
 * explicitly, so a typo in AETHEROS_HOST cannot silently expose it to the network.
 */
export function assertSafeBind(host: string, allowRemote: boolean): void {
  if (LOOPBACK.has(host.toLowerCase()) || allowRemote) return;
  throw new Error(
    `Refusing to bind to non-loopback host "${host}". Set AETHEROS_ALLOW_REMOTE=1 and ` +
      'AETHEROS_ALLOWED_HOSTS=<your hostname> to expose the daemon deliberately (use WSS/Tailscale).',
  );
}
