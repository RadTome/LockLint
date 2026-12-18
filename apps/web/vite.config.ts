import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

/**
 * Replaces %SITE_URL% in index.html. Override with VITE_SITE_URL when deploying
 * (the GitHub Pages workflow sets it automatically).
 */
function siteUrlPlugin(): Plugin {
  return {
    name: 'locklint-site-url',
    transformIndexHtml(html) {
      const site = (process.env.VITE_SITE_URL ?? 'https://radtome.github.io/LockLint').replace(/\/$/, '');
      return html.replaceAll('%SITE_URL%', site);
    },
  };
}

export default defineConfig({
  // Override when deploying under a subpath: VITE_BASE=/locklint/
  base: process.env.VITE_BASE ?? '/',
  plugins: [react(), tailwindcss(), siteUrlPlugin()],
  resolve: {
    alias: {
      '@locklint/engine': fileURLToPath(new URL('../../packages/engine/src/index.ts', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
  server: {
    port: 5173,
  },
});
