import { describe, expect, it } from 'vitest';
import { movedRises, readOrder } from './band.ts';
import { mergePlaylists } from './playlistMerge.ts';
import type { Playlist } from './schemas.ts';

describe('an order as a band writes it', () => {
  const sections = [
    { id: 'i', label: 'Intro', short: 'I' },
    { id: 'v1', label: 'Verse 1', short: 'V1' },
    { id: 'v2', label: 'Verse 2', short: 'V2' },
    { id: 'c', label: 'Chorus', short: 'C' },
    { id: 'pc', label: 'Pre-Chorus', short: 'PC' },
  ];
  it('is read back with its rises', () => {
    expect(readOrder('i v1 c v2 c c+2', sections)).toEqual({
      sections: ['i', 'v1', 'c', 'v2', 'c', 'c'],
      rises: [{ at: 5, by: 2 }],
      unknown: [],
    });
    expect(readOrder('verse1, pre-chorus C1 x', sections)).toEqual({
      sections: ['v1', 'pc', 'c'],
      rises: [],
      unknown: ['x'],
    });
  });
  it('keeps a rise at its section when the order changes', () => {
    const was = ['v1', 'c', 'v2', 'c'];
    expect(movedRises(was, ['i', 'v1', 'c', 'v2', 'c'], [{ at: 3, by: 2 }])).toEqual([{ at: 4, by: 2 }]);
    expect(movedRises(was, ['v1', 'c'], [{ at: 3, by: 2 }])).toBeUndefined();
  });
});

describe('two people plan one set', () => {
  const plan = (band: object | undefined, more: object = {}) =>
    ({
      id: 'p',
      rev: 1,
      name: 'Sunday',
      items: [{ id: 'a', kind: 'presentation', presentationId: 's', ...(band ? { band } : {}) }],
      ...more,
    }) as Playlist;
  it('one sets the key and the other writes a note: the song has both', () => {
    const r = mergePlaylists(plan(undefined), plan({ key: 'A' }), plan({ note: 'Soft' }));
    expect(r).toMatchObject({ lost: false, merged: { items: [{ band: { key: 'A', note: 'Soft' } }] } });
  });
  it('both set the key: the one on the hub stays, and it is said', () => {
    const r = mergePlaylists(plan({ key: 'D' }), plan({ key: 'B' }), plan({ key: 'A' }));
    expect(r).toMatchObject({ lost: true, merged: { items: [{ band: { key: 'A' } }] } });
  });
  it('a key that one took away stays away, and "Ready" is kept', () => {
    const ready = { ready: { at: '2026-01-01' } };
    const r = mergePlaylists(plan({ key: 'D' }), plan(undefined, { band: ready }), plan({ key: 'D' }));
    expect(r.merged).toEqual({ ...plan(undefined), band: ready });
  });
});
