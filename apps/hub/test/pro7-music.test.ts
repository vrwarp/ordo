/** design/41 §6: ProPresenter's music in ordo, and the loops an import offers. */
import type { MusicPlaylist, Playlist, Presentation } from '@ordo/domain';
import type { Pro7Music } from '@ordo/importers';
import { describe, expect, it } from 'vitest';
import type { Library } from '../src/library.ts';
import { Pro7Configuration } from '../src/pro7Config.ts';
import { applyMusic, loopOffers } from '../src/pro7Music.ts';

function fakeLib(media: { id: string; name: string; kind?: string; own?: true }[] = []) {
  const settings: { music: MusicPlaylist[] } = { music: [] };
  const internal = new Map<string, unknown>();
  let saves = 0;
  const lib = {
    getSetting: () => settings.music,
    putSetting: (_k: string, v: MusicPlaylist[]) => {
      saves++;
      settings.music = v;
    },
    getInternal: (k: string) => internal.get(k),
    putInternal: (k: string, v: unknown) => internal.set(k, v),
    media: { list: () => media.map((m) => ({ kind: 'audio', state: 'ready', ...m })) },
    access: { on: true, church: (_k: string, id: string) => !media.find((m) => m.id === id)?.own },
  } as unknown as Library;
  return { lib, settings, saves: () => saves };
}
const christmas = (...files: string[]): Pro7Music => ({
  uuid: 'aa',
  name: 'Christmas',
  songs: files.map((file) => ({ uuid: file.toLowerCase(), file })),
});
const none = new Map<string, string>();
const quiet = () => {};

describe('music playlists of an import', () => {
  it('a song is the file of the import, one of the library, or waits for its file', () => {
    const { lib, settings } = fakeLib([
      { id: 'm1', name: 'joy' },
      { id: 'm2', name: 'Mine', own: true },
    ]);
    const music = christmas('Silent.mp3', 'Joy.m4a', 'Mine.mp3');
    music.songs[0]!.key = 'k';
    const log: string[] = [];
    expect(applyMusic(lib, [music], new Map([['k', 'm9']]), true, (l) => log.push(l))).toEqual({
      playlists: ['Christmas'],
      missing: ['Mine.mp3'],
    });
    expect(settings.music[0]).toMatchObject({ id: 'pro7-music-aa', name: 'Christmas' });
    const songs = settings.music[0]!.songs;
    expect(songs.slice(0, 2).map((s) => [s.mediaId, s.file])).toEqual([
      ['m9', undefined],
      ['m1', undefined],
    ]);
    expect(songs[2]).toMatchObject({ file: 'Mine.mp3', mediaId: expect.stringMatching(/^pro7-file-/) });
    expect(log.at(-1)).toContain('Mine.mp3');
  });

  it('imported again: what changed here stays, and what is new there comes', () => {
    const { lib, settings, saves } = fakeLib();
    applyMusic(lib, [christmas('A.mp3', 'B.mp3', 'C.mp3')], none, true, quiet);
    const [a, , c] = settings.music[0]!.songs;
    // A got its file and B was taken out, by hand.
    settings.music = [{ ...settings.music[0]!, name: 'Ours', songs: [{ id: a!.id, mediaId: 'real' }, c!] }];
    applyMusic(lib, [christmas('A.mp3', 'B.mp3', 'C.mp3', 'D.mp3')], none, true, quiet);
    expect(settings.music[0]!.name).toBe('Ours');
    expect(settings.music[0]!.songs.map((s) => s.file ?? s.mediaId)).toEqual(['real', 'C.mp3', 'D.mp3']);
    const n = saves();
    expect(
      applyMusic(lib, [christmas('A.mp3', 'B.mp3', 'C.mp3', 'D.mp3')], none, true, quiet)?.playlists,
    ).toEqual([]);
    expect(saves()).toBe(n);
  });

  it('needs somebody who runs services', () => {
    const { lib, settings } = fakeLib();
    const log: string[] = [];
    expect(applyMusic(lib, [christmas('A.mp3')], none, false, (l) => log.push(l))).toBeUndefined();
    expect(settings.music).toEqual([]);
    expect(log[0]).toMatch(/^\[warn\]/);
  });
});

const deck = (id: string, kind: 'slides' | 'song' = 'slides', slides = 2) =>
  ({
    id,
    kind,
    title: id,
    sections: [
      {
        id: `${id}-s`,
        slides: Array.from({ length: slides }, (_, i) => ({
          id: `${id}-${i}`,
          objects: slides > 1 ? [{ id: 'o' }] : [],
        })),
      },
    ],
  }) as unknown as Presentation;
