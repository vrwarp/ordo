/** 0.16.0 SO-1: the Stream Deck's "next items" keys never name a header (they press Next item, which skips them). */
import {
  DEFAULT_THEME,
  lyricSlide,
  type PlaylistItem,
  type Presentation,
  type ResolvedPlaylist,
} from '@ordo/domain';
import { initialState, reduceAll } from '@ordo/live-state';
import { describe, expect, it } from 'vitest';
import { deckView } from './deckView.ts';

const song = (id: string): Presentation => ({
  id,
  rev: 1,
  title: `Song ${id}`,
  kind: 'song',
  meta: { tags: [] },
  sections: [
    { id: `${id}-s`, label: 'V', short: 'V', slides: [{ ...lyricSlide(id, DEFAULT_THEME), id: `${id}-1` }] },
  ],
  arrangements: [],
  archived: false,
});

describe('deckView with headers', () => {
  it('nextItems lists songs only, in order', () => {
    const items: PlaylistItem[] = [
      { id: 'h0', kind: 'header', title: 'Worship' },
      { id: 'a', kind: 'presentation', presentationId: 'A' },
      { id: 'h1', kind: 'header', title: 'Message' },
      { id: 'b', kind: 'presentation', presentationId: 'B' },
      { id: 'h2', kind: 'header', title: 'Response' },
      { id: 'c', kind: 'presentation', presentationId: 'C' },
    ];
    const resolved: ResolvedPlaylist = {
      playlist: { id: 'pl', rev: 1, name: 'x', items },
      presentations: { A: song('A'), B: song('B'), C: song('C') },
      media: {},
      fonts: [],
      looks: [],
      files: [],
      manifestId: 'm',
    };
    const s = reduceAll(initialState(), [
      { k: 'goLive', resolved },
      { k: 'go', cueIndex: 0, at: 1 },
    ]);
    expect(deckView(s, true).nextItems).toEqual(['Song B', 'Song C']);
  });
});
