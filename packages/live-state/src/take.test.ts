import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LYRIC_STYLE,
  GoLiveCommand,
  type LiveEvent,
  type LiveState,
  localDigest,
  type Media,
  partOf,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  resolvePlaylist,
  shownPresentations,
  type Take,
  withTaken,
} from '@ordo/domain';
import { initialState, reduce, reduceAll, settleTextEdits } from './index.ts';
import { checkInvariants } from './invariants.ts';

/** Something new taken into a running service (design/42 step 7), as the hub and Booth both do it. */

const file = (hash: string) => ({ hash, bytes: 1, mime: 'x', path: hash });
const media = (id: string, hash = `${id}-file`, kind: Media['kind'] = 'video'): Media => ({
  id,
  rev: 1,
  name: id,
  tags: [],
  kind,
  original: file(hash),
  delivery: file(hash),
  state: 'ready',
  loop: false,
  isBackground: false,
});
/** A deck of these words, one slide each; the slide ids are the deck's own. */
const deck = (id: string, words: string[], rev = 1): Presentation => ({
  id,
  rev,
  title: id,
  kind: 'slides',
  meta: { tags: [] },
  sections: [
    {
      id: `${id}-s`,
      label: 'S',
      short: 'S',
      slides: words.map((text, i) => ({
        id: `${id}-${i}`,
        objects: [
          {
            id: 't',
            type: 'text',
            box: { x: 0, y: 0, w: 9, h: 9, rotation: 0 },
            text,
            style: DEFAULT_LYRIC_STYLE,
            opacity: 1,
          },
        ],
      })),
    },
  ],
  arrangements: [],
  archived: false,
});
const row = (id: string, presentationId = id): PlaylistItem => ({ id, kind: 'presentation', presentationId });
type Lib = { playlist: Playlist; decks: Presentation[]; media?: Media[] };
const resolve = (lib: Lib, playlist = lib.playlist) =>
  resolvePlaylist(
    {
      playlist,
      presentation: (id) => lib.decks.find((d) => d.id === id),
      media: (id) => lib.media?.find((m) => m.id === id),
      fonts: () => [],
      looks: [],
      general: {},
    },
    playlist.id,
    { digest: localDigest },
  );
const lib = (over: Partial<Lib> = {}): Lib => ({
  playlist: { id: 'pl', rev: 3, name: 'Sunday', items: [row('song'), row('talk')] },
  decks: [deck('song', ['verse', 'chorus']), deck('talk', ['one', 'two', 'three']), deck('extra', ['new'])],
  ...over,
});
const live = (l: Lib, cueIndex: number, ...more: LiveEvent[]) =>
  reduceAll(initialState(), [
    { k: 'goLive', resolved: resolve(l) },
    { k: 'go', cueIndex, at: 1000 },
    ...more,
  ]);
/** As the hub and Booth do it. */
function taking(s: LiveState, l: Lib, take: Take): LiveState {
  expect(GoLiveCommand.safeParse({ k: 'goLive', playlistId: 'pl', take }).success).toBe(true);
  const now = settleTextEdits(s, true);
  const part = resolve(l, partOf(now.resolved!.playlist, take));
  const resolved = withTaken(now.resolved!, part, take, { digest: localDigest, fixed: now.fixedTexts });
  const out = reduce(s, {
    k: 'goLive',
    resolved,
    keep: true,
    at: 5000,
    ...(take.aside ? { aside: take.aside } : {}),
  });
  expect(checkInvariants(out)).toEqual([]);
  return out;
}
const words = (s: LiveState) => {
  const c = s.layers.slide.content;
  const p = shownPresentations(s, c?.cueIndex ?? -1)?.[c?.presentationId ?? ''];
  const o = p?.sections.flatMap((x) => x.slides).find((x) => x.id === c?.slideId)?.objects[0];
  return o?.type === 'text' ? o.text : undefined;
};
const next = (s: LiveState) => reduce(s, { k: 'next', at: 6000 });
const rows = (s: LiveState) => s.resolved?.playlist.items.map((i) => i.id);

