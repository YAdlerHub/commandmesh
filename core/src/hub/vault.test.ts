import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openDb } from '../db.js';
import { Vault, VaultError, loadOrCreateVaultKey } from './vault.js';

const SECRET = 'sk-test-0123456789abcdef';

describe('Vault', () => {
  it('round-trips a secret and stores no plaintext', () => {
    const db = openDb(':memory:');
    const vault = new Vault(db, randomBytes(32));
    vault.put('openai', SECRET);
    expect(vault.get('openai')).toBe(SECRET);
    const row = db.prepare('SELECT * FROM hub_secrets').get() as {
      iv: Buffer;
      tag: Buffer;
      ciphertext: Buffer;
    };
    expect(Buffer.concat([row.iv, row.tag, row.ciphertext]).includes(Buffer.from(SECRET))).toBe(
      false,
    );
  });

  it('uses a fresh nonce for every write', () => {
    const db = openDb(':memory:');
    const vault = new Vault(db, randomBytes(32));
    vault.put('openai', SECRET);
    const first = (db.prepare('SELECT iv FROM hub_secrets').get() as { iv: Buffer }).iv;
    vault.put('openai', SECRET);
    const second = (db.prepare('SELECT iv FROM hub_secrets').get() as { iv: Buffer }).iv;
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(false);
  });

  it('refuses a ciphertext moved to another provider (the id is authenticated)', () => {
    const db = openDb(':memory:');
    const vault = new Vault(db, randomBytes(32));
    vault.put('openai', SECRET);
    db.prepare("UPDATE hub_secrets SET provider_id = 'anthropic'").run();
    expect(() => vault.get('anthropic')).toThrow(VaultError);
  });

  it('refuses data changed on disk and a different key', () => {
    const db = openDb(':memory:');
    const key = randomBytes(32);
    new Vault(db, key).put('gemini', SECRET);
    expect(() => new Vault(db, randomBytes(32)).get('gemini')).toThrow(/cannot be decrypted/);
    db.prepare('UPDATE hub_secrets SET ciphertext = ?').run(randomBytes(SECRET.length));
    expect(() => new Vault(db, key).get('gemini')).toThrow(VaultError);
  });

  it('reports a locked vault instead of failing silently', () => {
    const db = openDb(':memory:');
    new Vault(db, randomBytes(32)).put('openai', SECRET);
    const locked = new Vault(db, null, 'The key file is gone.');
    expect(locked.has('openai')).toBe(true);
    expect(locked.unlockProblem).toBe('The key file is gone.');
    expect(() => locked.get('openai')).toThrow(/key file is gone/);
    expect(() => locked.put('openai', SECRET)).toThrow(VaultError);
  });

  it('deletes and lists without reading secrets', () => {
    const db = openDb(':memory:');
    const vault = new Vault(db, randomBytes(32));
    vault.put('openai', SECRET);
    vault.put('gemini', SECRET);
    expect(vault.ids().sort()).toEqual(['gemini', 'openai']);
    expect(vault.delete('openai')).toBe(true);
    expect(vault.delete('openai')).toBe(false);
    expect(vault.get('openai')).toBeUndefined();
  });
});

describe('loadOrCreateVaultKey', () => {
  it('creates an owner-only key once and reuses it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vault-'));
    const first = loadOrCreateVaultKey(dir);
    expect(first).toHaveLength(32);
    expect(loadOrCreateVaultKey(dir).equals(first)).toBe(true);
    if (process.platform !== 'win32') {
      expect(statSync(join(dir, 'vault.key')).mode & 0o777).toBe(0o600);
    }
  });

  it('does not replace a damaged key file (that would silently lose every saved key)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vault-'));
    writeFileSync(join(dir, 'vault.key'), 'short\n');
    expect(() => loadOrCreateVaultKey(dir)).toThrow(/not a valid vault key/);
    expect(readFileSync(join(dir, 'vault.key'), 'utf8')).toBe('short\n');
  });
});
