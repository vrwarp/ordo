/** design/37 §4: a loop of decks, videos and pictures in the reducer. */
import type { LiveEvent, LiveState, Media, PlaylistItem, Presentation, ResolvedPlaylist } from '@ordo/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { autoAdvance, initialState, reduce } from './index.ts';
import { checkInvariants } from './invariants.ts';

const f = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const file = (id: string, kind: Media['kind'], over: Partial<Media> = {}): Media => ({
  id,
  rev: 1,
  name: id,
  tags: [],
  kind,
  original: f,
  delivery: f,
  state: 'ready',
  loop: false,
  isBackground: false,
  ...over,
});
const deck = (id: string, n: number, over: Partial<Presentation> = {}): Presentation => ({
  id,
  rev: 1,
  title: id,
  kind: 'slides',
  meta: { tags: [] },
  sections: [
    {
      id: `${id}-s`,
      label: 'S',
      short: 'S',
      slides: Array.from({ length: n }, (_, i) => ({ id: `${id}${i + 1}`, objects: [] })),
    },
  ],
  arrangements: [],
  archived: false,
  ...over,
});

/** 0 a1, 1 a2, 2 film (sound), 3 pic, 4 b1 — then 5 a1 by hand, 6 a2. */
const LOOP = {
  id: 'L',
  kind: 'loop',
  defaultSlideMs: 5000,
  audioMediaId: 'music',
  countdownTimer: { kind: 'countdownTo', timeOfDay: '10:00' },
  entries: [
    { id: 'e1', kind: 'presentation', presentationId: 'a' },
    { id: 'e2', kind: 'media', mediaId: 'film' },
    { id: 'e3', kind: 'media', mediaId: 'pic' },
    { id: 'e4', kind: 'presentation', presentationId: 'b' },
  ],
} as PlaylistItem;
const resolved = (items: PlaylistItem[]): ResolvedPlaylist =>
  ({
    playlist: { id: 'pl', rev: 1, name: 'P', items },
    presentations: { a: deck('a', 2, { backgroundMediaId: 'bg' }), b: deck('b', 1) },
    media: {
      music: file('music', 'audio'),
      bg: file('bg', 'image'),
      film: file('film', 'video', { durationMs: 20_000, audio: { gainDb: 0 } }),
      pic: file('pic', 'image'),
    },
    manifestId: 'm',
  }) as unknown as ResolvedPlaylist;
const live = (items: PlaylistItem[] = [LOOP, { id: 'p', kind: 'presentation', presentationId: 'a' }]) =>
  reduce(initialState(), { k: 'goLive', resolved: resolved(items), at: 1 } as LiveEvent);
const run = (s: LiveState, ...es: LiveEvent[]): LiveState =>
  es.reduce((x, e) => {
    const y = reduce(x, e);
    expect(checkInvariants(y)).toEqual([]);
    return y;
  }, s);
const go = (cueIndex: number, at: number): LiveEvent => ({ k: 'go', cueIndex, at });

describe('a loop going round', () => {
  it('goes through every entry and starts over', () => {
    let s = run(live(), go(0, 1000));
    const seen = [s.live];
    for (let i = 0; i < 5; i++) {
      const next = autoAdvance(s)!;
      s = run(s, go(next.target, next.dueAt));
      seen.push(s.live);
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 0]);
  });
  it('moves on when a video ends, and at the latest after its length', () => {
    const s = run(live(), go(2, 1000));
    expect(autoAdvance(s)).toEqual({ dueAt: 23_000, target: 3 });
    expect(run(s, { k: 'media.ended', cueIndex: 2, at: 21_000, startedAt: 1000 }).live).toBe(3);
  });
  it('waits for a paused video', () => {
    const s = run(live(), go(2, 1000), { k: 'media.pause', at: 2000 } as LiveEvent);
    expect(s.layers.media.content?.state).toBe('paused');
    expect(autoAdvance(s)).toBeNull();
    const on = run(s, { k: 'media.play', at: 12_000 } as LiveEvent);
    expect(autoAdvance(on)?.dueAt).toBe(33_000);
  });
  it('a loop of one video plays it again, and a late report of the round before changes nothing', () => {
    const one = { ...LOOP, entries: [{ id: 'e', kind: 'media', mediaId: 'film' }] } as PlaylistItem;
    const s = run(live([one]), go(0, 1000), { k: 'media.ended', cueIndex: 0, at: 21_000, startedAt: 1000 });
    expect(s.layers.media.content).toMatchObject({ state: 'playing', startedAt: 21_000 });
    const late = run(s, { k: 'media.ended', cueIndex: 0, at: 21_100, startedAt: 1000 });
    expect(late.layers.media).toEqual(s.layers.media);
  });
  it('the last entry being a video, the first comes after it', () => {
    const last = {
      ...LOOP,
      entries: [
        (LOOP as never as { entries: unknown[] }).entries[0],
        { id: 'e', kind: 'media', mediaId: 'film' },
      ],
    } as PlaylistItem;
    const s = run(live([last]), go(2, 1000), { k: 'media.ended', cueIndex: 2, at: 21_000 });
    expect(s.live).toBe(0);
  });
  it('Next leaves the loop', () => {
    expect(run(live(), go(1, 1000), { k: 'next', at: 2000 }).live).toBe(5);
  });
});

