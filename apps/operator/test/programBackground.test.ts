import {
  DEFAULT_LYRIC_STYLE,
  LOOK_LOWER_THIRD,
  LOOK_MAIN,
  LOOK_STAGE,
  LOOK_STREAM,
  type LiveEvent,
  type LiveState,
  type Look,
  type Media,
  type PlaylistItem,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
} from '@ordo/domain';
import { initialState, reduce, reduceAll } from '@ordo/live-state';
import { planFrame } from '@ordo/renderer/plan.ts';
import { propsModel } from '@ordo/renderer/props.ts';
import { thumbs } from '../src/services/thumbs.ts';
import { describe, expect, it } from 'vitest';
import { onAirBackground } from '../src/lib/lookPreviews.ts';
import { lookPreviewJob } from '../src/views/editor/LookPreviews.tsx';

/**
 * The Program monitor without a stream from the screens (the demo) draws the live slide itself: over the background
 * the service runs, as the screens do (`planFrame`), not over the one its presentation names.
 */

const media = (id: string): Media => ({
  id,
  rev: 1,
  name: id,
  tags: [],
  kind: 'image',
  original: { hash: `${id}-file`, bytes: 1, mime: 'image/png', path: `files/${id}-file` },
  state: 'ready',
  loop: false,
  isBackground: true,
});
const library: Record<string, Media> = {
  song: media('song'),
  chosen: media('chosen'),
  holding: media('holding'),
};

/** A slide on the colour it was imported on, with its words. */
const slide = (id: string, over: Partial<Slide> = {}): Slide => ({
  id,
  objects: [
    {
      id: `${id}-colour`,
      type: 'shape',
      box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
      shape: 'rect',
      fill: { r: 20, g: 40, b: 120, a: 1 },
      opacity: 1,
      radius: 0,
      origin: { src: 'pro7', role: 'bg' },
    },
    {
      id: `${id}-words`,
      type: 'text',
      box: { x: 100, y: 400, w: 1720, h: 300, rotation: 0 },
      text: 'Amazing grace',
      style: DEFAULT_LYRIC_STYLE,
      opacity: 1,
    },
  ],
  ...over,
});
const song = (id: string, slides: Slide[], over: Partial<Presentation> = {}): Presentation => ({
  id,
  rev: 1,
  title: id,
  kind: 'song',
  meta: { tags: [] },
  sections: [{ id: `${id}-v`, label: 'Verse', short: 'V', slides }],
  arrangements: [],
  archived: false,
  ...over,
});

const presentations = {
  grace: song('grace', [slide('g1')], { backgroundMediaId: 'song' }),
  plain: song('plain', [slide('p1')]),
};
const item = (presentationId: string, over: Partial<PlaylistItem> = {}) =>
  ({ id: `i-${presentationId}`, kind: 'presentation', presentationId, ...over }) as PlaylistItem;

function live(items: PlaylistItem[], ...events: LiveEvent[]): LiveState {
  const resolved: ResolvedPlaylist = {
    playlist: { id: 'pl', rev: 1, name: 'Sunday', items },
    presentations,
    media: library,
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm',
  };
  return reduceAll(reduce(initialState(), { k: 'goLive', resolved }), events);
}
const go = (cueIndex: number): LiveEvent => ({ k: 'go', cueIndex, at: 10 + cueIndex });

/** What Program draws for the live cue, and what a screen of the same look draws. */
function both(state: LiveState, look: Look) {
  const cue = state.cues[state.live!]!;
  const presentation = state.resolved!.presentations[cue.presentationId!]!;
  const own = presentation.sections.flatMap((s) => s.slides).find((s) => s.id === cue.slideId)!;
  const job = lookPreviewJob({
    look,
    presentation,
    slide: own,
    media: (id) => library[id],
    width: 480,
    onAir: onAirBackground(state),
  });
  const plan = planFrame(state, look);
  const ids = (s: Slide | undefined) => s?.objects.map((o) => o.id);
  return {
    program: { bg: job.bg, objects: ids(job.slide) },
    screen: { bg: plan.background.desc?.hash, objects: ids(plan.slide.desc?.slide) },
  };
}

