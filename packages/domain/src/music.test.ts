/** design/41: music playlists as a service takes them. */
import { describe, expect, it } from 'vitest';
import { expandCues } from './cues.ts';
import { DEFAULT_GENERAL } from './defaults.ts';
import { degradedKind, type GoLiveInputs, resolvePlaylist } from './goLive.ts';
import { songAt, withMusic } from './music.ts';
import { planReadiness } from './playlistOps.ts';
import { type Media, MusicPlaylist, Playlist } from './schemas.ts';

const list = (n: number, shuffle?: true): MusicPlaylist => ({
  id: 'M',
  name: 'Pre & Post Christmas',
  songs: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, mediaId: `song${i}` })),
  ...(shuffle ? { shuffle } : {}),
});
const media = (id: string, over: Partial<Media> = {}): Media =>
  ({
    id,
    rev: 1,
    name: id,
    tags: [],
    kind: id.startsWith('song') ? 'audio' : id.startsWith('film') ? 'video' : 'image',
    original: { hash: id, bytes: 1, mime: 'x', path: 'p' },
    delivery: { hash: id, bytes: 1, mime: 'x', path: 'p' },
    state: 'ready',
    loop: false,
    isBackground: false,
    ...over,
  }) as Media;
const pre = {
  id: 'pre',
  kind: 'loop',
  title: 'Pre-service',
  defaultSlideMs: 5000,
  musicId: 'M',
  entries: [{ id: 'e', kind: 'media', mediaId: 'pic' }],
};
const pic = (id: string, over = {}) => ({ id, kind: 'media', mediaId: 'pic', ...over });
const playlist = (items: unknown[]) => Playlist.parse({ id: 'P', rev: 1, name: 'Sunday', items });
const go = (items: unknown[], lists: MusicPlaylist[], lib: Record<string, Media | undefined> = {}) =>
  resolvePlaylist(
    {
      playlist: withMusic(playlist(items), lists),
      presentation: () => undefined,
      media: (id) => (Object.hasOwn(lib, id) ? lib[id] : media(id)),
      fonts: () => [],
      looks: [],
      general: DEFAULT_GENERAL,
    } satisfies GoLiveInputs,
    'P',
    { digest: (p) => p.join('|') },
  );

describe('the order of the songs', () => {
  it('starts over after the last', () => {
    expect([0, 1, 2, 3, 4].map((n) => songAt(list(3), n, 7))).toEqual([
      'song0',
      'song1',
      'song2',
      'song0',
      'song1',
    ]);
    expect(songAt(list(0), 0, 1)).toBeUndefined();
  });
  it('shuffled: every song once each time through, never one twice in a row, and the same for everybody', () => {
    for (const n of [1, 2, 3, 4, 9])
      for (let seed = 0; seed < 60; seed++) {
        const all = Array.from({ length: n * 6 }, (_, i) => songAt(list(n, true), i, seed)!);
        for (let r = 0; r < 6; r++) expect(new Set(all.slice(r * n, r * n + n)).size).toBe(n);
        if (n > 1) for (let i = 1; i < all.length; i++) expect(all[i]).not.toBe(all[i - 1]);
        expect(all).toEqual(all.map((_, i) => songAt(list(n, true), i, seed)));
      }
    const orders = new Set(
      Array.from({ length: 40 }, (_, seed) =>
        [0, 1, 2, 3, 4].map((n) => songAt(list(5, true), n, seed)).join(),
      ),
    );
    expect(orders.size).toBeGreaterThan(20);
  });
});

describe('going live with music', () => {
  it('takes a copy of the music playlist, with its songs among the files', () => {
    const r = go([pre], [list(2)]);
    expect(r.playlist.items[0]).toMatchObject({ music: { name: 'Pre & Post Christmas' } });
    expect(Object.keys(r.media).sort()).toEqual(['pic', 'song0', 'song1']);
    expect(r.degraded).toBeUndefined();
    expect(expandCues(r)[0]!.slideAudio).toEqual({
      mediaId: 'song0',
      start: 'auto',
      loop: false,
      list: true,
      fromCue: 0,
      untilCue: 0,
    });
  });
  it('is another service once the order changed', () => {
    const turned = { ...list(2), songs: [...list(2).songs].reverse() };
    expect(go([pre], [turned]).manifestId).not.toBe(go([pre], [list(2)]).manifestId);
  });
  it('goes on without a song that is missing, and says which', () => {
    const r = go([pre], [list(3)], { song0: undefined, song1: media('song1', { state: 'failed' }) });
    expect(r.playlist.items[0]).toMatchObject({ music: { songs: [{ mediaId: 'song2' }] } });
    expect(r.degraded!.map((d) => d.reason)).toEqual([
      'A song of the music playlist "Pre & Post Christmas" is missing; the others play',
      '"song1" (a song of the music playlist "Pre & Post Christmas") failed; the others play',
    ]);
    expect(r.degraded!.map((d) => degradedKind(d.reason))).toEqual(['media', 'media']);
    // One song goes round by itself.
    expect(expandCues(r)[0]!.slideAudio).toMatchObject({ mediaId: 'song2', loop: true });
    expect(expandCues(r)[0]!.slideAudio).not.toHaveProperty('list');
  });
  it('goes live without a music playlist that was deleted, and says so', () => {
    const r = go([pre], []);
    expect(expandCues(r)[0]!.slideAudio).toBeUndefined();
    expect(r.degraded!.map((d) => d.reason)).toEqual([
      'The music playlist of "Pre-service" was deleted; the item plays without music',
    ]);
  });
  it('a copy of the songs that was stored by mistake is not believed', () => {
    expect(withMusic({ items: [{ ...pre, music: list(9) }] }, []).items[0]).not.toHaveProperty('music');
    expect(withMusic(undefined, [])).toBeUndefined();
    expect(withMusic({ items: [null, 3] }, [])).toEqual({ items: [null, 3] });
  });
});

