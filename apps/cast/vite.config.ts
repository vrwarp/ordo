import { defineConfig } from 'vite';
import { chartChunks } from '../../tools/vite-chunks.ts';

/**
 * The page a TV opens (design/46). Chromecasts keep the browser of their last firmware, and some that are still in use
 * have an old one: the oldest that has modules which load each other when asked is the target. What the renderer needs
 * beyond the language is filled in by src/shim.ts.
 */
export default defineConfig({
  base: './',
  build: {
    target: 'chrome63',
    sourcemap: true,
    modulePreload: false,
    rollupOptions: { output: { manualChunks: chartChunks } },
  },
});
