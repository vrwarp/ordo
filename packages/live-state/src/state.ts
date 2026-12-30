import type { LayerState, LiveState } from '@ordo/domain';

export function emptyLayer<T>(at = 0, seq = 0): LayerState<T> {
  return { content: null, at, seq };
}

export function initialState(): LiveState {
  return {
    seq: 0,
    mode: 'idle',
    cues: [],
    layers: {
      background: emptyLayer(),
      slide: emptyLayer(),
      lowerThird: emptyLayer(),
      media: emptyLayer(),
    },
    props: { logo: false, at: 0, seq: 0 },
    audio: emptyLayer(),
    timers: {},
    messages: [],
    black: false,
  };
}
