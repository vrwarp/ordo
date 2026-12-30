import type { LiveState } from '@ordo/domain';
import type { FromAsset } from '@ordo/renderer';
import type { Plans } from './plans.ts';

/** The asset worker's underlay frames (LinkCore's part): how many it made and dropped, and which slide lost the last one. */

export type UnderlayFramesDeps = {
  plans: Readonly<Plans>;
  state: () => LiveState;
  diagLog: (line: string) => void;
};

export class UnderlayFrames {
  /** The asset worker's underlay frames (renderer `frame.ts`): dropped past their time budget, bytes in progress. */
  framesOver = 0;
  /**
   * d/svc 7 (W46): the slide key of the job whose done reported the last frame dropped past its budget ('': none).
   * The health names the live cue only while that slide is live (review live-5: an armed, warm-up or late job's drop
   * is never blamed on the cue live at the time).
   */
  private framesOverKey = '';
  /** W46 (review live-6): the playlist copy (`manifestId`) live when that frame was dropped. */
  private framesOverManifest = '';
  framesMade = 0;
  frameWorkBytes = 0;
  private readonly d: UnderlayFramesDeps;

  constructor(deps: UnderlayFramesDeps) {
    this.d = deps;
  }

  /** The asset worker drew a job: the counts it carries, if any. */
  drawn(m: Extract<FromAsset, { t: 'done' }>): void {
    if (!m.frames) return;
    if (m.frames.over > this.framesOver) {
      this.framesOverKey = m.key;
      this.framesOverManifest = this.d.state().resolved?.manifestId ?? '';
    }
    if (m.frames.over > this.framesOver)
      this.d.diagLog(
        `${m.key.slice(0, 60)}: a frame past its time budget was dropped (${m.frames.over} so far): the slide keeps the part it draws at once`,
      );
    this.framesOver = m.frames.over;
    this.framesMade = m.frames.made;
    this.frameWorkBytes = m.frames.workBytes;
  }

  /** W46 (review live-6): End service, or another playlist copy live, forgets the last dropped frame's slide. */
  forgetService(state: LiveState): void {
    if (
      this.framesOverKey &&
      (state.mode !== 'live' || (state.resolved?.manifestId ?? '') !== this.framesOverManifest)
    )
      this.framesOverKey = '';
  }

  /** W46: the live cue while its slide is the one whose job dropped the last frame past its budget, else -1. */
  framesOverCueNow(): number {
    const live = this.d.state().live;
    return this.framesOverKey && this.d.plans.live?.slide.key === this.framesOverKey && live != null
      ? live
      : -1;
  }
}
