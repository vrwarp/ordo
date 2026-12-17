import { describe, expect, it } from 'vitest';
import config, { warpcoreMapPath } from '../vite.config.ts';

/*
 * The operator build merges small shared chunks (B2 lazy, deepen 2). The first-load split (T0) left ten tiny
 * shared chunks (keys 182 B, demo 98 B, time, mediaUse, the audio preview...), each one more request and its own
 * import glue: the regular total grew 5.3 kB. Rollup's experimentalMinChunkSize at 2,000 B folds chunks without
 * side effects under that size into a chunk loaded under the same conditions. Measured (deepen2-L notes): regular
 * total 2,499,244 -> 2,495,874 B, 74 -> 62 files; scripts the venue PC fetches before its Shell 56 -> 45; time to
 * the Shell with 20 ms per request 421-454 -> 354-355 ms (median of 9); initial +526 B (keys, demo, color,
 * pictureFx and wordart joined the entry). 4,000 B grew the initial by 4.1 kB and 8,000 B folded first-run setup
 * (SetupView) into the entry: tools/bundle-report.mjs --check fails on that (pageSets.ts INITIAL_FORBIDDEN).
 */
describe('the operator build', () => {
  it('merges chunks under 2,000 B', () => {
    const output = config.build?.rollupOptions?.output;
    expect(Array.isArray(output) ? undefined : output?.experimentalMinChunkSize).toBe(2_000);
  });
});

/*
 * Track H (C1 headroom, H1): the WordArt warp code was built three times into the operator (the editor page, the
 * bake worker and the desktop thumbnail worker each had a ~26 kB warp chunk, 79 kB of the regular total). Vite
 * builds each worker in its own Rollup build; a chunk with the same name and the same bytes in all of them is
 * written once. One manualChunks function, used by the page build and the worker builds, puts the self-contained
 * warp core in the chunk `warpcore` (tools/bundle-report.mjs --check: "warp code built once").
 */
describe('the warp core chunk', () => {
  const pageOutput = config.build?.rollupOptions?.output;
  const workerOutput = config.worker?.rollupOptions?.output;
  const page = Array.isArray(pageOutput) ? undefined : pageOutput?.manualChunks;
  const worker = Array.isArray(workerOutput) ? undefined : workerOutput?.manualChunks;
  const painter = '/home/u/ordo/packages/renderer/src/text/warp.ts';
  const call = (id: string, graph: string[] = [painter]) =>
    typeof page === 'function'
      ? page(id, { getModuleInfo: () => null, getModuleIds: () => graph[Symbol.iterator]() })
      : 'not a function';

  it('is named by the same manualChunks function in the page build and in the worker builds', () => {
    expect(typeof page).toBe('function');
    expect(worker).toBe(page);
  });

  it('holds the warp core modules and nothing else', () => {
    const root = '/home/u/ordo/packages/renderer/src';
    expect(call(`${root}/geom/textwarps.gen.ts`)).toBe('warpcore');
    expect(call('C:\\ordo\\packages\\renderer\\src\\geom\\textwarps.gen.ts')).toBe('warpcore');
    expect(call(`${root}/geom/textwarp-core.ts`)).toBe('warpcore');
    expect(call(`${root}/text/warp-core.ts`)).toBe('warpcore');
    for (const other of [
      `${root}/geom/textwarp.ts`,
      `${root}/text/warp.ts`,
      `${root}/text/warpLoader.ts`,
      `${root}/geom/path.ts`,
      `${root}/clamp/warp.ts`,
      '/home/u/ordo/apps/operator/src/main.tsx',
      '/home/u/ordo/node_modules/react/index.js',
      '\0vite/preload-helper.js',
    ])
      expect(call(other)).toBeUndefined();
  });

  it('names no chunk in a build whose graph has no warp painter (the table there is tree-shaken: no empty file)', () => {
    const table = '/home/u/ordo/packages/renderer/src/geom/textwarps.gen.ts';
    expect(call(table, [table, '/home/u/ordo/packages/renderer/src/geom/index.ts'])).toBeUndefined();
    expect(call(table, [table, painter])).toBe('warpcore');
  });

  it('gives the worker builds’ warp core map the page build’s paths (else Vite warns it overwrites the page’s)', () => {
    const worker = config.worker?.rollupOptions?.output;
    expect(Array.isArray(worker) ? undefined : worker?.sourcemapPathTransform).toBe(warpcoreMapPath);
    const rel = '../../../packages/renderer/src/geom/textwarps.gen.ts';
    expect(warpcoreMapPath(rel, '/r/apps/operator/assets/warpcore-!~{002}~.js.map')).toBe(`../${rel}`);
    expect(warpcoreMapPath(rel, 'C:\\r\\assets\\warpcore-Ab_c-12.js.map')).toBe(`../${rel}`);
    expect(warpcoreMapPath(rel, '/r/apps/operator/assets/bake.worker-!~{001}~.js.map')).toBe(rel);
    expect(warpcoreMapPath(rel, '/r/apps/operator/assets/notwarpcore-!~{003}~.js.map')).toBe(rel);
  });
});

/*
 * Track K: the chart drawer is loaded per kind in the page build and in each worker build that draws (bake, thumbs),
 * so Rollup built its code once per build (four copies of 13.7 kB in the regular total). Its pure part (number formats
 * and layout, `chart/format.ts`, `chart/layout.ts`: no runtime import outside the pair) goes in one named chunk
 * `chartcore` that has the same bytes in every build, so Vite writes it once; the drawing glue stays per build.
 */
describe('the chart core chunk', () => {
  const pageOutput = config.build?.rollupOptions?.output;
  const page = Array.isArray(pageOutput) ? undefined : pageOutput?.manualChunks;
  const drawer = '/home/u/ordo/packages/renderer/src/chart/index.ts';
  const call = (id: string, graph: string[] = [drawer]) =>
    typeof page === 'function'
      ? page(id, { getModuleInfo: () => null, getModuleIds: () => graph[Symbol.iterator]() })
      : 'not a function';
  const root = '/home/u/ordo/packages/renderer/src';

  it('holds the chart core modules and nothing else', () => {
    expect(call(`${root}/chart/format.ts`)).toBe('chartcore');
    expect(call(`${root}/chart/layout.ts`)).toBe('chartcore');
    expect(call('C:\\ordo\\packages\\renderer\\src\\chart\\layout.ts')).toBe('chartcore');
    for (const other of [
      `${root}/chart/draw.ts`,
      `${root}/chart/index.ts`,
      `${root}/chart/loader.ts`,
      `${root}/shape.ts`,
    ])
      expect(call(other)).toBeUndefined();
  });

  it('names no chunk in a build whose graph has no chart drawer', () => {
    expect(call(`${root}/chart/layout.ts`, [`${root}/index.ts`])).toBeUndefined();
  });

  it('gives a worker build’s chart core map the page build’s paths', () => {
    const rel = '../../../packages/renderer/src/chart/layout.ts';
    expect(warpcoreMapPath(rel, '/r/apps/operator/assets/chartcore-!~{004}~.js.map')).toBe(`../${rel}`);
  });
});
