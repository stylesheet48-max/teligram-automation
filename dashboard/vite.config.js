// Vite config for the LinkFlow Mini App dashboard.
// Build output goes to dashboard/dist, which tgcloud.jsonc serves as the
// Mini App static folder (`"static": { "source": "dashboard/dist" }`).

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
  },
});
