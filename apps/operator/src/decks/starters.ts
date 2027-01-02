import { type DeckLook, isPictureFrame, type Presentation, type Slide } from '@ordo/domain';
import { DEFAULT_LOOK, LOOK_PRESETS } from '../views/editor/ops/deckLook.ts';
import { type LayoutId, layoutSlide, type LayoutText, withAsks } from '../views/editor/ops/layouts.ts';
import { QR_PLACE } from '../views/editor/ops/qrPlace.ts';

/** Starting decks (design/31 W3): built from the layouts, so they are ordinary slides in the deck's look. */
export type StarterId = 'blank' | 'sermon' | 'announcements' | 'lesson' | 'worship' | 'group' | 'nextSteps';

export const STARTERS: readonly { id: StarterId; name: string; what: string }[] = [
  { id: 'blank', name: 'Blank deck', what: 'One title slide' },
  { id: 'sermon', name: 'Sermon', what: 'Title, passage, three points, closing' },
  { id: 'announcements', name: 'Announcements', what: 'Welcome, events, schedule' },
  { id: 'lesson', name: 'Lesson', what: 'Title, passage, questions, small groups' },
  { id: 'worship', name: 'Worship night', what: 'Welcome, the evening, songs, passage, prayer' },
  { id: 'group', name: 'Group night', what: 'Tonight, an activity, passage, questions, what’s next' },
  { id: 'nextSteps', name: 'Next steps', what: 'A story, ways to get involved, a place for your QR code' },
];

/** The ready-made theme of a starting deck; one without is in the plain look. */
const THEME: Partial<Record<StarterId, string>> = {
  announcements: 'Sky',
  lesson: 'Olive',
  worship: 'Candlelight',
  group: 'Night',
  nextSteps: 'Warm',
};

/** What only the editor and the presenter see. */
type More = {
  notes?: string;
  /** The picture place is one for a QR code. */
  qr?: true;
};
/** A slide's words, after them what its other boxes ask for (that is never on a screen), and what else it has. */
type Made = readonly [LayoutId, LayoutText?, LayoutText?, More?];

const SONGS =
  'Add your songs after this slide: Insert, then Song. The words come from your song library, and you can choose how many lines are on each slide.';
const FILL_PASSAGE =
  'To fill in the passage, choose Insert, then Bible passage. It makes the slides for you, and you can delete this one.';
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
  worship: [
    ['photo', { title: 'Worship night' }, { subtitle: 'Date · Time' }],
    ['steps', { title: 'Tonight', items: ['Sing together', 'Listen to God’s word', 'Pray for one another'] }],
    ['section', { title: 'Let’s sing' }, {}, { notes: SONGS }],
    ['quote', {}, PASSAGE[2], { notes: FILL_PASSAGE }],
    [
      'photoText',
      { title: 'Can we pray with you?' },
      { body: 'Who will pray with people, and where to find them' },
    ],
    ['section', { title: 'One more song' }, {}, { notes: SONGS }],
    ['title', { title: 'Go in peace' }, { subtitle: 'When the next worship night is' }],
  ],
  group: [
    ['title', { title: 'Group night' }, { subtitle: 'Date · Place' }],
    ['steps', { title: 'Tonight', items: ['Get to know each other', 'Read and talk', 'Pray together'] }],
    ['photo', {}, { title: 'An activity to start with', subtitle: 'How it works, in one line' }],
    ['quote', {}, PASSAGE[2], { notes: FILL_PASSAGE }],
    [
      'points',
      {
        title: 'Talk about it',
        body: 'What stood out to you?\nWhat questions does it raise?\nWhat will you do this week?',
      },
    ],
    [
      'timeline',
      { title: 'What’s next' },
      { when: ['Date', 'Date', 'Date', 'Date'], items: ['Our next evening', 'Event', 'Event', 'Event'] },
    ],
  ],
  nextSteps: [
    ['title', { title: 'Take a next step', subtitle: 'There is a place for you here' }],
    [
      'photoText',
      { title: 'One person’s story' },
      { body: 'How somebody here got involved, in a sentence or two' },
    ],
    [
      'steps',
      { title: 'Ways to get involved', items: ['Join a group', 'Serve on a team', 'Talk with someone'] },
    ],
    ['number', {}, { title: '12', caption: 'Groups that meet during the week, or teams to join' }],
    [
      'photoText',
      { title: 'Scan to find out more', body: 'Point your phone’s camera at the code' },
      {},
      {
        qr: true,
        notes:
          'Choose “Add a QR code” on the slide and paste the address of any page: sign-up, events, or giving. Scan the code with your own phone before the service to check what it opens.',
      },
    ],
    ['section', { title: 'We’d love to help you find your place' }],
  ],
};

/** Slide `s` with a square place for a QR code where its picture goes. */
const withQrPlace = (s: Slide): Slide => ({
  ...s,
  objects: s.objects.map((o) =>
    isPictureFrame(o)
      ? {
          ...o,
          box: { x: 1080, y: 190, w: 700, h: 700, rotation: 0 },
          origin: { src: 'ordo', role: 'picture', ph: QR_PLACE },
        }
      : o,
  ),
});

/** `look`: the deck's, where it is not the plain one. */
type Starter = { title: string; slides: Slide[]; look?: DeckLook };

function starter(
  id: StarterId,
  fill: (layout: LayoutId, look: DeckLook, words: LayoutText, asks: LayoutText) => Slide,
): Starter {
  const theme = LOOK_PRESETS.find((x) => x.name === THEME[id])?.look;
  const look = theme && { ...DEFAULT_LOOK, ...theme };
  return {
    title: id === 'blank' ? 'Untitled deck' : STARTERS.find((x) => x.id === id)!.name,
    slides: SLIDES[id].map(([layout, words = {}, asks = {}, { notes, qr } = {}]) => {
      const made = fill(layout, look ?? DEFAULT_LOOK, words, asks);
      return { ...(qr ? withQrPlace(made) : made), ...(notes ? { notes } : {}) };
    }),
    ...(look ? { look } : {}),
  };
}

/** A starting deck as its tile on Home shows it: what its boxes ask for is written out. For a deck, `newStarterDeck`. */
export const starterDeck = (id: StarterId): Starter =>
  starter(id, (layout, look, words, asks) => layoutSlide(layout, look, { ...asks, ...words }));

let tiles: { id: StarterId; name: string; what: string; slide: Slide }[] | undefined;
/**
 * The starters as Home shows them, each with its first slide. Made once: a slide made again has new ids, so its
 * thumbnail would be drawn and kept again each time Home opens.
 */
export const starterTiles = () =>
  (tiles ??= STARTERS.map((s) => ({ ...s, slide: starterDeck(s.id).slides[0]! })));

/** The deck somebody gets: only what is meant to be shown is words on it. */
export const newStarterDeck = (id: StarterId): Starter =>
  starter(id, (layout, look, words, asks) => withAsks(layoutSlide(layout, look, words), asks));

const shown = new Map<StarterId, Presentation>();
/** A starting deck to look at, the same each time, so that its pictures are drawn once. */
export function starterToSee(id: StarterId): Presentation {
  const had = shown.get(id);
  if (had) return had;
  const { title, slides, look } = starterDeck(id);
  const p: Presentation = {
    id: `starter-${id}`,
    rev: 1,
    title,
    kind: 'slides',
    meta: { tags: [], ...(look ? { look } : {}) },
    sections: [{ id: 's', label: 'Slides', short: 'S', slides }],
    arrangements: [],
    archived: false,
    source: { kind: 'manual' },
  };
  shown.set(id, p);
  return p;
}
