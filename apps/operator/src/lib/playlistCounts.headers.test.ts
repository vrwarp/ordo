/**
 * 0.16.0 SO-1 deepen: a header is a divider, not a service item. The readiness check calls a playlist of headers only
 * empty, and the compact plan row counts the items that are not headers ("Sun 22 Nov · 2 items"). A playlist without
 * headers reads exactly as in 0.15.0.
 */
import type { Playlist, PlaylistItem } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { serviceItemCount } from './playlistItems.ts';
import { computePlaylistReadiness } from './playlists.ts';

const pl = (items: PlaylistItem[]): Playlist => ({ id: 'pl', rev: 1, name: 'Sunday', items });
const h = (id: string): PlaylistItem => ({ id, kind: 'header', title: id });
const a = (id: string): PlaylistItem => ({ id, kind: 'trigger', title: '', actions: [] });

describe('headers are not counted as service items (SO-1)', () => {
  it('a playlist of headers only is empty for the readiness check', () => {
    expect(computePlaylistReadiness(pl([h('Worship'), h('Message')]), [], [], {})).toEqual([
      { level: 'warn', text: 'Playlist is empty' },
    ]);
  });
  it('a header beside an item: the check runs on the item (not empty)', () => {
    expect(computePlaylistReadiness(pl([h('Worship'), a('x')]), [], [], {})).toEqual(
      computePlaylistReadiness(pl([a('x')]), [], [], {}),
    );
  });
  it('the item count leaves headers out; without headers it is the length', () => {
    expect(serviceItemCount([h('a'), a('x'), h('b'), a('y')])).toBe(2);
    expect(serviceItemCount([a('x'), a('y'), a('z')])).toBe(3);
    expect(serviceItemCount([])).toBe(0);
  });
});
