import {
  isHiddenCue,
  isSkippedCue,
  type LiveState,
  type Media,
  nextShownCue,
  Playlist,
  Presentation,
  type ResolvedPlaylist,
  runningBackgrounds,
} from '@ordo/domain';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { initialState, reduce } from './index.ts';

/**
 * The previews' backgrounds (`runningBackgrounds`) are those a service played in order has, and a slide that shows the
 * next one's background (`Slide.backgroundFromNext`) has it up before that slide comes.
 */

const NAMES = ['a', 'b', 'clock'];
const f = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const media = Object.fromEntries(
  [...NAMES, 'clip', 'song'].map((id) => [
    id,
    {
      id,
      rev: 1,
      name: id,
      tags: [],
      kind: id === 'clip' ? 'video' : id === 'song' ? 'audio' : 'image',
      original: f,
      delivery: f,
      state: 'ready',
      loop: false,
      isBackground: true,
      ...(id === 'clock' ? { countdown: {} } : {}),
    } as unknown as Media,
  ]),
);
const maybe = { nil: undefined, freq: 2 };
const bg = fc.option(fc.constantFrom(...NAMES), maybe);
const on = fc.option(fc.constant(true), maybe);
const slide = fc.record({ backgroundMediaId: bg, clearBackground: on, hidden: on, backgroundFromNext: on });
const deck = fc.record({
  kind: fc.constant('presentation'),
  slides: fc.array(slide, { minLength: 1, maxLength: 3 }),
  shared: bg,
  backgroundMediaId: bg,
  skipped: on,
});
const clip = fc.record({
  kind: fc.constant('media'),
  mediaId: fc.constantFrom('clip', 'song', 'a'),
  skipped: on,
});
const clears = fc.constantFrom(
  [],
  [{ do: 'clear', what: 'background' }],
  [
    { do: 'clear', what: 'messages' },
    { do: 'stageLook', lookId: 'x' },
  ],
);
const action = fc.oneof(
  fc.record({
    kind: fc.constant('trigger'),
    title: fc.constant('T'),
    actions: fc.oneof(clears, fc.constant([{ do: 'clear', what: 'all' }])),
    skipped: on,
  }),
  fc.record({ kind: fc.constant('header'), title: fc.constant('H'), actions: clears }),
);
const timer = fc.record({
  kind: fc.constant('timer'),
  timer: fc.constant({ kind: 'countdownFor', lengthMs: 60_000 }),
  mediaId: fc.option(fc.constant('clock'), maybe),
  skipped: on,
});
const loop = fc.record({
  kind: fc.constant('loop'),
  entries: fc.array(fc.oneof(deck, clip), { maxLength: 3 }),
  skipped: on,
});
const items = fc.array(
  fc.oneof({ weight: 4, arbitrary: deck }, clip, action, timer, { weight: 2, arbitrary: loop }),
  { maxLength: 6 },
);

type Spec = Record<string, unknown> & { slides?: object[]; shared?: string; entries?: Spec[] };
function show(specs: Spec[]): ResolvedPlaylist {
  const presentations: Record<string, Presentation> = {};
  const item = ({ slides, shared, entries, ...it }: Spec, id: string): object => {
    if (entries)
      return {
        ...it,
        id,
        defaultSlideMs: 5000,
        entries: entries.map(({ skipped: _s, ...e }, i) => item(e, `${id}e${i}`)),
      };
    if (!slides) return { ...it, id };
    presentations[id] = Presentation.parse({
      id,
      title: id,
      kind: 'slides',
      ...(shared ? { backgroundMediaId: shared } : {}),
      sections: [
        {
          id: 's',
          label: 'S',
          short: 'S',
          slides: slides.map((s, i) => ({ ...s, id: `${id}-${i}`, objects: [] })),
        },
      ],
    });
    return { ...it, id, presentationId: id };
  };
  const playlist = Playlist.parse({ id: 'p', name: 'P', items: specs.map((s, i) => item(s, `i${i}`)) });
  return { playlist, presentations, media } as unknown as ResolvedPlaylist;
}

it('any playlist: each cue is over the background a GO to it in order gives', () => {
  fc.assert(
    fc.property(items, (specs) => {
      const start = reduce(initialState(), { k: 'goLive', resolved: show(specs as Spec[]), at: 0 });
      const { cues } = start;
      let shown = start;
      let aside: LiveState | undefined;
      const seen = cues.map((c, i) => {
        if (!isSkippedCue(c)) aside = undefined;
        else if (cues[i - 1]?.itemId !== c.itemId) aside = shown;
        const s = reduce(aside ?? shown, { k: 'go', cueIndex: i, at: i + 1 });
        if (!isHiddenCue(c)) {
          if (aside) aside = s;
          else shown = s;
        }
        return s.layers.background.content?.mediaId;
      });
      expect(runningBackgrounds(cues, (id) => media[id], start.resolved!.playlist.items)).toEqual(seen);
    }),
    { numRuns: 1000 },
  );
});

it('any playlist: a slide that shows the next one’s background shows what a GO to that slide then does', () => {
  let tried = 0;
  fc.assert(
    fc.property(items, (specs) => {
      const start = reduce(initialState(), { k: 'goLive', resolved: show(specs as Spec[]), at: 0 });
      const { cues } = start;
      cues.forEach((c, i) => {
        // A loop plays round, and a GO into a skipped item takes it back in: Next alone says neither.
        if (!c.backgroundFromNext || c.autoAdvanceMs !== undefined || c.skipped) return;
        let j = nextShownCue(cues, i);
        // A trigger row and a sound leave the screens as they are.
        const passed = (k: number) => cues[k]!.kind === 'trigger' || cues[k]!.mediaKind === 'audio';
        while (j !== undefined && passed(j)) j = nextShownCue(cues, j);
        const next = j === undefined ? undefined : cues[j]!;
        if (next?.kind !== 'slide') return;
        const brings = next.backgroundMediaId && !media[next.backgroundMediaId]!.countdown;
        if (!next.clearBackground && !brings) return;
        tried++;
        const here = reduce(start, { k: 'go', cueIndex: i, at: 1 });
        const there = reduce(here, { k: 'go', cueIndex: j!, at: 2 });
        expect(here.layers.background.content?.mediaId).toBe(there.layers.background.content?.mediaId);
      });
    }),
    { numRuns: 2000 },
  );
  // Not an empty claim: such a slide before one that brings or clears a background comes up often enough.
  expect(tried).toBeGreaterThan(20);
});
