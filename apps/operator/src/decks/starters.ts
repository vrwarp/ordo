import type { Slide } from '@ordo/domain';
import { DEFAULT_LOOK } from '../views/editor/ops/deckLook.ts';
import { type LayoutId, layoutSlide, type LayoutText, withAsks } from '../views/editor/ops/layouts.ts';

/** Starting decks (design/31 W3): built from the layouts, so they are ordinary slides in the deck's look. */
export type StarterId = 'blank' | 'sermon' | 'announcements' | 'lesson';

export const STARTERS: readonly { id: StarterId; name: string; what: string }[] = [
  { id: 'blank', name: 'Blank deck', what: 'One title slide' },
  { id: 'sermon', name: 'Sermon', what: 'Title, passage, three points, closing' },
  { id: 'announcements', name: 'Announcements', what: 'Welcome, events, schedule' },
  { id: 'lesson', name: 'Lesson', what: 'Title, passage, questions, small groups' },
];

/** A slide's words, and after them what its other boxes ask for: that is never on a screen. */
type Made = readonly [LayoutId, LayoutText?, LayoutText?];

const PASSAGE: Made = ['quote', {}, { body: 'The passage', caption: 'Book 1:1–3' }];
const point = (title: string): Made => [
  'points',
  {},
  { title, body: 'What it says\nWhat it means\nWhat we do' },
];

const SLIDES: Record<StarterId, readonly Made[]> = {
  blank: [['title']],
  sermon: [
    ['title', {}, { title: 'Sermon title', subtitle: 'Speaker · Date' }],
    PASSAGE,
    point('First point'),
    point('Second point'),
    point('Third point'),
    ['section', { title: 'Let’s pray' }],
  ],
  announcements: [
    ['title', { title: 'Welcome!', subtitle: 'We’re so glad you’re here' }],
    ['picture', {}, { caption: 'Event · Date · Place' }],
    ['points', { title: 'Coming up' }, { body: 'Sunday: …\nWednesday: …\nFriday: …' }],
    ['section', { title: 'See you next week' }],
  ],
  lesson: [
    ['title', {}, { title: 'Lesson title', subtitle: 'Series · Week 1' }],
    PASSAGE,
    ['points', { title: 'What do you see?', body: 'Who?\nWhat?\nWhy?' }],
    ['section', {}, { title: 'Big idea' }],
    ['section', { title: 'Small groups' }],
  ],
};

const titleOf = (id: StarterId) =>
  id === 'blank' ? 'Untitled deck' : STARTERS.find((x) => x.id === id)!.name;

/** A starting deck as its tile on Home shows it: what its boxes ask for is written out. For a deck, `newStarterDeck`. */
export function starterDeck(id: StarterId): { title: string; slides: Slide[] } {
  return {
    title: titleOf(id),
    slides: SLIDES[id].map(([layout, words, asks]) =>
      layoutSlide(layout, DEFAULT_LOOK, { ...asks, ...words }),
    ),
  };
}

let tiles: { id: StarterId; name: string; what: string; slide: Slide }[] | undefined;
/**
 * The starters as Home shows them, each with its first slide. Made once: a slide made again has new ids, so its
 * thumbnail would be drawn and kept again each time Home opens.
 */
export const starterTiles = () =>
  (tiles ??= STARTERS.map((s) => ({ ...s, slide: starterDeck(s.id).slides[0]! })));

/** The deck somebody gets: only what is meant to be shown is words on it. */
export function newStarterDeck(id: StarterId): { title: string; slides: Slide[] } {
  return {
    title: titleOf(id),
    slides: SLIDES[id].map(([layout, words, asks = {}]) =>
      withAsks(layoutSlide(layout, DEFAULT_LOOK, words), asks),
    ),
  };
}
