/**
 * B1 "Pictures on" (0.13.0): the output's picture contract (design/29 §1.6 "B1: the chain the outputs ship with";
 * its constants block). The worker message types and the renderer-side constants are in @ordo/renderer
 * `picture-contract.ts` (re-exported here), because the message unions live in @ordo/renderer `messages.ts`; this
 * file adds the link side: the first-draw clock, the hold bound, the watchdog, the link trace and the switch.
 *
 * Owner-pinned numbers (not re-derived; `bounds.test.ts` fails if one changes without the docs): 150, 183.3, the
 * 150 ms late-timer check, the watchdog's 160 and 400 (as redefined by Q128.a: time with NO progress), the 50 ms
 * slice cap. Engineering choices are marked as such. FROZEN with the renderer contract (see its header): names and
 * shapes change only with a decision recorded in ADR 0017.
 */

import type {
  AssetBeat,
  AssetPong,
  ContentWhat,
  FlipAck,
  JobRank,
  JobSlice,
  JobSpan,
  GoneRefusal,
  PictureGone,
  PictureHeld,
  PictureReport,
  RingSnapshot,
  StandInReport,
} from '@ordo/renderer/picture-contract.ts';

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

// ---- the asset-worker watchdog (design/29 §1.6 point 4; B1 §1.3; Q123.a as redefined by Q128.a, O4) ----

/**
 * Owner (Q128.a): slide draw and picture prepare slices in the asset worker are capped at this, so the heartbeat
 * keeps coming. A target per slice, not a guarantee for one non-preemptible call (Phase 0 measured single calls of
 * 143-170 ms): a slice over the cap is a defect to fix in the worker, never a reason to widen the watchdog.
 * Known exception (owner Q142): the slide draw itself stays one turn (typically 40-53 ms, at most about 100 ms on
 * 2 CPUs); splitting it is on the post-B1 list (one more canvas per layer: about 8 MB at 1080, 33 MB at 4K).
 */
export const SLICE_CAP_MS = 50;

/**
 * SILENT (Q128.a; owner Q144: 160 ms, replacing Q123.a's and Q143's 120): no `beat` of the CURRENT generation
 * reached the link for this long. Judged only while a live-role job is outstanding and only after that generation's
 * first beat. A beat is evidence the thread turns; it is NOT progress of a job.
 */
export const HEARTBEAT_MISS_MS = 160;

/**
 * HUNG (Q128.a, owner 400 ms): beats arrive, a live-role job is outstanding, and for this long no progress event
 * of a live-role job arrived: no slice end, no decode or read settle, no report (`AssetBeat.liveWork` did not
 * rise). NOT wall time in flight: a cold fallback of 600-1000 ms that keeps settling decodes is healthy. The clock
 * restarts at each progress event and at the moment a job first becomes live (send at R0/R1, or `rerank` to live).
 * Progress is carried by `AssetBeat` 'work' beats (`work`, `liveWork`): without them HUNG cannot be told from
 * "busy", and HUNG must never ship as wall time in flight (that is Q123's reading, overridden by Q128.a).
 */
export const JOB_HARD_LIMIT_MS = 400;

/**
 * SILENT for a FRESH generation (owner Q139, refining O4): a newly started or respawned asset worker is judged
 * SILENT against this longer limit (the HUNG limit) until its first job ends (its first span end, report or
 * stand-in report that is not a cancel); after that the warm limit (`silentLimitMs`) applies. This is the 1920x1080
 * value: a larger window's grace scales with its pixels (owner Q145, `freshSilentLimitMs`). A worker that never
 * beats at birth is still caught, at its grace. HUNG is unchanged. Why: a fresh worker's first draws (cold fonts,
 * first canvas) ran single turns over 120 ms (the base then) and were respawned with no stall (C1-int class W).
 */
export const FRESH_SILENT_MS = JOB_HARD_LIMIT_MS;

/** Q143: the window size the warm SILENT limit (HEARTBEAT_MISS_MS) and the fresh grace are stated for. */
const SILENT_REF_PIXELS = 1920 * 1080;

