#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const host = process.env['AETHEROS_HOST'] ?? '127.0.0.1';
const port = Number(process.env['AETHEROS_PORT'] ?? 4317);
const webDir =
  process.env['AETHEROS_WEB_DIR'] ?? fileURLToPath(new URL('../../apps/web/dist', import.meta.url));

const app = await buildApp({ webDir, logger: true });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

try {
  await app.listen({ host, port });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
