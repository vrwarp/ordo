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
const keep = (presentationId: string, over: object = {}) =>
  show(presentationId, { keepBackground: true, ...over });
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
  it('goes on behind an item that keeps it, and ends at one that does not', () => {
    expect(run(show('song'), keep('empty'), keep('two'), show('last'))).toEqual([
      'sea',
      'sea',
      'sea',
      'sea',
      'sea',
      'hills',
    ]);
    expect(run(show('song'), show('two'), keep('empty'))).toEqual(['sea', 'sea', ...Array(3)]);
    expect(run(keep('empty'))).toEqual([undefined]);
  });
  it('ends where a slide clears it, and goes on from a slide that starts one', () => {
    expect(run(show('song'), keep('clears'))).toEqual(['sea', 'sea', 'sea', undefined, undefined]);
    // Within an item nothing is cleared, whether it keeps what was before it or not.
    expect(run(show('starts'), keep('empty'))).toEqual([undefined, 'hills', 'hills', 'hills']);
  });
  it('a clearing slide shows none, though its presentation has one', () => {
    deck('mixed', [{}, { clearBackground: true }], { backgroundMediaId: 'sea' });
    expect(run(show('mixed'), keep('empty'))).toEqual(['sea', undefined, undefined]);
  });
  it('a hidden slide and a skipped item show theirs and leave nothing behind', () => {
    expect(run(show('song'), keep('hides'), keep('empty'))).toEqual(['sea', 'sea', 'hills', 'sea', 'sea']);
    expect(run(show('song'), keep('starts', { skipped: true }), keep('empty'))).toEqual([
      'sea',
      'sea',
      'sea',
      'hills',
      'hills',
      'sea',
    ]);
    expect(run(show('song'), show('two', { skipped: true }), keep('empty'))).toEqual([
      'sea',
      'sea',
      undefined,
      undefined,
      'sea',
    ]);
  });
  it('each deck of a loop keeps or clears what was before it', () => {
    expect(run(show('last'), loop(keep('empty'), show('song'), show('empty'), keep('two')))).toEqual([
      'hills',
      'hills',
      'sea',
      'sea',
      undefined,
      undefined,
      undefined,
    ]);
  });
  it('stays under a video, ends with a trigger that clears it, and a drawn countdown ends with its item', () => {
    const clip = { kind: 'media', mediaId: 'clip' };
    expect(run(show('song'), clip, keep('empty'))).toEqual(['sea', 'sea', 'sea', 'sea']);
    const clear = (what: string) => ({ do: 'clear', what });
    const row = (what: string) => ({ kind: 'trigger', title: 'T', actions: [clear(what)] });
    for (const what of ['all', 'background'])
      expect(run(show('song'), row(what), keep('empty')).slice(2)).toEqual([undefined, undefined]);
    expect(run(show('song'), row('messages'), keep('empty'))[3]).toBe('sea');
    // A section that clears it does so as it begins, and one of its items as that begins.
    const header = { kind: 'header', title: 'H', actions: [clear('background')] };
    expect(run(show('song'), header, keep('empty'), show('last'), keep('empty'))).toEqual([
      ...['sea', 'sea', undefined, 'hills', 'hills'],
    ]);
    expect(run(show('song'), keep('two', { trigger: [clear('background')] }))[2]).toBeUndefined();
    const clock = { kind: 'timer', timer: { kind: 'countdownFor', lengthMs: 60_000 }, mediaId: 'clock' };
    expect(run(show('song'), clock, keep('empty'))).toEqual(['sea', 'sea', 'clock', undefined]);
  });
  it('is one pass over the cues', () => {
    const [cue] = cuesOf(keep('empty'));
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