describe('the loop’s music', () => {
  const music = (s: LiveState) => s.audio.content;
  it('plays on from round to round without beginning again', () => {
    let s = run(live(), go(3, 1000), go(4, 6000), go(0, 11_000), go(1, 16_000));
    expect(music(s)).toMatchObject({ mediaId: 'music', state: 'playing', startedAt: 1000 });
    s = run(s, { k: 'next', at: 17_000 });
    expect(music(s)).toBeNull();
  });
  it('waits while a video with sound plays, then goes on where it was', () => {
    let s = run(live(), go(1, 1000), go(2, 6000));
    expect(music(s)).toMatchObject({ state: 'paused', positionMs: 5000, waits: true });
    s = run(s, go(3, 26_000));
    expect(music(s)).toMatchObject({ state: 'playing', startedAt: 21_000 });
    expect(music(s)?.waits).toBeUndefined();
  });
  it('stays paused when the operator paused it', () => {
    const s = run(
      live(),
      go(0, 1000),
      { k: 'media.pause', at: 2000 } as LiveEvent,
      go(1, 6000),
      go(2, 7000),
      go(3, 27_000),
    );
    expect(music(s)?.state).toBe('paused');
  });
});

describe('what else counts by the loop', () => {
  it('a deck without a background shows that of the deck before it, as between items', () => {
    const s = run(live(), go(1, 1000));
    expect(s.layers.background.content?.mediaId).toBe('bg');
    expect(run(s, go(4, 2000)).layers.background).toBe(s.layers.background);
    // Started there, nothing runs.
    expect(run(live(), go(4, 1000)).layers.background.content).toBeNull();
  });
  it('the countdown runs through and leaves with the loop', () => {
    let s = run(live(), go(2, 1000));
    expect(s.props.countdownTimerId).toBe('L-timer');
    const { startedAt } = s.timers['L-timer']!;
    s = run(s, go(3, 21_000), go(4, 26_000), go(0, 31_000));
    expect(s.timers['L-timer']!.startedAt).toBe(startedAt);
    expect(s.props.countdownTimerId).toBe('L-timer');
    expect(run(s, go(5, 32_000)).props.countdownTimerId).toBeUndefined();
  });
  it('the same deck by hand does not move on', () => {
    expect(autoAdvance(run(live(), go(5, 1000)))).toBeNull();
  });
  it('slides are hidden in one deck of it, by its entry', () => {
    const s = run(live(), go(0, 1000), {
      k: 'item.hideSlides',
      itemId: 'e1',
      hiddenSlides: ['a2'],
      at: 2000,
    } as LiveEvent);
    expect(s.cues.map((c) => !!c.hidden)).toEqual([false, true, false, false, false, false, false]);
    expect(autoAdvance(s)?.target).toBe(2);
  });
  it('any run of events keeps the state sound', () => {
    const ev = fc.oneof(
      fc.integer({ min: 0, max: 6 }).map((cueIndex) => ({ k: 'go', cueIndex })),
      fc.constantFrom('next', 'prev', 'media.pause', 'media.play', 'logo').map((k) => ({ k })),
      fc.integer({ min: 0, max: 6 }).map((cueIndex) => ({ k: 'media.ended', cueIndex })),
      fc.record({
        k: fc.constant('item.hideSlides'),
        itemId: fc.constantFrom('e1', 'e4', 'p'),
        hiddenSlides: fc.subarray(['a1', 'a2', 'b1']),
      }),
    );
    fc.assert(
      fc.property(fc.array(ev, { maxLength: 25 }), (es) => {
        run(live(), ...es.map((e, i) => ({ ...e, at: 1000 + i * 700 }) as unknown as LiveEvent));
      }),
    );
  });
});
