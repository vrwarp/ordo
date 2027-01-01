import type { Media, Playlist, Presentation, Slide } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  computeMasonryColumnCount,
  PLAYLIST_CARD_MIN_WIDTH,
  PLAYLIST_MASONRY_GAP,
  PLAYLIST_TILE_MIN_WIDTH,
  tilesOverRunning,
} from '../src/lib/playlistTiles.ts';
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

  it('resolves per-slide backgroundMediaId precedence and PPTX missing-media fallback', () => {
    const pptxMeta = { fileId: 'f-1', index: 0, class: 'native' as const, version: 1 };
    const bgOwn = mediaItem('bg-own', 'Own.jpg', 'image');
    const bgPptxPresent = mediaItem('bg-pptx-ok', 'Motion.mp4', 'video');
    const mediaMap = new Map<string, Media>([
      [bgOwn.id, bgOwn],
      [bgPptxPresent.id, bgPptxPresent],
    ]);

    const slideOwnPres = pres(
      'p-own',
      'Per-Slide Bg',
      'slides',
      [{ id: 's-1', objects: [], backgroundMediaId: bgOwn.id }],
      'bg-deck',
    );
    const pptxPresentPres = pres(
      'p-pptx-ok',
      'PPTX Present',
      'slides',
      [{ id: 's-2', objects: [], backgroundMediaId: bgPptxPresent.id, pptx: pptxMeta }],
      'bg-deck',
    );
    const pptxMissingPres = pres(
      'p-pptx-miss',
      'PPTX Missing',
      'slides',
      [{ id: 's-3', objects: [], backgroundMediaId: 'bg-missing', pptx: pptxMeta }],
      'bg-deck',
    );
    const loopOwnPres = pres(
      'p-loop-own',
      'Loop Slide Bg',
      'slides',
      [{ id: 's-4', objects: [], backgroundMediaId: bgOwn.id }],
      'bg-loop-deck',
    );
    const loopPptxMissingPres = pres(
      'p-loop-miss',
      'Loop PPTX Missing',
      'slides',
      [{ id: 's-5', objects: [], backgroundMediaId: 'bg-missing', pptx: pptxMeta }],
      'bg-loop-deck',
    );

    const presMap = new Map<string, Presentation>([
      [slideOwnPres.id, slideOwnPres],
      [pptxPresentPres.id, pptxPresentPres],
      [pptxMissingPres.id, pptxMissingPres],
      [loopOwnPres.id, loopOwnPres],
      [loopPptxMissingPres.id, loopPptxMissingPres],
    ]);

    const playlist = {
      id: 'pl-bg',
      name: 'Background Precedence',
      items: [
        { id: 'it-own', kind: 'presentation', presentationId: slideOwnPres.id, backgroundMediaId: 'bg-item' },
        {
          id: 'it-pptx-ok',
          kind: 'presentation',
          presentationId: pptxPresentPres.id,
          backgroundMediaId: 'bg-item',
        },
        {
          id: 'it-pptx-miss-item',
          kind: 'presentation',
          presentationId: pptxMissingPres.id,
          backgroundMediaId: 'bg-item',
        },
        {
          id: 'it-pptx-miss-deck',
          kind: 'presentation',
          presentationId: pptxMissingPres.id,
        },
        {
          id: 'loop-bg',
          kind: 'loop',
          title: 'Loop',
          entries: [
            {
              id: 'le-own',
              kind: 'presentation',
              presentationId: loopOwnPres.id,
              backgroundMediaId: 'bg-entry',
            },
            {
              id: 'le-miss-entry',
              kind: 'presentation',
              presentationId: loopPptxMissingPres.id,
              backgroundMediaId: 'bg-entry',
            },
            {
              id: 'le-miss-deck',
              kind: 'presentation',
              presentationId: loopPptxMissingPres.id,
            },
          ],
        },
      ],
    } as unknown as Playlist;

    const tiles = extractPlaylistTiles(playlist, presMap, mediaMap);
    expect(tiles.map((t) => ({ key: t.key, bgMediaId: t.bgMediaId }))).toEqual([
      { key: 'it-own', bgMediaId: 'bg-own' },
      { key: 'it-pptx-ok', bgMediaId: 'bg-pptx-ok' },
      { key: 'it-pptx-miss-item', bgMediaId: 'bg-item' },
      { key: 'it-pptx-miss-deck', bgMediaId: 'bg-deck' },
      { key: 'le-own', bgMediaId: 'bg-own' },
      { key: 'le-miss-entry', bgMediaId: 'bg-entry' },
      { key: 'le-miss-deck', bgMediaId: 'bg-loop-deck' },
    ]);
  });

  it('strips imported backdrops only when an item or loop entry background overrides a slide without its own background', () => {
    const pptxMeta = { fileId: 'f-2', index: 0, class: 'native' as const, version: 1 };
    const box = { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 };
    const backdrop = {
      id: 'b1',
      type: 'shape',
      box,
      shape: 'rect',
      fill: { r: 20, g: 40, b: 120, a: 1 },
      opacity: 1,
      radius: 0,
      origin: { src: 'pro7', role: 'bg' },
    };
    const text = {
      id: 't1',
      type: 'text',
      box,
      text: 'Hello',
      style: { fontFamily: 'Inter', fontSizePx: 40 },
    };

    const noOwnBg = pres(
      'p-no-bg',
      'No Own Bg',
      'slides',
      [{ id: 's-plain', objects: [backdrop, text] } as unknown as Slide],
      'bg-deck',
    );
    const hasOwnBg = pres('p-has-bg', 'Has Own Bg', 'slides', [
      { id: 's-own', objects: [backdrop, text], backgroundMediaId: 'bg-slide' } as unknown as Slide,
    ]);
    const pptxMissingBg = pres('p-pptx-miss', 'PPTX Missing', 'slides', [
      {
        id: 's-pptx',
        objects: [backdrop, text],
        backgroundMediaId: 'bg-missing',
        pptx: pptxMeta,
      } as unknown as Slide,
    ]);

    const presMap = new Map<string, Presentation>([
      [noOwnBg.id, noOwnBg],
      [hasOwnBg.id, hasOwnBg],
      [pptxMissingBg.id, pptxMissingBg],
    ]);

    const playlist = {
      id: 'pl-backdrop',
      name: 'Backdrops',
      items: [
        { id: 'it-override', kind: 'presentation', presentationId: noOwnBg.id, backgroundMediaId: 'bg-item' },
        { id: 'it-deck-only', kind: 'presentation', presentationId: noOwnBg.id },
        {
          id: 'it-slide-own',
          kind: 'presentation',
          presentationId: hasOwnBg.id,
          backgroundMediaId: 'bg-item',
        },
        {
          id: 'it-pptx-override',
          kind: 'presentation',
          presentationId: pptxMissingBg.id,
          backgroundMediaId: 'bg-item',
        },
        {
          id: 'loop-1',
          kind: 'loop',
          title: 'Loop',
          entries: [
            {
              id: 'le-override',
              kind: 'presentation',
              presentationId: noOwnBg.id,
              backgroundMediaId: 'bg-e',
            },
            { id: 'le-own', kind: 'presentation', presentationId: hasOwnBg.id, backgroundMediaId: 'bg-e' },
          ],
        },
      ],
    } as unknown as Playlist;

    const tiles = extractPlaylistTiles(playlist, presMap, new Map());
    expect(tiles.map((t) => ({ key: t.key, objects: t.slide?.objects.map((o) => o.id) }))).toEqual([
      { key: 'it-override', objects: ['t1'] },
      { key: 'it-deck-only', objects: ['b1', 't1'] },
      { key: 'it-slide-own', objects: ['b1', 't1'] },
      { key: 'it-pptx-override', objects: ['t1'] },
      { key: 'le-override', objects: ['t1'] },
      { key: 'le-own', objects: ['b1', 't1'] },
    ]);
  });
});

