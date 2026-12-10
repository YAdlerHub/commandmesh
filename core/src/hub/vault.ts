import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../db.js';
import { all, one } from '../db.js';

const KEY_BYTES = 32;

/**
 * Loads the vault key from the data directory, creating it on first use. The file is owner-only
 * (0600 on POSIX; on Windows it inherits the user-profile ACL).
 *
 * Honest limit: the key sits on the same disk as the database, so this protects a copied or backed
 * up database file, not a machine whose user account is already compromised. An OS keychain would
 * be stronger and is not built yet.
 */
export function loadOrCreateVaultKey(dataDir: string): Buffer {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'vault.key');
  if (existsSync(file)) {
    const existing = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64url');
    if (existing.length === KEY_BYTES) return existing;
    throw new VaultError(
      'unreadable_key',
      `${file} is not a valid vault key. Saved keys cannot be read; restore the file or save the keys again.`,
    );
  }
  const key = randomBytes(KEY_BYTES);
  writeFileSync(file, `${key.toString('base64url')}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* filesystems without POSIX modes */
  }
  return key;
}

export class VaultError extends Error {
  constructor(
    readonly code: 'unreadable_key' | 'cannot_decrypt',
    message: string,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

interface Row {
  provider_id: string;
  iv: Buffer;
  tag: Buffer;
  ciphertext: Buffer;
  created_at: string;
}

/**
 * Provider credentials, encrypted at rest with AES-256-GCM. The provider id is bound in as
 * additional authenticated data, so a stored value cannot be moved to another provider's slot.
 * Nothing here ever returns a secret to a caller that did not ask for it by name: `get` is used
 * only by the daemon when it calls the provider.
 */
export class Vault {
  constructor(
    private readonly db: Db,
    /** `null` when the key file could not be read: saved keys then report a problem instead. */
    private readonly key: Buffer | null,
    private readonly problem: string | null = null,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get unlockProblem(): string | null {
    return this.key ? null : (this.problem ?? 'The vault key is not available.');
  }

  put(id: string, secret: string): void {
    if (!this.key) throw new VaultError('unreadable_key', this.unlockProblem ?? 'Vault locked.');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(id));
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    this.db
      .prepare(
        `INSERT INTO hub_secrets (provider_id, iv, tag, ciphertext, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (provider_id) DO UPDATE SET iv = excluded.iv, tag = excluded.tag,
           ciphertext = excluded.ciphertext, created_at = excluded.created_at`,
      )
      .run(id, iv, cipher.getAuthTag(), ciphertext, this.now().toISOString());
  }

  /** The secret, or `undefined` when none is saved. Throws when one is saved but cannot be read. */
  get(id: string): string | undefined {
    const row = one<Row>(this.db, 'SELECT * FROM hub_secrets WHERE provider_id = ?', id);
    if (!row) return undefined;
    if (!this.key) throw new VaultError('unreadable_key', this.unlockProblem ?? 'Vault locked.');
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, row.iv);
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(row.tag);
      return Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString('utf8');
    } catch {
      throw new VaultError(
        'cannot_decrypt',
        'The saved key cannot be decrypted with this vault key. Save it again.',
      );
    }
  }

  /** When a secret was saved, without reading it. */
  savedAt(id: string): string | null {
    return (
      one<{ created_at: string }>(
        this.db,
        'SELECT created_at FROM hub_secrets WHERE provider_id = ?',
        id,
      )?.created_at ?? null
    );
  }

  has(id: string): boolean {
    return this.savedAt(id) !== null;
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM hub_secrets WHERE provider_id = ?').run(id).changes > 0;
  }

  ids(): string[] {
    return all<{ provider_id: string }>(this.db, 'SELECT provider_id FROM hub_secrets').map(
      (r) => r.provider_id,
    );
  }
}
