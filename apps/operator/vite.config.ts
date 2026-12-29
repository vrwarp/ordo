import { resolve } from 'node:path';
import { createLogger, defineConfig, type Logger, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { allFiles, boothFiles, compactFiles, laterFiles, type SetBundle } from './src/sw/sets.ts';
import { swSource } from './src/sw/template.ts';
import { manualChunks, workerMapPath } from '../../tools/vite-chunks.ts';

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
      const later = laterFiles(bundle as unknown as SetBundle);
      const booth = boothFiles(bundle as unknown as SetBundle);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: swSource(files, `op-${(h >>> 0).toString(36)}`, undefined, compact, booth, later),
      });
    },
  };
}

export { manualChunks, workerMapPath };

/** The page build's maps folder (`<outDir>/<assetsDir>`), read when the config resolves (`pageMaps`). */
let pageMapsDir: string | undefined;

/**
 * Records where the page build writes its maps, so each worker build's maps get the page's paths whatever `--outDir`
 * says (`workerMapPath`; close fix round 1, F1: the Pages demo builds into <repo>/site and its warp core map differed).
 */
function pageMaps(): Plugin {
  return {
    name: 'ordo-page-maps',
    configResolved(c) {
      pageMapsDir = resolve(c.root, c.build.outDir, c.build.assetsDir);
    },
  };
}

/** The Stream Deck packages get the one helper of `tslib` they use (src/lib/exportStar.ts), not all of it. */
function smallTslib(): Plugin {
  return {
    name: 'ordo-small-tslib',
    apply: 'build',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'tslib' && importer?.includes('@elgato-stream-deck'))
        return resolve(import.meta.dirname, 'src/lib/exportStar.ts');
      return undefined;
    },
  };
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
  plugins: [react(), smallTslib(), serviceWorker(), pageMaps()],
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        manualChunks,
        sourcemapPathTransform: (relative, mapPath) => workerMapPath(relative, mapPath, pageMapsDir),
      },
    },
  },
  build: {
    target: 'es2022',
    // Not esbuild, Vite's own choice: terser makes Booth's scripts about 55 kB smaller, and all of them load on the booth
    // computer before its Shell (the owner's limit, design/24 "Bundle budget"). The build takes longer.
    minify: 'terser',
    terserOptions: { ecma: 2020, compress: { ecma: 2020, passes: 2, keep_infinity: true } },
    sourcemap: true,
    chunkSizeWarningLimit: 2000,
    // Fold chunks under 2,000 B that have no side effects into one loaded under the same conditions: the
    // first-load split left tiny shared chunks (keys, demo, time...), each a request before the venue PC's Shell.
    // Larger values grow the entry; tools/bundle-report.mjs --check fails if a page B2 moved out joins it
    // (test/viteConfig.test.ts).
    // Two pages of one source tree (design/31 §2): Booth and Decks.
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        decks: resolve(import.meta.dirname, 'decks.html'),
      },
      output: { experimentalMinChunkSize: 2000, manualChunks },
    },
  },
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: false },
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
});
