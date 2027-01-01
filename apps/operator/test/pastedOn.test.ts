import {
  dressedSlide,
  EVERY_LAYOUT,
  newId,
  type Presentation,
  type ShapeObject,
  type Slide,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { backdrop, DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';
import { addLayoutSlide, layoutSlide } from '../src/views/editor/ops/layouts.ts';
import { onEverySlide, pastedOn } from '../src/views/editor/ops/pasted.ts';

/** The tester's decks (design/50 §1): the same bar and background pasted on each slide, and nothing on the master. */
const GREEN = { r: 18, g: 53, b: 36, a: 1 };
const bar = (y = 0): ShapeObject => ({
  id: newId(),
  type: 'shape',
  shape: 'rect',
  box: { x: 0, y, w: 60, h: 1080, rotation: 0 },
  fill: { r: 201, g: 162, b: 39, a: 1 },
  opacity: 1,
  radius: 0,
});
const deckOf = (slides: Slide[]): Presentation =>
  ({
    id: 'd',
    rev: 1,
    title: 'Gold sidebar',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: '', short: '', slides }],
    arrangements: [],
    archived: false,
  }) as Presentation;
const pasted = (n: number, { green = true, last = bar() } = {}): Presentation =>
  deckOf(
    Array.from({ length: n }, (_, i) => {
      const s = layoutSlide(i ? 'points' : 'title', DEFAULT_LOOK, { title: `Slide ${i + 1}` });
      return {
        ...s,
        objects: [green ? backdrop(GREEN) : s.objects[0]!, i === n - 1 ? last : bar(), ...s.objects.slice(1)],
      };
    }),
  );
const all = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const bars = (s: Slide) => s.objects.filter((o) => o.type === 'shape' && o.box.w === 60).length;
const fresh = (p: Presentation) => {
  const r = addLayoutSlide(p, 'points');
  return dressedSlide(r.p, all(r.p).find((s) => s.id === r.id)!);
};

describe('what was pasted on the slides', () => {
  it('is found once, with how many slides it is on, and a new slide has neither', () => {
    const p = pasted(7);
    expect(pastedOn(p).map(({ on, of, background }) => ({ on, of, background }))).toEqual([
      { on: 7, of: 7, background: true },
      { on: 7, of: 7, background: false },
    ]);
    expect(bars(fresh(p))).toBe(0);
  });

  it('goes to the master: every slide looks as before, and a new one has it too', () => {
    const p = pasted(7);
    const before = all(p).map((s) => dressedSlide(p, s).objects.length);
    const q = pastedOn(p).reduce(onEverySlide, p);
    expect(all(q).map((s) => dressedSlide(q, s).objects.length)).toEqual(before);
    for (const s of all(q)) {
      expect(bars(s)).toBe(0);
      expect(bars(dressedSlide(q, s))).toBe(1);
      expect(s.objects[0]).toMatchObject({ fill: GREEN });
    }
    const n = fresh(q);
    expect(bars(n)).toBe(1);
    expect(n.objects[0]).toMatchObject({ fill: GREEN });
    expect(q.meta.layouts!.find((l) => l.id === EVERY_LAYOUT)!.slide.objects).toHaveLength(2);
    expect(pastedOn(q)).toEqual([]);
  });

  it('counts only what is the same: one that is lower keeps its own', () => {
    const p = pasted(7, { green: false, last: bar(40) });
    const [x, ...more] = pastedOn(p);
    expect(more).toEqual([]);
    expect(x).toMatchObject({ on: 6, of: 7, background: false });
    expect(bars(all(onEverySlide(p, x!)).at(-1)!)).toBe(1);
  });

  it('says nothing of a deck of ready-made layouts, of words that repeat, or of what is on few slides', () => {
    const plain = Array.from({ length: 5 }, () => layoutSlide('section', DEFAULT_LOOK, { title: 'Amen' }));
    expect(pastedOn(deckOf(plain))).toEqual([]);
    const two = deckOf([...plain, ...all(pasted(2, { green: false }))]);
    expect(pastedOn(two)).toEqual([]);
  });

  it('takes the clicks of what it moves away with it', () => {
    const p = pasted(3, { green: false });
    const [s] = all(p);
    const own = s!.objects.find((o) => o.type === 'text')!.id;
    const build = [s!.objects[1]!.id, own].map((objectId) => ({
      start: 'click' as const,
      ms: 500,
      effect: 'fade' as const,
      target: { objectId },
    }));
    const q = onEverySlide(deckOf([{ ...s!, build }, ...all(p).slice(1)]), pastedOn(p)[0]!);
    expect(all(q)[0]!.build!.map((b) => b.target!.objectId)).toEqual([own]);
  });
});
