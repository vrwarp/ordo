/** design/41: the music of a loop in the reducer. */
import type { LiveEvent, LiveState, Media, PlaylistItem, ResolvedPlaylist } from '@ordo/domain';
import { songAt } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { initialState, musicFaded, musicNow, reduce, SONG_GRACE_MS, songDue } from './index.ts';
import { checkInvariants } from './invariants.ts';

const f = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const file = (id: string, kind: Media['kind'], over: Partial<Media> = {}) =>
  ({ id, rev: 1, name: id, tags: [], kind, original: f, delivery: f, state: 'ready', ...over }) as Media;
const songs = ['one', 'two', 'three', 'four'];
const list = (over = {}) => ({
  id: 'M',
  name: 'Christmas',
  songs: songs.map((mediaId, i) => ({ id: `s${i}`, mediaId })),
  ...over,
});
const loop = (over: object = {}) =>
  ({
    id: 'pre',
    kind: 'loop',
    defaultSlideMs: 5000,
    musicId: 'M',
    music: list(),
    entries: [
      { id: 'e1', kind: 'media', mediaId: 'pic' },
      { id: 'e2', kind: 'media', mediaId: 'film' },
      { id: 'e3', kind: 'media', mediaId: 'pic' },
    ],
    ...over,
  }) as PlaylistItem;
const pic = (id: string, mediaId = 'pic') => ({ id, kind: 'media', mediaId }) as PlaylistItem;
const resolved = (items: PlaylistItem[], manifestId = 'm') =>
  ({
    playlist: { id: 'P', rev: 1, name: 'P', items },
    presentations: {},
    media: {
      pic: file('pic', 'image'),
      film: file('film', 'video', { durationMs: 20_000, audio: { gainDb: 0 } }),
      own: file('own', 'audio'),
      ...Object.fromEntries(songs.map((s) => [s, file(s, 'audio', { durationMs: 60_000 })])),
    },
    manifestId,
  }) as unknown as ResolvedPlaylist;
/** 0-2 the loop, 3 a, 4 b. */
const live = (over: object = {}, after = [pic('a'), pic('b')]) =>
  reduce(initialState(), {
    k: 'goLive',
    resolved: resolved([loop(over), ...after]),
    at: 1,
  } as LiveEvent);
const run = (s: LiveState, ...es: LiveEvent[]): LiveState =>
  es.reduce((x, e) => {
    const y = reduce(x, e);
    expect(checkInvariants(y)).toEqual([]);
    return y;
  }, s);
const go = (cueIndex: number, at: number): LiveEvent => ({ k: 'go', cueIndex, at });
const ended = (s: LiveState, at: number): LiveEvent => ({
  k: 'audio.ended',
  cueIndex: s.audio.content!.cueIndex,
  startedAt: s.audio.content!.startedAt,
  at,
});
const next = (at: number): LiveEvent => ({ k: 'music.next', at });
const playing = (s: LiveState) => s.audio.content?.mediaId;

