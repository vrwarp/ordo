import {
  type BuildEffect,
  DEFAULT_THEME,
  type LiveEvent,
  lyricSlide,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
} from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { autoAdvance, goIsStep, initialState, isLiveStateShape, reduce, reduceAll } from './index.ts';
import { checkInvariants } from './invariants.ts';

/* The clicks within a slide (design/36): Next makes them before it goes on, Back takes them back. */

const base = lyricSlide('One\nTwo', DEFAULT_THEME);
const click = (ms = 500): BuildEffect => ({
  start: 'click',
  ms,
  effect: 'fade',
  target: { objectId: base.objects[0]!.id },
});
const slide = (id: string, clicks: number, more: Partial<Slide> = {}): Slide => ({
  ...base,
  id,
  ...(clicks ? { build: Array.from({ length: clicks }, () => click()) } : {}),
  ...more,
});

function live(slides: Slide[], clicks = true) {
  const p: Presentation = {
    id: 'p',
    rev: 1,
    title: 'P',
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: 's', label: 'S', short: 'S', slides }],
    arrangements: [],
    archived: false,
  };
  const resolved = {
    playlist: {
      id: 'pl',
      rev: 1,
      name: 'L',
      items: [{ id: 'i', kind: 'presentation', presentationId: 'p', ...(clicks ? { clicks: true } : {}) }],
    },
    presentations: { p },
    media: {},
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm',
  } as unknown as ResolvedPlaylist;
  return reduce(initialState(), { k: 'goLive', resolved });
}
const next = (at: number): LiveEvent => ({ k: 'next', at });
const prev = (at: number): LiveEvent => ({ k: 'prev', at });

describe('clicks within a slide', () => {
  it('Next makes them one by one, then goes to the next slide', () => {
    let s = live([slide('a', 2), slide('b', 0)]);
    const seen: unknown[] = [];
    for (let i = 1; i <= 4; i++) {
      s = reduce(s, next(i * 1000));
      seen.push([s.live, s.step?.n]);
      expect(checkInvariants(s)).toEqual([]);
      expect(isLiveStateShape(s)).toBe(true);
    }
    expect(seen).toEqual([
      [0, 0],
      [0, 1],
      [0, 2],
      [1, undefined],
    ]);
  });
  it('a click leaves the slide layer as it is, so its transition does not start again', () => {
    const s = reduceAll(live([slide('a', 1)]), [next(1000)]);
    const t = reduce(s, next(2000));
    expect(t.layers).toBe(s.layers);
    expect(t.step).toEqual({ n: 1, at: 2000 });
  });
  it('Back takes a click back with nothing playing, then shows the slide before finished', () => {
    let s = reduceAll(
      live([slide('a', 2), slide('b', 1)]),
      [1, 2, 3, 4, 5].map((i) => next(i * 1000)),
    );
    expect([s.live, s.step?.n]).toEqual([1, 1]);
    s = reduce(s, prev(6000));
    expect([s.live, s.step]).toEqual([1, { n: 0, at: 0 }]);
    s = reduce(s, prev(7000));
    expect([s.live, s.step]).toEqual([0, { n: 2, at: 0 }]);
  });
  it('an item without the switch goes slide by slide', () => {
    const s = reduceAll(live([slide('a', 2), slide('b', 0)], false), [next(1), next(2)]);
    expect([s.live, s.step]).toEqual([1, undefined]);
  });
  it('GO is the next click while the armed cue is where Next leads, and the cue the operator picked otherwise', () => {
    const s = reduce(live([slide('a', 2), slide('b', 0), slide('c', 0)]), next(1000));
    expect(goIsStep(s)).toBe(true);
    expect(goIsStep(reduce(s, { k: 'select', cueIndex: 2, at: 1 } as LiveEvent))).toBe(false);
  });
  it('a timed slide moves on once its clicks are made and have played', () => {
    const timed = reduce(
      live([slide('a', 1, { durationMs: 2000 }), slide('b', 0, { durationMs: 2000 })]),
      next(1000),
    );
    expect(autoAdvance(timed)).toBeNull();
    const made = reduce(timed, next(10_000));
    expect(autoAdvance(made)).toEqual({ dueAt: 10_500, target: 1 });
    // The last slide of an item stays.
    expect(autoAdvance(reduce(made, next(11_000)))).toBeNull();
  });
});
