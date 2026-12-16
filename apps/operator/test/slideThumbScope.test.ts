import { expandCues, type Playlist, Presentation } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

/**
 * B3 embedded fonts: the live slide grid's and the playlist editor's thumbnails name their presentation, so the thumbnail worker draws a deck's
 * slides with its own embedded faces (`thumbs.scopeOf`), as the editor, the bake and the outputs do.
 */
const asked: (string | undefined)[] = [];
vi.mock('../src/services/thumbs.ts', async (orig) => {
  const real = await orig<typeof import('../src/services/thumbs.ts')>();
  return {
    ...real,
    useThumb: (_slide: unknown, opts: { presentationId?: string }) => {
      asked.push(opts.presentationId);
      return undefined;
    },
  };
});

const deck = Presentation.parse({
  id: 'deck',
  title: 'Announcements',
  kind: 'slides',
  sections: [
    {
      id: 'sec',
      label: 'Main',
      short: 'M',
      slides: [
        { id: 'a', objects: [] },
        { id: 'b', objects: [] },
      ],
    },
  ],
});
const playlist = {
  id: 'pl',
  rev: 1,
  name: 'Sunday',
  items: [{ id: 'it', kind: 'presentation', presentationId: deck.id }],
} as Playlist;

describe('SlideGrid thumbnails and the deck font scope (B3)', () => {
  it('each slide thumbnail asks for its presentation', async () => {
    const { SlideGrid } = await import('../src/views/live/SlideGrid.tsx');
    const cues = expandCues({ playlist, presentations: { deck }, media: {} });
    const op = { playlist, live: false, cues, presentation: () => deck, media: () => undefined };
    asked.length = 0;
    renderToStaticMarkup(createElement(SlideGrid, { op, viewItem: 0 } as never));
    expect(asked).toEqual(['deck', 'deck']);
  });
});

describe('the playlist editor preview thumbnails and the deck font scope (B3)', () => {
  it('each slide thumbnail asks for its presentation', async () => {
    const { SelectedItemSlidePreview } = await import('../src/views/playlists/PlaylistEditor.tsx');
    asked.length = 0;
    renderToStaticMarkup(
      createElement(SelectedItemSlidePreview, {
        item: playlist.items[0]!,
        playlistName: playlist.name,
        locked: false,
        presentation: deck,
        op: {
          presentation: () => deck,
          media: () => undefined,
          presentationsMap: { deck },
          mediaMap: {},
        },
        onChangeSections: () => undefined,
        onToggleHiddenSlide: () => undefined,
        onPromoteToSong: () => undefined,
      }),
    );
    expect(asked).toEqual(['deck', 'deck']);
  });
});
