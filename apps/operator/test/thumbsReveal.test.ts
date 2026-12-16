/**
 * B4 performance (plan §6 "B4 songs (S)" deepen, performance: "thumbnails for k steps"): Split reveal makes k slides,
 * so k thumbnails. Each step is another picture (its later lines hidden), so each needs its own; what is bounded is
 * the count and the work per thumbnail. The keys: one per step, all distinct (no stale thumbnail: a step never shows
 * another step's picture), each computed once per slide object (the hash is memoised), at most MAX_REVEAL_STEPS (50)
 * per slide, within the cache's 800 entries; the drawing itself is lazy (only a visible card asks, `useThumb`).
 */
import { DEFAULT_LYRIC_STYLE, MAX_REVEAL_STEPS, type Presentation, type Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { thumbs } from '../src/services/thumbs.ts';
import { splitReveal } from '../src/views/editor/ops/song.ts';

const rects = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    type: 'shape' as const,
    box: { x: (i % 40) * 40, y: Math.floor(i / 40) * 40, w: 30, h: 30, rotation: 0 },
    shape: 'rect' as const,
    fill: { r: 200, g: 0, b: 0, a: 1 },
    opacity: 1,
    radius: 0,
  }));
const deck = (lines: number): Presentation =>
  ({
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: 's',
        label: 'S',
        short: 'S',
        slides: [
          {
            id: 'a',
            objects: [
              ...rects(300),
              {
                id: 'l',
                type: 'text',
                box: { x: 0, y: 700, w: 1600, h: 300, rotation: 0 },
                text: Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n'),
                style: { ...DEFAULT_LYRIC_STYLE },
                opacity: 1,
              },
            ],
          } as Slide,
        ],
      },
    ],
    arrangements: [],
  }) as unknown as Presentation;
const job = (slide: Slide) => ({ slide, isSong: false, images: {}, width: 320, height: 180 });

describe('thumbnails of reveal steps', () => {
  it('k steps, k distinct keys, each stable per slide object', () => {
    const { p } = splitReveal(deck(6), 'a');
    const steps = p.sections[0]!.slides;
    expect(steps).toHaveLength(6);
    const keys = steps.map((s) => thumbs.keyOf(job(s)));
    expect(new Set(keys).size).toBe(6);
    expect(steps.map((s) => thumbs.keyOf(job(s)))).toEqual(keys);
  });
  it('a step slide is hashed once per slide object, however often its key is asked (the memo, counted)', () => {
    const { p } = splitReveal(deck(6), 'a');
    const step = p.sections[0]!.slides[3]!;
    // A copy whose objects are read through a counting getter (the hash serialises them).
    const counted = { ...step } as Slide;
    const objects = step.objects;
    let reads = 0;
    Object.defineProperty(counted, 'objects', {
      enumerable: true,
      get: () => {
        reads++;
        return objects;
      },
    });
    const first = thumbs.keyOf(job(counted));
    expect(reads).toBe(1);
    for (let i = 0; i < 50; i++) expect(thumbs.keyOf(job(counted))).toBe(first);
    expect(reads).toBe(1);
  });
  it('the steps of one slide are bounded by MAX_REVEAL_STEPS', () => {
    const { p } = splitReveal(deck(80), 'a');
    expect(p.sections[0]!.slides).toHaveLength(MAX_REVEAL_STEPS);
  });
});