describe('tilesOverRunning', () => {
  it('shows what ran before a deck without a background, and leaves a playlist without decks as it is', () => {
    const song = pres('song', 'Song', 'song', [slide('s-1')], 'sea');
    const lights = pres('lights', 'Lights', 'slides', [slide('l-1')]);
    const presMap = new Map([song, lights].map((p) => [p.id, p]));
    const items = [
      { id: 'a', kind: 'presentation', presentationId: 'song' },
      { id: 'b', kind: 'presentation', presentationId: 'lights' },
    ];
    const over = (p: unknown) => {
      const tiles = extractPlaylistTiles(p as Playlist, presMap, new Map());
      return { tiles, now: tilesOverRunning(tiles, p as Playlist, presMap, new Map()) };
    };
    expect(over({ id: 'p', items }).now.map((t) => t.bgMediaId)).toEqual(['sea', 'sea']);
    // The other way round there is nothing before the lights.
    expect(over({ id: 'p', items: [...items].reverse() }).now.map((t) => t.bgMediaId)).toEqual([
      undefined,
      'sea',
    ]);
    const plain = over({ id: 'p', items: [{ id: 'h', kind: 'header', title: 'Then' }] });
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

describe('computeMasonryColumnCount', () => {
  it('fits as many columns as possible while keeping 3 tiles per card at >= 280px', () => {
    expect(PLAYLIST_TILE_MIN_WIDTH).toBe(280);
    expect(PLAYLIST_CARD_MIN_WIDTH).toBe(874);

    // Narrow and 1440px laptop screens -> 1 column
    expect(computeMasonryColumnCount(0)).toBe(1);
    expect(computeMasonryColumnCount(800)).toBe(1);
    expect(computeMasonryColumnCount(1388)).toBe(1);
    expect(computeMasonryColumnCount(2 * PLAYLIST_CARD_MIN_WIDTH + PLAYLIST_MASONRY_GAP - 1)).toBe(1);

    // Exact 2-column threshold, 1080p, 125%-scaled 2K (2048px), and unscaled 2K (2560px) -> 2 columns
    expect(computeMasonryColumnCount(2 * PLAYLIST_CARD_MIN_WIDTH + PLAYLIST_MASONRY_GAP)).toBe(2);
    expect(computeMasonryColumnCount(1868)).toBe(2);
    expect(computeMasonryColumnCount(1996)).toBe(2);
    expect(computeMasonryColumnCount(2508)).toBe(2);

    // Ultrawide / 4K -> 3 and 4 columns (uncapped)
    expect(computeMasonryColumnCount(3 * PLAYLIST_CARD_MIN_WIDTH + 2 * PLAYLIST_MASONRY_GAP)).toBe(3);
    expect(computeMasonryColumnCount(3788)).toBe(4);
  });
});
