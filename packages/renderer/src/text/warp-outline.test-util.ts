import type { FontEnv } from './types.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import type { GlyphOutline, OutlineFace } from './sfnt/glyf.ts';

/*
 * A font environment with glyph outlines for the warp painter's node tests (C3 X2b): every code point but the ones
 * listed in `missing` has a glyph in a fake face of 1,000 units an em whose advance is half an em (what `traceCtx` and
 * `testMeasurer` measure, so the painter's ligature check holds), drawn as a box with one curved side. Not shipped.
 */
export function fakeOutlineFace(opts: { missing?: string; advance?: number } = {}): OutlineFace {
  const missing = new Set([...(opts.missing ?? '')].map((c) => c.codePointAt(0)!));
  const box: GlyphOutline = {
    contours: [
      {
        x: [50, 450, 450, 250, 50],
        y: [0, 0, 700, 800, 700],
        on: [true, true, true, false, true],
      },
    ],
    bbox: [50, 0, 450, 800],
  };
  return {
    upm: 1000,
    numGlyphs: 0x110000,
    glyphId: (cp) => (missing.has(cp) || cp === 32 ? 0 : cp),
    advance: () => opts.advance ?? 500,
    outline: (gid) => (gid > 0 ? box : undefined),
  };
}

/** `LEGACY_FONT_ENV` with outlines of `face` for every font string, settled at once. */
export function outlineEnv(face: OutlineFace = fakeOutlineFace()): FontEnv {
  return {
    ...LEGACY_FONT_ENV,
    outlines: () => Promise.resolve(),
    outlinesSettled: () => true,
    outlineFor: (_font: string, cp: number) => {
      const gid = face.glyphId(cp);
      return gid ? { face, gid } : undefined;
    },
  } as FontEnv;
}
