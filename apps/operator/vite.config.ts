import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { allFiles, compactFiles, type SetBundle } from './src/sw/sets.ts';
import { swSource } from './src/sw/template.ts';

/**
 * Emits sw.js precaching every built file of the app shell (design/17), and the phone's set beside it
 * (src/sw/sets.ts: a phone registers ./sw.js?set=compact). The version hash is of every file, as before.
 */
function serviceWorker(): Plugin {
  let root = '';
  return {
    name: 'ordo-operator-sw',
    apply: 'build',
    enforce: 'post',
    configResolved(c) {
      root = c.root;
    },
    generateBundle(_opts, bundle) {
      const files = allFiles(bundle as unknown as SetBundle);
      let h = 0;
      for (const f of files) for (let i = 0; i < f.length; i++) h = (h * 31 + f.charCodeAt(i)) | 0;
      const compact = compactFiles(bundle as unknown as SetBundle, { root });
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: swSource(files, `op-${(h >>> 0).toString(36)}`, undefined, compact),
      });
    },
  };
}

/** The warp core modules (packages/renderer/src): no runtime import outside the set (track H, C1 headroom). */
const WARP_CORE = [
  'geom/textwarps.gen.ts',
  'geom/textwarp-core.ts',
  'text/warp-core.ts',
  'text/warp-outline.ts',
];

/**
 * The chart drawer's core modules (track K: packages/renderer/src/chart, no runtime import outside the set,
 * `chart/core.test.ts`), named `chartcore` in every build whose graph has the chart drawer.
 */
const CHART_CORE = ['chart/format.ts', 'chart/layout.ts'];

/** Whether a module id (any OS) is the renderer module `m` (a path under packages/renderer/src). */
const isRenderer = (id: string, m: string) => id.replaceAll('\\', '/').endsWith(`packages/renderer/src/${m}`);

/**
 * One chunk name for the WordArt warp core in the page build and in every worker build (Vite builds each worker in
 * its own Rollup build). Self-contained, the chunk has the same bytes in each, so Vite writes it once and sw.js
 * precaches it once: 0.14.0 built the warp code three times (editor page, bake worker, desktop thumbnails).
 * tools/bundle-report.mjs --check fails if the warp code is built twice or the core imports another chunk.
 * A build whose graph has no warp painter (text/warp.ts) names no chunk: there the preset table is only reached
 * through a barrel and tree-shaken, and a named chunk would be an empty file in the precache.
 */
export function manualChunks(
  id: string,
  meta?: { getModuleIds(): IterableIterator<string> },
): string | undefined {
  // Track K: the chart drawer's pure core (numbers and layout), the same way: one file for every build.
  if (CHART_CORE.some((m) => isRenderer(id, m))) {
    if (meta && ![...meta.getModuleIds()].some((m) => isRenderer(m, 'chart/index.ts'))) return undefined;
    return 'chartcore';
  }
  if (!WARP_CORE.some((m) => isRenderer(id, m))) return undefined;
  if (meta && ![...meta.getModuleIds()].some((m) => isRenderer(m, 'text/warp.ts'))) return undefined;
  return 'warpcore';
}

/**
 * A worker build writes its source maps' paths one `../` short (its maps are placed as if in dist/, its chunks are
 * in dist/assets). Harmless for a worker's own files, but the warp core's map must equal the page build's, or Vite
 * warns that the worker's map "overwrites a previously emitted file": the warp core's map gets the page's paths.
 * (Rollup passes the map's path with the hash still a placeholder: `warpcore-!~{002}~.js.map`.)
 */
export function warpcoreMapPath(relative: string, mapPath: string): string {
  return /(?:^|[\\/])(?:warpcore|chartcore)-[^\\/]+\.js\.map$/.test(mapPath) ? `../${relative}` : relative;
}

export default defineConfig({
  base: './',
  // The GitHub Pages demo build (apps/demo) sets ORDO_DEMO=1: no hub socket, a service worker hub.
  define: { __ORDO_DEMO__: JSON.stringify(process.env.ORDO_DEMO === '1') },
  plugins: [react(), serviceWorker()],
  worker: {
    format: 'es',
    rollupOptions: { output: { manualChunks, sourcemapPathTransform: warpcoreMapPath } },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
    // Fold chunks under 2,000 B that have no side effects into one loaded under the same conditions: the
    // first-load split left tiny shared chunks (keys, demo, time...), each a request before the venue PC's Shell.
    // Larger values grow the entry; tools/bundle-report.mjs --check fails if a page B2 moved out joins it
    // (test/viteConfig.test.ts).
    rollupOptions: { output: { experimentalMinChunkSize: 2000, manualChunks } },
  },
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
});
