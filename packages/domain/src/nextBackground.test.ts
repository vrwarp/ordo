import { describe, expect, it } from 'vitest';
import { expandCues } from './cues.ts';
import type { Cue } from './live.ts';
import { shownBackground, withNextBackgrounds } from './nextBackground.ts';
import { type Media, Playlist, Presentation, Slide } from './schemas.ts';
import { unreadDecks } from './unreadDecks.ts';

/** "Same as next slide" (`Slide.backgroundFromNext`): what such a slide shows, in a service and in its deck alone. */

const media = Object.fromEntries(
  ['sea', 'hills', 'chosen', 'clock', 'clip', 'photo', 'bell'].map((id) => [
    id,
    {
      id,
      name: id,
      kind: id === 'clip' ? 'video' : id === 'bell' ? 'audio' : 'image',
      ...(id === 'clock' ? { countdown: {} } : {}),
    },
  ]),
) as unknown as Record<string, Media>;

const NEXT = { backgroundFromNext: true };
const made = (id: string, slides: object[], over: object = {}) =>
  Presentation.parse({
    id,
    title: id,
    kind: 'slides',
    sections: [
      {
        id: 's',
        label: 'S',
        short: 'S',
        slides: slides.map((s, i) => ({ id: `${id}${i}`, objects: [], ...s })),
      },
    ],
    ...over,
  });
const decks: Record<string, Presentation> = {};
const deck = (id: string, slides: object[], over: object = {}) => (decks[id] = made(id, slides, over));

deck('song', [{}, {}], { backgroundMediaId: 'sea' });
deck('last', [{}], { backgroundMediaId: 'hills' });
deck('plain', [{}]);
deck('lead', [NEXT]);
deck('leads', [NEXT, NEXT]);
deck('within', [NEXT, { backgroundMediaId: 'hills' }, NEXT, {}]);
deck('clears', [{ clearBackground: true }]);
deck('hides', [{ hidden: true, backgroundMediaId: 'hills' }, {}], { backgroundMediaId: 'sea' });
deck('own', [{ ...NEXT, backgroundMediaId: 'chosen' }]);
deck('shared', [NEXT, {}], { backgroundMediaId: 'chosen' });
deck('counts', [{ backgroundMediaId: 'clock' }]);

const show = (presentationId: string, over: object = {}) => ({
  kind: 'presentation',
  presentationId,
  ...over,
});
const loop = (...entries: object[]): object => ({
  kind: 'loop',
  defaultSlideMs: 5000,
  entries: entries.map((e, i) => ({ id: `e${i}`, ...e })),
});
const cuesOf = (...items: object[]): Cue[] =>
  expandCues({
    playlist: Playlist.parse({ id: 'p', name: 'P', items: items.map((it, i) => ({ id: `i${i}`, ...it })) }),
    presentations: decks,
    media,
  });
/** What each cue says of the background: the picture, 'clear', or nothing. */
const says = (...items: object[]) =>
  cuesOf(...items).map((c) => (c.clearBackground ? 'clear' : c.backgroundMediaId));

