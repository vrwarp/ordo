import { describe, expect, it } from 'vitest';
import config, { strictLogger, workerMapPath } from '../vite.config.ts';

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

  it('puts the glyph outline reader in its own `glyf` chunk where the painter is, and nowhere else (deepen 1, H)', () => {
    const glyf = '/home/u/ordo/packages/renderer/src/text/sfnt/glyf.ts';
    // The page build inlined it into its warp glue (both page and workers then held it: 5.6 kB twice).
    expect(call(glyf)).toBe('glyf');
    expect(call('C:\\ordo\\packages\\renderer\\src\\text\\sfnt\\glyf.ts')).toBe('glyf');
    // The sfnt reader is the importer's metrics code too (pptx-scene): it follows glyf only as its dependency.
    expect(call('/home/u/ordo/packages/renderer/src/text/sfnt/reader.ts')).toBeUndefined();
    expect(call(glyf, [glyf, '/home/u/ordo/packages/renderer/src/text/fonts.ts'])).toBeUndefined();
  });

  it('gives every worker build’s maps the page build’s paths (else a chunk built in both has two different maps)', () => {
    const rel = '../../../packages/renderer/src/geom/textwarps.gen.ts';
    expect(workerMapPath(rel, '/r/apps/operator/assets/warpcore-!~{002}~.js.map')).toBe(`../${rel}`);
    expect(workerMapPath(rel, 'C:\\r\\assets\\warpcore-Ab_c-12.js.map')).toBe(`../${rel}`);
    // Deepen 1 (H): X's glyf reader is a chunk of the page build and of three worker builds; its worker maps were
    // one `../` short of the page's, and Vite warned "assets/glyf-*.js.map overwrites a previously emitted file".
    // Every worker map lies in dist/assets, as the page's do: all get the page's paths.
    const glyf = '../../../packages/renderer/src/text/sfnt/glyf.ts';
    expect(workerMapPath(glyf, '/r/apps/operator/assets/glyf-!~{004}~.js.map')).toBe(`../${glyf}`);
    expect(workerMapPath(rel, '/r/apps/operator/assets/bake.worker-!~{001}~.js.map')).toBe(`../${rel}`);
  });

  /*
   * Close fix round 1 (F1: `pnpm build:pages` failed at 0afd547): a worker build places its maps under the app's root
   * (`apps/operator/assets`) whatever `--outDir` says, and `../` was right only for the default `dist`. The demo build
   * (`--outDir <repo>/site`) put the page's warp core map two levels under the repo and the worker's four, and the
   * strict logger failed the build. A worker map's paths are now made relative to the page build's own maps folder.
   */
  const transformOf = (outDir: string) => {
    const plugin = (config.plugins ?? [])
      .flat()
      .find((p) => !!p && (p as { name?: string }).name === 'ordo-page-maps') as
      | { configResolved?: (c: unknown) => void }
      | undefined;
    expect(plugin?.configResolved).toBeTypeOf('function');
    plugin!.configResolved!({ root: '/r/apps/operator', build: { outDir, assetsDir: 'assets' } });
    const worker = config.worker?.rollupOptions?.output;
    const t = Array.isArray(worker) ? undefined : worker?.sourcemapPathTransform;
    expect(t).toBeTypeOf('function');
    return (rel: string, map: string) => (t as (a: string, b: string) => string)(rel, map);
  };

  it('a worker map gets the page’s paths whatever the out dir (the Pages demo builds into <repo>/site)', () => {
    const rel = '../../../packages/renderer/src/geom/textwarps.gen.ts';
    const map = '/r/apps/operator/assets/warpcore-!~{002}~.js.map';
    // The page build's map of the same chunk lies in <outDir>/assets: its paths are relative to that folder.
    expect(transformOf('dist')(rel, map)).toBe(`../${rel}`);
    expect(transformOf('/r/site')(rel, map)).toBe('../../packages/renderer/src/geom/textwarps.gen.ts');
    expect(transformOf('/r/out/deep/site')(rel, map)).toBe(
      '../../../../packages/renderer/src/geom/textwarps.gen.ts',
    );
    expect(workerMapPath(rel, map, '/r/site/assets')).toBe(
      '../../packages/renderer/src/geom/textwarps.gen.ts',
    );
  });
});

/*
 * Deepen 1 (H, D5): a chunk two Rollup builds write under one name with different bytes (a map whose paths differ, a
 * core that imports its host) is no longer a warning lost in the log: the build fails on it.
 */
describe('the build log', () => {
  const sink = () => {
    const seen: string[] = [];
    const base = {
      hasWarned: false,
      info: (m: string) => void seen.push(`info ${m}`),
      warn: (m: string) => void seen.push(`warn ${m}`),
      warnOnce: (m: string) => void seen.push(`warnOnce ${m}`),
      error: (m: string) => void seen.push(`error ${m}`),
      clearScreen: () => undefined,
      hasErrorLogged: () => false,
    };
    return { seen, base };
  };

  it('is the operator build’s logger', () => {
    expect(config.customLogger?.warn.name).toBe('strictWarn');
  });

  it('fails the build when Vite says an emitted file overwrites another', () => {
    const { seen, base } = sink();
    const l = strictLogger(base);
    expect(() =>
      l.warn(
        '\nThe emitted file "assets/glyf-CCmsxXOf.js.map" overwrites a previously emitted file of the same name.',
      ),
    ).toThrow(/glyf-CCmsxXOf\.js\.map/);
    expect(seen).toEqual([]);
  });

  it('passes every other warning and message through', () => {
    const { seen, base } = sink();
    const l = strictLogger(base);
    l.warn('chunk larger than 500 kB');
    l.info('built in 20 s');
    l.warnOnce('once');
    expect(seen).toEqual(['warn chunk larger than 500 kB', 'info built in 20 s', 'warnOnce once']);
  });
});

/*
 * Track K: the chart drawer is loaded per kind in the page build and in each worker build that draws (bake, thumbs),
 * so Rollup built its code once per build (four copies of 13.7 kB in the regular total). Its pure part (number formats
 * and layout, `chart/format.ts`, `chart/layout.ts`, and since deepen 2 (BND) the drawer `chart/draw.ts`, whose host
 * readers come from the glue: no runtime import outside the set) goes in one named chunk `chartcore` that has the same
 * bytes in every build, so Vite writes it once; only the glue (`chart/index.ts`, live and reach) stays per build.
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
    // The drawer too since deepen 2 (BND): its host's readers come from the glue (chart/index.ts).
    expect(call(`${root}/chart/draw.ts`)).toBe('chartcore');
    for (const other of [`${root}/chart/index.ts`, `${root}/chart/loader.ts`, `${root}/shape.ts`])
      expect(call(other)).toBeUndefined();
  });

  it('names no chunk in a build whose graph has no chart drawer', () => {
    expect(call(`${root}/chart/layout.ts`, [`${root}/index.ts`])).toBeUndefined();
  });

  it('gives a worker build’s chart core map the page build’s paths', () => {
    const rel = '../../../packages/renderer/src/chart/layout.ts';
    expect(workerMapPath(rel, '/r/apps/operator/assets/chartcore-!~{004}~.js.map')).toBe(`../${rel}`);
  });
});
