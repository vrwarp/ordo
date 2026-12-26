/** What a phone's deck editor lists, moves and crops (src/decks/phone/phoneEdit.ts). */
import type { ImageObject, Presentation, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  panCrop,
  partsOf,
  quarterTurn,
  shiftSlide,
  shownPart,
  slidesOf,
  zoomCrop,
} from '../src/decks/phone/phoneEdit.ts';

const box = (x: number, y: number, w = 400, h = 200) => ({ x, y, w, h });
const slide = (objects: unknown[], id = 's') => ({ id, objects }) as unknown as Slide;
const deck = (...sections: string[][]) =>
  ({
    sections: sections.map((s, i) => ({ id: `sec${i}`, slides: s.map((id) => slide([], id)) })),
  }) as unknown as Presentation;
const order = (p: Presentation) => p.sections.map((s) => s.slides.map((x) => x.id).join('')).join('|');

describe('the parts of a slide', () => {
  it('are its words and photos from top to bottom; the background is none', () => {
    const parts = partsOf(
      slide([
        { id: 'low', type: 'text', text: 'Below\nit', box: box(0, 600) },
        { id: 'bg', type: 'image', origin: { role: 'bg' }, box: box(0, 0, 1920, 1080) },
        { id: 'pic', type: 'image', alt: 'A tree', box: box(0, 300) },
        { id: 'clip', type: 'image', play: {}, box: box(900, 300) },
        { id: 'high', type: 'text', text: 'Above', lock: 'all', box: box(0, 10) },
        { id: 'square', type: 'shape', shape: 'rect', box: box(0, 0) },
      ]),
    );
    expect(parts.map((p) => [p.id, p.kind, p.label, p.locked])).toEqual([
      ['high', 'text', 'Above', true],
      ['pic', 'picture', 'A tree', false],
      ['clip', 'picture', '', true],
      ['low', 'text', 'Below it', false],
    ]);
  });
});

describe('moving a slide', () => {
  it('goes over the end of its section, and stops at the ends of the deck', () => {
    const p = deck(['a', 'b'], ['c']);
    expect(order(shiftSlide(p, 'a', 1))).toBe('ba|c');
    expect(order(shiftSlide(p, 'b', 1))).toBe('a|bc');
    expect(order(shiftSlide(p, 'c', -1))).toBe('abc|');
    expect(shiftSlide(p, 'a', -1)).toBe(p);
    expect(shiftSlide(p, 'c', 1)).toBe(p);
    expect(slidesOf(shiftSlide(p, 'b', 1))).toHaveLength(3);
  });
});

describe('a photo in its frame', () => {
  const half = { l: 0.25, r: 0.25, t: 0, b: 0 };
  it('moves with the finger and never past its own edge', () => {
    const c = panCrop(half, 0.1, 0.4);
    expect(c.l).toBeCloseTo(0.2);
    expect(c.r).toBeCloseTo(0.3);
    expect([c.t, c.b]).toEqual([0, 0]);
    expect(panCrop(half, 9, 0)).toMatchObject({ l: 0, r: 0.5 });
    expect(panCrop(half, -9, 0)).toMatchObject({ l: 0.5, r: 0 });
  });
  it('grows and shrinks about the middle, keeps its shape, and always fills the frame', () => {
    const k = shownPart(zoomCrop(half, 2));
    expect(k.w).toBeCloseTo(0.25);
    expect(k.h).toBeCloseTo(0.5);
    expect(k.l).toBeCloseTo(0.375);
    const out = shownPart(zoomCrop(zoomCrop(half, 2), 0.01));
    expect(out.h).toBeCloseTo(1);
    expect(out.w).toBeCloseTo(0.5);
    const most = shownPart(zoomCrop(half, 1000));
    expect(Math.min(most.w, most.h)).toBeCloseTo(0.1);
  });
  it('turned a quarter it covers the same place on the slide', () => {
    const o = { box: box(100, 100, 400, 200) } as ImageObject;
    const b = quarterTurn(o, 1);
    expect(b).toEqual({ x: 200, y: 0, w: 200, h: 400, rotation: 90 });
    expect(quarterTurn({ box: b } as ImageObject, -1)).toEqual({ ...o.box, rotation: 0 });
    expect(quarterTurn(o, -1).rotation).toBe(270);
  });
});
