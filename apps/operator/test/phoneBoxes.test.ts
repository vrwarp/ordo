/** Moving, resizing and choosing boxes on a phone (design/28 §17.9). */
import type { Presentation, Slide, SlideObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { moved, placed, resized, stacked, tapped, unitsOf } from '../src/decks/phone/phoneBoxes.ts';

const box = (x: number, y: number, w: number, h: number, rotation = 0) => ({ x, y, w, h, rotation });
const text = (id: string, at: ReturnType<typeof box>, more: object = {}) =>
  ({ id, type: 'text', box: at, text: id, style: {}, opacity: 1, ...more }) as unknown as SlideObject;
const image = (id: string, at: ReturnType<typeof box>, more: object = {}) =>
  ({
    id,
    type: 'image',
    box: at,
    mediaId: 'm',
    fit: 'cover',
    opacity: 1,
    radius: 0,
    ...more,
  }) as unknown as SlideObject;
const backdrop = {
  id: 'bg',
  type: 'shape',
  shape: 'rect',
  box: box(0, 0, 1920, 1080),
  opacity: 1,
  radius: 0,
  origin: { src: 'ordo', role: 'bg' },
} as unknown as SlideObject;
const slide = (...objects: SlideObject[]): Slide => ({ id: 's', objects }) as unknown as Slide;
const deck = (s: Slide) =>
  ({
    id: 'p',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 'x', slides: [s] }],
    arrangements: [],
  }) as unknown as Presentation;
const objects = (p: Presentation) => p.sections[0]!.slides[0]!.objects;

describe('what can be chosen', () => {
  it('is the topmost first, a group whole, and never the background or what is locked', () => {
    const g = (id: string, x: number) => text(id, box(x, 0, 100, 100), { origin: { src: 'ordo', group: 1 } });
    const units = unitsOf(
      slide(
        backdrop,
        image('full', box(0, 0, 1920, 1080)),
        text('a', box(10, 10, 50, 50)),
        text('locked', box(10, 10, 50, 50), { locked: true }),
        g('b', 0),
        g('c', 300),
      ),
    );
    expect(units.map((u) => [u.id, u.ids])).toEqual([
      ['c', ['b', 'c']],
      ['a', ['a']],
    ]);
    expect(units[0]!.box).toMatchObject({ x: 0, y: 0, w: 400, h: 100 });
  });

  it('is the box under the finger, then the one below it, and nothing beside them', () => {
    const units = unitsOf(slide(text('low', box(0, 0, 400, 400)), text('top', box(100, 100, 100, 100))));
    const at = { x: 150, y: 150 };
    expect(tapped(units, at, undefined)).toBe('top');
    expect(tapped(units, at, 'top')).toBe('low');
    expect(tapped(units, at, 'low')).toBe('top');
    expect(tapped(units, { x: 900, y: 900 }, 'top')).toBeUndefined();
    // turned a quarter: 400 wide and 20 high stands upright
    const turned = unitsOf(slide(text('t', box(300, 500, 400, 20, 90))));
    expect(tapped(turned, { x: 500, y: 350 }, undefined)).toBe('t');
    expect(tapped(turned, { x: 350, y: 510 }, undefined)).toBeUndefined();
  });
});

describe('a drag', () => {
  it('moves a box, and a near line holds it', () => {
    const b = box(100, 100, 200, 100);
    expect(moved(b, 50, 7, [], 0).box).toEqual(box(150, 107, 200, 100));
    const held = moved(b, 755, 300, [], 10);
    expect(held.box.x).toBe(860);
    expect(held.guides.x).toEqual([960]);
    expect(moved(b, 0, 288, [box(1000, 390, 50, 50)], 5)).toMatchObject({
      box: { y: 390 },
      guides: { y: [390] },
    });
  });

  it('of the corner makes it larger, and the upper left corner stays', () => {
    const b = box(100, 100, 200, 100);
    expect(resized(b, 40, 60, false).box).toEqual(box(100, 100, 240, 160));
    expect(resized(b, -900, -900, false).box).toEqual(box(100, 100, 40, 40));
    // One that is small already gets no smaller, and no larger by itself.
    expect(resized(box(0, 0, 300, 20), 0, 0, false).box).toEqual(box(0, 0, 300, 20));
    expect(resized(b, 1615, 0, false, [], 10)).toMatchObject({ box: { w: 1820 }, guides: { x: [1920] } });
  });

  it('keeps the shape of a picture', () => {
    const b = box(100, 100, 200, 100);
    expect(resized(b, 100, 0, true).box).toEqual(box(100, 100, 300, 150));
    expect(resized(b, 0, 100, true).box).toEqual(box(100, 100, 400, 200));
    expect(resized(b, -900, -900, true).box).toEqual(box(100, 100, 80, 40));
  });

  it('of a turned box follows its sides, and its corner stays where it is drawn', () => {
    const b = box(500, 500, 200, 100, 90);
    // A quarter turn: down is along its width.
    const { box: to } = resized(b, 0, 50, false);
    expect([to.w, to.h]).toEqual([250, 100]);
    const corner = (x: typeof b) => {
      const [cx, cy] = [x.x + x.w / 2, x.y + x.h / 2];
      // the upper left corner of a box turned by 90°
      return [cx + x.h / 2, cy - x.w / 2].map(Math.round);
    };
    expect(corner(to as typeof b)).toEqual(corner(b));
  });
});

describe('the deck after it', () => {
  it('has the box where it was put, and a group whole', () => {
    const one = deck(slide(text('a', box(0, 0, 100, 100))));
    const [u] = unitsOf(one.sections[0]!.slides[0]!);
    expect(objects(placed(one, 's', u!, { ...u!.box, x: 50 }))[0]!.box).toEqual(box(50, 0, 100, 100));
    const g = (id: string, x: number) => text(id, box(x, 0, 100, 100), { origin: { src: 'ordo', group: 1 } });
    const two = deck(slide(g('a', 0), g('b', 100)));
    const [w] = unitsOf(two.sections[0]!.slides[0]!);
    expect(objects(placed(two, 's', w!, { ...w!.box, w: 400 })).map((o) => [o.box.x, o.box.w])).toEqual([
      [0, 200],
      [200, 200],
    ]);
  });

  it('sends a box to the back, and over the background', () => {
    const p = deck(slide(backdrop, text('a', box(0, 0, 9, 9)), text('b', box(0, 0, 9, 9))));
    const u = unitsOf(p.sections[0]!.slides[0]!)[0]!;
    expect(u.id).toBe('b');
    const back = stacked(p, 's', u, 'back');
    expect(objects(back).map((o) => o.id)).toEqual(['bg', 'b', 'a']);
    expect(objects(stacked(back, 's', u, 'front')).map((o) => o.id)).toEqual(['bg', 'a', 'b']);
  });
});