/** w x h / (1920 x 1080), at least 1; a size that is not a positive finite number is judged as 1080 (1). */
function windowScale(w: number, h: number): number {
  const px = w * h;
  return Number.isFinite(px) && w > 0 && h > 0 ? Math.max(1, px / SILENT_REF_PIXELS) : 1;
}

/**
 * The warm SILENT limit of a window `w` x `h` (owner Q143, base Q144): HEARTBEAT_MISS_MS x max(1, w x h /
 * (1920 x 1080)), capped at the HUNG limit (JOB_HARD_LIMIT_MS). 1920x1080 and smaller: 160 ms; 2560x1440: 284.4 ms;
 * 3840x2160: 400 ms. The slide draw stays one turn (Q142) and its time grows with the canvas, so a larger window's
 * thread may be away longer between beats. A size that is not a positive finite number is judged as 1080 (never
 * as no limit). O11's warm-gap rule uses this limit.
 */
export function silentLimitMs(w: number, h: number): number {
  return Math.min(JOB_HARD_LIMIT_MS, HEARTBEAT_MISS_MS * windowScale(w, h));
}

/**
 * The fresh grace of a window `w` x `h` (owner Q145): FRESH_SILENT_MS x max(1, w x h / (1920 x 1080)), NOT capped.
 * 1920x1080 and smaller: 400 ms; 3840x2160: 1600 ms. It holds only until the generation's first job ends; HUNG
 * (JOB_HARD_LIMIT_MS on a started live job) is unchanged. A size that is not a positive finite number is judged as
 * 1080.
 */
export function freshSilentLimitMs(w: number, h: number): number {
  return FRESH_SILENT_MS * windowScale(w, h);
}

/**
 * Owner (Q146): when the watchdog reaches a SILENT or HUNG verdict it does not respawn at once: it posts a `ping` on
 * the asset port and waits up to this long. Any message of the current generation in that window cancels a SILENT
 * verdict (a pong, a delayed beat, anything); a HUNG one is cancelled only by progress of the live job, or by a pong
 * that names the live job running with progress within JOB_HARD_LIMIT_MS. Only a window with nothing of the kind
 * confirms the verdict, and only a confirmed verdict flips the stand-in, respawns, or counts in the respawn budget.
 * Why (EFix2 F12): under the 2-CPU load the asset-to-link channel delivered a turning worker's messages 270-430 ms
 * late, which read as SILENT or HUNG. A frozen worker is caught at most this much later than before.
 */
export const PING_CONFIRM_MS = 400;

/** Engineering: at most this many watchdog kills per GO; a further verdict for the same GO is traced, not acted on. */
export const WATCHDOG_KILLS_PER_GO = 1;

/** The two watchdog verdicts (O4): no beat (SILENT) or no progress of a live job (HUNG). */
export type StallWhy = 'silent' | 'hung';

/**
 * How often the asset worker beats (`watch.beatMs`). Engineering choice: a capped slice plus a beat fit inside one
 * miss window (50 + 40 < 160), so a thread that turns between capped slices is never SILENT.
 */
export const HEARTBEAT_MS = 40;

/**
 * The stand-in flips at min(GO + 150, the confirmed stall verdict). Q123.a's "about 450 ms" is the worst case of
 * HUNG: the 400 ms no-progress limit plus the link's check period and one frame; Q146 adds the ping's wait
 * (PING_CONFIRM_MS, 400): 850.
 */
export const WATCHDOG_STANDIN_MS = 850;

/**
 * The stall e2e asserts the respawn within this long of the GO (B1 §1.3): wide enough for a 2-CPU runner, narrow
 * enough to tell a working watchdog (about 850 ms with Q146's ping) from none (the 10 s stall). 1000 before Q146,
 * plus the ping's 400.
 */
export const WATCHDOG_E2E_LIMIT_MS = 1400;

/** The injected stall of the watchdog e2e (`stall` message, ms). */
export const WATCHDOG_E2E_STALL_MS = 10_000;

// ---- admission (B1 §1.2, arm H) ----

