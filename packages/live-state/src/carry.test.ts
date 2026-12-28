import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type LiveEvent,
  type LiveState,
  type Media,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
  type SlideObject,
  shownPresentations,
} from '@ordo/domain';
import { autoAdvance, initialState, isLiveEventShape, isLiveStateShape, reduce, reduceAll } from './index.ts';
import { checkInvariants } from './invariants.ts';

/** **Update show** (design/31 W7): a deck's newer version taken while it is shown. */

const f = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const media = (id: string, kind: Media['kind']): Media => ({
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
});
const MEDIA = { clip: media('clip', 'video'), song: media('song', 'audio'), hill: media('hill', 'image') };
type Spec = {
  id: string;
  v?: number;
  hidden?: boolean;
  clip?: boolean;
  song?: number;
  bg?: boolean;
  clicks?: number;
  ms?: number;
};
const box = (id: string) =>
  ({
    id,
    type: 'shape',
    shape: 'rect',
    box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
    fill: { r: 1, g: 1, b: 1, a: 1 },
  }) as unknown as SlideObject;
const slide = ({ id, v = 1, hidden, clip, song, bg, clicks = 0, ms }: Spec): Slide => ({
  id,
  notes: `${id} v${v}`,
  objects: clip
    ? [
        {
          id: `${id}-o`,
          type: 'image',
          box: { x: 0, y: 0, w: 800, h: 450, rotation: 0 },
          mediaId: 'clip',
          fit: 'contain',
          opacity: 1,
          radius: 0,
          play: { mediaId: 'clip' },
        } as SlideObject,
      ]
    : Array.from({ length: clicks }, (_, i) => box(`${id}-c${i}`)),
  ...(clicks && !clip
    ? {
        build: Array.from({ length: clicks }, (_, i) => ({
          start: 'click' as const,
          ms: 500,
          effect: 'fade' as const,
          target: { objectId: `${id}-c${i}` },
        })),
      }
    : {}),
  ...(ms ? { durationMs: ms } : {}),
  ...(hidden ? { hidden } : {}),
  ...(song ? { audio: { mediaId: 'song', slides: song } } : {}),
  ...(bg ? { backgroundMediaId: 'hill' } : {}),
});
/** The deck of these slides as version `rev`; only the files it uses, as a show is resolved. */
function show(rev: number, specs: Spec[]): ResolvedPlaylist {
  const deck: Presentation = {
    id: 'talk',
    rev,
    title: 'talk',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: 'S', short: 'S', slides: specs.map(slide) }],
    arrangements: [],
    archived: false,
  };
  const uses = {
    clip: specs.some((s) => s.clip),
    song: specs.some((s) => s.song),
    hill: specs.some((s) => s.bg),
  };
  return {
    playlist: {
      id: 'show:talk',
      rev: 1,
      name: 'talk',
      items: [{ id: 'deck', kind: 'presentation', presentationId: 'talk', clicks: true }],
    },
    presentations: { talk: deck },
    media: Object.fromEntries(Object.entries(MEDIA).filter(([id]) => uses[id as keyof typeof uses])),
    fonts: [],
    looks: [],
    files: [],
    manifestId: `m${rev}`,
  };
}
const S = (ids: string, over: Record<string, Partial<Spec>> = {}): Spec[] =>
  [...ids].map((id) => ({ id, ...over[id] }));
const on = (specs: Spec[], cueIndex: number, ...more: LiveEvent[]): LiveState =>
  reduceAll(initialState(), [
    { k: 'goLive', resolved: show(1, specs) },
    { k: 'go', cueIndex, at: 1000 },
    ...more,
  ]);
const update = (s: LiveState, specs: Spec[], rev = 2): LiveState => {
  const out = reduce(s, { k: 'goLive', resolved: show(rev, specs), keep: true, at: 5000 });
  expect(checkInvariants(out)).toEqual([]);
  return out;
};
const next = (s: LiveState) => reduce(s, { k: 'next', at: 6000 });
const prev = (s: LiveState) => reduce(s, { k: 'prev', at: 6000 });
const shown = (s: LiveState) => {
  const c = s.layers.slide.content;
  return shownPresentations(s, c?.cueIndex ?? -1)?.talk?.sections[0]?.slides.find((x) => x.id === c?.slideId)
    ?.notes;
};

