import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/**
 * The pages that try what a Chromecast can do (trial/), for the demo site and its previews only: `vite build --config
 * vite.trial.config.ts`. The hub's build has none of it.
 */
const root = resolve(import.meta.dirname, 'trial');
export default defineConfig({
  root,
  base: './',
  build: {
    outDir: resolve(import.meta.dirname, 'dist/trial-site'),
    emptyOutDir: true,
    // The oldest that has modules that load each other when asked.
    target: 'chrome63',
    modulePreload: false,
    rollupOptions: { input: [resolve(root, 'index.html'), resolve(root, 'tv/index.html')] },
  },
});
