import type { Media, Playlist, Presentation, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { tilesOverRunning } from '../src/lib/playlistTiles.ts';
import { estimatePlaylistCardHeight, extractPlaylistTiles } from '../src/views/playlists/PlaylistCard.tsx';

function slide(id: string, hidden = false): Slide {
  return { id, objects: [], ...(hidden ? { hidden: true } : {}) };
}

function pres(
  id: string,
  title: string,
  kind: 'song' | 'slides',
  slides: Slide[],
  backgroundMediaId?: string,
): Presentation {
  return {
    id,
    title,
    kind,
    meta: {},
    arrangements: [],
    sections: [{ id: 's1', label: 'Section', short: 'S', slides }],
    ...(backgroundMediaId ? { backgroundMediaId } : {}),
  } as unknown as Presentation;
}

function mediaItem(id: string, name: string, kind: 'image' | 'video' | 'audio'): Media {
  return { id, name, kind } as Media;
}

describe('extractPlaylistTiles', () => {
  it('extracts one tile per song, deck, loop visual entry, visual media, and timer with media in service order', () => {
    const song1 = pres('p-song-1', '10,000 Reasons', 'song', [slide('s-h', true), slide('s-1')], 'bg-1');
    const deck1 = pres('p-deck-1', 'Welcome Slides', 'slides', [slide('d-1')]);
    const loopDeck = pres('p-loop-1', 'Announcements', 'slides', [slide('l-1')]);
    const presMap = new Map<string, Presentation>([
      [song1.id, song1],
      [deck1.id, deck1],
      [loopDeck.id, loopDeck],
    ]);

    const img = mediaItem('m-img', 'Camp Poster.jpg', 'image');
    const vid = mediaItem('m-vid', 'Intro Bumper.mp4', 'video');
    const aud = mediaItem('m-aud', 'Walk-in Music.mp3', 'audio');
    const mediaMap = new Map<string, Media>([
      [img.id, img],
      [vid.id, vid],
      [aud.id, aud],
    ]);

    const playlist = {
      id: 'pl-1',
      name: 'Sunday Morning',
      items: [
        { id: 'h-1', kind: 'header', title: 'Pre-Service' },
        {
          id: 'loop-1',
          kind: 'loop',
          title: 'Pre-Service Loop',
          entries: [
            { id: 'le-1', kind: 'presentation', presentationId: loopDeck.id },
            { id: 'le-2', kind: 'media', mediaId: img.id },
            { id: 'le-3', kind: 'media', mediaId: aud.id },
          ],
        },
        {
          id: 't-1',
          kind: 'timer',
          timer: { mode: 'countdown', durationMs: 300_000, label: '5 min' },
          mediaId: vid.id,
        },
        { id: 't-2', kind: 'timer', timer: { mode: 'elapsed', label: 'Sermon' } },
        { id: 'it-song', kind: 'presentation', presentationId: song1.id },
        { id: 'it-skip', kind: 'presentation', presentationId: deck1.id, skipped: true },
        { id: 'it-missing', kind: 'presentation', presentationId: 'does-not-exist' },
        { id: 'it-deck', kind: 'presentation', presentationId: deck1.id, backgroundMediaId: 'override-bg' },
        { id: 'it-vid', kind: 'media', mediaId: vid.id },
        { id: 'it-aud', kind: 'media', mediaId: aud.id },
        { id: 'it-act', kind: 'action', action: { kind: 'clearAll' } },
      ],
    } as unknown as Playlist;

    const tiles = extractPlaylistTiles(playlist, presMap, mediaMap);
    expect(
      tiles.map((t) => ({
        key: t.key,
        label: t.label,
        band: t.band,
        isSong: t.isSong,
        slideId: t.slide?.id,
        bgMediaId: t.bgMediaId,
      })),
    ).toEqual([
      {
        key: 'le-1',
        label: 'Announcements',
        band: 'loop',
        isSong: false,
        slideId: 'l-1',
        bgMediaId: undefined,
      },
      {
        key: 'le-2',
        label: 'Camp Poster.jpg',
        band: 'loop',
        isSong: false,
        slideId: undefined,
        bgMediaId: 'm-img',
      },
      { key: 't-1', label: '5 min', band: 'deck', isSong: false, slideId: undefined, bgMediaId: 'm-vid' },
      {
        key: 'it-song',
        label: '10,000 Reasons',
        band: 'song',
        isSong: true,
        slideId: 's-1',
        bgMediaId: 'bg-1',
      },
      {
        key: 'it-deck',
        label: 'Welcome Slides',
        band: 'deck',
        isSong: false,
        slideId: 'd-1',
        bgMediaId: 'override-bg',
      },
      {
        key: 'it-vid',
        label: 'Intro Bumper.mp4',
        band: 'deck',
        isSong: false,
        slideId: undefined,
        bgMediaId: 'm-vid',
      },
    ]);
  });

  it('falls back to first slide when all slides in a deck are hidden', () => {
    const hiddenOnly = pres('p-hid', 'Hidden Song', 'song', [slide('h-1', true), slide('h-2', true)]);
    const playlist = {
      id: 'pl-2',
      name: 'Hidden',
      items: [{ id: 'it-1', kind: 'presentation', presentationId: hiddenOnly.id }],
    } as unknown as Playlist;

    const tiles = extractPlaylistTiles(playlist, new Map([[hiddenOnly.id, hiddenOnly]]), new Map());
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.slide?.id).toBe('h-1');
  });
});

describe('tilesOverRunning', () => {
  it('shows what ran before a deck that keeps it, and leaves other playlists as they are', () => {
    const song = pres('song', 'Song', 'song', [slide('s-1')], 'sea');
    const lights = pres('lights', 'Lights', 'slides', [slide('l-1')]);
    const presMap = new Map([song, lights].map((p) => [p.id, p]));
    const items = (keepBackground?: true) => [
      { id: 'a', kind: 'presentation', presentationId: 'song' },
      { id: 'b', kind: 'presentation', presentationId: 'lights', keepBackground },
    ];
    const over = (p: unknown) => {
      const tiles = extractPlaylistTiles(p as Playlist, presMap, new Map());
      return { tiles, now: tilesOverRunning(tiles, p as Playlist, presMap, new Map()) };
    };
    expect(over({ id: 'p', items: items(true) }).now.map((t) => t.bgMediaId)).toEqual(['sea', 'sea']);
    const plain = over({ id: 'p', items: items() });
    expect(plain.now).toBe(plain.tiles);
  });
});

describe('estimatePlaylistCardHeight', () => {
  it('computes relative heights in 3-column mini-row units for Masonry packing', () => {
    expect(estimatePlaylistCardHeight(0)).toBe(3.2);
    expect(estimatePlaylistCardHeight(1)).toBe(3.2);
    expect(estimatePlaylistCardHeight(3)).toBe(3.2);
    expect(estimatePlaylistCardHeight(4)).toBe(4.2);
    expect(estimatePlaylistCardHeight(6)).toBe(4.2);
    expect(estimatePlaylistCardHeight(7)).toBe(5.2);
    expect(estimatePlaylistCardHeight(10)).toBe(6.2);
  });
});
