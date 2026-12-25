import type { DeckLook, Presentation, Rgba, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LOOK, lookOf, newSlideLook } from '../src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../src/views/editor/ops/layouts.ts';

const c = (r: number, g = r, b = r): Rgba => ({ r, g, b, a: 1 });
const WHITE = c(255);
const GOLD = c(166, 130, 62);
const CREAM = c(250, 246, 235);
const NAVY = c(20, 30, 60);
const look = (title: Rgba, body: Rgba, background: Rgba): DeckLook => ({
  ...DEFAULT_LOOK,
  title,
  body,
  background,
});
/** A slide as an import leaves it; over a photograph it has no plain background. */
const slide = (l: DeckLook, photo = false): Slide => {
  const s = layoutSlide('points', l, { title: 'T', body: 'a' });
  return photo ? { ...s, objects: s.objects.slice(1) } : s;
};
const deck = (slides: Slide[], stored?: DeckLook) =>
  ({ meta: stored ? { look: stored } : {}, sections: [{ slides }] }) as unknown as Presentation;

describe('the look of a new slide', () => {
  it('is the deck’s where its words can be read', () => {
    const p = deck([slide(look(NAVY, NAVY, WHITE))]);
    expect(newSlideLook(p)).toEqual(lookOf(p));
  });
  it('is dark for light words that are on photographs, though the plain slides are white', () => {
    const p = deck([
      slide(look(GOLD, CREAM, WHITE), true),
      slide(look(GOLD, CREAM, WHITE), true),
      { id: 'w', objects: [layoutSlide('blank', DEFAULT_LOOK).objects[0]!] },
    ]);
    expect(lookOf(p).background).toEqual(WHITE);
    expect(newSlideLook(p)).toEqual({ ...lookOf(p), background: c(17) });
  });
  it('is on a plain background of the deck’s own before any other', () => {
    const p = deck([
      slide(look(GOLD, CREAM, NAVY)),
      { id: 'w', objects: [layoutSlide('blank', DEFAULT_LOOK).objects[0]!] },
      { id: 'v', objects: [layoutSlide('blank', DEFAULT_LOOK).objects[0]!] },
    ]);
    expect(newSlideLook(p).background).toEqual(NAVY);
  });
  it('gives the title the colour of the points when no background suits both', () => {
    const p = deck([slide(look(WHITE, c(20), WHITE))]);
    expect(newSlideLook(p)).toMatchObject({ title: c(20), body: c(20), background: WHITE });
  });
  it('keeps a look someone chose, unless its words would vanish', () => {
    const soft = look(GOLD, c(150), CREAM);
    expect(newSlideLook(deck([], soft))).toEqual(soft);
    expect(newSlideLook(deck([], look(WHITE, CREAM, WHITE))).background).toEqual(c(17));
  });
});
