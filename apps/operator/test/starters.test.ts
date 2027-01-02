import { type Presentation, shownDeck, type Slide } from '@ordo/domain';
import { expect, it } from 'vitest';
import { newStarterDeck, STARTERS, starterDeck } from '../src/decks/starters.ts';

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
    worship: [
      'Worship night',
      ...['Tonight', '1', 'Sing together', '2', 'Listen to God’s word', '3', 'Pray for one another'],
      'Let’s sing',
      'Can we pray with you?',
      'One more song',
      'Go in peace',
    ],
    youth: [
      'Youth night',
      ...['Tonight', '1', 'Game', '2', 'Talk', '3', 'Small groups'],
      'Talk about it',
      'What stood out to you?\nWhat is hard to believe?\nWhat will you do this week?',
      'What’s next',
    ],
    giving: [
      ...['Giving', 'Thank you for your generosity', 'What your gift does', 'Ways to give', '1', '2', '3'],
      ...['Scan to give', 'Point your phone’s camera at the code', 'Thank you'],
    ],
  });
  // A step that only asks is not on a screen, and neither is its number.
  const giving = {
    meta: {},
    sections: [{ slides: newStarterDeck('giving').slides }],
  } as unknown as Presentation;
  expect(texts(shownDeck(giving).sections[0]!.slides)).not.toContain('1');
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
