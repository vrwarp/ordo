import { type Presentation, shownDeck, type Slide } from '@ordo/domain';
import { expect, it } from 'vitest';
import { newStarterDeck, STARTERS, starterDeck, starterTiles } from '../src/decks/starters.ts';

const texts = (slides: readonly Slide[]) =>
  slides.flatMap((s) => s.objects.flatMap((o) => (o.type === 'text' && o.text ? [o.text] : [])));
const asks = (slides: readonly Slide[]) =>
  slides.flatMap((s) => s.objects.flatMap((o) => (o.type === 'text' && o.prompt ? [o.prompt] : [])));

it('an untouched starter shows only what is meant to be shown', () => {
  expect(Object.fromEntries(STARTERS.map(({ id }) => [id, texts(newStarterDeck(id).slides)]))).toEqual({
    blank: [],
    sermon: ['Let’s pray'],
    announcements: ['Welcome!', 'We’re so glad you’re here', 'Coming up', 'See you next week'],
    lesson: ['What do you see?', 'Who?\nWhat?\nWhy?', 'Small groups'],
  });
  const { slides } = newStarterDeck('sermon');
  expect(asks(slides)).toContain('Sermon title');
  const p = { meta: {}, sections: [{ slides }] } as unknown as Presentation;
  expect(asks(shownDeck(p).sections[0]!.slides)).toEqual([]);
});

it('its tile has the same slides with all of that written out', () => {
  for (const { id } of STARTERS) {
    const [tile, made] = [starterDeck(id), newStarterDeck(id)];
    expect(tile.title).toBe(made.title);
    expect(tile.slides.map((s) => s.layout)).toEqual(made.slides.map((s) => s.layout));
    expect(texts(tile.slides).sort()).toEqual([...texts(made.slides), ...asks(made.slides)].sort());
  }
  expect(texts(starterDeck('lesson').slides.slice(0, 1))).toEqual(['Lesson title', 'Series · Week 1']);
});

it('Home shows the same tiles each time it opens, so their thumbnails are not drawn again', () => {
  const ids = starterTiles().map((t) => t.slide.id);
  expect(starterTiles().map((t) => t.slide.id)).toEqual(ids);
  expect(starterTiles().map((t) => t.id)).toEqual(STARTERS.map((s) => s.id));
  // A deck somebody makes never shares a slide with a tile.
  expect(ids).not.toContain(newStarterDeck('sermon').slides[0]!.id);
});
