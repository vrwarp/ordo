/** Loops on the playlist pages (lib/loops.ts, design/37 §5). */
import { type LoopItem, Media, type Playlist, type PlaylistItem, Presentation } from '@ordo/domain';
import type { Pro7LoopOffer } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import {
  addToLoop,
  changeRow,
  duplicateRow,
  loopSubtitle,
  lostWithLoop,
  moveRow,
  otherLoops,
  playAsLoop,
  playByHand,
  playlistRows,
  removeRow,
  takeOut,
  withOfferedLoop,
} from '../src/lib/loops.ts';
import { mergePlaylists } from '@ordo/domain';

const decks = Object.fromEntries(
  ['a', 'b', 'c', 'song'].map((id) => [
    id,
    Presentation.parse({
      id,
      title: id.toUpperCase(),
      kind: id === 'song' ? 'song' : 'slides',
      sections: [
        {
          id: 's',
          label: 'S',
          short: 'S',
          slides: [
            { id: `${id}1`, objects: [] },
            { id: `${id}2`, objects: [], durationMs: 4000 },
          ],
        },
      ],
    }),
  ]),
);
const file = (id: string, kind: 'video' | 'image' | 'audio', durationMs?: number) =>
  Media.parse({
    id,
    name: id,
    kind,
    original: { hash: id.padEnd(64, '0'), bytes: 1, mime: 'x/y', path: id },
    state: 'ready',
    ...(durationMs ? { durationMs } : {}),
  });
const files = {
  clip: file('clip', 'video', 30_000),
  odd: file('odd', 'video'),
  pic: file('pic', 'image'),
  tune: file('tune', 'audio'),
};
const op = {
  presentation: (id: string) => decks[id],
  media: (id: string) => files[id as keyof typeof files],
};
const deck = (id: string): PlaylistItem => ({ id: `i-${id}`, kind: 'presentation', presentationId: id });
const media = (id: string): PlaylistItem => ({ id: `i-${id}`, kind: 'media', mediaId: id });
const loop = (...ids: string[]): LoopItem => ({
  id: 'loop',
  kind: 'loop',
  defaultSlideMs: 8000,
  entries: ids.map((id) =>
    id in files
      ? { id: `e-${id}`, kind: 'media', mediaId: id }
      : { id: `e-${id}`, kind: 'presentation', presentationId: id },
  ),
});
const none = new Set<string>();
/** `x[a b]` for a loop with those entries. */
const shape = (items: readonly PlaylistItem[]) =>
  items
    .map((it) =>
      it.kind === 'loop'
        ? `loop[${it.entries.map((e) => (e.kind === 'media' ? e.mediaId : e.presentationId)).join(' ')}]`
        : it.kind === 'media'
          ? it.mediaId
          : it.kind === 'presentation'
            ? it.presentationId
            : it.kind,
    )
    .join(' ');

describe('dragging', () => {
  // Rows: 0 song, 1 loop, 2 a, 3 b, 4 end, 5 c
  const items = [deck('song'), loop('a', 'b'), deck('c')];
  const drag = (from: number, to: number, closed = none) => {
    const r = moveRow(items, closed, from, to, op);
    return `${shape(r.items)}${r.refused ? ` (${r.refused})` : ''}`;
  };
  it('has the entries of an open loop as rows of their own, and a place after them', () => {
    expect(playlistRows(items, none).map((r) => r.k)).toEqual([
      'item',
      'item',
      'entry',
      'entry',
      'end',
      'item',
    ]);
    expect(playlistRows(items, new Set(['loop'])).map((r) => r.id)).toEqual(['i-song', 'loop', 'i-c']);
  });
  it('puts a deck into the loop, at the place it is dropped', () => {
    expect(drag(5, 2)).toBe('song loop[c a b]');
    expect(drag(5, 3)).toBe('song loop[a c b]');
    expect(drag(5, 4)).toBe('song loop[a b c]');
    expect(drag(5, 1)).toBe('song c loop[a b]');
    expect(drag(5, 0)).toBe('c song loop[a b]');
  });
  it('takes one out, and moves one about', () => {
    expect(drag(2, 0)).toBe('a song loop[b] c');
    expect(drag(2, 5)).toBe('song loop[b] c a');
    expect(drag(2, 4)).toBe('song loop[b] a c');
    expect(drag(2, 3)).toBe('song loop[b a] c');
    expect(drag(3, 2)).toBe('song loop[b a] c');
  });
  it('leaves what no loop holds right after it, and says so', () => {
    expect(drag(0, 2)).toBe('loop[a b] song c (kind)');
  });
  it('moves a whole loop, open or not, and never into itself', () => {
    expect(drag(1, 0)).toBe('loop[a b] song c');
    expect(drag(1, 5)).toBe('song c loop[a b]');
    expect(drag(1, 3)).toBe('song loop[a b] c');
    expect(drag(2, 1, new Set(['loop']))).toBe('song c loop[a b]');
  });
  it('keeps the time of a picture and the order of a deck', () => {
    const l = loop('pic', 'a');
    l.entries[0] = { ...l.entries[0]!, durationMs: 3000 } as never;
    const [out] = moveRow([l], none, 1, 2, op).items as [LoopItem];
    expect(out.entries[1]).toEqual({ id: 'e-pic', kind: 'media', mediaId: 'pic', durationMs: 3000 });
  });
});