describe('a slide that shows the next slide’s background, in a service', () => {
  it('takes it from the slide after it, in its deck or in the next item', () => {
    expect(says(show('within'))).toEqual(['hills', 'hills', undefined, undefined]);
    expect(says(show('lead'), show('song'))).toEqual(['sea', 'sea', 'sea']);
    // The slide is drawn without the colour it was imported on, as under an item's Background.
    const [lead, song] = cuesOf(show('lead'), show('song'));
    expect(lead).toMatchObject({ backgroundFromNext: true, backgroundOverride: true });
    expect(song).not.toHaveProperty('backgroundFromNext');
    expect(song).not.toHaveProperty('backgroundOverride');
  });

  it('one after another show what the last of them does', () => {
    expect(says(show('leads'), show('lead'), show('last'))).toEqual(Array(4).fill('hills'));
  });

  it('shows what it would by itself where the next slide brings nothing', () => {
    expect(says(show('lead'), show('plain'))).toEqual([undefined, undefined]);
    expect(says(show('lead'))).toEqual([undefined]);
    // The deck's own, or the item's Background.
    expect(says(show('shared'))).toEqual(['chosen', 'chosen']);
    expect(says(show('lead', { backgroundMediaId: 'chosen' }), show('plain'))).toEqual(['chosen', undefined]);
    // A video, a picture and a timer are no slides; a drawn countdown belongs to the slide it is on.
    const clip = { kind: 'media', mediaId: 'clip' };
    const photo = { kind: 'media', mediaId: 'photo' };
    const timer = { kind: 'timer', timer: { kind: 'countdownFor', lengthMs: 60_000 }, mediaId: 'clock' };
    for (const between of [clip, photo, timer])
      expect(says(show('lead'), between, show('song'))[0]).toBeUndefined();
    expect(says(show('lead'), show('counts'))).toEqual([undefined, 'clock']);
  });

  it('clears the background where the next slide does', () => {
    expect(says(show('lead'), show('clears'))).toEqual(['clear', 'clear']);
    expect(cuesOf(show('lead'), show('clears'))[0]).not.toHaveProperty('backgroundOverride');
  });

  it('goes before the deck’s and the item’s background, and after its own', () => {
    expect(says(show('shared', { backgroundMediaId: 'hills' }), show('song'))[0]).toBe('hills');
    deck('ends', [{}, NEXT], { backgroundMediaId: 'chosen' });
    expect(says(show('ends'), show('song'))).toEqual(['chosen', 'sea', 'sea', 'sea']);
    expect(says(show('ends', { backgroundMediaId: 'hills' }), show('song'))).toEqual([
      'hills',
      'sea',
      'sea',
      'sea',
    ]);
    const [own] = cuesOf(show('own'), show('song'));
    expect(own).toMatchObject({ backgroundMediaId: 'chosen' });
    expect(own).not.toHaveProperty('backgroundFromNext');
  });

  it('passes over hidden slides, skipped items, headings and trigger rows, as Next does', () => {
    expect(says(show('lead'), show('hides'))).toEqual(['sea', 'hills', 'sea']);
    expect(says(show('lead'), show('last', { skipped: true }), show('song'))[0]).toBe('sea');
    const heading = { kind: 'header', title: 'Worship' };
    const row = { kind: 'trigger', title: 'Lights', actions: [{ do: 'clear', what: 'messages' }] };
    expect(says(show('lead'), heading, row, show('song'))[0]).toBe('sea');
    // A sound leaves the screens as they are, as a trigger row does.
    expect(says(show('lead'), { kind: 'media', mediaId: 'bell' }, show('song'))[0]).toBe('sea');
    // Shown by a jump, a hidden slide and a slide of a skipped item look ahead as well.
    deck('hidden', [{ ...NEXT, hidden: true }, {}]);
    expect(says(show('hidden'), show('song'))).toEqual([undefined, undefined, 'sea', 'sea']);
    expect(says(show('lead', { skipped: true }), show('song'))[0]).toBe('sea');
    // A GO to a slide of a skipped item takes the item back in: it looks at the rest of its own item first.
    expect(says(show('within', { skipped: true }), show('song'))).toEqual([
      ...['hills', 'hills', undefined, undefined],
      ...['sea', 'sea'],
    ]);
    deck('ends', [{}, NEXT]);
    expect(says(show('ends', { skipped: true }), show('song'))[1]).toBe('sea');
  });

  it('in a deck with songs it shows the song’s background where a slide without one clears it', () => {
    const verse = {
      backgroundMediaId: 'sea',
      song: {
        of: 'g',
        rev: 1,
        title: 'Grace',
        use: 'u',
        part: 'v1',
        key: 'k',
        code: 'V1',
        label: 'Verse 1',
        n: 0,
      },
    };
    deck('service', [{}, NEXT, verse, {}]);
    expect(says(show('service'))).toEqual(['clear', 'sea', 'sea', 'clear']);
  });

  it('a loop plays round: its last slide looks at its first', () => {
    deck('ends', [{}, NEXT]);
    expect(says(show('last'), loop(show('song'), show('ends')), show('last'))).toEqual([
      'hills',
      'sea',
      'sea',
      undefined,
      'sea',
      'hills',
    ]);
    // Past a video it shows what it would by itself, and a loop of nothing else shows nothing.
    const clip = { kind: 'media', mediaId: 'clip' };
    expect(says(loop(clip, show('song'), show('lead')))).toEqual([undefined, 'sea', 'sea', undefined]);
    expect(says(loop(show('leads'), show('lead')), show('song'))).toEqual([...Array(3), 'sea', 'sea']);
    // A hidden slide of it is not in the round, and looks at the one after it.
    deck('middle', [{}, { ...NEXT, hidden: true }, { backgroundMediaId: 'hills' }]);
    expect(says(loop(show('middle')))).toEqual([undefined, 'hills', 'hills']);
  });

  it('is worked out again when what follows changes, though its own deck is as it was', () => {
    const bytes = (p: Presentation) => new TextEncoder().encode(JSON.stringify(p));
    const pair = (after: Presentation) =>
      unreadDecks([
        ['lead', bytes(decks.lead!)],
        ['after', bytes(after)],
      ]);
    const playlist = Playlist.parse({
      id: 'p',
      name: 'P',
      items: [show('lead'), show('after')].map((it, i) => ({ id: `i${i}`, ...it })),
    });
    const was = { playlist, presentations: pair(made('after', [{}], { backgroundMediaId: 'sea' })), media };
    const cues = expandCues(was);
    expect(cues.map((c) => c.backgroundMediaId)).toEqual(['sea', 'sea']);
    // The same lead-in, never read again by anything else, before another deck.
    const lead = Object.getOwnPropertyDescriptor(was.presentations, 'lead')!;
    const after = Object.getOwnPropertyDescriptor(
      pair(made('after', [{}], { backgroundMediaId: 'hills' })),
      'after',
    )!;
    const presentations = Object.defineProperties({}, { lead, after }) as Record<string, Presentation>;
    const now = expandCues({ playlist, presentations, media }, { resolved: was, cues });
    expect(now.map((c) => c.backgroundMediaId)).toEqual(['hills', 'hills']);
  });

  it('is one pass over the cues', () => {
    // 20,000 lead-ins before one slide with a background: each asks once what the picture it takes is.
    const [lead] = cuesOf(show('lead'));
    const [last] = cuesOf(show('last'));
    const cues = Array.from({ length: 20_000 }, (_, index) => ({ ...lead!, index }));
    cues.push({ ...last!, index: cues.length, itemId: 'end' });
    let asked = 0;
    const counted = (id: string) => {
      asked++;
      return media[id];
    };
    const out = withNextBackgrounds(cues, counted);
    expect(asked).toBe(20_000);
    expect(new Set(out.map((c) => c.backgroundMediaId))).toEqual(new Set(['hills']));
    // And in a loop, round which they look.
    asked = 0;
    const round = cues.map((c) => ({ ...c, itemId: 'loop', autoAdvanceMs: 5000 }));
    round.unshift({ ...lead!, index: -1, itemId: 'loop', autoAdvanceMs: 5000 });
    withNextBackgrounds(round, counted);
    expect(asked).toBe(20_001);
  });
});

