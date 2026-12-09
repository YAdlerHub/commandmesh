import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findExecutable, runCommand } from '@aetheros/local-runtime';
import { CloudProviderIdSchema, type CloudProviderId } from '@aetheros/shared';
import { ControlError } from '../control-errors.js';

const variable: Record<CloudProviderId, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};
type Keys = Partial<Record<CloudProviderId, string>>;
type Data = { secret: Buffer; keys: Keys };

async function dpapi(bytes: Buffer, method: 'Protect' | 'Unprotect'): Promise<Buffer> {
  const shell = await findExecutable('powershell');
  if (!shell) throw new Error('Windows PowerShell is unavailable.');
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$result=[Security.Cryptography.ProtectedData]::' +
      method +
      '($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Write([Convert]::ToBase64String($result))',
  ].join('; ');
  const result = await runCommand(
    { file: shell },
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { stdin: bytes.toString('base64'), timeout: 8000, maxBytes: 8000 },
  );
  if (result.code !== 0 || !result.stdout) throw new Error('Windows DPAPI is unavailable.');
  return Buffer.from(result.stdout.trim(), 'base64');
}
function isCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

export class Vault {
  private data?: Promise<Data>;
  private writes = Promise.resolve();

  constructor(private readonly dir: string) {}

  private load(): Promise<Data> {
    this.data ??= this.open();
    return this.data;
  }
  private async open(): Promise<Data> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const wrapped = process.platform === 'win32';
    const secretPath = join(this.dir, wrapped ? 'vault.dpapi' : 'vault.key');
    let secret: Buffer;
    try {
      const file = await readFile(secretPath);
      secret = wrapped ? await dpapi(file, 'Unprotect') : file;
    } catch (error) {
      if (!isCode(error, 'ENOENT')) throw error;
      secret = randomBytes(32);
      try {
        await writeFile(secretPath, wrapped ? await dpapi(secret, 'Protect') : secret, {
          mode: 0o600,
          flag: 'wx',
        });
      } catch (writeError) {
        if (!isCode(writeError, 'EEXIST')) throw writeError;
        const file = await readFile(secretPath);
        secret = wrapped ? await dpapi(file, 'Unprotect') : file;
      }
    }
    if (secret.length !== 32) throw new Error('Invalid vault key.');
    try {
      const bytes = await readFile(join(this.dir, 'vault.bin'));
      if (bytes.length < 29 || bytes[0] !== 1) throw new Error('Unknown vault format.');
      const cipher = createDecipheriv('aes-256-gcm', secret, bytes.subarray(1, 13));
      cipher.setAuthTag(bytes.subarray(13, 29));
      const values: unknown = JSON.parse(
        Buffer.concat([cipher.update(bytes.subarray(29)), cipher.final()]).toString('utf8'),
      );
      if (typeof values !== 'object' || values === null) throw new Error('Invalid vault.');
      const keys: Keys = {};
      for (const id of CloudProviderIdSchema.options) {
        const value = (values as Record<string, unknown>)[id];
        if (typeof value === 'string') keys[id] = value;
      }
      return { secret, keys };
    } catch (error) {
      if (!isCode(error, 'ENOENT')) throw error;
      return { secret, keys: {} };
    }
  }

  async get(id: CloudProviderId): Promise<string | undefined> {
    return (
      process.env[variable[id]]?.trim() ||
      this.load().then(
        ({ keys }) => keys[id],
        () => undefined,
      )
    );
  }

  async status() {
    const data = await this.load().catch(() => undefined);
    return {
      available: Boolean(data),
      protection:
        process.platform === 'win32' ? 'Windows DPAPI (current user)' : 'OS file permissions',
      configured: CloudProviderIdSchema.options.filter((id) =>
        Boolean(process.env[variable[id]]?.trim() || data?.keys[id]),
      ),
      environment: CloudProviderIdSchema.options.filter((id) =>
        Boolean(process.env[variable[id]]?.trim()),
      ),
    };
  }

  async set(id: CloudProviderId, key: string): Promise<void> {
    const action = this.writes.then(async () => {
      const data = await this.load().catch(() => {
        throw new ControlError(
          503,
          'vault_unavailable',
          'Could not open the local encrypted vault.',
        );
      });
      const keys = { ...data.keys };
      if (key) keys[id] = key;
      else delete keys[id];
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', data.secret, iv);
      const encrypted = Buffer.concat([
        cipher.update(JSON.stringify(keys), 'utf8'),
        cipher.final(),
      ]);
      const target = join(this.dir, 'vault.bin');
      const tmp = target + '.' + randomBytes(8).toString('hex') + '.tmp';
      try {
        await writeFile(
          tmp,
          Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), encrypted]),
          { mode: 0o600, flag: 'wx' },
        );
        await rename(tmp, target);
        data.keys = keys;
      } finally {
        await rm(tmp, { force: true }).catch(() => undefined);
      }
    });
    this.writes = action.catch(() => undefined);
    await action;
  }
}
