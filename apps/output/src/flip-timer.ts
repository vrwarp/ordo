import type { DrawingSwitches } from '@ordo/renderer';

/**
 * d/svc item 4c (0.16.0 track SS): a due flip drawn on time when the compositor withholds the begin-frame. Three of the
 * four units-live misses traced in deepen2-MEM were render-worker frames that never ran: a missed vsync, then the rAF
 * callback 12-15 ms late with the content queued and ready. On: while a frame is asked for and its rAF has not run,
 * a timer checks after a frame and a quarter (then every half frame) whether a flip is due by the outputs' common
 * rule (`now + frame/2 >= at`, unchanged: nothing flips early); if so it runs that frame itself. Each frame request
 * runs once: the withheld rAF that arrives later draws nothing (render-frame.ts `frameLoop`). A compile-time
 * constant read as an injected default and tested both ways; a test never edits it. Per window, `?flip=raf` keeps
 * 0.15.0's rAF-only frames (switches.ts).
 */
export const FLIP_TIMER_ON = true;

/** The frame loop's timer (render-frame.ts `frameLoop`). */
export type FlipTimer = {
  on: boolean;
  /** Whether some layer's flip is due now (the engine's `flipDueNow`). */
  due: () => boolean;
  frameMs: () => number;
  setTimer: (cb: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
  /**
   * Review live-8: whether the window is hidden (the host's `visibility` message). A hidden window draws no frame
   * from the timer: its frames, and the `presented` count the link's watchdog reads, come from rAF alone (0.15.0).
   */
  hidden?: () => boolean;
};

/** Whether this window's frame loop runs the timer. */
export function flipTimerOn(drawing: Pick<DrawingSwitches, 'flip'>, on: boolean = FLIP_TIMER_ON): boolean {
  return on && drawing.flip !== 'raf';
}

/** The first check after a frame request, in frames; then every `RECHECK_FRAMES`. */
export const FIRST_CHECK_FRAMES = 1.25;
export const RECHECK_FRAMES = 0.5;
/**
 * Review live-8: a request whose rAF has not run this many frames after it was made stops polling (a minimised or
 * occluded window, where Chromium withholds rAF for good): the worker goes idle as in 0.15.0, and a flip due later
 * waits for its rAF. A withheld begin-frame (the case the timer is for) is 12-15 ms late, well within it.
 */
export const MAX_CHECK_FRAMES = 8;
