import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@aetheros/shared': fileURLToPath(new URL('./packages/shared/src/index.ts', import.meta.url)),
      '@aetheros/core/app': fileURLToPath(new URL('./core/src/app.ts', import.meta.url)),
    },
  },
  test: {
    include: ['{packages,core,apps,node-agent,scripts}/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    environment: 'node',
    // Tests that spawn processes (git worktrees, node-agent jobs) wait up to 15 s for them on their
    // own; the 5 s default would fail them first on a slow machine such as a Windows CI runner.
    testTimeout: 30_000,
  },
});
