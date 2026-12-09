#!/usr/bin/env node
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { assertSafeBind, loadOrCreateOwnerToken, resolveDataDir } from './config.js';

const host = process.env['AETHEROS_HOST'] ?? '127.0.0.1';
const port = Number(process.env['AETHEROS_PORT'] ?? 4317);
const dataDir = resolveDataDir();
const webDir =
  process.env['AETHEROS_WEB_DIR'] ?? fileURLToPath(new URL('../../apps/web/dist', import.meta.url));

assertSafeBind(host, process.env['AETHEROS_ALLOW_REMOTE'] === '1');

const ownerToken = process.env['AETHEROS_OWNER_TOKEN'] ?? loadOrCreateOwnerToken(dataDir);
const allowedHosts = (process.env['AETHEROS_ALLOWED_HOSTS'] ?? '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean);

const app = await buildApp({
  webDir,
  dataDir,
  dbFile: join(dataDir, 'aetheros.db'),
  ownerToken,
  allowedHosts,
  logger: true,
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

try {
  await app.listen({ host, port });
  console.log(
    `\nAetherOS is running. Open the control plane:\n  http://${host}:${port}/?token=${ownerToken}\n`,
  );
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
