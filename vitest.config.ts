import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const engineEntry = fileURLToPath(new URL('./packages/engine/src/index.ts', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@migrasafe/engine': engineEntry,
    },
  },
  test: {
    environment: 'node',
    include: ['packages/**/*.test.ts', 'apps/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    setupFiles: ['./vitest.setup.ts'],
    restoreMocks: true,
  },
});
