import { expandCues, type Media, Playlist, Presentation } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

/** The slides of an item without a background are drawn over the one that runs before it in the playlist. */
const asked: (string | undefined)[] = [];
vi.mock('../src/services/thumbs.ts', async (orig) => {
  const real = await orig<typeof import('../src/services/thumbs.ts')>();
  return {
    ...real,
    useThumb: (_slide: unknown, opts: { bg?: string }) => {
      asked.push(opts.bg);
      return undefined;
    },
  };
});

const deck = (id: string, slides: object[], over: object = {}) =>
  Presentation.parse({
    id,
    title: id,
    kind: 'slides',
    sections: [
      {
        id: `${id}-s`,
        label: 'S',
        short: 'S',
        slides: slides.map((s, i) => ({ id: `${id}${i}`, objects: [], ...s })),
      },
    ],
    ...over,
  });
const decks = {
  song: deck('song', [{}], { backgroundMediaId: 'sea' }),
  offering: deck('offering', [{}, { clearBackground: true }]),
  // Its one slide shows the background of the slide after it (`Slide.backgroundFromNext`).
  lead: deck('lead', [{ backgroundFromNext: true }]),
};
const file = { hash: 'sea-file', bytes: 1, mime: 'image/png', path: 'p' };
const sea = { id: 'sea', name: 'sea', kind: 'image', original: file, delivery: file } as Media;
const playlist = Playlist.parse({
  id: 'p',
  name: 'Sunday',
  items: [
    { id: 'a', kind: 'presentation', presentationId: 'song' },
    { id: 'h', kind: 'header', title: 'Then' },
    { id: 'b', kind: 'presentation', presentationId: 'offering' },
    {
      id: 'l',
      kind: 'loop',
      defaultSlideMs: 5000,
      entries: [
        { id: 'e1', kind: 'presentation', presentationId: 'song' },
        { id: 'e2', kind: 'presentation', presentationId: 'offering' },
      ],
    },
  ],
});
const media = (id: string) => (id === 'sea' ? sea : undefined);
beforeEach(() => {
  asked.length = 0;
});

it('in the live grid', async () => {
  const { SlideGrid } = await import('../src/views/live/SlideGrid.tsx');
  const cues = expandCues({ playlist, presentations: decks, media: { sea } });
  const op = { playlist, live: false, cues, media, presentation: (id: 'song') => decks[id] };
  renderToStaticMarkup(createElement(SlideGrid, { op, viewItem: 0 } as never));
  const once = ['sea-file', 'sea-file', undefined];
  expect(asked).toEqual([...once, ...once]);
});

it("in the playlist's preview of an item", async () => {
  const { SelectedItemSlidePreview } = await import('../src/views/playlists/PlaylistEditor.tsx');
  const at = (i: number) => {
    asked.length = 0;
    renderToStaticMarkup(
      createElement(SelectedItemSlidePreview, {
        item: playlist.items[i]!,
        before: playlist.items.slice(0, i),
        playlistId: 'p',
        playlistName: playlist.name,
        op: {
          media,
          presentation: (id: string) => decks[id as 'song'],
          presentationsMap: decks,
          mediaMap: { sea },
        },
        onChangeSections: () => undefined,
        onSkipSlides: () => undefined,
        onPromoteToSong: () => undefined,
      }),
    );
    return [...asked];
  };
  expect(at(0)).toEqual(['sea-file']);
  expect(at(2)).toEqual(['sea-file', undefined]);
  expect(at(3)).toEqual(['sea-file', 'sea-file', undefined]);
});

it('a slide that shows the next slide’s background is drawn over what follows its item', async () => {
  const { SelectedItemSlidePreview } = await import('../src/views/playlists/PlaylistEditor.tsx');
  const lead = Playlist.parse({
    id: 'q',
    name: 'Sunday',
    items: [
      { id: 'x', kind: 'presentation', presentationId: 'lead' },
      { id: 'y', kind: 'header', title: 'Worship' },
      { id: 'z', kind: 'presentation', presentationId: 'song' },
    ],
  });
  const drawn = (after: number) => {
    asked.length = 0;
    renderToStaticMarkup(
      createElement(SelectedItemSlidePreview, {
        item: lead.items[0]!,
        after: lead.items.slice(1, after),
        playlistId: 'q',
        playlistName: lead.name,
        op: {
          media,
          presentation: (id: string) => decks[id as 'song'],
          presentationsMap: decks,
          mediaMap: { sea },
        },
        onChangeSections: () => undefined,
        onSkipSlides: () => undefined,
        onPromoteToSong: () => undefined,
      }),
    );
    return [...asked];
  };
  expect(drawn(3)).toEqual(['sea-file']);
  expect(drawn(1)).toEqual([undefined]);
  // And in the live grid, which has the whole service.
  const { SlideGrid } = await import('../src/views/live/SlideGrid.tsx');
  const cues = expandCues({ playlist: lead, presentations: decks, media: { sea } });
  const op = { playlist: lead, live: false, cues, media, presentation: (id: 'song') => decks[id] };
  asked.length = 0;
  renderToStaticMarkup(createElement(SlideGrid, { op, viewItem: 0 } as never));
  expect(asked).toEqual(['sea-file', 'sea-file']);
});
