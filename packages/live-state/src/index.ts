/*
 * The live state and its one reducer: what the hub, the operators and the screens agree on.
 */

export { initialState } from './state.ts';
export { reduce, startedWith, reduceAll } from './reduce.ts';
export { nextIsStep, goIsStep, isStale, autoAdvance, liveCue, slideFor } from './cues.ts';
export { settleTextEdits } from './textEdits.ts';
export { lightsBehind } from './triggers.ts';
export { musicFaded, SONG_GRACE_MS, songDue, musicNow } from './music.ts';
export { pendingSlideSound, startSlideSound, mediaPlayTarget } from './sound.ts';
export { isLiveStateShape, isLiveEventShape } from './guards.ts';
export { type ReduceErrorHandler, safeReduce, OptimisticState } from './optimistic.ts';
export * from './actions.ts';
export * from './invariants.ts';
