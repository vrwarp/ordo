import { DEFAULT_LYRIC_STYLE, type TextObject } from '@ordo/domain';
import { PLAIN_PAINTER, registerGlyphPainter } from '@ordo/renderer/text/paint.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { flatWhileEditing, textRasterKey } from '../src/views/editor/textRaster.ts';

/*
 * B3 WordArt in the editor (spec-b3-wordart §3, owner default: imported WordArt is editable): while its words are
 * edited a warped text is drawn flat, so the caret and the selection match the glyphs; it is bent again on leaving
 * edit mode. The cached text raster is redrawn once the warp painter loads (its generation is in the key).
 */

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
});

const text = (extra: Partial<TextObject> = {}): TextObject => ({
  id: 't',
  type: 'text',
  box: { x: 0, y: 0, w: 800, h: 300, rotation: 0 },
  text: 'Rejoice',
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...extra,
});

describe('a warped text while edited', () => {
  it('is drawn flat while edited, bent otherwise; the flat copy is the same object each draw', () => {
    const o = text({ warp: { preset: 'textArchUp' } });
    expect(flatWhileEditing(o, false)).toBe(o);
    const flat = flatWhileEditing(o, true);
    expect(flat).not.toBe(o);
    expect(flat).toEqual({ ...o, warp: undefined });
    expect('warp' in flat).toBe(false);
    expect(flatWhileEditing(o, true)).toBe(flat);
    expect(o.warp).toEqual({ preset: 'textArchUp' });
  });

  it('leaves a text without a warp as it is', () => {
    const o = text();
    expect(flatWhileEditing(o, true)).toBe(o);
  });

  it("the raster's key changes when a glyph painter registers (the warp painter loading late)", () => {
    const o = text({ warp: { preset: 'textArchUp' } });
    const before = textRasterKey(o, 0, 1);
    offs.push(registerGlyphPainter('warp', () => true, { ...PLAIN_PAINTER, kind: 'warp' }));
    expect(textRasterKey(o, 0, 1)).not.toBe(before);
  });
});
