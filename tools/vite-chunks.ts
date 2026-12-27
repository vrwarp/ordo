/*
 * The chunk rules the apps' Vite builds share (track H, C1 headroom; track K; deepen 2, BND): a renderer core that the
 * page build and several worker builds all hold gets one chunk name in each, and, self-contained, the same bytes in
 * each, so Vite writes it once. The operator names the warp core, the glyph outline reader and the chart core
 * (`manualChunks`); the output app, whose asset, link and prepare workers each drew charts with their own ~14 kB copy
 * of the drawer, names the chart core (`chartChunks`). Plain functions (no Vite import): apps/operator/vite.config.ts
 * and apps/output/vite.config.ts import them; tools/bundle-report.mjs --check fails if a core is built twice.
 */

import { dirname, relative as relative_, resolve, sep } from 'node:path';

/** What Rollup's manualChunks hook passes as its second argument (the part read here). */
export interface ChunkMeta {
  getModuleIds(): IterableIterator<string>;
}

/** The warp core modules (packages/renderer/src): no runtime import outside the set (track H, C1 headroom). */
export const WARP_CORE = [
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
export const GLYF_READER = 'text/sfnt/glyf.ts';

/**
 * The chart drawer's core modules (track K: packages/renderer/src/chart, no runtime import outside the set,
 * `chart/core.test.ts`), named `chartcore` in every build whose graph has the chart drawer.
 */
export const CHART_CORE = [
  'chart/format.ts',
  'chart/ppt.ts',
  'chart/ppt3d.ts',
  'chart/layout.ts',
  'chart/draw.ts',
];

/** Whether a module id (any OS) is the renderer module `m` (a path under packages/renderer/src). */
const isRenderer = (id: string, m: string) => id.replaceAll('\\', '/').endsWith(`packages/renderer/src/${m}`);

/**
 * The chart core (`CHART_CORE`) in the chunk `chartcore` in every build whose graph has the chart drawer
 * (`chart/index.ts`); any other module, and the core in a build without the drawer, gets no name (Rollup decides).
 */
export function chartChunks(id: string, meta?: ChunkMeta): string | undefined {
  if (!CHART_CORE.some((m) => isRenderer(id, m))) return undefined;
  if (meta && ![...meta.getModuleIds()].some((m) => isRenderer(m, 'chart/index.ts'))) return undefined;
  return 'chartcore';
}

/**
 * One chunk name for the WordArt warp core in the page build and in every worker build (Vite builds each worker in
 * its own Rollup build). Self-contained, the chunk has the same bytes in each, so Vite writes it once and sw.js
 * precaches it once: 0.14.0 built the warp code three times (editor page, bake worker, desktop thumbnails).
 * tools/bundle-report.mjs --check fails if the warp code is built twice or the core imports another chunk.
 * The glyph outline reader gets the chunk `glyf` the same way (GLYF_READER).
 * A build whose graph has no warp painter (text/warp.ts) names no chunk: there the preset table is only reached
 * through a barrel and tree-shaken, and a named chunk would be an empty file in the precache.
 */
export function manualChunks(id: string, meta?: ChunkMeta): string | undefined {
  // Track K: the chart drawer's pure core (numbers and layout), the same way: one file for every build.
  if (CHART_CORE.some((m) => isRenderer(id, m))) return chartChunks(id, meta);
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
export function workerMapPath(relative: string, mapPath: string, pageMapsDir?: string): string {
  if (!pageMapsDir) return `../${relative}`;
  // Close fix round 1 (F1): the worker's maps are placed under the app's root (`apps/operator/assets`), not under
  // `--outDir`, so `../` is right only for the default `dist`. With the page build's maps folder known, the path is
  // made relative to it (the Pages demo builds into <repo>/site).
  const source = resolve(dirname(mapPath), relative);
  return relative_(pageMapsDir, source).split(sep).join('/');
}
