import { describe, expect, it } from 'vitest';
import { chartChunks } from '../../../tools/vite-chunks.ts';
import config from '../vite.config.ts';

/*
 * Track K, deepen 2 (BND): the output app's asset, link and prepare workers each built the whole chart drawer (three
 * ~14 kB copies, 42 kB). The page build and every worker build name the chart core `chartcore` with the operator's
 * rule (tools/vite-chunks.ts), so Vite writes it once (tools/bundle-report.mjs --check: "the chart core is built once");
 * the core holds the drawer (chart/draw.ts) too, and only the glue (chart/index.ts, ~0.6 kB) is built per worker.
 */
describe('the output build', () => {
  const page = config.build?.rollupOptions?.output;
  const worker = config.worker?.rollupOptions?.output;

  it('names chunks with the shared chart rule in the page build and in the worker builds', () => {
    expect(Array.isArray(page) ? undefined : page?.manualChunks).toBe(chartChunks);
    expect(Array.isArray(worker) ? undefined : worker?.manualChunks).toBe(chartChunks);
  });

  it('puts the chart core in `chartcore` where the drawer is, and names nothing else', () => {
    const graph = (...ids: string[]) => ({ getModuleIds: () => ids.values() });
    const drawer = graph('/r/packages/renderer/src/chart/index.ts');
    expect(chartChunks('/r/packages/renderer/src/chart/format.ts', drawer)).toBe('chartcore');
    expect(chartChunks('C:\\r\\packages\\renderer\\src\\chart\\layout.ts', drawer)).toBe('chartcore');
    expect(chartChunks('/r/packages/renderer/src/chart/draw.ts', drawer)).toBe('chartcore');
    expect(chartChunks('/r/packages/renderer/src/chart/index.ts', drawer)).toBeUndefined();
    expect(chartChunks('/r/packages/renderer/src/text/warp-core.ts', drawer)).toBeUndefined();
    expect(chartChunks('/r/packages/renderer/src/chart/layout.ts', graph('/r/x.ts'))).toBeUndefined();
  });
});