describe("Program's own picture is over the background on air", () => {
  it("a playlist item's Background is shown, without the colour the slide was imported on", () => {
    const { program, screen } = both(
      live([item('grace', { backgroundMediaId: 'chosen' })], go(0)),
      LOOK_MAIN,
    );
    expect(program).toEqual({ bg: 'chosen-file', objects: ['g1-words'] });
    expect(program).toEqual(screen);
  });

  it("the song's own when the item names none", () => {
    const { program, screen } = both(live([item('grace')], go(0)), LOOK_MAIN);
    expect(program).toEqual({ bg: 'song-file', objects: ['g1-colour', 'g1-words'] });
    expect(program).toEqual(screen);
  });

  it('the one kept from the item before, and none where the item keeps none', () => {
    const before = item('grace', { backgroundMediaId: 'chosen' });
    const kept = both(live([before, item('plain', { keepBackground: true })], go(0), go(1)), LOOK_MAIN);
    expect(kept.program.bg).toBe('chosen-file');
    expect(kept.program).toEqual(kept.screen);
    const cleared = both(live([before, item('plain')], go(0), go(1)), LOOK_MAIN);
    expect(cleared.program.bg).toBeUndefined();
    expect(cleared.program).toEqual(cleared.screen);
  });

  it('a look that hides backgrounds keeps its holding image, or none, and the slide as it is', () => {
    const state = live([item('grace', { backgroundMediaId: 'chosen' })], go(0));
    for (const look of [LOOK_LOWER_THIRD, LOOK_STREAM, { ...LOOK_LOWER_THIRD, holdingMediaId: 'holding' }]) {
      expect(look.layers.background.visible).toBe(false);
      const { program, screen } = both(state, look);
      expect(program.bg).toBe(look.holdingMediaId ? 'holding-file' : undefined);
      expect(program.bg).toBe(screen.bg);
      expect(program.objects).toEqual(['g1-colour', 'g1-words']);
    }
  });
});

describe("Program's own picture has the props on air, not a look preview's made-up ones", () => {
  const AT = Date.UTC(2027, 0, 3, 10, 30);
  const job = (state: LiveState, now = AT) =>
    lookPreviewJob({
      look: LOOK_STAGE,
      presentation: presentations.grace,
      slide: presentations.grace.sections[0]!.slides[0]!,
      media: (id) => library[id],
      width: 480,
      onAir: onAirBackground(state),
      propsNow: propsModel(state, LOOK_STAGE, { now, timeZone: 'UTC', clock24h: true }),
    });
  const texts = (j: ReturnType<typeof job>) => j.propsNow?.items.map((i) => [i.id, i.text]);

  it('only the clock when nothing else is up on the stage', () => {
    const j = job(live([item('grace')], go(0)));
    expect(j.props).toBeUndefined();
    expect(texts(j)).toEqual([['clock', '10:30']]);
  });

  it('the words of the message that is up, until it is gone', () => {
    const state = live([item('grace')], go(0), {
      k: 'message.send',
      id: 'm1',
      text: 'Placeholder message',
      ttlMs: 60_000,
      at: AT,
    });
    expect(texts(job(state))).toContainEqual(['message', 'Placeholder message']);
    expect(texts(job(state, AT + 61_000))?.map(([id]) => id)).toEqual(['clock']);
  });

  it('another picture when what is up changes', () => {
    const state = live([item('grace')], go(0));
    expect(thumbs.keyOf(job(state))).toBe(thumbs.keyOf(job(state, AT + 1000)));
    expect(thumbs.keyOf(job(state))).not.toBe(thumbs.keyOf(job(state, AT + 60_000)));
  });
});
