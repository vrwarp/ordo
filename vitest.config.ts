import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const empty = fileURLToPath(new URL('./apps/operator/src/views/editor/empty.css', import.meta.url));

export default defineConfig({
  // ed1 EP-3: the operator's editor-tools CSS aliases (apps/operator/vite.config.ts); tests load no CSS.
  resolve: { alias: { 'virtual:editor-tools-css': empty, 'virtual:editor-tools-css-lazy': empty } },
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'apps/*/src/**/*.test.ts',
      'apps/*/test/**/*.test.ts',
      'tools/**/*.test.ts',
      // The e2e suite's own checks (its port table); the Playwright specs are *.spec.ts.
      'e2e/*.test.ts',
    ],
    environment: 'node',
    testTimeout: 30000,
  },
});
