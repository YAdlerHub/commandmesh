#!/usr/bin/env node
import { homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const host = process.env['AETHEROS_HOST'] ?? '127.0.0.1';
const port = Number(process.env['AETHEROS_PORT'] ?? 4317);
const webDir =
  process.env['AETHEROS_WEB_DIR'] ?? fileURLToPath(new URL('../../apps/web/dist', import.meta.url));

const userData =
  platform() === 'win32'
    ? join(process.env['APPDATA'] ?? homedir(), 'AetherOS')
    : platform() === 'darwin'
      ? join(homedir(), 'Library', 'Application Support', 'AetherOS')
      : join(process.env['XDG_DATA_HOME'] ?? join(homedir(), '.local', 'share'), 'aetheros');
const control =
  process.env['AETHEROS_CONTROL'] === 'shell'
    ? undefined
    : {
        dataDir: resolve(process.env['AETHEROS_DATA_DIR'] ?? join(userData, 'data')),
        workspaceDir: resolve(process.env['AETHEROS_WORKSPACE_DIR'] ?? join(userData, 'workspace')),
        meshHost: process.env['AETHEROS_MESH_HOST'],
        meshAdvertiseHost: process.env['AETHEROS_MESH_ADVERTISE_HOST'],
        meshPort:
          process.env['AETHEROS_MESH_PORT'] !== undefined
            ? Number(process.env['AETHEROS_MESH_PORT'])
            : undefined,
      };
const app = await buildApp({ webDir, logger: true, control });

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