describe('songs one after the other', () => {
  it('the end of one leads to the next, and the last to the first', () => {
    let s = run(live(), go(0, 1000));
    const seen = [playing(s)];
    for (let i = 1; i <= 5; i++) {
      s = run(s, ended(s, 1000 + i * 60_000));
      seen.push(playing(s));
      expect(s.audio.content).toMatchObject({ state: 'playing', startedAt: 1000 + i * 60_000 });
    }
    expect(seen).toEqual(['one', 'two', 'three', 'four', 'one', 'two']);
  });
  it('the end of a song told twice moves on once', () => {
    const s = run(live(), go(0, 1000));
    const e = ended(s, 61_000);
    expect(playing(run(s, e, e))).toBe('two');
  });
  it('the hub moves on by itself when no computer says that the song ended', () => {
    const s = run(live(), go(0, 1000));
    expect(songDue(s)).toEqual({ dueAt: 61_000 + SONG_GRACE_MS, cueIndex: 0, startedAt: 1000 });
    expect(songDue(run(s, { k: 'media.pause', at: 2000 } as LiveEvent))).toBeNull();
    expect(songDue(run(s, { k: 'endService', at: 2000 }))).toBeNull();
  });
  it('another announcement does not touch the music', () => {
    const s = run(live(), go(0, 1000));
    expect(run(s, go(2, 9000)).audio).toEqual(s.audio);
  });
  it('shuffles, and each service otherwise', () => {
    const shuffle = { music: list({ shuffle: true }) };
    const s = run(live(shuffle), go(0, 1000));
    const { seed } = s.audio.content!;
    const seen = [0, 1, 2, 3].reduce<{ s: LiveState; all: string[] }>(
      (x, i) => ({ s: run(x.s, next(2000 + i)), all: [...x.all, playing(x.s)!] }),
      { s, all: [] },
    ).all;
    expect(seen).toEqual([0, 1, 2, 3].map((n) => songAt(list({ shuffle: true }), n, seed!)));
    expect([...seen].sort()).toEqual([...songs].sort());
    // The computer that plays it gets the same song ready before the GO.
    expect(playing(reduce(live(shuffle), go(0, 0)))).toBe(playing(s));
  });
});

describe('a video with sound', () => {
  it('has the music wait, and it goes on where it was', () => {
    const s = run(live(), go(0, 1000), go(1, 11_000));
    expect(s.audio.content).toMatchObject({ state: 'paused', positionMs: 10_000, waits: true });
    expect(songDue(s)).toBeNull();
    expect(run(s, go(2, 31_000)).audio.content).toMatchObject({
      mediaId: 'one',
      state: 'playing',
      startedAt: 21_000,
    });
  });
  it('Next song under it is heard once the video is over', () => {
    const s = run(live(), go(0, 1000), go(1, 11_000), next(12_000));
    expect(s.audio.content).toMatchObject({ mediaId: 'two', state: 'paused', positionMs: 0 });
    expect(run(s, go(2, 31_000)).audio.content).toMatchObject({ state: 'playing', startedAt: 31_000 });
  });
});

describe('leaving the loop', () => {
  it('stops the music, and going back brings back the song from where it was', () => {
    const s = run(live(), go(0, 1000), next(5000), go(3, 25_000));
    expect(s.audio.content).toBeNull();
    const back = run(s, go(0, 100_000));
    expect(back.audio.content).toMatchObject({ mediaId: 'two', state: 'playing', startedAt: 80_000 });
    expect(playing(run(back, ended(back, 140_000)))).toBe('three');
  });
  it('carries it on through the next item, and no further', () => {
    const s = run(live({ musicCarries: true }), go(0, 1000), go(3, 5000));
    expect(s.audio.content).toMatchObject({ mediaId: 'one', state: 'playing', startedAt: 1000 });
    const second = run(s, ended(s, 61_000));
    expect(playing(second)).toBe('two');
    expect(run(second, go(0, 62_000)).audio.content?.mediaId).toBe('two');
    expect(run(second, go(4, 63_000)).audio.content).toBeNull();
  });
  it('the item it is carried into being skipped, the one after has it', () => {
    const s = run(live({ musicCarries: true }), go(0, 1000), {
      k: 'item.skip',
      itemId: 'a',
      skipped: true,
    });
    expect(playing(run(s, go(4, 5000)))).toBe('one');
  });
  it('a video with sound that it is carried into is heard alone', () => {
    const s = run(live({ musicCarries: true }, [pic('a', 'film'), pic('b')]), go(0, 1000), go(3, 5000));
    expect(s.audio.content).toMatchObject({ state: 'paused', waits: true });
  });
  it('another sound takes its place, and it comes back after it', () => {
    const s = run(live({}, [pic('a', 'own'), pic('b')]), go(0, 1000), go(3, 11_000));
    expect(playing(s)).toBe('own');
    expect(run(s, go(0, 50_000)).audio.content).toMatchObject({ mediaId: 'one', startedAt: 40_000 });
  });
  it('End service forgets it', () => {
    const s = run(live(), go(0, 1000), go(3, 5000), { k: 'endService', at: 6000 });
    expect(s.music).toBeUndefined();
  });
});

