/** design/41 §6: ProPresenter's audio playlists, and what starts and stops them. */
import { describe, expect, it } from 'vitest';
import { importPro7 } from './index.ts';
import { type Msg, pro7Type } from './proto.ts';

const enc = (type: string, o: Msg) => {
  const t = pro7Type(type);
  return t.encode(t.fromObject(o)).finish();
};
const id = (string: string) => ({ string });
const act = (type: string, o: Msg) => ({ isEnabled: true, type: `ACTION_TYPE_${type}`, ...o });
const song = (uuid: string, path: string, name = '') => ({
  uuid: id(uuid),
  name,
  cue: {
    actions: [
      act('MEDIA', {
        media: {
          element: {
            url: { absoluteString: `file:///Users/booth/Music/${encodeURIComponent(path)}` },
            audio: { audio: { volume: 1 } },
          },
        },
      }),
    ],
  },
});
const list = (uuid: string, name: string, ...items: Msg[]) => ({
  uuid: id(uuid),
  name,
  type: 'TYPE_PLAYLIST',
  items: { items },
});
const bin = (playlists: Msg[], o: Msg = { type: 'TYPE_AUDIO' }) =>
  enc('rv.data.PlaylistDocument', { ...o, rootNode: { type: 'TYPE_ROOT', playlists: { playlists } } });
const read = (files: Record<string, Uint8Array>) => importPro7(new Map(Object.entries(files)), {});

describe('ProPresenter audio playlists', () => {
  it('reads the songs in order, with the files the import has', () => {
    const r = read({
      'ProPresenter/Playlists/Audio': bin([
        list('AA', 'Christmas', song('S1', 'Silent Night.mp3'), song('S2', 'Joy.m4a'), song('S1', 'Joy.m4a')),
        {
          uuid: id('F'),
          name: 'Old',
          type: 'TYPE_GROUP',
          playlists: { playlists: [list('BB', 'Easter', song('S3', 'Up.wav'))] },
        },
        list('CC', 'Nothing yet'),
      ]),
      'Music/Silent Night.mp3': new Uint8Array([1]),
    });
    expect(r.playlists).toEqual([]);
    expect(r.music).toEqual([
      {
        uuid: 'aa',
        name: 'Christmas',
        songs: [
          { uuid: 's1', file: 'Silent Night.mp3', key: expect.stringMatching(/Silent Night\.mp3$/) },
          { uuid: 's2', file: 'Joy.m4a' },
          { uuid: 's1', file: 'Joy.m4a' },
        ],
      },
      { uuid: 'bb', name: 'Old / Easter', songs: [{ uuid: 's3', file: 'Up.wav' }] },
    ]);
    expect(r.media.map((m) => m.path)).toEqual(['Music/Silent Night.mp3']);
    // A missing song is asked for by the hub, not logged once for each.
    expect(r.log.filter((l) => l.level !== 'info')).toEqual([]);
  });

  it('knows the file by its name when it does not say what it is, and a song without a file by its title', () => {
    const r = read({
      Audio: bin(
        [list('AA', 'Christmas', { uuid: id('S1'), name: 'Noel', cue: {} }, { uuid: id('S2') })],
        {},
      ),
    });
    expect(r.music).toEqual([{ uuid: 'aa', name: 'Christmas', songs: [{ uuid: 's1', file: 'Noel' }] }]);
    expect(r.log.find((l) => l.level === 'warn')?.message).toContain('1 song(s) without a file or a name');
    expect(r.playlists).toEqual([]);
  });

  it('has none without one, and still skips the media bin', () => {
    expect(read({ 'Playlists/Media': bin([], { type: 'TYPE_MEDIA' }) })).not.toHaveProperty('music');
  });

  it('says what a slide does to the music by itself', () => {
    const cue = (uuid: string, ...actions: Msg[]) => ({
      uuid: id(uuid),
      isEnabled: true,
      actions: [
        act('PRESENTATION_SLIDE', { slide: { presentation: { baseSlide: { uuid: id(`${uuid}-s`) } } } }),
        ...actions,
      ],
    });
    const plays = act('AUDIO_BIN_PLAYLIST', {
      playlistItem: { playlistUuid: id('AA'), playlistName: 'Christmas' },
    });
    const clear = (targetLayer?: string) => act('CLEAR', { clear: targetLayer ? { targetLayer } : {} });
    const r = read({
      'x.pro': enc('rv.data.Presentation', {
        uuid: id('P'),
        name: 'x',
        cues: [
          cue('C1', plays),
          cue('C2', clear('CLEAR_TARGET_LAYER_AUDIO')),
          cue('C3', clear('CLEAR_TARGET_LAYER_MESSAGES')),
          cue('C4', clear()),
        ],
      }),
    });
    expect(r.musicUses.map(({ plays, clears }) => ({ plays, clears }))).toEqual([
      { plays: { uuid: 'aa', name: 'Christmas' }, clears: undefined },
      { plays: undefined, clears: true },
      { plays: undefined, clears: true },
    ]);
  });
});
