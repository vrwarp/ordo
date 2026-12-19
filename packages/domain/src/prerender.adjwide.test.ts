/**
 * Track S (deepen round 1 review, S-adjWide-same-key-stale-picture): M9's `adjWide` (a preset's angle past ±1e7, the
 * clamped value beside it in `adj`) is drawn by name only while `ADJ_WIDE_ON`; 0.14.0 drew such a shape at the clamped
 * angle. So with the switch on a shape (or a picture's mask) holding `adjWide` carries `adjDraw: 1` in its drawn part:
 * a picture baked by 0.14.0 (or this build with the switch off) at the clamped angle never matches the on key, nor
 * stands in, and a picture baked on never serves an off build. Off, the drawn part is 0.14.0's byte for byte; a slide
 * without `adjWide` keeps its key either way. Injected, never edited.
 */
import { describe, expect, it } from 'vitest';
import { ADJ_WIDE_ON } from './adjWide.ts';
import { drawnPart, type PictureInputs, pictureSource, prerenderKey, standbyId } from './prerender.ts';
import type { ImageObject, ShapeObject, Slide } from './schemas.ts';

const box = { x: 100, y: 100, w: 600, h: 600, rotation: 0 };
const pie = (adjWide?: [string, number][]): ShapeObject => ({
  id: 'p',
  type: 'shape',
  box,
  shape: 'ellipse',
  opacity: 1,
  radius: 0,
  geom: {
    preset: 'pie',
    adj: [
      ['adj1', 0],
      ['adj2', 10_000_000],
    ],
    ...(adjWide ? { adjWide } : {}),
  },
});
const slide = (...objects: Slide['objects']): Slide => ({ id: 's', objects });
const inputs = (adjWide?: boolean): PictureInputs => ({
  mediaFile: () => undefined,
  fonts: [],
  ...(adjWide === undefined ? {} : { adjWide }),
});
const src = (s: Slide, on?: boolean) => pictureSource(s, [], inputs(on));
const key = (s: Slide, on?: boolean) => prerenderKey(src(s, on));

describe('the picture key and adjWide (track S)', () => {
  const wide = slide(pie([['adj2', 18_000_000]]));
  const plain = slide(pie());

  it('is on in this build', () => {
    expect(ADJ_WIDE_ON).toBe(true);
  });

  it('off: the drawn part is the object as 0.14.0 keys it (no marker)', () => {
    const part = drawnPart(wide, [], { adjWide: false }).objects[0]!;
    expect(part).not.toHaveProperty('adjDraw');
    const { id: _id, ...rest } = wide.objects[0]!;
    expect(part).toEqual(rest);
  });

  it('on: a shape with adjWide carries adjDraw 1, so a clamped (0.14.0) picture never matches nor stands in', () => {
    expect(drawnPart(wide, [], { adjWide: true }).objects[0]).toMatchObject({ adjDraw: 1 });
    expect(key(wide, true)).not.toBe(key(wide, false));
    expect(standbyId(src(wide, true))).not.toBe(standbyId(src(wide, false)));
    expect(key(wide)).toBe(key(wide, ADJ_WIDE_ON));
  });

  it("on: a picture's mask with adjWide carries the marker too", () => {
    const img: ImageObject = {
      id: 'i',
      type: 'image',
      box,
      mediaId: 'm',
      fit: 'cover',
      opacity: 1,
      mask: { preset: 'pie', adj: [['adj2', 10_000_000]], adjWide: [['adj2', 18_000_000]] },
    } as ImageObject;
    expect(drawnPart(slide(img), [], { adjWide: true }).objects[0]).toMatchObject({ adjDraw: 1 });
    expect(drawnPart(slide(img), [], { adjWide: false }).objects[0]).not.toHaveProperty('adjDraw');
  });

  it('a slide without adjWide keeps its key either way', () => {
    expect(key(plain, true)).toBe(key(plain, false));
    expect(drawnPart(plain, [], { adjWide: true })).toEqual(drawnPart(plain, [], { adjWide: false }));
    const empty = slide(pie([]));
    expect(key(empty, true)).toBe(key(empty, false));
  });

  it('never changes the slide it reads', () => {
    key(wide, true);
    expect(wide.objects[0]).not.toHaveProperty('adjDraw');
  });
});