/** What a December Sunday was, in short. */
const library = [
  deck('trigger', 'slides', 1),
  deck('rotating'),
  deck('light', 'slides', 1),
  deck('opening'),
  deck('song', 'song'),
  deck('thanks'),
];
const sunday = (...ids: string[]) =>
  ({
    id: 'pl',
    name: 'pl',
    items: ids.map((p, i) =>
      p === '-'
        ? { id: `i${i}`, kind: 'header', title: 'H' }
        : p.includes('.')
          ? { id: `i${i}`, kind: 'media', mediaId: p }
          : { id: `i${i}`, kind: 'presentation', presentationId: p },
    ),
  }) as unknown as Playlist;
const music = { uuid: 'aa', name: 'Christmas' };
const offers = (pl: Playlist, plays: string[], clears: string[] = [], countdowns: [string, string][] = []) =>
  loopOffers(pl, (id) => library.find((p) => p.id === id), {
    plays: new Map(plays.map((p) => [p, music])),
    clears: new Set(clears),
    countdowns: new Map(countdowns),
  });

describe('loops an import offers', () => {
  it('one before the service and one after it, as ProPresenter plays them', () => {
    const pl = sunday(
      '-',
      'trigger',
      'rotating',
      'clip.mp4',
      '-',
      'light',
      'opening',
      'song',
      'light',
      'thanks',
    );
    expect(offers(pl, ['trigger', 'thanks'], ['opening'], [['trigger', '09:30']])).toEqual([
      {
        part: 'before',
        take: ['i2', 'i3'],
        drop: ['i1'],
        music: { id: 'pro7-music-aa', name: 'Christmas' },
        countdownTo: '09:30',
        carries: true,
      },
      { part: 'after', take: ['i9'], drop: [], music: { id: 'pro7-music-aa', name: 'Christmas' } },
    ]);
  });
  it('the music ends with the loop when nothing is between it and what stops it', () => {
    expect(
      offers(sunday('rotating', '-', 'opening', 'song'), ['rotating'], ['opening'])[0],
    ).not.toHaveProperty('carries');
  });
  it('none for a song, for music in the middle of a service, or for nothing to show', () => {
    expect(offers(sunday('song', 'rotating'), ['song'])).toEqual([]);
    expect(offers(sunday('song', 'rotating', 'song'), ['rotating'])).toEqual([]);
    expect(offers(sunday('trigger', 'song'), ['trigger'])).toEqual([]);
  });
  it('no sound file goes into one', () => {
    expect(offers(sunday('rotating', 'bell.mp3', 'thanks', 'song'), ['rotating'])[0]!.take).toEqual(['i0']);
  });

  it('from the macros of a Configuration, also one that an earlier ordo kept', () => {
    const rows = new Map<string, unknown>([
      [
        'pro7-macros',
        [
          { uuid: 'pre', name: 'Pre', cues: [], countdownTo: '09:30', lost: ['audio playlist "Christmas"'] },
          { uuid: 'set', name: 'Set', cues: [], clearsMessages: true, lost: ['clearing audio'] },
        ],
      ],
    ]);
    const c = new Pro7Configuration({
      getSetting: (k: string) =>
        k === 'music' || k === 'looks'
          ? []
          : k === 'serviceParts'
            ? undefined
            : { midiPresets: [], midiEnabled: true },
      getInternal: (k: string) => rows.get(k),
    } as unknown as Library);
    const use = (p: string, uuid: string) => ({ presentationId: p, slideId: `${p}-0`, uuid, name: uuid });
    const log: string[] = [];
    const link = (pl: Playlist) =>
      c.link(
        {
          presentations: library,
          playlists: [pl],
          macroUses: [use('trigger', 'pre'), use('opening', 'set')],
        },
        true,
        (l) => log.push(l),
      ).loops;
    expect(link(sunday('trigger', 'rotating', 'opening', 'song'))).toMatchObject([
      { playlistId: 'pl', part: 'before', music: { name: 'Christmas' }, countdownTo: '09:30' },
    ]);
    expect(log.join('\n')).not.toContain('Christmas');
    // Where no loop does it, it says so.
    expect(link(sunday('trigger', 'song'))).toEqual([]);
    expect(log.join('\n')).toContain('macro "Pre" starts the music "Christmas": not imported');
  });
});
