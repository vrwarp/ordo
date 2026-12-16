/**
 * The converter's version and held-back fields (version.ts; the B2-B5 plan §2.4): every combination of the three
 * converter switches has its own version, so Re-import's version compare rebuilds a slide stored under any other
 * combination; all off is 3, the version 0.13.0 stores; B5's picture effects are held back while their switch is
 * off. The switches are injected, never edited.
 */
import { PICTURE_FX_ON } from '@ordo/domain/pictureFx.ts';
import { SONG_TOOLS_ON } from '@ordo/domain/songtools.ts';
import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { describe, expect, it } from 'vitest';
import { ALL_M9_FIELDS } from './emit-ctx.ts';
import { CONVERTER_VERSION, converterVersion, heldBack, M9_HELD_BACK, M9_WRITES } from './version.ts';

const BOOLS = [false, true] as const;

describe('converterVersion', () => {
  it('gives each of the eight switch combinations its own version; all off is 3', () => {
    const seen = new Map<number, string>();
    for (const wordart of BOOLS)
      for (const songTools of BOOLS)
        for (const pictureFx of BOOLS) {
          const v = converterVersion({ wordart, songTools, pictureFx });
          const name = JSON.stringify({ wordart, songTools, pictureFx });
          expect(seen.get(v), `${name} has the version of ${seen.get(v)}`).toBeUndefined();
          seen.set(v, name);
          expect(v).toBeGreaterThanOrEqual(3);
        }
    expect(seen.size).toBe(8);
    expect(converterVersion({ wordart: false, songTools: false, pictureFx: false })).toBe(3);
  });

  it('CONVERTER_VERSION is the version of the switches as they are', () => {
    expect(CONVERTER_VERSION).toBe(
      converterVersion({ wordart: WORDART_ON, songTools: SONG_TOOLS_ON, pictureFx: PICTURE_FX_ON }),
    );
  });
});

describe('held-back M9 fields', () => {
  it("holds back a picture's reflection and inner shadow while picture effects are off, nothing when on", () => {
    for (const wordart of BOOLS) {
      const fx = (f: string) => f === 'picInnerShadow' || f === 'picReflection';
      expect([...heldBack({ wordart, pictureFx: false })].filter(fx).sort()).toEqual([
        'picInnerShadow',
        'picReflection',
      ]);
      expect([...heldBack({ wordart, pictureFx: true })].filter(fx)).toEqual([]);
    }
  });

  it("holds back a text's warp while WordArt is off, nothing when on", () => {
    for (const pictureFx of BOOLS) {
      expect(heldBack({ wordart: false, pictureFx }).has('warp')).toBe(true);
      expect(heldBack({ wordart: true, pictureFx }).has('warp')).toBe(false);
    }
    expect([...heldBack({ wordart: true, pictureFx: true })]).toEqual([]);
  });

  it('M9_WRITES is every field but the held-back ones, as the switch is', () => {
    expect([...M9_HELD_BACK].sort()).toEqual(
      [...heldBack({ wordart: WORDART_ON, pictureFx: PICTURE_FX_ON })].sort(),
    );
    for (const f of ALL_M9_FIELDS) expect(M9_WRITES.has(f), f).toBe(!M9_HELD_BACK.has(f));
  });
});
