import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@aetheros/shared': fileURLToPath(new URL('./packages/shared/src/index.ts', import.meta.url)),
      '@aetheros/local-runtime': fileURLToPath(
        new URL('./packages/local-runtime/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['{packages,core,apps,node-agent,scripts}/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    environment: 'node',
  },
});
