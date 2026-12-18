import { createLogger, defineConfig, type Logger, type Plugin } from 'vite';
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
 * The TrueType glyph outline reader (C3 X2b), loaded only by the warp painter's glue (deepen 1, H): its own `glyf`
 * chunk in every build with the painter (the page build had inlined it into its warp glue, so page and workers each
 * held a copy). Its sfnt reader and cmap follow it as its dependencies.
 */
const GLYF_READER = 'text/sfnt/glyf.ts';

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
 * The glyph outline reader gets the chunk `glyf` the same way (GLYF_READER).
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
  const core = WARP_CORE.some((m) => isRenderer(id, m));
  const reader = isRenderer(id, GLYF_READER);
  if (!core && !reader) return undefined;
  if (meta && ![...meta.getModuleIds()].some((m) => isRenderer(m, 'text/warp.ts'))) return undefined;
  return core ? 'warpcore' : 'glyf';
}

/**
 * A worker build writes its source maps' paths one `../` short (its maps are placed as if in dist/, its chunks are
 * in dist/assets, as the page build's are). A chunk built by the page and by a worker (the warp core, track H; X's
 * glyf reader) then had two maps under one name, and Vite warned that the worker's map "overwrites a previously
 * emitted file". Every worker map gets the page's paths (deepen 1: before, only the warp core's did, and every other
 * worker map pointed one folder above the sources).
 * (Rollup passes the map's path with the hash still a placeholder: `warpcore-!~{002}~.js.map`.)
 */
export function workerMapPath(relative: string, _mapPath: string): string {
  return `../${relative}`;
}

/** Vite's warning that two builds wrote different bytes under one file name (vite worker.ts `saveAsset`). */
const OVERWRITES = /The emitted file "([^"]+)" overwrites a previously emitted file/;

/**
 * The build's logger (deepen 1, H D5): Vite's "overwrites a previously emitted file" fails the build instead of
 * scrolling by (the copies differ, so the file the app loads is whichever build came last). Everything else is
 * logged as before.
 */
export function strictLogger(base: Logger = createLogger()): Logger {
  return {
    ...base,
    get hasWarned() {
      return base.hasWarned;
    },
    set hasWarned(v: boolean) {
      base.hasWarned = v;
    },
    warn: function strictWarn(msg, opts) {
      const m = OVERWRITES.exec(msg);
      if (m)
        throw new Error(
          `build: two Rollup builds emitted ${m[1]} with different contents (a chunk shared by the page and worker builds must be identical in each)`,
        );
      base.warn(msg, opts);
    },
  };
}

export default defineConfig({
  base: './',
  // The GitHub Pages demo build (apps/demo) sets ORDO_DEMO=1: no hub socket, a service worker hub.
  define: { __ORDO_DEMO__: JSON.stringify(process.env.ORDO_DEMO === '1') },
  customLogger: strictLogger(),
  plugins: [react(), serviceWorker()],
  worker: {
    format: 'es',
    rollupOptions: { output: { manualChunks, sourcemapPathTransform: workerMapPath } },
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
