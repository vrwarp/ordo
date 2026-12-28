/** design/41: the hub's part in the music of a loop. */
import { type Media, type MusicPlaylist, newId, type PlaylistItem } from '@ordo/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { login, OPERATE_PIN, sleep, startHub, type TestHub } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

function file(h: TestHub, name: string, over: Partial<Media>): Media {
  const hash = newId().toLowerCase().padEnd(64, '0').slice(0, 64);
  const f = { hash, bytes: 10, mime: 'audio/mpeg', path: `media/${hash.slice(0, 2)}/${hash}` };
  return h.lib.media.insert({
    id: newId(),
    rev: 1,
    name,
    tags: [],
    kind: 'audio',
    original: f,
    delivery: f,
    state: 'ready',
    ...over,
  } as Media);
}

async function setup(ms = 100) {
  const h = (hub = await startHub());
  const songs = ['One', 'Two'].map((n) => file(h, n, { durationMs: ms }));
  const picture = file(h, 'Welcome', { kind: 'image' });
  const op = await login(h.url, OPERATE_PIN);
  const music: MusicPlaylist = {
    id: newId(),
    name: 'Christmas',
    songs: songs.map((m) => ({ id: newId(), mediaId: m.id })),
  };
  const save = (base: MusicPlaylist[], value: MusicPlaylist[]) =>
    op.json<MusicPlaylist[]>('/settings/music', {
      method: 'PATCH',
      json: { base, value },
    });
  await save([], [music]);
  const pl = h.lib.playlists.insert({
    id: newId(),
    rev: 1,
    name: 'Sunday',
    items: [
      {
        id: newId(),
        kind: 'loop',
        defaultSlideMs: 60_000,
        musicId: music.id,
        entries: [{ id: newId(), kind: 'media', mediaId: picture.id }],
      },
    ],
  });
  const send = (cmd: Parameters<typeof h.live.submit>[0]) => h.live.submit(cmd, { role: 'operate' });
  const start = () => {
    send({ k: 'goLive', playlistId: pl.id });
    send({ k: 'go', cueIndex: 0, at: Date.now() });
  };
  return { h, songs, music, save, op, start, send };
}

const song = (h: TestHub) => h.live.state.audio.content?.mediaId;

describe('music playlists', () => {
  it('goes on to the next song when no screen says that this one is over', async () => {
    const { h, songs, start } = await setup();
    start();
    expect(song(h)).toBe(songs[0]!.id);
    await sleep(700);
    expect(song(h)).toBe(songs[0]!.id);
    await sleep(1300);
    expect(song(h)).toBe(songs[1]!.id);
  });

  it('takes the end of a song from a screen once', async () => {
    const { h, songs, start, send } = await setup(60_000);
    start();
    const { cueIndex, startedAt } = h.live.state.audio.content!;
    const ended = { k: 'audio.ended', cueIndex, startedAt, at: Date.now() + 5 } as const;
    send(ended);
    expect(song(h)).toBe(songs[1]!.id);
    send(ended);
    expect(song(h)).toBe(songs[1]!.id);
  });

  it('a running service keeps the songs it began with', async () => {
    const { h, songs, music, save, start, send } = await setup(60_000);
    start();
    await save([music], [{ ...music, songs: [music.songs[0]!] }]);
    send({ k: 'music.next', at: Date.now() + 5 });
    expect(song(h)).toBe(songs[1]!.id);
  });

  it('a loop added to the running service brings its songs, and the song that plays goes on', async () => {
    const { h, songs, music, start, send } = await setup(60_000);
    start();
    const was = h.live.state.audio.content!;
    const loop = h.live.state.resolved!.playlist.items[0]! as Extract<PlaylistItem, { kind: 'loop' }>;
    const { music: _songs, ...bare } = loop;
    const item = { ...bare, id: 'after', entries: [{ ...loop.entries[0]!, id: 'after-1' }] };
    const playlistId = h.live.state.resolved!.playlist.id;
    send({ k: 'goLive', playlistId, take: { items: [{ item, after: loop.id }] } });
    expect(h.live.state.audio.content).toMatchObject(was);
    expect(h.live.state.resolved!.playlist.items[1]).toMatchObject({ id: 'after', music: { id: music.id } });
    send({ k: 'go', cueIndex: 1, at: Date.now() + 5 });
    expect(h.live.state.audio.content).toMatchObject({ mediaId: songs[0]!.id, fromCue: 1 });
  });

  it('two people’s changes to one music playlist both stay', async () => {
    const { h, music, save } = await setup();
    await save([music], [{ ...music, name: 'Advent' }]);
    await save([music], [{ ...music, shuffle: true }]);
    expect(h.lib.getSetting('music')).toMatchObject([{ name: 'Advent', shuffle: true }]);
  });

  it('an earlier version comes back without the songs deleted since', async () => {
    const { h, op, songs, music, save } = await setup();
    await save([music], []);
    await op.fetch(`/media/${songs[0]!.id}`, { method: 'DELETE' });
    const revs = await op.json<{ rev: number }[]>('/settings/music/revisions');
    const back = await op.json<MusicPlaylist[]>(`/settings/music/restore/${revs[1]!.rev}`, {
      method: 'POST',
    });
    expect(back).toMatchObject([{ name: 'Christmas', songs: [{ mediaId: songs[1]!.id }] }]);
  });
});
