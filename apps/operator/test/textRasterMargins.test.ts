import { DEFAULT_LYRIC_STYLE, type TextObject } from '@ordo/domain';
import { currentFontEnv, installFontEnv, LEGACY_FONT_ENV } from '@ordo/renderer';
import { describe, expect, it } from 'vitest';
import {
  MAX_TEXT_CANVAS,
  MAX_TEXT_MARGIN,
  TEXT_MARGIN,
  TEXT_MARGINS,
  textDensity,
  textMargins,
  textRasterFrame,
  textRasterKey,
} from '../src/views/editor/textRaster.ts';

/*
 * 0.16.0 BT2 in the editor (deepen round 1): a bent text's raster reaches as far past its box as its painter draws
 * (`textMargins` of the renderer's reach), never less than `TEXT_MARGIN`, at most `MAX_TEXT_MARGIN`; its density stays
 * within `MAX_TEXT_CANVAS`; flat text keeps the 80 px margins. The pixels are checked in Chromium
 * (textRasterWarp.browser.test.ts).
 */

const text = (extra: Partial<TextObject> = {}): TextObject => ({
  id: 't',
  type: 'text',
  box: { x: 160, y: 400, w: 1600, h: 200, rotation: 0 },
  text: 'Rejoice',
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  runs: [],
  ...extra,
});

describe('text raster margins', () => {
  it('keeps TEXT_MARGIN where the reach is inside it, or unknown', () => {
    const o = text();
    expect(textMargins(o, { x: 100, y: 350, w: 1720, h: 300 })).toEqual(TEXT_MARGINS);
    expect(textMargins(o, null)).toEqual(TEXT_MARGINS);
    expect(textMargins(o, undefined)).toEqual(TEXT_MARGINS);
    expect(textMargins(o, { x: Number.NaN, y: 0, w: 10, h: 10 })).toEqual(TEXT_MARGINS);
    expect(textMargins(o, { x: 0, y: 0, w: 0, h: 0 })).toEqual(TEXT_MARGINS);
  });

  it('grows each side to the reach past the box plus 2 px, at most MAX_TEXT_MARGIN', () => {
    const o = text();
    // Left 9.5 px past the margin, top 12, right none, bottom far.
    const m = textMargins(o, { x: 160 - 89.5, y: 400 - 92, w: 89.5 + 1600, h: 92 + 200 + 5000 });
    expect(m).toEqual({ l: 92, t: 94, r: TEXT_MARGIN, b: MAX_TEXT_MARGIN });
  });

  it('bounds the density by the grown margins', () => {
    const o = text({ box: { x: 0, y: 0, w: 3840, h: 200, rotation: 0 } });
    const m = { l: MAX_TEXT_MARGIN, t: 80, r: MAX_TEXT_MARGIN, b: 80 };
    expect((3840 + 2 * MAX_TEXT_MARGIN) * textDensity(o, 4, m)).toBeLessThanOrEqual(MAX_TEXT_CANVAS);
    expect(textDensity(o, 4, m)).toBeLessThan(textDensity(o, 4));
  });

  // Judge-40 check gochk-1: a slant text's outline is stroked as 0.16.0 did until its font's glyph outlines are read
  // (affine text is not pictured); the raster made meanwhile is made again once they are.
  it('keys the raster by the font environment’s settled outline reads', () => {
    const o = text();
    let reads = 3;
    const env = {
      ...LEGACY_FONT_ENV,
      get outlineReads() {
        return reads;
      },
    };
    const was = currentFontEnv();
    installFontEnv(env);
    try {
      const k = textRasterKey(o, 0, 1);
      reads++;
      expect(textRasterKey(o, 0, 1)).not.toBe(k);
    } finally {
      installFontEnv(was);
    }
  });

  it('keys the raster by its margins', () => {
    const o = text();
    expect(textRasterKey(o, 0, 1, { ...TEXT_MARGINS, t: 94 })).not.toBe(textRasterKey(o, 0, 1));
    expect(textRasterKey(o, 0, 1, TEXT_MARGINS)).toBe(textRasterKey(o, 0, 1));
  });

  it('frames flat text with TEXT_MARGIN on every side', () => {
    const f = textRasterFrame(text(), 2);
    expect(f.margins).toEqual(TEXT_MARGINS);
    expect(f.density).toBe(2);
    expect([f.width, f.height]).toEqual([(1600 + 160) * 2, (200 + 160) * 2]);
  });
});
