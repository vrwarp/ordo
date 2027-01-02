import { describe, expect, it } from 'vitest';
import {
  backgroundOf,
  dressedDeck,
  dressedSlide,
  layoutArt,
  liveNumbers,
  shownDeck,
  slideWithNumber,
  storedOffset,
  storedText,
  withoutFrames,
} from './dressed.ts';
import type { Presentation, Slide, TextObject } from './schemas.ts';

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

it('what an empty text box asks for is on no screen', () => {
  const asks = slide({ ...words, text: '', prompt: 'Song and key' });
  expect(withoutFrames(asks).objects).toEqual([{ ...words, text: '' }]);
  const p = { meta: {}, sections: [{ slides: [asks] }] } as unknown as Presentation;
  expect(shownDeck(p).sections[0]!.slides[0]!.objects).toEqual([{ ...words, text: '' }]);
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

describe('the number an imported slide shows', () => {
  const box = (text: string, more = {}) => ({
    id: 'n',
    type: 'text',
    text,
    origin: { src: 'pptx', role: 'deco' },
    ...more,
  });
  const s = (id: string, o: unknown, more = {}) => ({ id, objects: [o], ...more }) as unknown as Slide;
  const deck = (...slides: Slide[]) =>
    ({ meta: { tags: [] }, sections: [{ slides }] }) as unknown as Presentation;
  const texts = (p: Presentation) =>
    p.sections.flatMap((x) => x.slides.map((y) => (y.objects[0] as { text: string }).text));
  const ph = (text: string) => box(text, { origin: { src: 'pptx', role: 'body', ph: 'sldNum:12' } });

  it('stands where the file’s layout has its mark, and follows the slide’s place', () => {
    const [a, b] = [s('a', box('‹#›')), s('b', box('Page ‹#› of many'))];
    expect(texts(shownDeck(deck(a, b)))).toEqual(['1', 'Page 2 of many']);
    expect(texts(shownDeck(deck(b, a)))).toEqual(['Page 1 of many', '2']);
    const p = deck(a, b);
    expect(texts(p)).toEqual(['‹#›', 'Page ‹#› of many']);
    expect(dressedSlide(p, b).objects[0]).toBe(dressedDeck(p).sections[0]!.slides[1]!.objects[0]);
  });
  it('counts hidden slides, as the slide list does', () => {
    const b = s('b', box('‹#›'));
    const p = deck(s('a', box('‹#›'), { hidden: true }), b);
    expect(texts(shownDeck(p))).toEqual(['1', '2']);
    expect(dressedSlide(p, b).objects[0]).toMatchObject({ text: '2' });
  });
  it('keeps its look', () => {
    const runs = [
      { start: 0, end: 6, italic: true },
      { start: 6, end: 8, underline: true },
      { start: 8, end: 11 },
    ];
    const ten = Array.from({ length: 9 }, (_, i) => s(`x${i}`, box('-')));
    const o = dressedSlide(
      deck(...ten, s('a', box('Page ‹#› !!', { runs }))),
      s('a', box('Page ‹#› !!', { runs })),
    );
    expect(o.objects[0]).toMatchObject({
      text: 'Page 10 !!',
      runs: [
        { start: 0, end: 7, italic: true },
        { start: 7, end: 10 },
      ],
    });
  });
  it('is live where the file’s own number is the slide’s number here', () => {
    const p = liveNumbers(deck(s('a', ph('1')), s('b', ph('7')), s('c', ph('3')), s('d', box('4'))));
    const [a, b, c, d] = p.sections[0]!.slides;
    expect(texts(shownDeck(deck(d!, c!, b!, a!)))).toEqual(['4', '2', '7', '4']);
  });
  it('leaves other words, and a slide shown as a picture, alone', () => {
    const p = deck(
      s('a', box('#1')),
      s('b', { id: 'n', type: 'text', text: '‹#›' }),
      s('c', box('‹#›'), { prerender: {} }),
    );
    expect(shownDeck(p)).toBe(p);
  });
  it('is the mark again in the text that is stored', () => {
    const o = box('Page ‹#› of many') as unknown as TextObject;
    // Shown as slide 12: "Page 12 of many".
    expect([0, 5, 6, 7, 10].map((i) => storedOffset(o, 12, i))).toEqual([0, 5, 8, 8, 11]);
    expect(storedText(o, 12, 'Page 12 of many')).toBe(o.text);
    expect(storedText(o, 12, 'Page 12 of all')).toBe('Page ‹#› of all');
    expect(storedText(o, 12, 'Slide 12 of many')).toBe('Slide ‹#› of many');
    expect(storedText(o, 12, 'Page 123 of many')).toBe('Page 123 of many');
    expect(storedText(o, 12, 'Page 13 of many')).toBe('Page 13 of many');
    expect(storedText(box('‹#›') as unknown as TextObject, 1, 'Welcome')).toBe('Welcome');
  });
  it('is in the slide’s own boxes when only those are wanted', () => {
    const b = s('b', box('‹#›'), { prerender: {} });
    expect(slideWithNumber(deck(s('a', box('x')), b), b).objects[0]).toMatchObject({ text: '2' });
  });
});
