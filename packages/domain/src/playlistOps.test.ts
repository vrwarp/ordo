import { describe, expect, it } from 'vitest';
import { withCarried } from './music.ts';
import {
  applyPlaylistOp,
  copiedPlaylist,
  type PlaylistOp,
  planReadiness,
  serviceStartsAt,
  undoPlaylistOp,
} from './playlistOps.ts';
import type { Media, Playlist, PlaylistItem, Presentation } from './schemas.ts';

const song = (id: string, more: object = {}): PlaylistItem => ({
  id,
  kind: 'presentation',
  presentationId: `p-${id}`,
  ...more,
});
const list = (...items: PlaylistItem[]): Playlist => ({ id: 'pl', rev: 3, name: 'Sunday', items });
const ids = (p: Playlist) => p.items.map((x) => x.id).join('');

/** A small generator, so that a failure can be run again. */
function random(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s % n;
  };
}
function anyOp(p: Playlist, r: (n: number) => number, n: number): PlaylistOp {
  const some = () =>
    ['a', 'b', 'c', 'd', 'gone', 'media', ...p.items.map((x) => x.id)][r(6 + p.items.length)]!;
  const after = r(4) ? some() : null;
  const itemId = some();
  switch (r(6)) {
    case 0:
      return { k: 'add', item: song(r(3) ? `new${n}` : itemId), after };
    case 1:
      return { k: 'remove', itemId };
    case 2:
      return { k: 'hide', itemId, hiddenSlides: r(2) ? ['s1'] : [] };
    case 3:
      return { k: 'background', itemId, ...(r(2) ? { mediaId: 'm' } : {}) };
    case 4:
      return { k: 'arrangement', itemId, ...(r(2) ? { sections: ['x', 'x'] } : { arrangementId: 'y' }) };
    default:
      return { k: 'move', itemId, after };
  }
}

describe('changes of a playlist', () => {
  const p = list(song('a'), song('b'), song('c'), { id: 'media', kind: 'media', mediaId: 'm' });

  it('moves, adds and removes', () => {
    expect(ids(applyPlaylistOp(p, { k: 'move', itemId: 'c', after: null }))).toBe('cabmedia');
    expect(ids(applyPlaylistOp(p, { k: 'move', itemId: 'a', after: 'b' }))).toBe('bacmedia');
    expect(ids(applyPlaylistOp(p, { k: 'add', item: song('n'), after: 'a' }))).toBe('anbcmedia');
    expect(ids(applyPlaylistOp(p, { k: 'remove', itemId: 'b' }))).toBe('acmedia');
  });

  it('puts it at the end when the item before it is gone', () => {
    expect(ids(applyPlaylistOp(p, { k: 'move', itemId: 'a', after: 'gone' }))).toBe('bcmediaa');
    expect(ids(applyPlaylistOp(p, { k: 'add', item: song('n'), after: 'gone' }))).toBe('abcmedian');
  });

  it('leaves the playlist as it is when there is nothing to change', () => {
    expect(applyPlaylistOp(p, { k: 'remove', itemId: 'gone' })).toBe(p);
    expect(applyPlaylistOp(p, { k: 'add', item: song('a'), after: null })).toBe(p);
    expect(applyPlaylistOp(p, { k: 'hide', itemId: 'media', hiddenSlides: ['s'] })).toBe(p);
  });

  it('an order of its own takes the place of an arrangement, and neither is the song as it is', () => {
    const own = applyPlaylistOp(list(song('a', { arrangementId: 'x' })), {
      k: 'arrangement',
      itemId: 'a',
      sections: ['v1', 'c'],
    });
    expect(own.items[0]).toEqual(song('a', { sections: ['v1', 'c'] }));
    expect(applyPlaylistOp(own, { k: 'arrangement', itemId: 'a' }).items[0]).toEqual(song('a'));
  });

  it('any change: ids stay unique, making it twice is making it once, and undo brings the playlist back', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = random(seed);
      let cur: Playlist = p;
      for (let n = 0; n < 12; n++) {
        const op = anyOp(cur, r, n);
        const next = applyPlaylistOp(cur, op);
        expect(new Set(next.items.map((x) => x.id)).size).toBe(next.items.length);
        expect(applyPlaylistOp(next, op)).toEqual(next);
        const undo = undoPlaylistOp(cur, op);
        expect(undo ? applyPlaylistOp(next, undo) : next, `seed ${seed}: ${JSON.stringify(op)}`).toEqual(cur);
        cur = next;
      }
    }
  });
});

