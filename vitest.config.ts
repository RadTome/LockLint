import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const engineEntry = fileURLToPath(new URL('./packages/engine/src/index.ts', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@locklint/engine': engineEntry,
    },
  },
  test: {
    environment: 'node',
    include: ['packages/**/*.test.ts', 'apps/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    setupFiles: ['./vitest.setup.ts'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: './coverage',
      include: ['packages/*/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}'],
      exclude: ['**/*.test.*', 'apps/web/src/main.tsx'],
      all: true,
      thresholds: {
        statements: 88,
        branches: 82,
        functions: 89,
        lines: 90,
      },
    },
  },
});