describe('an item added to a running service', () => {
  it('is in its place, and the slide on air is the one that was', () => {
    const l = lib();
    const s = taking(live(l, 1), l, { items: [{ item: row('extra'), after: 'song' }] });
    expect(rows(s)).toEqual(['song', 'extra', 'talk']);
    expect([words(s), words(next(s)), words(next(next(s)))]).toEqual(['chorus', 'new', 'one']);
    expect(s.resolved?.playlist.rev).toBe(3);
  });
  it('before the live one moves it along, and goes last when its neighbour is not there', () => {
    const l = lib();
    const s = taking(live(l, 3), l, { items: [{ item: row('extra') }] });
    expect(rows(s)).toEqual(['extra', 'song', 'talk']);
    expect([s.live, words(s), words(next(s))]).toEqual([4, 'two', 'three']);
    expect(rows(taking(s, l, { items: [{ item: row('e2', 'extra'), after: 'gone' }] }))?.at(-1)).toBe('e2');
  });
  it('leaves what was fixed, skipped and armed in the service as it is', () => {
    const l = lib();
    const was = live(
      l,
      0,
      { k: 'slide.editText', presentationId: 'song', slideId: 'song-1', objectId: 't', text: 'Chorus!' },
      { k: 'slide.editText', presentationId: 'song', slideId: 'song-0', objectId: 't', text: 'Verse!' },
      { k: 'select', cueIndex: 3 },
    );
    expect(words(was)).toBe('verse');
    const s = taking(was, l, { items: [{ item: row('extra'), after: 'song' }] });
    expect([words(s), words(next(s))]).toEqual(['verse', 'Chorus!']);
    expect(s.cues[s.armed!]?.slideId).toBe('talk-1');
    // The one that waited for its slide to leave is there when it comes back.
    expect(words(reduce(next(s), { k: 'go', cueIndex: 0, at: 7000 }))).toBe('Verse!');
    expect(s.fixedTexts).toHaveLength(2);
    expect(s.resolved?.degraded).toBeUndefined();
  });
  it('while a video plays: it plays on, wherever it is now', () => {
    const l = lib({ media: [media('clip')] });
    l.playlist = {
      ...l.playlist,
      items: [...l.playlist.items, { id: 'film', kind: 'media', mediaId: 'clip' }],
    };
    const was = live(l, 5);
    const s = taking(was, l, { items: [{ item: row('extra') }] });
    expect(s.layers.media).toMatchObject({
      at: was.layers.media.at,
      content: { cueIndex: 6, keyCue: 5, startedAt: 1000, state: 'playing' },
    });
    expect(s.live).toBe(6);
    expect(s.held).toBeUndefined();
  });
  it('is refused when it cannot be had', () => {
    const l = lib();
    expect(() => taking(live(l, 0), l, { items: [{ item: row('x', 'nothing') }] })).toThrow(/deleted/);
    expect(() => taking(live(l, 0), l, { decks: ['extra'] })).toThrow(/not in the service/);
  });
});

describe('a deck replaced in a running service', () => {
  const fix: LiveEvent = {
    k: 'slide.editText',
    presentationId: 'talk',
    slideId: 'talk-2',
    objectId: 't',
    text: 'Three!',
  };
  it('by its newer version: the slide on air stays until the next GO', () => {
    const l = lib();
    const was = live(l, 3);
    l.decks[1] = deck('talk', ['ONE', 'TWO', 'THREE'], 2);
    const s = taking(was, l, { decks: ['talk'] });
    expect([words(s), words(next(s))]).toEqual(['two', 'THREE']);
    expect(words(reduce(s, { k: 'go', cueIndex: 3, at: 6000 }))).toBe('TWO');
  });
  it('by another file: Next goes on from the slide with the same words, or with the same number', () => {
    const l = lib();
    l.decks.push(deck('late', ['title', 'one', 'two', 'and a half', 'three']));
    const item = { ...row('talk', 'late') };
    const s = taking(live(l, 3), l, { items: [{ item }] });
    expect(rows(s)).toEqual(['song', 'talk']);
    expect([words(s), words(next(s))]).toEqual(['two', 'and a half']);
    // Taken again before anybody moved.
    const twice = taking(s, l, { items: [{ item: row('extra') }] });
    expect([words(twice), words(next(twice))]).toEqual(['two', 'and a half']);
    l.decks.push(deck('other', ['a', 'b', 'c']));
    const t = taking(live(l, 3), l, { items: [{ item: row('talk', 'other') }] });
    expect([words(t), words(next(t))]).toEqual(['two', 'c']);
  });
  it('says what was fixed and is not in the new one, and only that', () => {
    const l = lib();
    const was = live(l, 1, fix);
    const line = 'The new version of “talk” does not have what was fixed on slide 3: “Three!”';
    l.decks.push(deck('late', ['one', 'two', 'three']), deck('good', ['one', 'Three!']));
    expect(taking(was, l, { items: [{ item: row('talk', 'late') }] }).resolved?.degraded).toEqual([
      { cueIndex: -1, reason: line },
    ]);
    expect(taking(was, l, { items: [{ item: row('talk', 'good') }] }).resolved?.degraded).toBeUndefined();
    const before = resolve(l).presentations.talk;
    l.decks[1] = { ...deck('talk', ['one', 'two', 'three'], 2) };
    const s = taking(was, l, { decks: ['talk'] });
    expect(s.resolved?.degraded?.map((d) => d.reason)).toEqual([line]);
    expect(s.resolved?.presentations.talk).not.toEqual(before);
    // It is not said again with the next thing that is taken, and a fix made in the new version counts.
    expect(s.fixedTexts).toBeUndefined();
    expect(reduce(s, { k: 'endService', at: 9 }).fixedTexts).toBeUndefined();
  });
  it('keeps the file that plays, and takes the newer one of the deck that changed', () => {
    const l = lib({ media: [media('clip'), media('bg', 'bg-1', 'image')] });
    l.decks[1] = { ...l.decks[1]!, backgroundMediaId: 'bg' } as Presentation;
    l.playlist = {
      ...l.playlist,
      items: [...l.playlist.items, { id: 'film', kind: 'media', mediaId: 'clip' }],
    };
    const was = live(l, 5);
    l.media = [media('clip', 'clip-2'), media('bg', 'bg-2', 'image')];
    l.decks[1] = { ...l.decks[1]!, rev: 2 };
    const s = taking(was, l, { decks: ['talk'] });
    expect(s.resolved?.media.clip?.original.hash).toBe('clip-file');
    expect(s.resolved?.media.bg?.original.hash).toBe('bg-2');
    expect(s.resolved?.files.map((f) => f.hash).sort()).toEqual(['bg-1', 'bg-2', 'clip-file']);
  });
});

