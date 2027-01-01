/** A phone's save and the record that the hub itself gives a slide past 16 pictures (capfields.ts `picturesRecord`). */
import type { Presentation, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { presentationRefusal } from '../src/capfields.ts';

const slide = (n: number, prerender?: unknown) =>
  ({
    id: 's',
    objects: Array.from({ length: n }, (_, i) => ({ id: `i${i}`, type: 'image', mediaId: `m${i}` })),
    ...(prerender ? { prerender } : {}),
  }) as unknown as Slide;
const deck = (s: Slide) =>
  ({ id: 'p', source: { kind: 'manual' }, sections: [{ id: 'a', slides: [s] }] }) as unknown as Presentation;
const count = { why: ['count'], live: [] };
const refused = { field: 'prerender', slideId: 's' };
const check = (a: Slide, b: Slide) => presentationRefusal(deck(a), deck(b));

describe('a phone and the record of a slide past 16 pictures', () => {
  it('may send the slide without it, or an undone slide, or one that has it again', () => {
    expect(check(slide(17, count), slide(18))).toBeUndefined();
    expect(check(slide(17, count), slide(16))).toBeUndefined();
    expect(check(slide(16), slide(17, count))).toBeUndefined();
  });

  it('may change no other record: another reason, a file, a slide within the count', () => {
    expect(check(slide(17, { why: ['bytes'], live: [] }), slide(17))).toEqual(refused);
    const file = { ...count, file: { ref: 'a'.repeat(64), bytes: 1 } };
    expect(check(slide(17, file), slide(17))).toEqual(refused);
    expect(check(slide(17), slide(17, file))).toEqual(refused);
    expect(check(slide(3, count), slide(3))).toEqual(refused);
  });
});