describe('music carried on', () => {
  const reach = (items: unknown[]) => expandCues(go(items, [list(2)]))[0]!.slideAudio!.untilCue;
  it('is heard through the next item and no further', () => {
    expect(reach([pre, pic('a'), pic('b')])).toBe(0);
    expect(reach([{ ...pre, musicCarries: true }, pic('a'), pic('b')])).toBe(1);
  });
  it('the next item is one that is played', () => {
    const items = [
      { ...pre, musicCarries: true },
      { id: 'h', kind: 'header', title: 'Worship' },
      pic('a', { skipped: true }),
      pic('b'),
      pic('c'),
    ];
    expect(reach(items)).toBe(2);
    expect(reach([{ ...pre, musicCarries: true }])).toBe(0);
  });
});

describe('what is not ready', () => {
  it('names songs, an empty and a deleted music playlist', () => {
    const at = (lists: MusicPlaylist[]) =>
      planReadiness(playlist([pre]), {
        music: lists,
        presentation: () => undefined,
        media: (id) => (id === 'song1' ? undefined : media(id)),
      });
    expect(at([list(2)])).toEqual([
      { level: 'check', itemId: 'pre', what: 'media_missing', mediaId: 'song1', use: 'song' },
    ]);
    expect(at([list(0)])).toEqual([{ level: 'check', itemId: 'pre', what: 'music_empty' }]);
    expect(at([])).toEqual([{ level: 'check', itemId: 'pre', what: 'music_gone' }]);
  });
  it('a music playlist has a name', () => {
    expect(MusicPlaylist.safeParse({ id: 'x', name: ' ' }).success).toBe(false);
    expect(MusicPlaylist.parse({ id: 'x', name: 'Christmas' }).songs).toEqual([]);
  });
});

describe('music that a slide or an item starts', () => {
  const deck = (onShow: object, more = {}) => ({
    id: 'D',
    rev: 1,
    title: 'Prayer',
    kind: 'slides',
    meta: { tags: [] },
    sections: [
      {
        id: 's',
        label: 'A',
        slides: [
          { id: 'one', objects: [] },
          { id: 'two', objects: [], onShow, ...more },
        ],
      },
    ],
    arrangements: [],
  });
  const item = { id: 'i', kind: 'presentation', presentationId: 'D' };
  const goDeck = (
    d: object,
    lists: MusicPlaylist[],
    items: unknown[] = [item],
    lib: Record<string, Media> = {},
  ) =>
    resolvePlaylist(
      {
        playlist: withMusic(playlist(items), lists),
        presentation: () => d,
        media: (id) => lib[id] ?? media(id),
        fonts: () => [],
        looks: [],
        general: DEFAULT_GENERAL,
      } satisfies GoLiveInputs,
      'P',
      { digest: (p) => p.join('|') },
    );
  const other = { ...list(1), id: 'N', name: 'Not used' };

  it('takes only the playlists that are started, with their songs and the files of these', () => {
    const resolved = goDeck(deck({ music: { play: 'M' } }), [list(2), other]);
    const degraded = resolved.degraded ?? [];
    expect(resolved.playlist.music).toEqual([list(2)]);
    expect(resolved.files.map((f) => f.hash).sort()).toEqual(['song0', 'song1']);
    expect(degraded).toEqual([]);
    const cues = expandCues(resolved);
    expect(cues.map((c) => c.music)).toEqual([undefined, { play: 'M' }]);
  });
  it('a service that starts none has none', () => {
    expect(goDeck(deck({ music: { fade: true } }), [list(2)]).playlist).not.toHaveProperty('music');
  });
  it('an item starts it on whichever of its slides it is entered', () => {
    const resolved = goDeck(deck({}), [list(1)], [{ ...item, onShow: { music: { play: 'M' } } }]);
    expect(expandCues(resolved).map((c) => c.itemMusic)).toEqual([{ play: 'M' }, { play: 'M' }]);
  });
  it('one that was deleted is said at Go live, and starts nothing', () => {
    const resolved = goDeck(deck({ music: { play: 'gone' } }), [other]);
    const degraded = resolved.degraded ?? [];
    expect(degraded).toEqual([
      expect.objectContaining({ cueIndex: 1, reason: expect.stringContaining('was deleted') }),
    ]);
    expect(expandCues(resolved)[1]).not.toHaveProperty('music');
  });
  it('a song that is not ready is left out, and the others play', () => {
    const resolved = goDeck(deck({ music: { play: 'M' } }), [list(2)], [item], {
      song0: media('song0', { state: 'processing' }),
    });
    const degraded = resolved.degraded ?? [];
    expect(resolved.playlist.music![0]!.songs.map((s) => s.mediaId)).toEqual(['song1']);
    expect(degraded[0]!.reason).toContain('Pre & Post Christmas');
  });
  it('comes in place of the slide\u2019s own sound', () => {
    const resolved = goDeck(
      deck({ music: { play: 'M' } }, { audio: { mediaId: 'song9', start: 'auto', slides: 1 } }),
      [list(1)],
    );
    expect(expandCues(resolved)[1]).not.toHaveProperty('slideAudio');
  });
  it('is part of what Ready? looks at', () => {
    const at = (music: MusicPlaylist[]) =>
      planReadiness(playlist([item]), {
        presentation: () => deck({ music: { play: 'M' } }) as never,
        media,
        music,
      });
    expect(at([])).toEqual([{ level: 'check', itemId: 'i', what: 'music_gone' }]);
    expect(at([list(0)])).toEqual([{ level: 'check', itemId: 'i', what: 'music_empty' }]);
    expect(at([list(2)])).toEqual([]);
  });
});