it('a copy has new ids, keeps the order of a song and forgets what was hidden and skipped that day', () => {
  const p = list(song('a', { sections: ['v'], hiddenSlides: ['s'], skipped: true, audioMediaId: 'm' }));
  const c = copiedPlaylist({ ...p, serviceTime: '09:00' }, { name: 'Next', serviceDate: '2027-01-03' });
  expect(c).toMatchObject({ rev: 1, name: 'Next', serviceDate: '2027-01-03' });
  expect(c.serviceTime).toBeUndefined();
  expect(c.id).not.toBe(p.id);
  expect(c.items[0]).toEqual({ ...song('a', { sections: ['v'], audioMediaId: 'm' }), id: c.items[0]!.id });
  expect(c.items[0]!.id).not.toBe('a');
});

it('a copy of what a service ran from leaves what Go live put in, and keeps what somebody set', () => {
  const part = { typeId: 'part-before', minutes: 3 };
  const mine = { do: 'countdown', timer: { kind: 'countdownTo', timeOfDay: '11:11' } } as const;
  const p = list(
    { id: 'h', kind: 'header', title: 'Before', part },
    { id: 't', kind: 'trigger', title: 'Mine', actions: [mine] },
    { id: 'l', kind: 'loop', entries: [], defaultSlideMs: 8000, musicId: 'm' },
  );
  const music = [{ id: 'm', name: 'Walk in', songs: ['a'] }] as never;
  const ran = withCarried({ ...p, serviceTime: '01:52' }, { music });
  expect(ran.items[0]).toHaveProperty('actions');
  expect(ran.items[2]).toHaveProperty('music');
  const { items } = copiedPlaylist(ran, { name: 'Next' });
  expect(items.map(({ id: _i, ...it }) => it)).toEqual(p.items.map(({ id: _i, ...it }) => it));
});

it('a service begins at its time where the venue is', () => {
  const at = (serviceTime?: string) =>
    serviceStartsAt({ serviceDate: '2026-12-27', serviceTime }, 'America/Los_Angeles');
  expect(at('10:00')).toBe(Date.UTC(2026, 11, 27, 18));
  expect(at()).toBeUndefined();
});

it('readiness names the item, and music is no reason to stop', () => {
  const deck = {
    id: 'p-a',
    sections: [{ id: 'v', slides: [{ id: 's1' }, { id: 's2' }] }],
    backgroundMediaId: 'fails',
  } as unknown as Presentation;
  const states: Record<string, Media['state']> = { fails: 'failed', slow: 'processing', ok: 'ready' };
  const found = planReadiness(
    list(
      song('a', { hiddenSlides: ['s1', 'no-more'], audioMediaId: 'slow' }),
      song('b'),
      { id: 'c', kind: 'media', mediaId: 'ok' },
      { id: 'd', kind: 'media', mediaId: 'none' },
    ),
    {
      presentation: (id) => (id === 'p-a' ? deck : undefined),
      media: (id) => (states[id] ? ({ id, state: states[id] } as Media) : undefined),
      missingFonts: () => ['Futura'],
    },
  );
  expect(found.map((f) => [f.itemId, f.level, f.what])).toEqual([
    ['a', 'stop', 'media_failed'],
    ['a', 'check', 'media_pending'],
    ['a', 'check', 'fonts_missing'],
    ['a', 'note', 'slides_hidden'],
    ['b', 'stop', 'deck_missing'],
    ['d', 'stop', 'media_missing'],
  ]);
  expect(found[3]).toMatchObject({ n: 1 });
});