/**
 * Measured floor of the admission window (Phase 0 item 4): the longest non-preemptible synchronous slice in the
 * asset worker on 2 CPUs at 1080 was 169.5 ms. ADMIT_WINDOW_MS must not be below it. Measured BEFORE the 50 ms
 * slice cap: re-measure after Track B caps slices; until then 170 stays (the floor only falls with data).
 */
export const ADMIT_WINDOW_MIN_MS = 170;

/**
 * No decode or upload of the NEXT cue's picture starts within this long of an imminent or just-sent GO, nor while a
 * live job waits. PROVISIONAL (engineering placeholder at the measured floor plus a frame budget): arm H (C1 M1)
 * sets the value from its investigation; a change is recorded in ADR 0017.
 */
export const ADMIT_WINDOW_MS = 200;

// ---- memory (arm N; Q114) ----

/**
 * Arm N's ceiling on the summed PSS of the browser's processes at 1920x1080, MB (Q114). RECONSTRUCTION, unchanged
 * by O33 and O34: the largest summed PSS of the first two runs (2026-12-04, 2 CPUs: 518 MB without LibreOffice, 506 MB with
 * it) x 1.3, rounded up.
 */
export const MEMORY_CEILING_1080_MB = 680;

/**
 * The same ceiling at 3840x2160, MB: owner O34 (Q161) set it to 950, replacing O33's 800 (Q160), for O28's
 * pre-scaled bitmaps (about 33 MB a held 3840 bitmap; arm N measured 742-876 MB in the Answers8 runs, 733-766 MB in
 * Answers7 with O28, 632-645 before). Arm N's memory check at 3840 BLOCKS at it (the maximum sample is judged); its
 * lateness there is report-only (O32).
 */
export const MEMORY_CEILING_3840_MB = 950;

/** Arm N's memory ceiling for a w x h window: the 3840 figure above 1920 x 1080 pixels, else the 1080 one. */
export function memoryCeilingMb(w: number, h: number): number {
  return w * h > 1920 * 1080 ? MEMORY_CEILING_3840_MB : MEMORY_CEILING_1080_MB;
}

// ---- the link trace (C1; B1 §1.4) ----

/**
 * The most records one GO can put in the link trace (upper bound, not all co-occur): go 1, admit 1, rerank 1,
 * send 3 (fallback, stand-in, next picture), jobstart 3, jobend 3, held 2, fbstart 1, fbcancel 1, pcancel 1, arm 1,
 * flip 1, gone 1, giveup 1, standin 1, stall 1, respawn 1, slice 4 (guidance 72 1.7: the live and the next picture
 * job, a decode and a run each; arm I measured 22 slices in 15 GOs), ping 1 (Q146: one record a ping, at its
 * outcome; a cancelled SILENT ping restarts the silence at the cancel, so at most one a silence limit) = 29. The link traces job spans of kind picture,
 * fallback and standin ONLY: spans of slide/image/warm jobs are not per-GO and would unbound this sum. Beats are
 * traced only as 'beatgap' (O11): a generation's new longest gap, fresh, warm and warm-bare (Q147) apart; that is per
 * generation, not per GO (each record raises a maximum by at least 1 ms), so it is outside this sum.
 */
export const LINK_TRACE_PER_GO = 29;

/**
 * Records the link trace ring holds before it wraps (O9): LINK_TRACE_PER_GO x one GO every 150 ms (6.67/s) x 333 s
 * (arm N's window) x 2 = 128,760, rounded up to 2^17. The causal check refuses a trace with dropped > 0, so the
 * ring must hold a whole arm-N run. Memory rule (O9, guidance 12): the ring grows on demand and records only in
 * test mode or with the trace switch on; a venue output allocates nothing for it.
 */
export const LINK_TRACE_RECORDS = 131_072;

