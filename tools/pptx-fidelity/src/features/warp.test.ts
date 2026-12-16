import { TEXT_WARPS } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { WARP_EXCEPTIONS } from '../../../geom-gen/src/golden/warp-exceptions.ts';
import { FEATURE_FAMILIES, featureSource, partFeatures } from './index.ts';
import { WARP_FEATURES, WARP_LO_DIFFERS, warpFeatures } from './warp.ts';

/*
 * The WordArt family (B3, spec-b3-wordart §11 "the textWarp:<mode> feature family"): a slide's warps by how the painter
 * maps them (`textWarp:affine`, `textWarp:envelope`, `textWarp:path`), whether one is a warp LibreOffice draws with its
 * own geometry (`textWarp:loDiffers`, the five of geom-gen's warp-exceptions.ts) or as ECMA-376 does
 * (`textWarp:loMatches`), and an unknown preset. Read from
 * `<a:prstTxWarp prst>` of the slide's own XML; textNoShape is no warp.
 */

const warp = (prst: string, extra = '') =>
  `<p:sp><p:txBody><a:bodyPr><a:prstTxWarp prst="${prst}"${extra}><a:avLst/></a:prstTxWarp></a:bodyPr></p:txBody></p:sp>`;

describe('the warp feature family', () => {
  it('is registered after the text family and lists its features', () => {
    expect(FEATURE_FAMILIES.map((f) => f.key)).toEqual(['text', 'warp', 'pictureFx']);
    expect(WARP_FEATURES).toEqual([
      'textWarp:affine',
      'textWarp:envelope',
      'textWarp:path',
      'textWarp:loDiffers',
      'textWarp:loMatches',
      'textWarp:unknown',
    ]);
  });

  it('names the mode of each preset, as the painter maps it at its default adjust values', () => {
    const m = (p: string) => warpFeatures(warp(p)).sort();
    expect(m('textPlain')).toEqual(['textWarp:affine', 'textWarp:loMatches']);
    expect(m('textSlantUp')).toEqual(['textWarp:affine', 'textWarp:loMatches']);
    expect(m('textWave1')).toEqual(['textWarp:envelope', 'textWarp:loMatches']);
    expect(m('textArchUpPour')).toEqual(['textWarp:envelope', 'textWarp:loMatches']);
    expect(m('textArchUp')).toEqual(['textWarp:loDiffers', 'textWarp:path']);
    expect(m('textInflateTop')).toEqual(['textWarp:envelope', 'textWarp:loDiffers']);
    expect(warpFeatures(warp('textCircle') + warp('textPlain')).sort()).toEqual([
      'textWarp:affine',
      'textWarp:loDiffers',
      'textWarp:loMatches',
      'textWarp:path',
    ]);
    for (const p of TEXT_WARPS) expect(warpFeatures(warp(p)).length, p).toBeGreaterThan(0);
  });

  it('gives no feature for textNoShape or no warp, and textWarp:unknown for a name not among the 40', () => {
    expect(warpFeatures(warp('textNoShape'))).toEqual([]);
    expect(warpFeatures('<p:sp><a:bodyPr/></p:sp>')).toEqual([]);
    expect(warpFeatures(warp('textFoo'))).toEqual(['textWarp:unknown']);
    expect(warpFeatures(warp('__proto__'))).toEqual(['textWarp:unknown']);
    expect(warpFeatures('<a:prstTxWarp>')).toEqual(['textWarp:unknown']);
  });

  it('lists exactly the warps geom-gen names as LibreOffice exceptions', () => {
    expect([...WARP_LO_DIFFERS].sort()).toEqual(Object.keys(WARP_EXCEPTIONS).sort());
  });

  it('reaches the report through the registry as xmlFeatures', () => {
    const xml = warp('textWave2');
    const got = partFeatures(
      featureSource('ppt/slides/slide1.xml', (n) => (n === 'ppt/slides/slide1.xml' ? xml : '')),
    );
    expect(got.xmlFeatures).toEqual(['textWarp:envelope', 'textWarp:loMatches']);
  });

  it('is linear on a hostile part', () => {
    const t0 = performance.now();
    expect(warpFeatures('<a:prstTxWarp prst="'.repeat(100_000)).length).toBeLessThanOrEqual(1);
    expect(warpFeatures(warp('textWave1').repeat(20_000)).sort()).toEqual([
      'textWarp:envelope',
      'textWarp:loMatches',
    ]);
    expect(performance.now() - t0).toBeLessThan(5_000);
  });
});
