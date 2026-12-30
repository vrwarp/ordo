import type { AudioDesc, FramePlan } from '@ordo/renderer';

export type PlanLayer = 'background' | 'slide' | 'lowerThird' | 'media';
export const PLAN_LAYERS: PlanLayer[] = ['background', 'slide', 'lowerThird', 'media'];

/** What the last sync planned (LinkCore writes it, its parts read it). */
export type Plans = {
  live: FramePlan | undefined;
  armed: FramePlan | undefined;
  /**
   * The entry a running loop goes to next (design/37). The armed cue is what comes after the loop, so without this every
   * video of a loop would begin to load only when it is on.
   */
  loopNext: FramePlan | undefined;
  /** The live slide's click-start sound that waits for F8, preloaded by the audio master. */
  waitingSound: AudioDesc | undefined;
  /** The next song of a music playlist, ready as this one ends (design/41). */
  songAfter: AudioDesc | undefined;
};
