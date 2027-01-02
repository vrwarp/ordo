import type { Media, Playlist, Presentation } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import {
  isPresentationPicture,
  mediaInUseText,
  mediaUsedIn,
  playlistsUsing,
  presentationsUsing,
  setAside,
} from '../src/lib/mediaUse.ts';

const pres = (id: string, title: string, slides: unknown[], extra: Partial<Presentation> = {}) =>
  ({
    id,
    rev: 1,
    title,
    kind: 'slides',
    meta: { tags: [] },
    sections: [{ id: `${id}-s`, label: 'Slides', short: 'S', slides }],
    arrangements: [],
    archived: false,
    ...extra,
  }) as Presentation;
const media = (id: string, tags: string[] = []) => ({ id, name: id, tags }) as unknown as Media;

describe('media library hygiene (design/27 §11 item 15)', () => {
  it('recognises the pictures imports made for presentations', () => {
    expect(isPresentationPicture(media('a', ['pptx']))).toBe(true);
    expect(isPresentationPicture(media('b', ['document']))).toBe(true);
    expect(isPresentationPicture(media('c', ['pro7']))).toBe(false);
    expect(isPresentationPicture(media('d'))).toBe(false);
  });

  it('collects the media a playlist and its presentations use', () => {
    const all = [media('bg'), media('bed'), media('other'), media('be')];
    const deck = pres('p1', 'Sunday', [{ id: 's', objects: [], background: { mediaId: 'bg' } }]);
    const list = { id: 'l', items: [{ id: 'i', kind: 'presentation', presentationId: 'p1', music: 'bed' }] };
    expect(mediaUsedIn(all, [list, deck])).toEqual(['bg', 'bed']);
    expect(mediaUsedIn(all, [])).toEqual([]);
  });

  it('names the presentations that use a media item, wherever they use it', () => {
    const list = [
      pres('p1', 'Sunday', [
        { id: 's', objects: [], imported: { fileId: 'f', page: 1, imageMediaId: 'img-1' } },
      ]),
      pres('p2', 'Advent', [{ id: 's', objects: [{ id: 'o', type: 'image', mediaId: 'img-1' }] }]),
      pres('p3', 'Easter', [], { backgroundMediaId: 'img-1' }),
      pres('p4', 'Other', [{ id: 's', objects: [{ id: 'o', type: 'image', mediaId: 'img-10' }] }]),
    ];
    expect(presentationsUsing('img-1', list).map((u) => u.title)).toEqual(['Advent', 'Easter', 'Sunday']);
    expect(presentationsUsing('img-2', list)).toEqual([]);
    expect(mediaInUseText('Logo', [{ title: 'Sunday' }])).toMatch(
      /^“Logo” is used by the presentation “Sunday”\. .*Delete it anyway\?$/,
    );
    const many = Array.from({ length: 7 }, (_, i) => ({ title: `P${i}` }));
    expect(mediaInUseText('Logo', many)).toMatch(/7 presentations: “P0”, .*“P4” and 2 more\./);
  });

  it('names the playlists whose items use a media item: their media, background or music', () => {
    const pl = (id: string, name: string, items: unknown[]) => ({ id, rev: 1, name, items }) as Playlist;
    const lists = [
      pl('l1', 'Sunday', [{ id: 'i', kind: 'presentation', presentationId: 'p', audioMediaId: 'music' }]),
      pl('l2', 'Easter', [{ id: 'i', kind: 'media', mediaId: 'music' }]),
      pl('l3', 'Other', [{ id: 'i', kind: 'presentation', presentationId: 'music-2' }]),
    ];
    expect(playlistsUsing('music', lists)).toEqual([
      { id: 'l2', name: 'Easter' },
      { id: 'l1', name: 'Sunday' },
    ]);
    expect(mediaInUseText('Organ', [], [{ name: 'Sunday' }])).toBe(
      '“Organ” is used by the playlist “Sunday”. Until you replace it, affected playlists will go live without it or won’t be able to go live. Delete it anyway?',
    );
    expect(mediaInUseText('Organ', [{ title: 'Welcome' }], [{ name: 'Sunday' }, { name: 'Easter' }])).toMatch(
      /^“Organ” is used by the presentation “Welcome” and 2 playlists: “Sunday”, “Easter”\. /,
    );
  });
});

describe('the pictures of imported presentations', () => {
  const all = [media('photo'), media('art', ['pptx']), media('used', ['pptx']), media('page', ['document'])];
  const ids = (l: { id: string }[]) => l.map((m) => m.id);

  it('are set aside unless asked for, except those the open deck shows; an upload never is', () => {
    const { shown, aside } = setAside(all, false, new Set(['used']));
    expect(ids(shown)).toEqual(['photo', 'used']);
    expect(ids(aside)).toEqual(['art', 'page']);
    expect(ids(setAside(all, false).shown)).toEqual(['photo']);
    expect(setAside(all, true)).toEqual({ shown: all, aside: [] });
  });
});
