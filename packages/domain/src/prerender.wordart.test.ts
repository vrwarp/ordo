/**
 * B2-B5 plan §4.2 fix 6 (B3 WordArt): the picture key follows the WordArt switch. With the switch off a text's
 * warp is drawn flat on every path (the warp painter applies only when on, `@ordo/renderer` `text/warp.ts`), so the
 * key is computed from the drawn part without the warp: a picture baked bent while the switch was on never matches,
 * and never stands in, once it is off. A slide without a warp keeps its key, byte for byte, either way. The switch
 * is injected (`PictureInputs.wordart`), never edited.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { drawnPart, type PictureInputs, pictureSource, prerenderKey, standbyId } from './prerender.ts';
import type { Slide, TextObject } from './schemas.ts';

const box = { x: 100, y: 100, w: 1200, h: 400, rotation: 0 };
const title = (extra: Partial<TextObject> = {}): TextObject => ({
  id: 'title',
  type: 'text',
  box,
  text: 'Rejoice',
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...extra,
});
const slide = (o: TextObject): Slide => ({ id: 's', objects: [o] });
const inputs = (wordart?: boolean): PictureInputs => ({
  mediaFile: () => undefined,
  fonts: [],
  ...(wordart === undefined ? {} : { wordart }),
});
const src = (s: Slide, wordart?: boolean) => pictureSource(s, [], inputs(wordart));
const key = (s: Slide, wordart?: boolean) => prerenderKey(src(s, wordart));

describe('the picture key and the WordArt switch (plan §4.2 fix 6)', () => {
  const bent = slide(title({ warp: { preset: 'textArchUp', adj: [['adj', 10_800_000]] } }));
  const flat = slide(title());

  it('keys a warped text by its warp with the switch on', () => {
    expect(key(bent, true)).not.toBe(key(flat, true));
    expect(drawnPart(bent, [], { wordart: true }).objects[0]).toHaveProperty('warp');
  });

  it('keys a warped text as drawn flat with the switch off: a bent picture never matches nor stands in', () => {
    expect(key(bent, false)).toBe(key(flat, false));
    expect(key(bent, false)).not.toBe(key(bent, true));
    expect(standbyId(src(bent, false))).not.toBe(standbyId(src(bent, true)));
    expect(drawnPart(bent, [], { wordart: false }).objects[0]).not.toHaveProperty('warp');
  });

  it('leaves a slide without a warp keyed as before, either way', () => {
    expect(key(flat, false)).toBe(key(flat, true));
    expect(src(flat, false)).toEqual(src(flat, true));
  });

  it('never changes the slide it reads', () => {
    const s = slide(title({ warp: { preset: 'textWave1' } }));
    key(s, false);
    expect((s.objects[0] as TextObject).warp).toEqual({ preset: 'textWave1' });
  });
});

describe('the picture key and the warp outline switch (C3 X2, owner question 2: key, not version)', () => {
  const bent = slide(title({ warp: { preset: 'textWave1' } }));
  const flat = slide(title());
  const part = (s: Slide, wordart: boolean, warpOutline: boolean) =>
    drawnPart(s, [], { wordart, warpOutline });

  it('adds warpDraw 2 to a warped text only while both WordArt and the outline switch are on', () => {
    expect(part(bent, true, true).objects[0]).toMatchObject({ warpDraw: 2 });
    expect(part(bent, true, false).objects[0]).not.toHaveProperty('warpDraw');
    expect(part(bent, false, true).objects[0]).not.toHaveProperty('warpDraw');
    expect(part(bent, false, true).objects[0]).not.toHaveProperty('warp');
  });

  it('a slide without a warp has the same drawn part and key either way', () => {
    expect(part(flat, true, true)).toEqual(part(flat, true, false));
    const k = (warpOutline: boolean) =>
      prerenderKey(pictureSource(flat, [], { ...inputs(true), warpOutline }));
    expect(k(true)).toBe(k(false));
    const kb = (warpOutline: boolean) =>
      prerenderKey(pictureSource(bent, [], { ...inputs(true), warpOutline }));
    expect(kb(true)).not.toBe(kb(false));
  });
});
