import { type Presentation, shownDeck, type Slide } from '@ordo/domain';
import { expect, it } from 'vitest';
import { coverSlide } from '../src/decks/deckList.ts';
import { tilesOf } from '../src/decks/NewDeckStrip.tsx';
import { samplePicture } from '../src/lib/samplePicture.ts';
import { newStarterDeck, STARTERS, starterDeck, starterToSee } from '../src/decks/starters.ts';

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
    group: [
      'Group night',
      ...['Tonight', '1', 'Get to know each other', '2', 'Read and talk', '3', 'Pray together'],
      'Talk about it',
      'What stood out to you?\nWhat questions does it raise?\nWhat will you do this week?',
      'What’s next',
    ],
    nextSteps: [
      ...['Take a next step', 'There is a place for you here', 'One person’s story'],
      ...['Ways to get involved', '1', 'Join a group', '2', 'Serve on a team', '3', 'Talk with someone'],
      ...['Scan to find out more', 'Point your phone’s camera at the code'],
      'We’d love to help you find your place',
    ],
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
  const first = () => tilesOf([], new Map()).map((t) => samplePicture(t.see(), coverSlide(t.see())!).id);
  const ids = first();
  expect(first()).toEqual(ids);
  expect(ids).toContain(starterToSee('sermon').sections[0]!.slides[0]!.id);
  // A deck somebody makes never shares a slide with a tile.
  expect(ids).not.toContain(newStarterDeck('sermon').slides[0]!.id);
});

it('no slide of Next steps is about money', () => {
  const { slides } = newStarterDeck('nextSteps');
  expect([...texts(slides), ...asks(slides)].join(' ')).not.toMatch(
    /giv(e|ing)|gift|money|offering|donat|\$/i,
  );
});
