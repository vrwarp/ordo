import { describe, expect, it } from 'vitest';
import { COMPACT_FORBIDDEN, forbiddenEntry, WARP_CODE } from '../src/pageSets.ts';

/*
 * What a phone must never download (apps/operator/src/pageSets.ts, design/28 §3.1): the compact list names the
 * renderer's geometry tables, so a later import of one by a phone-reachable module fails the bundle check
 * (tools/bundle-report.mjs, run by CI) instead of growing the compact first load.
 */

const PRESETS = 'packages/renderer/src/geom/presets.gen.ts';
const WARPS = 'packages/renderer/src/geom/textwarps.gen.ts';

describe('the compact path’s forbidden list', () => {
  it('names the 187-preset table, as a path and as a source map lists it', () => {
    expect(forbiddenEntry(PRESETS)).toBe(PRESETS);
    expect(forbiddenEntry(`../../${PRESETS}`)).toBe(PRESETS);
  });

  it('names the 40-warp table, as a path and as a source map lists it (a leading ../ is dropped)', () => {
    expect(COMPACT_FORBIDDEN).toContain(WARPS);
    expect(forbiddenEntry(WARPS)).toBe(WARPS);
    expect(forbiddenEntry(`../../${WARPS}`)).toBe(WARPS);
    expect(forbiddenEntry(`./${WARPS}`)).toBe(WARPS);
  });

  it('forbids whole paths only: a path that merely contains the name is not forbidden', () => {
    expect(forbiddenEntry(`${WARPS}x.map`)).toBeUndefined();
    expect(forbiddenEntry('packages/renderer/src/geom/textwarps.gen.tsx.map')).toBeUndefined();
    expect(forbiddenEntry('other/textwarps.gen.ts')).toBeUndefined();
    expect(forbiddenEntry('packages/renderer/src/geom/textwarp.ts')).toBeUndefined();
  });
});

/*
 * Deepen 1 (H): a phone never draws WordArt bent (its thumbnail worker never registers the warp painter), so none of
 * the warp code may reach it: not only the preset table but the painter's glue and core (the `warpcore` chunk) and
 * X's TrueType outline reader, which the font resolver loaded lazily from every build that had a resolver, the
 * phone's thumbnail worker included (the compact precache listed assets/glyf-*.js).
 */
describe('the warp code on the compact path', () => {
  const CODE = [
    'packages/renderer/src/geom/textwarps.gen.ts',
    'packages/renderer/src/geom/textwarp-core.ts',
    'packages/renderer/src/text/warp-core.ts',
    'packages/renderer/src/text/warp-outline.ts',
    'packages/renderer/src/text/warp.ts',
    'packages/renderer/src/text/sfnt/glyf.ts',
  ];

  it('names the painter, its core, the preset table and the glyph outline reader', () => {
    expect([...WARP_CODE].sort()).toEqual([...CODE].sort());
    for (const m of CODE) {
      expect(COMPACT_FORBIDDEN).toContain(m);
      expect(forbiddenEntry(`../../../../${m}`)).toBe(m);
    }
  });

  it('leaves the geometry facade, the loader and the sfnt reader the resolver uses for metrics', () => {
    for (const m of ['geom/textwarp.ts', 'text/warpLoader.ts', 'text/sfnt/reader.ts', 'text/sfnt/cmap.ts'])
      expect(forbiddenEntry(`packages/renderer/src/${m}`)).toBeUndefined();
  });
});
