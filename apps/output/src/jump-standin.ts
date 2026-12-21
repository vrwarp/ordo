import type { Slide } from '@ordo/domain';
import type { DrawingSwitches } from '@ordo/renderer';
import type { FrameSplit } from '@ordo/renderer/frame.ts';
import { REFRESH_FADE_MS } from './late.ts';

/**
 * d/svc item 4b (0.16.0 track SS): a jump's stand-in. A GO to a cue that is neither armed nor warmed reaches the asset
 * worker as the live job of a cold slide, drawn whole in one turn after its pictures are read: under load that draw
 * reached the render worker after the GO's 33 ms lead (deepen2-MEM, one of the four units-live misses). On: such a
 * job first sends a stand-in (the slide's text and colours, `standInSlide`, one slice, no picture read) as the live
 * content, then its full copy as a refresh that fades in over it (`REFRESH_FADE_MS`, the late-units fade, design/14
 * "Late units"). The render stacks take both as they are (the full copy replaces the stand-in before the flip, or fades
 * in after it). A compile-time constant read as an injected default and tested both ways; a test never edits it. Per
 * window, `?jump=whole` keeps 0.15.0's whole draw (switches.ts). Off in 0.16.0 (owner 2026-12-20T05:52Z "wait": wait
 * for the full slide, as 0.15.0; the code stays); a test-mode window's `?jump=standin` turns it on for its tests.
 */
export const JUMP_STANDIN_ON = false;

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
    (on || drawing.jump === 'standin') &&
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

/**
 * The slide a jump's stand-in is made of (d/svc deepen 2): the part the full copy draws at once. The full copy is the
 * live draw a GO waits for, whose split leaves rule (e) out (`frame(false)`, `FrameOptions.area` false): when it has an
 * underlay frame, its direct part (the TOP objects, within the live clamp), else the job's slide, drawn whole at once.
 * A slide past the counts reaches the asset worker as the live clamp's cut, which keeps its BOTTOM objects: a stand-in
 * made of that showed the shapes under the frame without the words on top (or nothing: no text, no stand-in sent),
 * and cold jumps are exactly the slides with a frame not made yet. With rule (e) a slide within the counts but past one
 * frame of area would be cut to its top run too, dropping the words under it that the full copy draws at once
 * (svc-d2-standin-area). `frame(area)` is the worker's `frameOf` for the job.
 */
export function jumpStandInSlide(slide: Slide, frame: (area: boolean) => FrameSplit | undefined): Slide {
  return frame(false)?.direct ?? slide;
}
