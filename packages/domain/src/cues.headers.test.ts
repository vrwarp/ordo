/**
 * 0.16.0 SO-1: a header item never makes a cue; every other item expands exactly as without headers, with
 * `itemIndex` still counting stored items (headers included) so item-index consumers stay aligned.
 */
import { describe, expect, it } from 'vitest';
import { expandCues } from './cues.ts';
import type { Media, Playlist, PlaylistItem, Presentation } from './schemas.ts';

const f = (c: string) => ({ hash: c.repeat(64), bytes: 10, mime: 'video/mp4', path: 'p' });
const media: Media = {
  id: 'M',
  rev: 1,
  name: 'Clip',
  tags: [],
  kind: 'video',
  original: f('a'),
  delivery: f('b'),
  poster: f('c'),
  state: 'ready',
  loop: false,
  isBackground: false,
} as Media;
const song: Presentation = {
  id: 'P',
  rev: 1,
  title: 'Song',
  kind: 'song',
  meta: { tags: [] },
  sections: [
    { id: 's', label: 'Verse', short: 'V', slides: [1, 2, 3].map((n) => ({ id: `sl${n}`, objects: [] })) },
  ],
  arrangements: [],
  archived: false,
} as Presentation;
const hdr = (id: string): PlaylistItem => ({ id, kind: 'header', title: id });
const pres: PlaylistItem = { id: 'p1', kind: 'presentation', presentationId: 'P' };
const vid: PlaylistItem = { id: 'm1', kind: 'media', mediaId: 'M' };
const pl = (items: PlaylistItem[]): Playlist => ({ id: 'pl', rev: 1, name: 'x', items });
const expand = (items: PlaylistItem[]) =>
  expandCues({ playlist: pl(items), presentations: { P: song }, media: { M: media }, midiPresets: [] });

describe('expandCues with header items', () => {
  it('[header, song, header, media, header] = the same cues as without headers but itemIndex', () => {
    const withH = expand([hdr('h1'), pres, hdr('h2'), vid, hdr('h3')]);
    const without = expand([pres, vid]);
    expect(withH.length).toBe(4);
    expect(withH.map(({ itemIndex: _i, ...c }) => c)).toEqual(without.map(({ itemIndex: _i, ...c }) => c));
    expect(withH.map((c) => c.itemIndex)).toEqual([1, 1, 1, 3]);
    expect(withH.some((c) => c.itemId.startsWith('h'))).toBe(false);
  });
  it('a playlist of only headers has no cue', () => {
    expect(expand([hdr('a'), hdr('b')])).toEqual([]);
  });
});