describe('the menus', () => {
  it('put into a loop and take out of it', () => {
    const items = [loop('a'), deck('b')];
    expect(shape(addToLoop(items, 'loop', [deck('c'), media('clip'), media('tune')], op).items)).toBe(
      'loop[a c clip] tune b',
    );
    expect(shape(takeOut(items, 'e-a'))).toBe('loop[] a b');
    expect(shape(removeRow(items, 'e-a'))).toBe('loop[] b');
    const full = loop(...Array.from({ length: 50 }, () => 'a'));
    expect(addToLoop([full], 'loop', [deck('b')], op).refused).toBe('full');
  });
  it('play a deck as a loop and by hand again, with what it had', () => {
    const it0: PlaylistItem = {
      ...deck('a'),
      hiddenSlides: ['a1'],
      backgroundMediaId: 'pic',
      transition: { kind: 'cut' },
    } as never;
    const l = playAsLoop(it0)!;
    expect(l).toMatchObject({ id: 'i-a', defaultSlideMs: 8000, transition: { kind: 'cut' } });
    expect(l.entries).toMatchObject([
      { presentationId: 'a', hiddenSlides: ['a1'], backgroundMediaId: 'pic' },
    ]);
    expect(playByHand(l)).toEqual(it0);
    expect(playByHand(loop('a', 'b'))).toBeUndefined();
    expect(lostWithLoop({ ...l, audioMediaId: 'tune' })).toBe('its music');
  });
  it('change and copy one entry', () => {
    const items = [loop('a', 'b')];
    const [c] = changeRow(items, 'e-b', (x) => ({ ...x, hiddenSlides: ['b1'] }) as never) as [LoopItem];
    expect(c.entries).toEqual([items[0]!.entries[0], { ...items[0]!.entries[1], hiddenSlides: ['b1'] }]);
    const d = duplicateRow(items, 'e-a');
    expect(shape(d.items)).toBe('loop[a a b]');
    const whole = duplicateRow(items, 'loop').items as [LoopItem, LoopItem];
    const ids = whole.flatMap((l) => [l.id, ...l.entries.map((e) => e.id)]);
    expect(new Set(ids).size).toBe(6);
  });
});

describe('what a loop says', () => {
  it('what is in it, and how long a round takes', () => {
    expect(loopSubtitle(loop(), op)).toBe('Loop · empty');
    // Two decks of 8 + 4 s, a video of 30 s, a picture of 8 s.
    expect(loopSubtitle(loop('a', 'b', 'clip', 'pic'), op)).toBe(
      'Loop · 2 decks, 1 video, 1 picture · 1:02 a round',
    );
    expect(loopSubtitle(loop('a', 'odd'), op)).toBe('Loop · 1 deck, 1 video · over 0:12 a round');
    expect(loopSubtitle(loop('a', 'gone'), op)).toContain('1 missing');
  });
  it('the loops of other playlists, latest services first', () => {
    const pl = (id: string, serviceDate: string | undefined, items: PlaylistItem[]) =>
      ({ id, name: id, rev: 1, items, serviceDate }) as Playlist;
    const all = [
      pl('old', '2026-01-04', [loop('a')]),
      pl('here', '2026-02-01', [loop('a')]),
      pl('new', '2026-01-25', [loop('b'), deck('a')]),
      pl('empty', '2026-03-01', [loop()]),
    ];
    expect(otherLoops(all, 'here').map((o) => o.playlist.id)).toEqual(['new', 'old']);
  });
});

