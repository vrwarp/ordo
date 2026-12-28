import {
  type LiveState,
  liveCountdown,
  type Media,
  manifestFiles,
  type Presentation,
  parseLyrics,
  referencedMediaIds,
  type ResolvedPlaylist,
  songFromParsed,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { initialState, reduceAll } from './index.ts';

/** Drawn countdowns in the live state (design/38): the background layer they lie on, and when it comes and goes. */

const file = (hash: string) => ({ hash, bytes: 1, mime: 'image/png', path: `files/${hash}` });
const picture = (id: string, over: Partial<Media> = {}): Media => ({
  id,
  rev: 1,
  name: id,
  tags: [],
  kind: 'image',
  original: file(`o-${id}`),
  state: 'ready',
  loop: false,
  isBackground: false,
  ...over,
});
const five = (id: string) =>
  picture(id, {
    delivery: file(`base-${id}`),
    countdown: { v: 1, scene: 'tide', seed: 1, lengthMs: 300_000 },
  });

/** A deck of slides with these backgrounds. */
function deck(id: string, ...bgs: (string | undefined)[]): Presentation {
  const p = songFromParsed(parseLyrics('Verse 1\na'), { linesPerSlide: 2 });
  const one = p.sections[0]!.slides[0]!;
  return {
    ...p,
    id,
    kind: 'slides',
    sections: [
      {
        ...p.sections[0]!,
        slides: bgs.map((bg, i) => ({
          ...one,
          id: `${id}-${i}`,
          ...(bg ? { backgroundMediaId: bg } : {}),
        })),
      },
    ],
  };
}

/** Cues: 0–4 the deck (five, five, none, hill, five), 5 the picture, 6 the countdown item, 7–8 the second deck. */
function service(): ResolvedPlaylist {
  const a = deck('a', 'five', 'five', undefined, 'hill', 'five');
  const b = deck('b', undefined, 'five');
  return {
    playlist: {
      id: 'pl',
      rev: 1,
      name: 'Sunday',
      items: [
        // Kept backgrounds run on into the next deck; a countdown never does.
        { id: 'i0', kind: 'presentation', presentationId: 'a', keepBackground: true },
        { id: 'i1', kind: 'media', mediaId: 'photo' },
        { id: 'i2', kind: 'timer', timer: { kind: 'countdownFor', lengthMs: 300_000 }, mediaId: 'ten' },
        { id: 'i3', kind: 'presentation', presentationId: 'b', keepBackground: true },
        { id: 'i4', kind: 'timer', timer: { kind: 'countdownFor', lengthMs: 60_000 } },
      ],
    },
    presentations: { a, b },
    media: { five: five('five'), ten: five('ten'), hill: picture('hill'), photo: picture('photo') },
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm1',
  };
}
const live = (): LiveState =>
  reduceAll(initialState(), [{ k: 'goLive', resolved: service(), at: 0 }]) as LiveState;
const go = (s: LiveState, index: number, at: number) => reduceAll(s, [{ k: 'go', cueIndex: index, at }]);
const shown = (s: LiveState) => [s.layers.background.content?.mediaId, s.layers.background.at];

describe('a drawn countdown on a slide', () => {
  it('goes on over slides that share it, and starts anew when it comes back', () => {
    let s = go(live(), 0, 1000);
    expect(shown(s)).toEqual(['five', 1000]);
    expect(liveCountdown(s, 'UTC')).toMatchObject({ at: 1000, targetMs: 301_000, totalMs: 300_000 });
    s = go(s, 1, 60_000);
    expect(shown(s)).toEqual(['five', 1000]);
    s = go(s, 3, 90_000);
    expect(shown(s)).toEqual(['hill', 90_000]);
    expect(liveCountdown(s, 'UTC')).toBeUndefined();
    s = go(s, 4, 95_000);
    expect(shown(s)).toEqual(['five', 95_000]);
  });

  it('ends with its slide, where another background would run on', () => {
    const s = go(go(live(), 1, 1000), 2, 5000);
    expect(shown(s)).toEqual([undefined, 5000]);
    const kept = go(go(live(), 3, 1000), 2, 5000);
    expect(shown(kept)).toEqual(['hill', 1000]);
  });

  it('ends at the next picture or deck', () => {
    const s = go(live(), 4, 1000);
    expect(shown(go(s, 5, 2000))).toEqual([undefined, 2000]);
    expect(shown(go(s, 7, 2000))).toEqual([undefined, 2000]);
  });
});

describe('the drawing of a countdown', () => {
  it('is another one each time it comes up, and goes on from service to service', () => {
    let s = live();
    expect(s.countdownTurn).toBeUndefined();
    s = go(s, 0, 5_000);
    expect(s.countdownTurn).toBe(6);
    // The next slide with the same one goes on with it; other backgrounds have none.
    s = go(go(s, 1, 6000), 3, 7000);
    expect(s.countdownTurn).toBe(6);
    s = go(s, 4, 8000);
    expect(s.countdownTurn).toBe(7);
    s = go(go(s, 6, 9000), 6, 10_000);
    expect(s.countdownTurn).toBe(9);
    s = reduceAll(s, [
      { k: 'endService', at: 11_000 },
      { k: 'goLive', resolved: service() },
    ]);
    expect(s.countdownTurn).toBe(9);
    expect(go(s, 6, 90_000).countdownTurn).toBe(10);
  });
});

describe('a drawn countdown as an item of the playlist', () => {
  it('takes the screens, without the look’s small countdown, and starts anew with each GO', () => {
    const s = go(go(live(), 3, 1000), 6, 2000);
    expect(shown(s)).toEqual(['ten', 2000]);
    expect(s.layers.slide.content).toBeNull();
    expect(s.props.countdownTimerId).toBeUndefined();
    expect(shown(go(s, 6, 8000))).toEqual(['ten', 8000]);
  });

  it('without a picture is the look’s small countdown, for its length', () => {
    const s = go(live(), 9, 2000);
    expect(s.props.countdownTimerId).toBe('i4');
    expect(s.timers.i4).toMatchObject({ running: true, startedAt: 2000, spec: { lengthMs: 60_000 } });
  });

  it('is among the media a service takes, and the screens keep its picture without numerals', () => {
    const r = service();
    expect(referencedMediaIds(r.playlist, r.presentations)).toContain('ten');
    expect(manifestFiles([r.media.ten!], []).map((f) => f.hash)).toEqual(['base-ten']);
  });
});