describe('Fade out music', () => {
  const faded = () => run(live(), go(0, 1000), { k: 'audio.stop', at: 11_000 });
  it('keeps it out while the loop goes round', () => {
    const s = run(faded(), go(1, 12_000), go(2, 32_000), go(0, 37_000));
    expect(s.audio.content).toBeNull();
    expect(musicFaded(s)).toMatchObject({ mediaId: 'one' });
    expect(musicNow(s)).toEqual({
      itemId: 'pre',
      list: 'Christmas',
      mediaId: 'one',
      next: 'two',
      faded: true,
    });
  });
  it('Clear layer > Stop audio is the same', () => {
    const s = run(live(), go(0, 1000), { k: 'clear', layer: 'audio', at: 11_000 });
    expect(run(s, go(2, 12_000)).audio.content).toBeNull();
  });
  it('Play music brings it back from there', () => {
    const s = run(faded(), { k: 'music.play', at: 20_000 });
    expect(s.audio.content).toMatchObject({ mediaId: 'one', state: 'playing', startedAt: 10_000 });
    expect(musicNow(s)).toEqual({ itemId: 'pre', list: 'Christmas', mediaId: 'one', next: 'two' });
    // It is the loop's music as before: it stops with the loop.
    expect(run(s, go(3, 21_000)).audio.content).toBeNull();
  });
  it('coming back to the loop brings it back', () => {
    const s = run(faded(), go(3, 12_000), go(0, 20_000));
    expect(s.audio.content).toMatchObject({ mediaId: 'one', startedAt: 10_000 });
    expect(musicFaded(s)).toBeUndefined();
    // And this time nobody faded it out: another sound does not keep it out.
    expect(playing(run(s, go(3, 21_000), go(2, 22_000)))).toBe('one');
  });
  it('neither button does anything where there is no music', () => {
    const s = run(live(), go(4, 1000));
    expect(run(s, next(2000), { k: 'music.play', at: 2000 }).audio).toEqual(s.audio);
  });
});

it('blanking the slide leaves the music', () => {
  const s = run(live(), go(0, 1000), { k: 'clear', layer: 'slide', at: 2000 });
  expect(playing(s)).toBe('one');
});

it('one song goes on by itself, and is found where it was too', () => {
  const one = { musicId: undefined, music: undefined, audioMediaId: 'one' };
  const s = run(live(one), go(0, 1000), go(3, 5000));
  expect(s.audio.content).toBeNull();
  expect(run(s, go(0, 9000)).audio.content).toMatchObject({ mediaId: 'one', loop: true, startedAt: 5000 });
  expect(songDue(run(s, go(0, 9000)))).toBeNull();
});

