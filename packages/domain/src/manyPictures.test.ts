import { describe, expect, it } from 'vitest';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { dressedSlide, drawsOver, NUMBER_ROLE } from './dressed.ts';
import { pictureCount, picturesRefusal, planPictures, SLIDE_PICTURES_MAX } from './manyPictures.ts';
import type { ImageObject, Presentation, Slide, SlideObject, TextObject } from './schemas.ts';

const box = (i: number) => ({
  x: 10 + (i % 10) * 190,
  y: 10 + Math.floor(i / 10) * 180,
  w: 180,
  h: 170,
  rotation: 0,
});
const image = (i: number, over: Partial<ImageObject> = {}): ImageObject => ({
  id: `i${i}`,
  type: 'image',
  mediaId: `m${i}`,
  box: box(i),
  fit: 'cover',
  opacity: 1,
  radius: 0,
  ...over,
});
const images = (n: number, from = 0) => Array.from({ length: n }, (_, i) => image(from + i));
const video = (i: number) => image(i, { play: { mediaId: `v${i}` } as ImageObject['play'] });
const text = (id: string, over: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  box: box(0),
  text: 'Words',
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...over,
});
const slide = (objects: SlideObject[], over: Partial<Slide> = {}): Slide => ({ id: 's', objects, ...over });
const fade = [{ target: { objectId: 'i0' }, effect: 'fade', start: 'click', ms: 500 }] as Slide['build'];
const deck = (slides: Slide[], meta: Partial<Presentation['meta']> = {}): Presentation =>
  ({
    id: 'p',
    kind: 'slides',
    meta: { tags: [], ...meta },
    sections: [{ id: 'a', slides }],
  }) as unknown as Presentation;
const still = { kind: 'slides' as const, isMotion: () => false };

describe('picturesRefusal', () => {
  it('counts different pictures, and says nothing up to 16 of them whatever else is on the slide', () => {
    expect(pictureCount(slide([...images(3), image(9, { mediaId: 'm0' }), text('t')]))).toBe(3);
    expect(picturesRefusal(slide([video(99), ...images(15)], { build: fade }), still)).toBeUndefined();
  });

  it('a still slide may hold up to the most; with the switch off none past 16', () => {
    expect(picturesRefusal(slide(images(17)), still)).toBeUndefined();
    expect(picturesRefusal(slide(images(SLIDE_PICTURES_MAX)), still)).toBeUndefined();
    expect(picturesRefusal(slide(images(SLIDE_PICTURES_MAX + 1)), still)).toBe('many');
    expect(picturesRefusal(slide(images(17)), still, false)).toBe('pictures');
  });

  it('refuses effects, and a video with more over it than a live draw holds', () => {
    expect(picturesRefusal(slide(images(17), { build: fade }), still)).toBe('effects');
    // An effect on something that is gone moves nothing.
    expect(picturesRefusal(slide(images(17, 1), { build: fade }), still)).toBeUndefined();
    // Apart from the video, so that the domain's own live set would leave them out: a screen's split cannot.
    const over = [video(99), ...images(16).map((o) => ({ ...o, box: { ...o.box, y: o.box.y + 400 } }))];
    expect(picturesRefusal(slide(over), still)).toBe('video');
    expect(picturesRefusal(slide([...images(20), video(99)]), still)).toBeUndefined();
    expect(picturesRefusal(slide([...images(20), video(99), ...images(15, 30)]), still)).toBeUndefined();
  });

  it('asks easyPlan: a song whose words lie under more pictures than one draw holds', () => {
    const s = slide([text('t', { box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 } }), ...images(17)], {
      lyricObjectId: 't',
    });
    expect(picturesRefusal(s, { ...still, kind: 'song' })).toBe('plan');
    expect(picturesRefusal(s, still)).toBeUndefined();
  });
});

describe('planPictures', () => {
  const rec = (p: Presentation) => p.sections[0]!.slides.map((s) => s.prerender);

  it('gives a slide past 16 pictures a record, once, and leaves every other slide', () => {
    const p = deck([slide(images(17)), slide(images(16), { id: 's2' })]);
    const out = planPictures(p, still);
    expect(rec(out)).toEqual([{ why: ['count'], live: [] }, undefined]);
    expect(out.sections[0]!.slides[1]).toBe(p.sections[0]!.slides[1]);
    expect(planPictures(out, still)).toBe(out);
    expect(planPictures(p, still, false)).toBe(p);
  });

  it('a slide the deck draws a layout or its number on gets none, and loses the one it had', () => {
    const logo = { id: 'every', name: 'Every', slide: slide([text('logo')], { id: 'l' }) };
    const s = slide(images(17));
    const had = { ...s, prerender: { why: ['count' as const], live: [] } };
    const meta = { layouts: [logo] } as Partial<Presentation['meta']>;
    expect(planPictures(deck([s], meta), still)).toEqual(deck([s], meta));
    const out = planPictures(deck([had], meta), still);
    expect(rec(out)).toEqual([undefined]);
    // What that is for: the record would have kept the layout off the slide.
    expect(dressedSlide(deck([had], meta), had).objects).toHaveLength(17);
    expect(dressedSlide(out, out.sections[0]!.slides[0]!).objects).toHaveLength(18);
  });

  it('a number: a mark is the deck’s to fill in, a written one stays with the record of an import', () => {
    const number = (t: string) => text('n', { text: t, origin: { src: 'pptx', role: NUMBER_ROLE } as never });
    const p = deck([]);
    expect(drawsOver(p, slide([number('#')]))).toBe('more');
    expect(drawsOver(p, slide([number('12')]))).toBe('number');
    expect(drawsOver(p, slide([text('t')]))).toBeUndefined();
    const had = slide([...images(17), number('12')], { prerender: { why: ['count'], live: [] } });
    const kept = deck([had]);
    expect(planPictures(kept, still)).toBe(kept);
    expect(rec(planPictures(deck([slide([...images(17), number('12')])]), still))).toEqual([undefined]);
  });

  it('leaves a slide kept in a file, and never throws on a broken deck', () => {
    const filed = slide(images(17), {
      prerender: { why: ['bytes'], live: [], file: { ref: 'a'.repeat(64), bytes: 1 } },
    });
    const p = deck([filed]);
    expect(planPictures(p, still)).toBe(p);
    expect(() => planPictures({} as never, still)).not.toThrow();
  });
});