/**
 * The link trace's kinds. 'go': the GO received (`mono` = the receipt = the 150 ms anchor; `dup` on a second copy
 * of the same GO; a first send for a cue already live counts as a GO with `mono` = the send). 'pcancel': any ranked
 * non-fallback job cancelled (`jobKind` says which; its span still ends only at the worker's 'jobend'). 'standin':
 * the link sent a flipCue that targets a stand-in (`why` 'giveup' or a StallWhy). 'gone': a `pictureGone` read
 * (its `why`, `slot` and `refusal`, GateFix10). 'beatgap' (O11): the current generation's longest gap between consecutive beats grew (`gapMs`, on the beats' own
 * `at`; `fresh` when the gap began before the generation's first job end), so a run's longest warm and fresh gaps
 * are the last such records of each kind; a warm gap that is one known one-turn draw carries `drawMs` (Q147), and
 * the longest warm gap WITHOUT it (bare) has records of its own. 'ping' (Q146): one record a watchdog ping, at its
 * outcome (`outcome`, `by`, `waitMs`); 'stall' and 'respawn' are written only for a confirmed verdict.
 */
export type LinkTraceKind =
  | 'go'
  | 'arm'
  | 'flip'
  | 'held'
  | 'gone'
  | 'giveup'
  | 'fbstart'
  | 'fbcancel'
  | 'pcancel'
  | 'jobstart'
  | 'jobend'
  | 'send'
  | 'rerank'
  | 'admit'
  | 'standin'
  | 'stall'
  | 'respawn'
  | 'beatgap'
  | 'slice'
  | 'ping';

/**
 * One link trace record: `seq` its number, `t` Date.now() (trace only), `mono` monoNow() (every comparison), `key`
 * and `cue` what it is about (`''` and -1 when nothing). `go` is the link's GO counter (the same number `admit.go`
 * carries); omitted when a record belongs to no GO, never -1. `lateness` on a 'giveup': the timer's own lateness
 * (fired minus due, monotonic ms; Q116.a, Q127.a). On 'jobstart'/'jobend' the worker's `JobSpan` fields, `jobKind`
 * its `kind` (so a picture decode in the general pool is still picture work, m15); on 'send' the job's `role`,
 * `jobKind` and `rank`. Which fields each kind REQUIRES: `TRACE_REQUIRED`.
 */
export type LinkTraceRecord = {
  seq: number;
  t: number;
  mono: number;
  kind: LinkTraceKind;
  key: string;
  cue: number;
  go?: number;
  job?: number;
  jobKind?: JobSpan['kind'];
  role?: 'live' | 'armed' | 'none';
  rank?: JobRank;
  what?: ContentWhat;
  flipSeq?: number;
  /** 'standin': 'giveup' or a StallWhy; 'gone': the report's `why` (GateFix10). */
  why?: 'giveup' | StallWhy | PictureGone['why'];
  /** 'gone': the report's slot, and with `why` 'refused' which rule refused it (GateFix10). */
  slot?: PictureGone['slot'];
  refusal?: GoneRefusal;
  /** 'giveup': what the link could flip at the due time. */
  shown?: 'standin' | 'none';
  /** 'admit': the window's GO time (null: the window was cleared) and half-width. */
  goAt?: number | null;
  windowMs?: number;
  /** 'go': a second copy of a GO already received. */
  dup?: boolean;
  /**
   * 'go': how far ahead of this window's hub clock the GO's `at` was at receipt (ms, 0 when not ahead): the flip and
   * the give-up wait for it (a scheduled GO), so it is the part of a hold the hub clock estimate decides; and that
   * estimate's round trip (`HubClock.rtt`, ms). Diagnostics for the hold verdicts (C1-int continuation 3).
   */
  schedMs?: number;
  rttMs?: number;
  lateness?: number;
  pool?: 'picture' | 'general' | 'none';
  lane?: string;
  gen?: number;
  cancelled?: boolean;
  /**
   * 'stall': the generation was fresh (no job of it had ended: the Q139 limit FRESH_SILENT_MS applied). 'beatgap':
   * the gap was in a fresh generation (it began before the generation's first job end).
   */
  fresh?: boolean;
  /** 'beatgap': the generation's new longest gap between two consecutive beats, on the beats' own `at` (ms). */
  gapMs?: number;
  /**
   * 'beatgap' (owner Q147): the gap is one known one-turn draw (a slide, fallback or stand-in draw whose span lies in
   * the gap and covers all of it but at most one beat period, HEARTBEAT_MS): that draw's length (ms). Absent: the gap
   * is bare. A warm generation's records are new maxima of two series: every warm gap, and the bare ones.
   */
  drawMs?: number;
  /**
   * 'ping' (owner Q146): the verdict the ping was for is `why`; `outcome` 'cancelled' (a message of the generation,
   * `by`), 'confirmed' (nothing for PING_CONFIRM_MS: the verdict acts) or 'void' (no live job outstanding any more,
   * or the verdict no longer holds at the confirmation); `waitMs` from the ping's post to the outcome. The record's
   * `mono` is the outcome; the post is `mono - waitMs`.
   */
  outcome?: 'cancelled' | 'confirmed' | 'void';
  by?: 'beat' | 'pong' | 'span' | 'slice' | 'report' | 'progress';
  waitMs?: number;
  /**
   * 'slice' (the worker's `JobSlice`, guidance 72 1.7): one run of a picture job, `from`..`to` on the worker's
   * monotonic clock (the record's own `mono` is its receipt), `sliceOf` 'run' (on the worker's thread) or 'decode'.
   */
  from?: number;
  to?: number;
  sliceOf?: 'run' | 'decode';
};

