/** In a show from Decks Next plays the video or sound of a slide that waits for a click (state/mediaClick.ts). */
import type { Cue, LiveEvent } from '@ordo/domain';
import { initialState, reduce } from '@ordo/live-state';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLive } from '../src/state/live.ts';
import { notePlayed, takeMediaClick } from '../src/state/mediaClick.ts';

const cue = (index: number, over: Partial<Cue> = {}): Cue =>
  ({
    index,
    itemId: 'i',
    itemIndex: 0,
    kind: 'slide',
    presentationId: 'p',
    slideId: `s${index}`,
    ...over,
  }) as Cue;
const sound = (start: 'auto' | 'click', over = {}): Partial<Cue> => ({
  slideAudio: { mediaId: 'song', start, loop: false, untilCue: 0, ...over },
});
const video = (mediaStart: 'auto' | 'click'): Partial<Cue> => ({
  mediaId: 'clip',
  mediaKind: 'video',
  mediaObjectId: 'o1',
  mediaStart,
});

let at = 1000;
const state = () => useLive.getState().state;
const on = (e: Record<string, unknown>) =>
  useLive.setState({ state: reduce(state(), { at: (at += 1000), ...e } as unknown as LiveEvent) });
const show = (...cues: Partial<Cue>[]) => {
  useLive.setState({ state: { ...initialState(), mode: 'live', cues: cues.map((c, i) => cue(i, c)) } });
  on({ k: 'go', cueIndex: 0 });
};
/** One press of Next as the controller does it, and what it was for. */
const next = () => {
  const what = takeMediaClick();
  on({ k: what ? 'media.play' : 'next' });
  return what ?? (state().step?.n ? `step ${state().step!.n}` : `slide ${state().live}`);
};
const clip = () => state().layers.media.content?.state;
const song = () => state().audio.content?.state;
beforeEach(() => void (at += 100_000));

describe('Next on a slide with something that starts on click', () => {
  it('plays the sound once, and goes on after that, also when the sound has ended', () => {
    show(sound('click'), {});
    expect(next()).toBe('sound');
    expect(song()).toBe('playing');
    useLive.setState((s) => ({ state: { ...s.state, audio: { content: null, at, seq: 9 } } }));
    expect(next()).toBe('slide 1');
  });

  it('plays the video once, and goes on after that, while it plays or when it has ended', () => {
    show(video('click'), {});
    expect(clip()).toBe('paused');
    expect(next()).toBe('video');
    expect(clip()).toBe('playing');
    expect(next()).toBe('slide 1');
    on({ k: 'prev' });
    expect(clip()).toBe('paused');
    expect(next()).toBe('video');
    on({ k: 'media.ended', cueIndex: 0 });
    expect(clip()).toBe('ended');
    expect(next()).toBe('slide 1');
  });

  it('plays the video, then the sound, and goes on', () => {
    show({ ...video('click'), ...sound('click') }, {});
    expect([next(), clip(), song()]).toEqual(['video', 'playing', undefined]);
    expect([next(), clip(), song()]).toEqual(['sound', 'playing', 'playing']);
    expect(next()).toBe('slide 1');
  });

  it('makes the slide’s own clicks first, in their order, and plays after the last', () => {
    show({ ...video('click'), clicks: 2 }, {});
    expect([next(), next(), next(), next()]).toEqual(['step 1', 'step 2', 'video', 'slide 1']);
    // A click taken back is made again; the video is not played twice.
    show({ ...video('click'), clicks: 1 }, {});
    expect([next(), next()]).toEqual(['step 1', 'video']);
    on({ k: 'prev' });
    expect([next(), next()]).toEqual(['step 1', 'slide 1']);
  });

  it('plays it again when the speaker comes back to the slide, and on every round of a repeat', () => {
    show(sound('click'), {});
    expect(next()).toBe('sound');
    expect(next()).toBe('slide 1');
    on({ k: 'go', cueIndex: 0 });
    expect(next()).toBe('sound');
    show({ ...video('click'), autoAdvanceMs: 5000 }, { autoAdvanceMs: 5000 });
    for (let round = 0; round < 3; round++) {
      on({ k: 'go', cueIndex: 0 });
      expect(next()).toBe('video');
      on({ k: 'go', cueIndex: 1 });
    }
  });

  it('goes on at once after F8 played it, also when it was paused since', () => {
    show(video('click'), {});
    notePlayed();
    on({ k: 'media.play' });
    on({ k: 'media.play' });
    expect(clip()).toBe('paused');
    expect(next()).toBe('slide 1');
  });

  it('goes on at once where a press would seem to do nothing', () => {
    // It played by itself.
    show({ ...video('auto'), ...sound('auto') }, {});
    expect(next()).toBe('slide 1');
    // Still processing when the show began: in no cue (the resolver leaves it out).
    show({}, {});
    expect(next()).toBe('slide 1');
    // Muted.
    show(sound('click', { gainDb: -100 }), {});
    expect(next()).toBe('slide 1');
  });
});
