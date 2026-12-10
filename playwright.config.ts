import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { E2E_OWNER_TOKEN, E2E_PORT as PORT } from './e2e/constants.ts';

// A fresh data directory per run, so a previous run's devices and jobs can never leak into this one.
// Workers re-evaluate this file; they inherit the directory the main process chose.
const DATA_DIR = (process.env['AETHEROS_E2E_DATA_DIR'] ??= mkdtempSync(
  join(tmpdir(), 'aetheros-e2e-'),
));

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  // One daemon (and so one device registry) is shared by every spec, so specs must not overlap.
  workers: 1,
  // On CI the github reporter turns each failure into an annotation on the check run.
  reporter: process.env['CI'] ? [['github'], ['list']] : [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'off',
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: {
    command: 'node --disable-warning=ExperimentalWarning core/dist/main.js',
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      AETHEROS_PORT: String(PORT),
      AETHEROS_HOST: '127.0.0.1',
      AETHEROS_OWNER_TOKEN: E2E_OWNER_TOKEN,
      AETHEROS_DATA_DIR: DATA_DIR,
    },
  },
});
