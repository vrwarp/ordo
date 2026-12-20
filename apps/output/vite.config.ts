import { type Plugin, defineConfig } from 'vite';
import { chartChunks } from '../../tools/vite-chunks.ts';
import { viteE2eSwitches } from '../../tools/e2e-switches.mjs';

/**
 * Writes precache.json next to index.html: the app shell file list and a version derived from it.
 * public/sw.js reads it on install and whenever a navigation succeeds, so a new build replaces the cache.
 */
function precacheManifest(): Plugin {
  return {
    name: 'ordo-output-precache',
    apply: 'build',
    enforce: 'post',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => !f.endsWith('.map') && f !== 'precache.json')
        .sort();
      if (!files.includes('index.html')) files.push('index.html');
      let h = 2166136261;
      for (const f of files)
        for (let i = 0; i < f.length; i++) {
          h ^= f.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
      this.emitFile({
        type: 'asset',
        fileName: 'precache.json',
        source: JSON.stringify({ version: `out-${(h >>> 0).toString(36)}`, files }, null, 1),
      });
    },
  };
}

// 0.16.0 SO-2/SO-5: TEST-ONLY. With ORDO_E2E_SWITCHES set at build time, serviceOrder.ts is built with those switches on
// (tools/e2e-switches.mjs, the e2e-switches CI job); unset, this list is empty and the build is unchanged.
const e2eSwitches = viteE2eSwitches();

export default defineConfig({
  base: './',
  // The GitHub Pages demo build (apps/demo) sets ORDO_DEMO=1: no hub socket, a service worker hub.
  define: { __ORDO_DEMO__: JSON.stringify(process.env.ORDO_DEMO === '1') },
  plugins: [precacheManifest(), ...e2eSwitches],
  // Track K, deepen 2 (BND): the chart drawer's core in one `chartcore` chunk for the page build and every worker
  // build (the asset, link and prepare workers each built the whole drawer, three ~14 kB copies);
  // tools/bundle-report.mjs --check fails if it is built twice.
  worker: {
    format: 'es',
    ...(e2eSwitches.length ? { plugins: () => e2eSwitches } : {}),
    rollupOptions: { output: { manualChunks: chartChunks } },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
    rollupOptions: { output: { manualChunks: chartChunks } },
  },
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
});
