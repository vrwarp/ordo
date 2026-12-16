import {
  bandParts,
  DEFAULT_LYRIC_STYLE,
  LOOK_LOWER_THIRD,
  LOOK_MAIN,
  LOOK_STREAM,
  readableText,
  revealedObject,
  revealedText,
  revealGroups,
  type Slide,
  type TextObject,
  withRevealStep,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { clampSlide } from './clamp.ts';
import { slideVisible } from './plan.ts';
import { slideReach } from './sprite.ts';
import { type Ctx2D, lyricTextFor } from './text2d.ts';

/*
 * B4 performance (plan §6 "B4 songs (S)" deepen, performance; deepen round 2): the lyric-only band of a reveal step
 * or a bilingual slide is computed once per slide object, never per draw. `slideVisible` reads the slide as given
 * and `slideReach` reads its clamp (`clampSlide`, memoised per slide), so a slide's band is computed at most twice
 * in its life (the slide and its clamp), however many frames the planner and the sprite draw. And the readers' fast
 * paths: a text with nothing hidden is its own revealed object and text, and a slide with nothing hidden and no
 * translation has no band of its own (the band reads `strapText`, as 0.13.0).
 */

const ctx = new Proxy({ font: '10px x', letterSpacing: '0px', direction: 'ltr' } as Record<string, unknown>, {
  get(t, k) {
    if (k === 'measureText') return (s: string) => ({ width: s.length * 10 });
    if (typeof k === 'string' && k in t) return t[k];
    return () => undefined;
  },
  set(t, k, v) {
    t[k as string] = v;
    return true;
  },
}) as unknown as Ctx2D;

const text = (id: string, t: string, extra: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  box: { x: 0, y: 0, w: 800, h: 300, rotation: 0 },
  text: t,
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...extra,
});
const words = text('l', 'Amazing grace\nHow sweet the sound\nThat saved a wretch');

/** A slide that counts every read of its `objects` (the band's and the clamp's only way into it). */
function counted(objects: TextObject[]): { slide: Slide; reads: () => number } {
  let n = 0;
  const slide = { id: 's', lyricObjectId: 'l' } as Slide;
  Object.defineProperty(slide, 'objects', {
    enumerable: true,
    get: () => {
      n++;
      return objects;
    },
  });
  return { slide, reads: () => n };
}

const draw = (slide: Slide) => {
  for (const look of [LOOK_LOWER_THIRD, LOOK_STREAM]) {
    slideVisible(look, slide, 'song');
    slideReach(ctx, slide, { scale: 1, look, presentationKind: 'song' });
  }
};

describe('the band is computed once per slide object, never per draw', () => {
  for (const [name, objects] of [
    ['a reveal step', [withRevealStep(words, revealGroups(words), 0)]],
    [
      'a bilingual slide',
      [
        text('l', 'Amazing grace', { box: { x: 0, y: 0, w: 800, h: 300, rotation: 0 } }),
        text('t', 'Sublime gracia', {
          box: { x: 1000, y: 0, w: 800, h: 300, rotation: 0 },
          origin: { src: 'pptx', role: 'translation' },
        }),
      ],
    ],
  ] as const) {
    it(`${name}: the reads of the slide after the first frame stay where they were over 200 frames`, () => {
      const { slide, reads } = counted([...objects]);
      draw(slide);
      const first = reads();
      const band = bandParts(slide);
      const clampBand = bandParts(clampSlide(slide));
      expect(band).toBeDefined();
      for (let i = 0; i < 200; i++) draw(slide);
      expect(reads()).toBe(first);
      // The memo answers with the very same parts.
      expect(bandParts(slide)).toBe(band);
      expect(bandParts(clampSlide(slide))).toBe(clampBand);
    });
  }
});

describe('the fast paths', () => {
  it('a text with nothing hidden is its own revealed object and text', () => {
    expect(revealedObject(words)).toBe(words);
    expect(revealedText(words)).toBe(readableText(words));
  });
  it('a slide with nothing hidden and no translation has no band of its own', () => {
    const plain: Slide = { id: 'p', objects: [words], lyricObjectId: 'l' };
    expect(bandParts(plain)).toBeUndefined();
    expect(lyricTextFor(plain, LOOK_LOWER_THIRD, 'song')).toBe(words.text);
    // An authored look reads no band at all.
    expect(lyricTextFor(plain, LOOK_MAIN, 'song')).toBeNull();
  });
});
