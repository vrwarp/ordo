/** In a show from Decks the first Next on a slide plays the sound that waits for a click (state/soundClick.ts). */
import type { Cue, LiveEvent } from '@ordo/domain';
import { initialState, reduce } from '@ordo/live-state';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLive } from '../src/state/live.ts';
import { takeSoundClick } from '../src/state/soundClick.ts';

const cue = (index: number, start?: 'auto' | 'click'): Cue =>
  ({
    index,
    itemId: 'i',
    itemIndex: 0,
    kind: 'slide',
    presentationId: 'p',
    slideId: `s${index}`,
    ...(start ? { slideAudio: { mediaId: 'song', start, loop: false, untilCue: index } } : {}),
  }) as unknown as Cue;
const on = (...events: LiveEvent[]) =>
  useLive.setState({ state: events.reduce(reduce, useLive.getState().state) });
const go = (cueIndex: number, at: number) => on({ k: 'go', cueIndex, at });

describe('Next on a slide whose sound starts on click', () => {
  beforeEach(() => {
    useLive.setState({
      state: { ...initialState(), mode: 'live', cues: [cue(0, 'click'), cue(1), cue(2, 'auto')] },
    });
  });

  it('is the sound’s once, and goes on after that, also when the sound has ended', () => {
    go(0, 1000);
    expect(takeSoundClick()).toBe(true);
    on({ k: 'media.play', at: 1100 });
    expect(useLive.getState().state.audio.content).toMatchObject({ mediaId: 'song', state: 'playing' });
    expect(takeSoundClick()).toBe(false);
    useLive.setState((s) => ({ state: { ...s.state, audio: { content: null, at: 1200, seq: 9 } } }));
    expect(takeSoundClick()).toBe(false);
  });

  it('is the sound’s again when the speaker comes back to the slide', () => {
    go(0, 11_000);
    expect(takeSoundClick()).toBe(true);
    go(1, 12_000);
    expect(takeSoundClick()).toBe(false);
    go(0, 13_000);
    expect(takeSoundClick()).toBe(true);
  });

  it('goes on at once where the sound played by itself', () => {
    go(2, 1000);
    expect(takeSoundClick()).toBe(false);
  });
});
