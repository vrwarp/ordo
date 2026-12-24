import type { Presentation, ShapeObject, TextObject } from '@ordo/domain';
import { expect, it } from 'vitest';
import { DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';
import { layoutSlide, relayoutSlide } from '../src/views/editor/ops/layouts.ts';

const deck = { meta: {}, sections: [] } as unknown as Presentation;
const words = (s: { objects: readonly unknown[] }) =>
  (s.objects as TextObject[]).filter((o) => o.type === 'text').map((o) => o.text);

it('another layout keeps the words: titles to titles, a second column under the first', () => {
  const two = layoutSlide('columns', DEFAULT_LOOK, { title: 'T', body: 'a\nb', right: 'c' });
  const one = relayoutSlide(two, 'points', deck);
  expect(one.id).toBe(two.id);
  expect(words(one)).toEqual(['T', 'a\nb\nc']);
  const body = one.objects.at(-1) as TextObject;
  expect(body.paras).toHaveLength(3);
  expect(body.box.w).toBe(1700);
});

it('words with no place in the layout stay on the slide, and so does the background', () => {
  const s = layoutSlide('points', DEFAULT_LOOK, { title: 'T', body: 'a' });
  s.objects[0] = { ...(s.objects[0] as ShapeObject), fill: { r: 1, g: 2, b: 3, a: 1 } };
  const blank = relayoutSlide(s, 'blank', deck);
  expect(words(blank)).toEqual(['T', 'a']);
  expect((blank.objects[0] as ShapeObject).fill).toEqual((s.objects[0] as ShapeObject).fill);
});
