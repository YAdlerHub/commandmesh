import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const core = process.env['AETHEROS_CORE_URL'] ?? 'http://127.0.0.1:4317';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': core,
      '/ws': { target: core, ws: true },
    },
  },
  build: { outDir: 'dist', sourcemap: true },
});
