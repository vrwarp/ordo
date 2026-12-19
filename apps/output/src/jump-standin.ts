import type { DrawingSwitches } from '@ordo/renderer';
import { REFRESH_FADE_MS } from './late.ts';

/**
 * d/svc item 4b (0.16.0 track SS): a jump's stand-in. A GO to a cue that is neither armed nor warmed reaches the asset
 * worker as the live job of a cold slide, drawn whole in one turn after its pictures are read: under load that draw
 * reached the render worker after the GO's 33 ms lead (deepen2-MEM, one of the four units-live misses). On: such a
 * job first sends a stand-in (the slide's text and colours, `standInSlide`, one slice, no picture read) as the live
 * content, then its full copy as a refresh that fades in over it (`REFRESH_FADE_MS`, the late-units fade, design/14
 * "Late units"). The render stacks take both as they are (the full copy replaces the stand-in before the flip, or fades
 * in after it). A compile-time constant read as an injected default and tested both ways; a test never edits it. Per
 * window, `?jump=whole` keeps 0.15.0's whole draw (switches.ts).
 */
export const JUMP_STANDIN_ON = true;

/** What decides a jump's stand-in: the job's kind and role and what kind of draw it is. */
export type JumpJob = {
  kind: 'slide' | 'image' | 'lowerThird' | 'props';
  role: 'live' | 'armed' | 'late' | undefined;
  /** A re-draw (its late parts): drawn as it is. */
  refresh: boolean;
  /** A B2 composite or a B1 picture's fallback: drawn as it is. */
  composite: boolean;
  fallback: boolean;
  /** Some unit (or the underlay frame) its plan copies is not made (`coldArm`). */
  cold: boolean;
};

/** Whether this job sends a jump stand-in first. */
export function jumpStandIn(
  job: JumpJob,
  drawing: Pick<DrawingSwitches, 'jump'>,
  on: boolean = JUMP_STANDIN_ON,
): boolean {
  return (
    on &&
    drawing.jump !== 'whole' &&
    job.kind === 'slide' &&
    job.role === 'live' &&
    !job.refresh &&
    !job.composite &&
    !job.fallback &&
    job.cold
  );
}

/** The job its full copy is delivered as, after a jump's stand-in: a refresh that fades in. */
export function jumpFullCopy<J extends object>(job: J): J {
  return { ...job, refresh: true, refreshFadeMs: REFRESH_FADE_MS };
}
