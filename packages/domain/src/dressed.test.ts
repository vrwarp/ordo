import { describe, expect, it } from 'vitest';
import { backgroundOf, dressedSlide, layoutArt, shownDeck, withoutFrames } from './dressed.ts';
import type { Presentation, Slide } from './schemas.ts';

const frame = { id: 'f', type: 'shape', origin: { src: 'ordo', role: 'picture' } };
const words = { id: 't', type: 'text' };
const slide = (...objects: unknown[]) => ({ id: 's', objects }) as unknown as Slide;

describe('an empty picture place', () => {
  it('is on no screen, and nothing else is left out', () => {
    expect(withoutFrames(slide(frame, words)).objects).toEqual([words]);
    const p = { meta: {}, sections: [{ slides: [slide(frame, words)] }] } as unknown as Presentation;
    expect(shownDeck(p).sections[0]!.slides[0]!.objects).toEqual([words]);
  });
  it('changes nothing of a deck without one', () => {
    const filled = slide({ ...frame, type: 'image' }, words);
    expect(withoutFrames(filled)).toBe(filled);
    const p = { meta: {}, sections: [{ slides: [filled] }] } as unknown as Presentation;
    expect(shownDeck(p)).toBe(p);
  });
});

describe('what a file’s layouts put on a slide (design/31 §4.7)', () => {
  const bg = { id: 'bg', type: 'shape', origin: { src: 'pptx', role: 'bg' } };
  const photo = { id: 'photo', type: 'image', origin: { src: 'pptx', role: 'bg' } };
  const logo = { id: 'logo', type: 'image', box: { x: 9, y: 9, w: 9, h: 9 }, origin: { src: 'pptx' } };
  const title = { id: 'title', type: 'text', text: '', origin: { src: 'ordo', ph: 'title' } };
  const own = { id: 'own', type: 'text', text: 'Hello' };
  const layout = (s: Slide, more = {}) => ({
    id: 'a',
    name: 'A',
    plain: true,
    theme: 't',
    slide: s,
    ...more,
  });
  const deck = (meta: object, ...slides: Slide[]) =>
    ({ meta: { tags: [], ...meta }, sections: [{ slides }] }) as unknown as Presentation;

  it('is its art, not its background, its text boxes or its picture places', () => {
    const l = slide(bg, photo, logo, frame, title);
    expect(backgroundOf(l).map((o) => o.id)).toEqual(['bg', 'photo']);
    expect(layoutArt(l).map((o) => o.id)).toEqual(['logo']);
  });
  it('goes between the slide’s own background and its things', () => {
    const s = { ...slide(bg, photo, own), layout: 'a' } as Slide;
    const p = deck({ layouts: [layout(slide(bg, photo, logo, title))] }, s);
    expect(dressedSlide(p, s).objects.map((o) => o.id)).toEqual(['bg', 'photo', 'layout:logo', 'own']);
  });
  it('is not on an imported slide, which names only its theme', () => {
    const s = { ...slide(bg, logo, own), theme: 't' } as Slide;
    const p = deck({ layouts: [layout(slide(bg, logo, title))] }, s);
    expect(dressedSlide(p, s)).toBe(s);
  });
  it('no screen is given the layouts and themes', () => {
    const s = { ...slide(bg, own), theme: 't' } as Slide;
    const shown = shownDeck(deck({ layouts: [layout(slide(bg, title))], themes: [{ id: 't' }] }, s));
    expect(shown.meta).toEqual({ tags: [] });
    expect(shown.sections[0]!.slides[0]).toBe(s);
    expect(shownDeck(deck({ themes: [{ id: 't' }] }, s)).meta).toEqual({ tags: [] });
  });
});
