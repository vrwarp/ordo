/**
 * B1 "Pictures on" (0.13.0): the output's picture contract (design/29 §1.6 "B1: the chain the outputs ship with";
 * docs/b1-contracts.md). The worker message types and the renderer-side constants are in @ordo/renderer
 * `picture-contract.ts` (re-exported here), because the message unions live in @ordo/renderer `messages.ts`; this
 * file adds the link side: the first-draw clock, the hold bound, the watchdog, the link trace and the switch.
 *
 * Owner-pinned numbers (not re-derived; `bounds.test.ts` fails if one changes without the docs): 150, 183.3, the
 * 150 ms late-timer check, the watchdog's 120 and 400. Engineering choices are marked as such.
 */

export * from '@ordo/renderer/picture-contract.ts';

/**
 * The longest a GO waits for its picture or fallback before the stand-in is flipped (Q107): 150 ms after the link
 * RECEIVED the GO, on the monotonic clock (Q127.a): due = goReceipt + 150. A cue already live when its job is
 * first sent (render restart, late rows, take-over, hub restart): due = max(goReceipt, sendAt) + 150, never at once.
 */
export const PICTURE_FIRST_DRAW_MS = 150;

/** One frame at 60 Hz. */
export const FRAME_MS_60 = 1000 / 60;

/**
 * The hold bound the tests apply (owner-pinned 183.3 ms): the 150 ms first-draw wait plus two frames at 60 Hz
 * (33.3 ms), less the give-up timer's own measured lateness (Q112.a, Q116.a; `holdVerdict`, e2e/flipring.ts).
 */
export const HOLD_BOUND_MS = PICTURE_FIRST_DRAW_MS + 2 * FRAME_MS_60;

/**
 * A give-up timer that fires more than this late fails the check on its own (Q116.a: "the separate check that
 * fails a timer more than 150 ms late stays unchanged"). Its source was not recovered: RECONSTRUCTION.
 */
export const LATE_TIMER_FAIL_MS = 150;

/**
 * The link's lag meter records event-loop gaps of at least this long only (Q112.a); it is never the only source of
 * the subtraction: max(lag meter, the timer's own lateness) is subtracted (Q116.a).
 */
export const LAG_METER_MIN_GAP_MS = 20;

// ---- the asset-worker watchdog (design/29 §1.6 point 4; B1 §1.3) ----

/**
 * The asset worker is STALLED when no `beat` arrived for this long (Q123.a, owner: 120 ms; the definition questions
 * of Q128 are the orchestrator's).
 */
export const HEARTBEAT_MISS_MS = 120;

/** ... or when a job has been in flight this long while a live cue wants a result (Q123.a, owner: 400 ms). */
export const JOB_HARD_LIMIT_MS = 400;

/**
 * How often the asset worker beats (`watch.beatMs`). Engineering choice: three beats inside one miss window, so a
 * single late beat is not a stall.
 */
export const HEARTBEAT_MS = 40;

/** The stand-in flips about this long after a stall (Q123.a: "about 450 ms"): the hard limit plus margin. */
export const WATCHDOG_STANDIN_MS = 450;

/**
 * The stall e2e asserts the stand-in flipped within this long of the injected stall (B1 §1.3): wide enough for a
 * 2-CPU runner, narrow enough to tell a working watchdog (about 450 ms) from none (the 10 s stall).
 */
export const WATCHDOG_E2E_LIMIT_MS = 1000;

/** The injected stall of the watchdog e2e (`stall` message, ms). */
export const WATCHDOG_E2E_STALL_MS = 10_000;

// ---- admission (B1 §1.2, arm H) ----

/**
 * Measured floor of the admission window (Phase 0 item 4): the longest non-preemptible synchronous slice in the
 * asset worker on 2 CPUs at 1080 was 169.5 ms. ADMIT_WINDOW_MS must not be below it.
 */
export const ADMIT_WINDOW_MIN_MS = 170;

/**
 * No decode or upload of the NEXT cue's picture starts within this long of an imminent or just-sent GO, nor while a
 * live job waits. PROVISIONAL (engineering placeholder at the measured floor plus a frame budget): arm H (C1 M1)
 * sets the value from its investigation; a change goes through the orchestrator (T0 owns this file).
 */
export const ADMIT_WINDOW_MS = 200;

// ---- the link trace (C1; B1 §1.4) ----

/**
 * Records the link trace ring holds before it wraps. Derivation: at most about 12 records a GO (arm, flip, held,
 * fallback start/cancel, job start/end for picture and fallback, send, give-up) at one GO every 150 ms = 80/s,
 * x 333 s (arm N's window) x 2 = 53,280, rounded up to 2^16.
 */
export const LINK_TRACE_RECORDS = 65_536;

export type LinkTraceKind =
  | 'arm'
  | 'flip'
  | 'held'
  | 'giveup'
  | 'fbstart'
  | 'fbcancel'
  | 'jobstart'
  | 'jobend'
  | 'send'
  | 'stall'
  | 'respawn';

/**
 * One link trace record: `seq` its number, `t` Date.now() (trace only), `mono` monoNow() (every comparison),
 * `key` and `cue` what it is about (`''` and -1 when nothing), `lateness` on a 'giveup' the timer's own lateness
 * (fired minus due, monotonic ms; Q116.a, Q127.a). On 'jobstart'/'jobend' the worker's `JobSpan` fields.
 */
export type LinkTraceRecord = {
  seq: number;
  t: number;
  mono: number;
  kind: LinkTraceKind;
  key: string;
  cue: number;
  lateness?: number;
  pool?: 'picture' | 'general' | 'none';
  lane?: string;
  gen?: number;
  cancelled?: boolean;
};

/** The trace, oldest first; `dropped` counts overwritten records. The causal check refuses a trace with dropped > 0. */
export type LinkTraceSnapshot = {
  records: LinkTraceRecord[];
  seq: number;
  dropped: number;
  capacity: number;
};

// ---- the switch (C2 parses it; switches.ts) ----

/**
 * `?picture=off`: the output draws every cue as on main (no picture, no probe, no fallback job, no give-up timer:
 * the base path, message stream equal to base). Test mode only, like `?unitTurnMs=` (refused otherwise); whether it
 * becomes a documented venue switch is open. Any other value, or absent: 'on' (pictures when the hub offers them).
 */
export type PictureSwitch = 'on' | 'off';
export const PICTURE_SWITCH_PARAM = 'picture';

/** The grammar of the switch: 'off' exactly turns pictures off; everything else leaves them on. */
export function pictureSwitch(value: string | null): PictureSwitch {
  return value === 'off' ? 'off' : 'on';
}
