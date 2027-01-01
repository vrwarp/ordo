import { describe, expect, it } from 'vitest';
import { expandCues } from './cues.ts';
import type { Cue } from './live.ts';
import { runningBackgrounds } from './runningBackground.ts';
import { type Media, Playlist, type PlaylistItem, Presentation } from './schemas.ts';

const media = Object.fromEntries(
  ['sea', 'hills', 'clock', 'clip'].map((id) => [
    id,
    { id, name: id, kind: id === 'clip' ? 'video' : 'image', ...(id === 'clock' ? { countdown: {} } : {}) },
  ]),
) as unknown as Record<string, Media>;
const decks: Record<string, Presentation> = {};
const deck = (id: string, slides: object[], over: object = {}) => {
  decks[id] = Presentation.parse({
    id,
    title: id,
    kind: 'slides',
    sections: [
      {
        id: 's',
        label: 'S',
        short: 'S',
        slides: slides.map((s, i) => ({ id: `${id}${i}`, objects: [], ...s })),
      },
    ],
    ...over,
  });
};
deck('song', [{}, {}], { backgroundMediaId: 'sea' });
deck('last', [{}], { backgroundMediaId: 'hills' });
deck('empty', [{}]);
deck('two', [{}, {}]);
deck('clears', [{}, { clearBackground: true }, {}]);
deck('starts', [{}, { backgroundMediaId: 'hills' }, {}]);
deck('hides', [{ hidden: true, backgroundMediaId: 'hills' }, {}]);

const show = (presentationId: string, over: object = {}) => ({
  kind: 'presentation',
  presentationId,
  ...over,
});
const playlistOf = (items: object[]) =>
  Playlist.parse({ id: 'p', name: 'P', items: items.map((it, i) => ({ id: `i${i}`, ...it })) });
const cuesOf = (...items: object[]): Cue[] =>
  expandCues({
    playlist: playlistOf(items),
    presentations: decks,
    media,
  });
const run = (...items: object[]) =>
  runningBackgrounds(cuesOf(...items), (id) => media[id], playlistOf(items).items);
const loop = (...entries: object[]): object => ({
  kind: 'loop',
  defaultSlideMs: 5000,
  entries: entries.map((e, i) => ({ id: `e${i}`, ...e })) as unknown as PlaylistItem[],
});

describe('runningBackgrounds', () => {
  it('goes on behind every item that has none, until one starts another', () => {
    expect(run(show('song'), show('empty'), show('two'), show('last'))).toEqual([
      'sea',
      'sea',
      'sea',
      'sea',
      'sea',
      'hills',
    ]);
    expect(run(show('song'), show('two'), show('empty'))).toEqual(Array(5).fill('sea'));
    expect(run(show('empty'))).toEqual([undefined]);
  });
  it('ends where a slide clears it, and goes on from a slide that starts one', () => {
    expect(run(show('song'), show('clears'))).toEqual(['sea', 'sea', 'sea', undefined, undefined]);
    // A first slide without one shows what ran before the item: nothing here.
    expect(run(show('starts'), show('empty'))).toEqual([undefined, 'hills', 'hills', 'hills']);
  });
  it('a clearing slide shows none, though its presentation has one', () => {
    deck('mixed', [{}, { clearBackground: true }], { backgroundMediaId: 'sea' });
    expect(run(show('mixed'), show('empty'))).toEqual(['sea', undefined, undefined]);
  });
  it('a hidden slide and a skipped item show theirs and leave nothing behind', () => {
    expect(run(show('song'), show('hides'), show('empty'))).toEqual(['sea', 'sea', 'hills', 'sea', 'sea']);
    expect(run(show('song'), show('starts', { skipped: true }), show('empty'))).toEqual([
      'sea',
      'sea',
      'sea',
      'hills',
      'hills',
      'sea',
    ]);
    expect(run(show('song'), show('two', { skipped: true }), show('empty'))).toEqual(Array(5).fill('sea'));
  });
  it('a deck of a loop without one shows that of the deck before it', () => {
    expect(run(show('last'), loop(show('empty'), show('song'), show('empty'), show('two')))).toEqual([
      'hills',
      'hills',
      'sea',
      'sea',
      'sea',
      'sea',
      'sea',
    ]);
  });
  it('stays under a video, ends with a trigger that clears it, and a drawn countdown ends with its item', () => {
    const clip = { kind: 'media', mediaId: 'clip' };
    expect(run(show('song'), clip, show('empty'))).toEqual(['sea', 'sea', 'sea', 'sea']);
    const clear = (what: string) => ({ do: 'clear', what });
    const row = (what: string) => ({ kind: 'trigger', title: 'T', actions: [clear(what)] });
    for (const what of ['all', 'background'])
      expect(run(show('song'), row(what), show('empty')).slice(2)).toEqual([undefined, undefined]);
    expect(run(show('song'), row('messages'), show('empty'))[3]).toBe('sea');
    // A section that clears it does so as it begins, and one of its items as that begins.
    const header = { kind: 'header', title: 'H', actions: [clear('background')] };
    expect(run(show('song'), header, show('empty'), show('last'), show('empty'))).toEqual([
      ...['sea', 'sea', undefined, 'hills', 'hills'],
    ]);
    expect(run(show('song'), show('two', { trigger: [clear('background')] }))[2]).toBeUndefined();
    const clock = { kind: 'timer', timer: { kind: 'countdownFor', lengthMs: 60_000 }, mediaId: 'clock' };
    expect(run(show('song'), clock, show('empty'))).toEqual(['sea', 'sea', 'clock', undefined]);
  });
  it('is one pass over the cues', () => {
    const [cue] = cuesOf(show('empty'));
    const cues = Array.from({ length: 20_000 }, (_, index) => ({ ...cue!, index }));
    let asked = 0;
    runningBackgrounds(
      [{ ...cues[0]!, backgroundMediaId: 'sea' }, ...cues],
      () => void asked++ as undefined,
      [],
    );
    expect(asked).toBe(20_000);
  });
});
