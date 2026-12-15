/**
 * B2-B5 plan §4.2 fix 6 (B5 Part B): the picture key follows the picture-effects switch. With the switch off a
 * picture's reflection and inner shadow are drawn on no path (`@ordo/renderer` `pictureShape` ignores them), so the
 * key is computed from the drawn part without them: a picture baked with them while the switch was on never matches,
 * and never stands in, once it is off. A slide without them keeps its key, byte for byte, either way. The switch is
 * injected (`PictureInputs.pictureFx`), never edited.
 */
import { describe, expect, it } from 'vitest';
import { drawnPart, type PictureInputs, pictureSource, prerenderKey, standbyId } from './prerender.ts';
import type { ImageObject, Slide } from './schemas.ts';

const photo = (extra: Partial<ImageObject> = {}): ImageObject => ({
  id: 'photo',
  type: 'image',
  box: { x: 100, y: 100, w: 1200, h: 400, rotation: 0 },
  mediaId: 'm1',
  fit: 'stretch',
  opacity: 1,
  radius: 0,
  ...extra,
});
const slide = (o: ImageObject): Slide => ({ id: 's', objects: [o] });
const inputs = (pictureFx?: boolean): PictureInputs => ({
  mediaFile: () => 'files/m1.png',
  fonts: [],
  ...(pictureFx === undefined ? {} : { pictureFx }),
});
const src = (s: Slide, fx?: boolean) => pictureSource(s, [], inputs(fx));
const key = (s: Slide, fx?: boolean) => prerenderKey(src(s, fx));

describe('the picture key and the picture-effects switch (plan §4.2 fix 6)', () => {
  const fx = slide(
    photo({
      reflection: { dist: 0, blur: 2, stA: 0.5, stPos: 0, endA: 0, endPos: 0.35 },
      innerShadow: { dx: 0, dy: 8, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.6 } },
    }),
  );
  const plain = slide(photo());

  it('keys a picture by its reflection and inner shadow with the switch on', () => {
    expect(key(fx, true)).not.toBe(key(plain, true));
    expect(drawnPart(fx, [], { pictureFx: true }).objects[0]).toHaveProperty('reflection');
    expect(drawnPart(fx, [], { pictureFx: true }).objects[0]).toHaveProperty('innerShadow');
  });

  it('keys it as drawn plain with the switch off: a picture with effects never matches nor stands in', () => {
    expect(key(fx, false)).toBe(key(plain, false));
    expect(key(fx, false)).not.toBe(key(fx, true));
    expect(standbyId(src(fx, false))).not.toBe(standbyId(src(fx, true)));
    expect(drawnPart(fx, [], { pictureFx: false }).objects[0]).not.toHaveProperty('reflection');
    expect(drawnPart(fx, [], { pictureFx: false }).objects[0]).not.toHaveProperty('innerShadow');
  });

  it('leaves a slide without them keyed as before, either way', () => {
    expect(key(plain, false)).toBe(key(plain, true));
    expect(src(plain, false)).toEqual(src(plain, true));
  });

  it('never changes the slide it reads', () => {
    key(fx, false);
    expect((fx.objects[0] as ImageObject).reflection).toBeDefined();
  });
});