/**
 * The fields each kind of record REQUIRES (C1's trace test over a recorded run, and e2e/causalcheck.ts, read this
 * map). Required means the key is present with a value other than `undefined` (`null` and 0 are values: an
 * 'admit' that clears carries `goAt: null`). Every kind is listed, so a new kind cannot slip in unchecked.
 */
export const TRACE_REQUIRED = {
  go: ['go'],
  arm: [],
  flip: ['go', 'what', 'flipSeq'],
  held: ['job', 'what'],
  gone: ['why', 'slot'],
  giveup: ['go', 'shown', 'lateness'],
  fbstart: ['job', 'go'],
  fbcancel: ['job', 'go'],
  pcancel: ['job', 'jobKind'],
  jobstart: ['job', 'jobKind', 'role'],
  jobend: ['job', 'jobKind', 'role'],
  send: ['job', 'jobKind', 'role'],
  rerank: ['job', 'role'],
  admit: ['goAt', 'windowMs'],
  standin: ['go', 'why', 'flipSeq'],
  stall: ['go', 'why', 'gen'],
  respawn: ['gen'],
  beatgap: ['gen', 'gapMs', 'fresh'],
  slice: ['job', 'gen', 'from', 'to', 'sliceOf'],
  ping: ['why', 'gen', 'outcome', 'waitMs'],
} as const satisfies Record<LinkTraceKind, readonly (keyof LinkTraceRecord)[]>;

/** The fields of TRACE_REQUIRED a record lacks ([] when complete). */
export function traceMissing(r: LinkTraceRecord): string[] {
  const req: readonly (keyof LinkTraceRecord)[] = TRACE_REQUIRED[r.kind];
  return req.filter((k) => r[k] === undefined);
}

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

// ---- the link's picture client (C1 builds it; link-core feeds it) ----

/**
 * The link half of B1 as link-core sees it: link-core holds `pictures?: PictureClient` (undefined = pictures off =
 * main's behaviour, the base path) and feeds it ONLY from its two port handlers (`onRender`, `onAsset`): a second
 * listener on either port would be the silent-drop bug in another form. C1 implements it; the method set is part
 * of the frozen contract (one method per contract message the link reads).
 */
export interface PictureClient {
  onFlipAck(m: FlipAck): void;
  onHeld(m: PictureHeld): void;
  onGone(m: PictureGone): void;
  onRing(ring: RingSnapshot): void;
  onReport(m: PictureReport): void;
  onStandIn(m: StandInReport): void;
  onBeat(m: AssetBeat): void;
  onSpan(m: JobSpan): void;
  /** A run of a picture job (guidance 72 1.7): traced for the causal check only. */
  onSlice(m: JobSlice): void;
  /** The asset worker's answer to the watchdog's ping (Q146). */
  onPong(m: AssetPong): void;
  /** A slide job's 'done' (a fallback's when `job` is set); called before main's delivery bookkeeping. */
  onFallbackDone(key: string, gen: number | undefined, job: number | undefined): void;
}