describe('music that a slide or an item starts', () => {
  const starts = (id: string, play = 'M', mediaId = 'pic') =>
    ({ id, kind: 'media', mediaId, onShow: { music: { play } } }) as PlaylistItem;
  const fades = (id: string) =>
    ({ id, kind: 'media', mediaId: 'pic', onShow: { music: { fade: true } } }) as PlaylistItem;
  const one = { ...list(), id: 'N', name: 'One song', songs: [{ id: 'x', mediaId: 'own' }] };
  const service = (items: PlaylistItem[], manifestId = 'm', lists = [list(), one]) => {
    const r = resolved(items, manifestId);
    return { ...r, playlist: { ...r.playlist, music: lists } } as ResolvedPlaylist;
  };
  const on = (...items: PlaylistItem[]) =>
    reduce(initialState(), { k: 'goLive', resolved: service(items), at: 1 } as LiveEvent);

  it('goes on under what follows, one song after the other, until something fades it', () => {
    let s = run(on(starts('a'), pic('b'), pic('c'), fades('d')), go(0, 1000), go(1, 5000));
    expect(s.audio.content).toMatchObject({ list: 'M', mediaId: 'one', state: 'playing', startedAt: 1000 });
    expect(songDue(s)?.dueAt).toBe(61_000 + SONG_GRACE_MS);
    s = run(s, ended(s, 61_000), go(2, 62_000));
    expect(playing(s)).toBe('two');
    expect(musicNow(s)).toMatchObject({ list: 'Christmas', mediaId: 'two', next: 'three' });
    s = run(s, go(3, 70_000));
    expect(s.audio).toMatchObject({ content: null, at: 70_000 });
    expect(musicNow(s)).toBeUndefined();
  });
  it('going to it again while it plays does not start it over', () => {
    const s = run(on(starts('a'), starts('b')), go(0, 1000));
    expect(run(s, go(1, 9000)).audio).toEqual(s.audio);
    expect(run(s, go(1, 9000), go(0, 9500)).audio).toEqual(s.audio);
  });
  it('another playlist takes its place, and one song alone goes round', () => {
    const s = run(on(starts('a'), starts('b', 'N')), go(0, 1000), go(1, 9000));
    expect(s.audio.content).toMatchObject({ list: 'N', mediaId: 'own', loop: true, startedAt: 9000 });
    expect(s.audio.content).not.toHaveProperty('song');
    expect(songDue(s)).toBeNull();
  });
  it('waits for a video with sound, and goes on after it', () => {
    let s = run(on(starts('a'), pic('v', 'film'), pic('c')), go(0, 1000), go(1, 6000));
    expect(s.audio.content).toMatchObject({ state: 'paused', waits: true, positionMs: 5000 });
    s = run(s, go(2, 26_000));
    expect(s.audio.content).toMatchObject({ state: 'playing', startedAt: 21_000 });
    // Started by the video itself, it waits from the start.
    s = run(on(starts('v', 'M', 'film'), pic('c')), go(0, 1000));
    expect(s.audio.content).toMatchObject({ list: 'M', state: 'paused', waits: true, positionMs: 0 });
  });
  it('gives way to a loop with music of its own', () => {
    const s = run(
      on(starts('a'), loop({ music: { ...list(), songs: [{ id: 'q', mediaId: 'four' }] } })),
      go(0, 1),
      go(1, 9),
    );
    expect(s.audio.content).toMatchObject({ mediaId: 'four', fromCue: 1 });
  });
  it('Clear slide leaves it, Fade out and Next song work on it', () => {
    const s = run(on(starts('a'), pic('b')), go(0, 1000));
    expect(playing(run(s, { k: 'clear', layer: 'slide', at: 2000 } as LiveEvent))).toBe('one');
    expect(playing(run(s, next(2000)))).toBe('two');
    expect(run(s, { k: 'audio.stop', at: 2000 }, go(1, 3000)).audio.content).toBeNull();
  });
  it('a slide that fades the music of its loop keeps it out until the loop is left', () => {
    const r = service([loop(), pic('z')]);
    const s0 = reduce(initialState(), { k: 'goLive', resolved: r, at: 1 } as LiveEvent);
    s0.cues[1] = { ...s0.cues[1]!, music: { fade: true }, holdsMusic: undefined } as never;
    const s = run(s0, go(0, 1000), go(1, 2000), go(2, 3000));
    expect(s.audio.content).toBeNull();
    expect(musicFaded(s)).toBeTruthy();
  });
  it('an update of the show does not stop it, also when the item that started it is gone', () => {
    const s = run(on(starts('a'), pic('b'), pic('c')), go(0, 1000), go(2, 2000));
    const at = (r: ResolvedPlaylist) =>
      run(s, { k: 'goLive', keep: true, resolved: r, at: 5000 } as unknown as LiveEvent);
    for (const items of [[pic('b'), pic('c')], [pic('n'), starts('a'), pic('c')], [pic('c')]])
      expect(at(service(items, 'm2')).audio.content).toMatchObject({ mediaId: 'one', startedAt: 1000 });
  });
});