describe('shown for once over the service', () => {
  const once = (s: LiveState, l: Lib, id = 'x', deck = 'extra', after = 'song') =>
    taking(s, l, { items: [{ item: row(id, deck), after }], aside: id });
  const two = () => lib({ decks: [...lib().decks.slice(0, 2), deck('extra', ['new', 'newer'])] });

  it('goes up at once, and after its last slide comes the one that was up', () => {
    const l = two();
    const s = once(live(l, 0), l);
    expect([words(s), words(next(s)), words(next(next(s)))]).toEqual(['new', 'newer', 'verse']);
    const back = next(next(s));
    expect(back.back).toBeUndefined();
    expect(checkInvariants(back)).toEqual([]);
    // From there the service goes on as it was planned: past what was shown for once.
    expect([words(next(back)), words(next(next(back)))]).toEqual(['chorus', 'one']);
  });
  it('Back from its first slide is the slide that was up too, and going anywhere else ends it', () => {
    const l = two();
    const s = once(live(l, 1), l);
    expect(words(reduce(s, { k: 'prev', at: 6000 }))).toBe('chorus');
    const other = reduce(s, { k: 'go', cueIndex: s.cues.length - 1, at: 6000 });
    expect([words(other), other.back]).toEqual(['three', undefined]);
    expect(words(reduce(other, { k: 'prev', at: 7000 }))).toBe('two');
  });
  it('another one over it: both are passed by, and the service is back at the slide before the first', () => {
    const l = two();
    let s = once(live(l, 0), l);
    s = once(next(s), l, 'y', 'extra', 'x');
    expect(rows(s)).toEqual(['song', 'x', 'y', 'talk']);
    expect(words(s)).toBe('new');
    s = next(next(s));
    expect(words(s)).toBe('verse');
    expect([words(next(s)), words(next(next(s)))]).toEqual(['chorus', 'one']);
  });
  it('before the first GO, it goes on to what comes after it', () => {
    const l = two();
    const s = once(reduce(initialState(), { k: 'goLive', resolved: resolve(l) }), l, 'x', 'extra', 'none');
    expect(words(s)).toBe('new');
    expect(s.back).toBeUndefined();
  });
  it('is still where it was after something else is added, or skipped, meanwhile', () => {
    const l = two();
    let s = once(live(l, 1), l);
    s = taking(s, l, { items: [{ item: row('first', 'extra') }] });
    s = reduce(s, { k: 'item.skip', itemId: 'talk', skipped: true });
    expect(checkInvariants(s)).toEqual([]);
    expect(words(next(next(s)))).toBe('chorus');
  });
});
