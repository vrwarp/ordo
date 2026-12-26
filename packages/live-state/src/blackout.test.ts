import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  type LiveState,
  lyricSlide,
  type Media,
  type Presentation,
  type ResolvedPlaylist,
} from '@ordo/domain';
import { actionToEvent } from './actions.ts';
import { autoAdvance, isLiveEventShape, isLiveStateShape, reduce, reduceAll, initialState } from './index.ts';
import { checkInvariants } from './invariants.ts';

/** Black that comes back (design/31 W7): the screens are covered, and everything under the cover goes on. */

const f = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const deck = (id: string, kind: Presentation['kind'], n: number): Presentation => ({
  id,
  rev: 1,
  title: id,
  kind,
  meta: { tags: [] },
  sections: [
    {
      id: `${id}-s`,
      label: 'S',
      short: 'S',
      slides: Array.from({ length: n }, (_, i) => ({
        ...lyricSlide(`${id} ${i}`, DEFAULT_THEME),
        id: `${id}-${i}`,
      })),
    },
  ],
  arrangements: [],
  ...(kind === 'loop' ? { loop: { defaultSlideMs: 5000 } } : {}),
  archived: false,
});
const clip: Media = {
  id: 'clip',
  rev: 1,
  name: 'clip',
  tags: [],
  kind: 'video',
  original: f,
  delivery: f,
  state: 'ready',
  loop: false,
  isBackground: false,
};
/** Cues: 0-1 a loop, 2-3 slides, 4 a video that goes on by itself, 5 slides, 6 an item that turns the screens black. */
const resolved = {
  playlist: {
    id: 'pl',
    rev: 1,
    name: 'pl',
    items: [
      { id: 'i0', kind: 'presentation', presentationId: 'loop' },
      { id: 'i1', kind: 'presentation', presentationId: 'a' },
      { id: 'i2', kind: 'media', mediaId: 'clip', onEnd: 'advance' },
      { id: 'i3', kind: 'presentation', presentationId: 'b' },
      { id: 'i4', kind: 'action', action: 'toggleBlack' },
    ],
  },
  presentations: { loop: deck('loop', 'loop', 2), a: deck('a', 'slides', 2), b: deck('b', 'slides', 1) },
  media: { clip },
  fonts: [],
  manifestId: 'm',
} as unknown as ResolvedPlaylist;

const at = (cueIndex: number): LiveState =>
  reduceAll(initialState(), [
    { k: 'goLive', resolved },
    { k: 'go', cueIndex, at: 1000 },
  ]);
const press = (s: LiveState, t: number) => reduce(s, actionToEvent(s, { id: 'toggleBlack' }, t)!);
const rest = ({ blackout: _, seq: __, ...s }: LiveState) => s;

describe('black that comes back', () => {
  it('covers the screens and, pressed again, leaves everything as it was', () => {
    const was = at(4);
    const black = press(was, 2000);
    expect(black.blackout).toBe(true);
    // The video under it plays on: nothing but the cover changed.
    expect(rest(black)).toEqual(rest(was));
    expect(checkInvariants(black)).toEqual([]);
    const back = press(black, 3000);
    expect('blackout' in back).toBe(false);
    expect(rest(back)).toEqual(rest(was));
  });
  it('ends when somebody goes to a slide', () => {
    const black = press(at(2), 2000);
    for (const e of [
      { k: 'next', at: 3000 },
      { k: 'go', cueIndex: 2, at: 3000 },
      { k: 'goToSection', sectionIndex: 0, at: 3000 },
    ] as const)
      expect(reduce(black, e).blackout).toBeUndefined();
  });
  it('stays while a loop turns its slides, and ends with the Next that leaves the loop', () => {
    const black = press(at(0), 2000);
    const turn = autoAdvance(black)!;
    const turned = reduce(black, { k: 'go', cueIndex: turn.target, at: turn.dueAt });
    expect(turned).toMatchObject({ live: 1, blackout: true });
    expect(reduce(turned, { k: 'next', at: 9000 })).toMatchObject({ live: 2 });
    expect(reduce(turned, { k: 'next', at: 9000 }).blackout).toBeUndefined();
  });
  it('stays when a video ends and the next slide comes by itself', () => {
    const black = press(at(4), 2000);
    expect(reduce(black, { k: 'media.ended', cueIndex: 4, at: 9000 })).toMatchObject({
      live: 5,
      blackout: true,
    });
  });
  it('gives way to Clear all, to the logo and to the end of the service', () => {
    const black = press(at(2), 2000);
    for (const e of [
      { k: 'clear', layer: 'all', at: 3000 },
      { k: 'logo', at: 3000 },
      { k: 'endService', at: 3000 },
      { k: 'goLive', resolved },
    ] as const)
      expect(reduce(black, e).blackout).toBeUndefined();
    // The words can be hidden under it.
    expect(reduce(black, { k: 'blankText', at: 3000 })).toMatchObject({ blankText: true, blackout: true });
  });
  it('is what a playlist item can do, whatever was so before', () => {
    expect(reduce(at(5), { k: 'next', at: 3000 })).toMatchObject({ live: 6, blackout: true });
    expect(reduce(press(at(5), 2000), { k: 'next', at: 3000 }).blackout).toBe(true);
  });
  it('is nothing without a service', () => {
    const idle = initialState();
    expect(reduce(idle, { k: 'blackout', on: true, at: 1 }).blackout).toBeUndefined();
    expect(checkInvariants({ ...idle, blackout: true })).toEqual(['idle state has blackout']);
    expect(isLiveStateShape({ ...idle, blackout: 1 })).toBe(false);
    expect(isLiveEventShape({ k: 'blackout', at: 1, on: 1 })).toBe(false);
    expect(isLiveEventShape({ k: 'blackout', at: 1 })).toBe(true);
  });
});
