/** A slide past what one draw takes, cut into draws (lib/slidePasses.ts): nothing of it left out, in its order. */
import type { Slide, SlideObject } from '@ordo/domain';
import { CLAMP } from '@ordo/renderer/clamp.ts';
import { describe, expect, it } from 'vitest';
import { slidePasses } from '../src/lib/slidePasses.ts';

const box = { x: 0, y: 0, w: 100, h: 100, rotation: 0 };
const image = (i: number): SlideObject => ({
  id: `i${i}`,
  type: 'image',
  mediaId: `m${i}`,
  box,
  fit: 'cover',
  opacity: 1,
  radius: 0,
});
const rect = (i: number): SlideObject => ({
  id: `r${i}`,
  type: 'shape',
  shape: 'rect',
  box,
  fill: { r: 1, g: 2, b: 3, a: 1 },
  opacity: 1,
  radius: 0,
});
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

describe('slidePasses', () => {
  it('a slide within the counts is drawn as it is', () => {
    expect(slidePasses({ id: 's', objects: many(16, image) })).toBeUndefined();
    expect(slidePasses({ id: 's', objects: [...many(16, image), image(0)] })).toBeUndefined();
  });

  it('every object is in one pass, in order, and no pass is over a count', () => {
    const objects = [...many(40, image), ...many(230, rect), image(50)];
    const passes = slidePasses({ id: 's', objects } as Slide)!;
    expect(passes.flatMap((p) => p.objects.map((o) => o.id))).toEqual(objects.map((o) => o.id));
    for (const p of passes) {
      expect(p.objects.length).toBeLessThanOrEqual(CLAMP.maxObjects);
      const media = new Set(p.objects.flatMap((o) => (o.type === 'image' ? [o.mediaId] : [])));
      expect(media.size).toBeLessThanOrEqual(CLAMP.maxImagesPerSlide);
    }
  });

  it('the page picture is under the first pass alone', () => {
    const passes = slidePasses({
      id: 's',
      imported: { fileId: 'f', page: 1, imageMediaId: 'page' },
      objects: many(20, image),
    } as Slide)!;
    expect(passes.map((p) => p.imported?.imageMediaId)).toEqual(['page', undefined]);
  });
});