describe('a newer version of the deck, taken while it is shown', () => {
  it('leaves the slide on air as it is, and shows the newer ones from the next', () => {
    const s = update(on(S('abc'), 1), S('axbc', { b: { v: 2 }, c: { v: 2 } }));
    expect(s).toMatchObject({ live: 2, armed: 3, held: { cueIndex: 1, manifestId: 'm1' } });
    expect(shown(s)).toBe('b v1');
    expect(shown(next(s))).toBe('c v2');
    expect(next(s).held).toBeUndefined();
    // Back to it, it is the newer one too.
    expect(shown(prev(next(s)))).toBe('b v2');
    expect(shown(prev(s))).toBe('x v1');
  });
  it('shows the newer slide at once when it is gone to', () => {
    const s = update(on(S('abc'), 1), S('abc', { b: { v: 2 } }));
    const now = reduce(s, { k: 'go', cueIndex: 1, at: 6000 });
    expect(shown(now)).toBe('b v2');
    expect(now.held).toBeUndefined();
  });
  it('keeps a deleted slide up until somebody moves on, to the slide after it or the one before', () => {
    const s = update(on(S('abcd'), 1), S('acd', { c: { v: 2 } }));
    expect(s).toMatchObject({ live: 3, armed: 1, held: { gone: 1 } });
    expect(shown(s)).toBe('b v1');
    expect(shown(next(s))).toBe('c v2');
    expect(next(s).cues).toHaveLength(3);
    expect(shown(prev(s))).toBe('a v1');
    // It cannot be gone to again: the deck has it no longer.
    expect(reduce(s, { k: 'go', cueIndex: 3, at: 6000 })).toMatchObject({ live: 3, held: { gone: 1 } });
  });
  it.each([
    ['the last', 'abc', 2, 'ab', undefined, 'b v1'],
    ['the first', 'abc', 0, 'bc', 'b v1', undefined],
    ['every one', 'ab', 0, '', undefined, undefined],
    ['those around it too', 'abcde', 2, 'ae', 'e v1', 'a v1'],
  ])('a deleted slide that was %s', (_, was, live, now, after, before) => {
    const s = update(on(S(was), live), S(now));
    const up = shown(s);
    expect(shown(next(s))).toBe(after ?? up);
    expect(shown(prev(s))).toBe(before ?? up);
  });
  it('taken again before anybody moved: the slide on air is still the first version', () => {
    const once = update(on(S('abc'), 1), S('abc', { b: { v: 2 } }));
    const twice = update(once, S('xabc', { b: { v: 3 } }), 3);
    expect(shown(twice)).toBe('b v1');
    expect(twice).toMatchObject({ live: 2, held: { cueIndex: 1, manifestId: 'm1' } });
    // Deleted, and brought back.
    const gone = update(twice, S('xac'), 4);
    expect(gone.held?.gone).toBe(2);
    const goneOn = update(gone, S('xaycd'), 5);
    expect(shown(goneOn)).toBe('b v1');
    expect(shown(next(goneOn))).toBe('c v1');
    const back = update(gone, S('xabc', { b: { v: 5 } }), 6);
    expect(back.held).toMatchObject({ cueIndex: 1 });
    expect(back.held?.gone).toBeUndefined();
    expect(shown(back)).toBe('b v1');
  });
  it('plays its video and its sound on, wherever the slide is now, with their files', () => {
    const was = on(S('abcd', { b: { clip: true, song: 2, bg: true } }), 1);
    // The newer slide has none of the three; the one on air still plays.
    const s = update(was, S('xabcd'));
    expect(s.layers.media).toMatchObject({
      content: { cueIndex: 2, startedAt: 1000, state: 'playing' },
      at: 1000,
    });
    expect(s.audio).toMatchObject({ content: { cueIndex: 2, keyCue: 1, untilCue: 2, startedAt: 1000 } });
    expect(Object.keys(s.resolved!.media).sort()).toEqual(['clip', 'hill', 'song']);
    const on2 = next(s);
    expect([on2.layers.media.content, on2.audio.content]).toEqual([null, null]);
    expect(checkInvariants(on2)).toEqual([]);
    const now = reduce(s, { k: 'go', cueIndex: 2, at: 6000 });
    expect([now.layers.media.content, now.audio.content]).toEqual([null, null]);
  });
  it('goes on with a sound from an earlier slide as long as the newer deck does', () => {
    const was = on(S('abcd', { a: { song: 3 } }), 0, { k: 'next', at: 2000 });
    const s = update(was, S('axbcd', { a: { song: 4 } }));
    expect(s.audio.content).toMatchObject({ cueIndex: 0, untilCue: 3, startedAt: 1000 });
    expect(next(s).audio.content).not.toBeNull();
    expect(next(next(s)).audio.content).toBeNull();
    expect(update(was, S('bcd')).audio.content).toBeNull();
    // On a deleted slide it is heard too, also where it now ends just before it, but not where it ended earlier.
    const third = on(S('abcd', { a: { song: 3 } }), 0, { k: 'go', cueIndex: 2, at: 2000 });
    expect(update(third, S('abd', { a: { song: 2 } })).audio.content).toMatchObject({ untilCue: 1 });
    expect(update(third, S('abd', { a: { song: 1 } })).audio.content).toBeNull();
    expect(update(was, S('acd', { a: { song: 3 } })).audio.content).toMatchObject({ untilCue: 2 });
  });
  it('keeps what the speaker set: black, hidden words, a timer', () => {
    const s = update(
      on(
        S('ab'),
        0,
        { k: 'timer.start', timerId: 't', at: 1500 },
        { k: 'stageTimer.start', lengthMs: 60_000, warn: true, at: 1500 },
        { k: 'blankText', on: true, at: 2000 },
        { k: 'blackout', on: true, at: 2000 },
      ),
      S('ab', { a: { v: 2 } }),
    );
    expect(s).toMatchObject({
      blackout: true,
      blankText: true,
      timers: { t: { startedAt: 1500, running: true } },
      stageTimer: { startedAt: 1500, running: true },
    });
    expect(shown(reduce(s, { k: 'blankText', on: false, at: 6000 }))).toBe('a v1');
  });
  it('is all newer when nothing was shown yet, and nothing at all without a show or without a change', () => {
    const armed = reduce(initialState(), { k: 'goLive', resolved: show(1, S('ab')) });
    expect(update(armed, S('xab'))).toMatchObject({ armed: 0, cues: { length: 3 } });
    expect(update(armed, S('xab')).held).toBeUndefined();
    expect(update(initialState(), S('ab')).mode).toBe('idle');
    const s = on(S('ab'), 0);
    expect(update(s, S('xab'), 1).cues).toBe(s.cues);
  });
  it('an ordinary Go live starts empty, as ever', () => {
    const s = update(on(S('ab'), 1), S('ab'));
    expect(reduce(s, { k: 'goLive', resolved: show(3, S('ab')) })).toMatchObject({ armed: 0 });
    expect(reduce(s, { k: 'goLive', resolved: show(3, S('ab')) }).held).toBeUndefined();
    expect(reduce(s, { k: 'endService', at: 9 }).held).toBeUndefined();
  });
  it('is checked where it comes in', () => {
    const e = { k: 'goLive', resolved: show(1, S('a')) };
    expect(isLiveEventShape(e)).toBe(true);
    expect(isLiveEventShape({ ...e, keep: true })).toBe(false);
    expect(isLiveEventShape({ ...e, keep: true, at: 1 })).toBe(true);
    const s = update(on(S('ab'), 1), S('a'));
    expect(isLiveStateShape(structuredClone(s))).toBe(true);
    expect(isLiveStateShape({ ...s, held: { cueIndex: 1 } })).toBe(false);
  });

  it('goes on click by click on the slide on air, as it was, and then to the newer ones', () => {
    const was = on(S('abc', { b: { clicks: 2 } }), 1, { k: 'next', at: 2000 });
    expect(was.step).toEqual({ n: 1, at: 2000 });
    // The newer slide has one click more; a deleted one still has its own.
    for (const now of [S('abc', { b: { v: 2, clicks: 3 } }), S('ac')]) {
      const s = update(was, now);
      expect(s.step).toEqual(was.step);
      const last = next(s);
      expect([shown(last), last.step?.n]).toEqual(['b v1', 2]);
      expect(shown(next(last))).toBe('c v1');
      expect(prev(s)).toMatchObject({ step: { n: 0 }, held: {} });
      expect(shown(prev(prev(s)))).toBe('a v1');
    }
    // Shown now, the newer one has the click that was made, and nothing plays again.
    const s = reduce(update(was, S('abc', { b: { v: 2, clicks: 3 } })), { k: 'go', cueIndex: 1, at: 6000 });
    expect([shown(s), s.step]).toEqual(['b v2', { n: 1, at: 0 }]);
    const fewer = reduce(update(was, S('abc', { b: { v: 2 } })), { k: 'go', cueIndex: 1, at: 6000 });
    expect(fewer.step).toBeUndefined();
  });
  it('a deleted slide whose time is up goes on to the one after it', () => {
    const was = on(S('abc', { b: { ms: 3000 } }), 1);
    expect(autoAdvance(update(was, S('ac')))).toEqual({ dueAt: 4000, target: 1 });
    expect(autoAdvance(update(was, S('a')))).toBeNull();
    expect(autoAdvance(update(was, S('xabc')))).toEqual({ dueAt: 4000, target: 3 });
  });

  it('any updates among any keys: the state is sound, and an update never changes what is seen or plays', () => {
    const spec = fc.record({
      id: fc.constantFrom(...'abcdefgh'),
      v: fc.integer({ min: 1, max: 9 }),
      hidden: fc.boolean(),
      clip: fc.boolean(),
      song: fc.constantFrom(0, 0, 1, 3, 999),
      bg: fc.boolean(),
      clicks: fc.constantFrom(0, 0, 1, 3),
      ms: fc.constantFrom(undefined, 2000),
    });
    const specs = fc.uniqueArray(spec, { selector: (x) => x.id, maxLength: 8 });
    const at = fc.integer({ min: 0, max: 1e6 });
    const step = fc.oneof(
      { weight: 3, arbitrary: specs },
      fc
        .constantFrom(
          'next',
          'prev',
          'nextItem',
          'prevItem',
          'media.play',
          'media.pause',
          'media.restart',
          'logo',
        )
        .chain((k) => at.map((t) => ({ k, at: t }) as LiveEvent)),
      fc.record({ cueIndex: fc.nat(9), at }).map((r): LiveEvent => ({ k: 'go', ...r })),
      fc.record({ cueIndex: fc.nat(9), at }).map((r): LiveEvent => ({ k: 'media.ended', ...r })),
      fc.record({ cueIndex: fc.nat(9), at }).map((r): LiveEvent => ({ k: 'audio.ended', ...r })),
      fc.nat(9).map((cueIndex): LiveEvent => ({ k: 'select', cueIndex })),
      fc.constantFrom('blankText', 'blackout').chain((k) => at.map((t) => ({ k, at: t }) as LiveEvent)),
      fc
        .constantFrom('slide', 'media', 'audio', 'all', 'background')
        .chain((layer) => at.map((t) => ({ k: 'clear', layer, at: t }) as LiveEvent)),
    );
    fc.assert(
      fc.property(specs, fc.array(step, { maxLength: 40 }), (first, steps) => {
        let s = reduce(initialState(), { k: 'goLive', resolved: show(1, first) });
        let rev = 1;
        for (const x of steps) {
          const was = s;
          if (Array.isArray(x)) {
            s = reduce(s, { k: 'goLive', resolved: show(++rev, x), keep: true, at: rev });
            expect(shown(s)).toBe(shown(was));
            expect(s.step).toBe(was.step);
            expect(s.layers.background).toBe(was.layers.background);
            expect(s.layers.media.at).toBe(was.layers.media.at);
            expect(s.layers.media.content?.startedAt).toBe(was.layers.media.content?.startedAt);
            // The slide's own sound is never cut.
            if (was.audio.content?.cueIndex === was.live)
              expect(s.audio.content?.startedAt).toBe(was.audio.content?.startedAt);
          } else s = reduce(s, x);
          expect(checkInvariants(s)).toEqual([]);
        }
      }),
      { numRuns: 1500 },
    );
  });
});
