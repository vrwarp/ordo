/**
 * 0.16.0 SO-1: header / divider items in a live service. Never a cue: Next, Prev, Next item, Prev item, onEnd
 * 'advance', skipNextItem and goToItem step over them; goToItem n counts items that are not headers.
 */
import {
  DEFAULT_THEME,
  type LiveState,
  lyricSlide,
  type Media,
  type PlaylistItem,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
} from '@ordo/domain';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { actionToEvent } from './actions.ts';
import { initialState, reduce, reduceAll } from './index.ts';
import { checkInvariants } from './invariants.ts';

const f = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const video: Media = {
  id: 'vid',
  rev: 1,
  name: 'vid',
  tags: [],
  kind: 'video',
  original: f,
  delivery: f,
  state: 'ready',
  loop: false,
  isBackground: false,
};
const slide = (id: string): Slide => {
  const sl = lyricSlide(id, DEFAULT_THEME);
  return { ...sl, id, objects: [{ ...sl.objects[0]!, id: `${id}-t` }], lyricObjectId: `${id}-t` };
};
const song = (id: string, n: number): Presentation => ({
  id,
  rev: 1,
  title: id,
  kind: 'song',
  meta: { tags: [] },
  sections: [
    {
      id: `${id}-s`,
      label: 'V',
      short: 'V',
      slides: Array.from({ length: n }, (_, i) => slide(`${id}-${i}`)),
    },
  ],
  arrangements: [],
  archived: false,
});
const hdr = (id: string): PlaylistItem => ({ id, kind: 'header', title: id });
const P = (id: string, pid: string): PlaylistItem => ({ id, kind: 'presentation', presentationId: pid });
const V = (id: string, onEnd?: 'advance'): PlaylistItem => ({
  id,
  kind: 'media',
  mediaId: 'vid',
  ...(onEnd ? { onEnd } : {}),
});

function resolved(items: PlaylistItem[]): ResolvedPlaylist {
  return {
    playlist: { id: 'pl', rev: 1, name: 'x', items },
    presentations: { a: song('a', 3), b: song('b', 2) },
    media: { vid: video },
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm',
  };
}
const live = (items: PlaylistItem[]): LiveState =>
  reduceAll(initialState(), [{ k: 'goLive', resolved: resolved(items) }]);
const itemOf = (s: LiveState) => (s.live === undefined ? undefined : s.cues[s.live]?.itemId);

describe('header items live', () => {
  const items = [hdr('h1'), P('song', 'a'), hdr('h2'), V('clip'), hdr('h3'), P('song2', 'b')];
  it("Next from the song's last slide lands on the media; never a header", () => {
    let s = reduce(live(items), { k: 'go', cueIndex: 2, at: 1 });
    expect(itemOf(s)).toBe('song');
    s = reduce(s, { k: 'next', at: 2 });
    expect(itemOf(s)).toBe('clip');
    s = reduce(s, { k: 'next', at: 3 });
    expect(itemOf(s)).toBe('song2');
    expect(checkInvariants(s)).toEqual([]);
  });
  it('nextItem / prevItem skip headers', () => {
    let s = reduce(live(items), { k: 'go', cueIndex: 0, at: 1 });
    s = reduce(s, { k: 'nextItem', at: 2 });
    expect(itemOf(s)).toBe('clip');
    s = reduce(s, { k: 'nextItem', at: 3 });
    expect(itemOf(s)).toBe('song2');
    s = reduce(s, { k: 'prevItem', at: 4 });
    expect(itemOf(s)).toBe('clip');
    s = reduce(s, { k: 'prevItem', at: 5 });
    expect(itemOf(s)).toBe('song');
  });
  it('a playlist of only headers goes live with no cue; Next does nothing', () => {
    const s = live([hdr('a'), hdr('b')]);
    expect(s.cues).toEqual([]);
    expect(reduce(s, { k: 'next', at: 1 }).live).toBeUndefined();
  });
  it('skipNextItem skips headers', () => {
    const s = reduce(live(items), { k: 'go', cueIndex: 0, at: 1 });
    expect(actionToEvent(s, { id: 'skipNextItem' }, 2)).toEqual({
      k: 'item.skip',
      itemId: 'clip',
      skipped: true,
    });
  });
  it('item.skip on a header does nothing', () => {
    const s = reduce(live(items), { k: 'go', cueIndex: 0, at: 1 });
    expect(reduce(s, { k: 'item.skip', itemId: 'h2', skipped: true }).resolved).toBe(s.resolved);
  });
  it('goToItem 2 = the second item that is not a header', () => {
    const s = live(items);
    const e = actionToEvent(s, { id: 'goToItem', arg: 2 }, 1);
    expect(e).toMatchObject({ k: 'go' });
    expect(s.cues[(e as { cueIndex: number }).cueIndex]?.itemId).toBe('clip');
    const e3 = actionToEvent(s, { id: 'goToItem', arg: 3 }, 1);
    expect(s.cues[(e3 as { cueIndex: number }).cueIndex]?.itemId).toBe('song2');
  });
  it('without headers goToItem keeps 0.15.0 results for every n', () => {
    const old = (st: LiveState, n: number) => {
      const target = st.cues.filter((c) => c.itemIndex === n - 1 && !c.hidden)[0];
      return target ? { k: 'go', cueIndex: target.index, at: 1 } : null;
    };
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('a', 'b', 'v'), { maxLength: 8 }),
        fc.integer({ min: -2, max: 10 }),
        (ks, n) => {
          const its = ks.map((k, i) => (k === 'v' ? V(`v${i}`) : P(`p${i}`, k)));
          const st = live(its);
          expect(actionToEvent(st, { id: 'goToItem', arg: n }, 1)).toEqual(old(st, n));
        },
      ),
    );
  });
  it('onEnd advance from a media steps over a header', () => {
    let s = reduce(live([V('clip', 'advance'), hdr('h'), P('song', 'a')]), { k: 'go', cueIndex: 0, at: 1 });
    expect(itemOf(s)).toBe('clip');
    s = reduce(s, { k: 'next', at: 2 });
    expect(itemOf(s)).toBe('song');
  });
});
