import type { Slide } from '@ordo/domain';
import { DEFAULT_LOOK } from '../views/editor/ops/deckLook.ts';
import { type LayoutId, layoutSlide, type LayoutText } from '../views/editor/ops/layouts.ts';

/** Starting decks (design/31 W3): built from the layouts, so they are ordinary slides in the deck's look. */
export type StarterId = 'blank' | 'sermon' | 'announcements' | 'lesson';

export const STARTERS: readonly { id: StarterId; name: string; what: string }[] = [
  { id: 'blank', name: 'Blank deck', what: 'One title slide' },
  { id: 'sermon', name: 'Sermon', what: 'Title, passage, three points, closing' },
  { id: 'announcements', name: 'Announcements', what: 'Welcome, events, schedule' },
  { id: 'lesson', name: 'Lesson', what: 'Title, passage, questions, small groups' },
];

const SLIDES: Record<StarterId, readonly (readonly [LayoutId, LayoutText?])[]> = {
  blank: [['title']],
  sermon: [
    ['title', { title: 'Sermon title', subtitle: 'Speaker · Date' }],
    ['quote', { body: 'The passage', caption: 'Book 1:1-3' }],
    ['points', { title: 'First point', body: 'What it says\nWhat it means\nWhat we do' }],
    ['points', { title: 'Second point', body: 'What it says\nWhat it means\nWhat we do' }],
    ['points', { title: 'Third point', body: 'What it says\nWhat it means\nWhat we do' }],
    ['section', { title: 'Let’s pray' }],
  ],
  announcements: [
    ['title', { title: 'Welcome!', subtitle: 'We’re so glad you’re here' }],
    ['picture', { caption: 'Event · Date · Place' }],
    ['points', { title: 'Coming up', body: 'Sunday: \nWednesday: \nFriday: ' }],
    ['section', { title: 'See you next week' }],
  ],
  lesson: [
    ['title', { title: 'Lesson title', subtitle: 'Series · Week 1' }],
    ['quote', { body: 'The passage', caption: 'Book 1:1-3' }],
    ['points', { title: 'What do you see?', body: 'Who?\nWhat?\nWhy?' }],
    ['section', { title: 'Big idea' }],
    ['section', { title: 'Small groups' }],
  ],
};

export function starterDeck(id: StarterId): { title: string; slides: Slide[] } {
  const s = STARTERS.find((x) => x.id === id)!;
  return {
    title: id === 'blank' ? 'Untitled deck' : s.name,
    slides: SLIDES[id].map(([layout, words]) => layoutSlide(layout, DEFAULT_LOOK, words)),
  };
}