describe('shownBackground: a slide in its deck alone', () => {
  const of = (p: Presentation) => p.sections[0]!.slides.map((s) => shownBackground(p, s));
  it('its own, else the next slide’s for one that asks, else the deck’s', () => {
    expect(of(decks.within!)).toEqual(['hills', 'hills', undefined, undefined]);
    expect(of(decks.shared!)).toEqual(['chosen', 'chosen']);
    expect(of(decks.own!)).toEqual(['chosen']);
    // The last slide of a deck has none after it here; in a service it looks at the next item.
    expect(of(decks.lead!)).toEqual([undefined]);
    expect(of(made('d', [NEXT, NEXT, { backgroundMediaId: 'sea' }], { backgroundMediaId: 'hills' }))).toEqual(
      ['sea', 'sea', 'sea'],
    );
  });
  it('passes over a hidden slide, and shows none where the next slide or it clears the background', () => {
    const hid = made('d', [NEXT, { hidden: true, backgroundMediaId: 'sea' }, { backgroundMediaId: 'hills' }]);
    expect(of(hid)).toEqual(['hills', 'sea', 'hills']);
    const shared = { backgroundMediaId: 'chosen' };
    expect(of(made('d', [NEXT, { clearBackground: true }], shared))).toEqual([undefined, undefined]);
    expect(of(made('d', [{ clearBackground: true }, {}], shared))).toEqual([undefined, 'chosen']);
  });
  it('reads a slide that is not of the deck by what it says itself', () => {
    const other = Slide.parse({ id: 'x', objects: [], ...NEXT });
    expect(shownBackground(decks.song!, other)).toBe('sea');
    expect(shownBackground({ sections: [] }, { id: 'x', backgroundFromNext: true })).toBeUndefined();
  });
});