describe('changes made offline before the upgrade', () => {
  const pl = (items: PlaylistItem[]): Playlist => ({ id: 'p', rev: 1, name: 'Sunday', items });
  const base = pl([deck('a'), deck('b')]);
  const moved: LoopItem = {
    id: 'i-a',
    kind: 'loop',
    defaultSlideMs: 6000,
    entries: [{ id: 'i-a-1', kind: 'presentation', presentationId: 'a' }],
  };
  it('go into the loop the item is now', () => {
    const mine = pl([{ ...deck('a'), hiddenSlides: ['a1'] } as PlaylistItem, deck('b')]);
    const { merged, lost } = mergePlaylists(base, mine, pl([moved, deck('b')]));
    expect(lost).toBe(false);
    expect(merged.items[0]).toEqual({ ...moved, entries: [{ ...moved.entries[0], hiddenSlides: ['a1'] }] });
  });
  it('take it out where it was taken out', () => {
    expect(shape(mergePlaylists(base, pl([deck('b')]), pl([moved, deck('b')])).merged.items)).toBe('b');
  });
  it('leave a loop somebody made of a deck by hand to the usual rule', () => {
    const byHand = playAsLoop(deck('a'))!;
    const mine = pl([{ ...deck('a'), hiddenSlides: ['a1'] } as PlaylistItem, deck('b')]);
    expect(mergePlaylists(base, mine, pl([byHand, deck('b')])).lost).toBe(true);
  });
});

describe('the loop an import offers', () => {
  const list = { id: 'M', name: 'Christmas', songs: [] };
  const plan = {
    id: 'pl',
    rev: 1,
    name: 'Sunday',
    items: [{ id: 'h', kind: 'header', title: 'Before' }, deck('a'), deck('b'), deck('c')],
  } as Playlist;
  const offer: Pro7LoopOffer = {
    playlistId: 'pl',
    part: 'before',
    take: ['i-b'],
    drop: ['i-a'],
    music: { id: 'pro7-music-1', name: 'christmas' },
    countdownTo: '09:30',
    carries: true,
  };

  it('stands where its slides were, with the music, the countdown and the carrying on', () => {
    const made = withOfferedLoop(plan, offer, [list])!;
    expect(made.items.map((it) => it.kind)).toEqual(['header', 'loop', 'presentation']);
    expect(made.items[1]).toMatchObject({
      title: 'Pre-service',
      part: 'before',
      musicId: 'M',
      musicCarries: true,
      countdownTimer: { kind: 'countdownTo', timeOfDay: '09:30' },
      entries: [{ id: 'i-b', presentationId: 'b' }],
    });
    // Taken: not offered again.
    expect(withOfferedLoop(made, offer, [list])).toBeUndefined();
    // A deck keeps the running background in the loop as it did in the playlist.
    const kept = plan.items.map((it) => (it.id === 'i-b' ? { ...it, keepBackground: true } : it));
    expect(withOfferedLoop({ ...plan, items: kept } as Playlist, offer, [list])!.items[1]).toMatchObject({
      entries: [{ id: 'i-b', keepBackground: true }],
    });
  });
  it('takes the imported music before one of its name, and does without', () => {
    const own = { ...list, id: 'pro7-music-1', name: 'Renamed' };
    expect(withOfferedLoop(plan, offer, [list, own])!.items[1]).toMatchObject({ musicId: own.id });
    expect(withOfferedLoop(plan, offer, [])!.items[1]).not.toHaveProperty('musicId');
  });
});
