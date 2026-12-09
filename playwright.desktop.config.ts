import { defineConfig } from '@playwright/test';

// The desktop app starts its own daemon, so there is no webServer here. It needs a display:
// on Linux run it under Xvfb (`xvfb-run -a pnpm run e2e:desktop`).
export default defineConfig({
  testDir: 'e2e-desktop',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  timeout: 90_000,
  reporter: process.env['CI'] ? [['github'], ['list']] : [['list']],
  use: { trace: 'off' },
});
