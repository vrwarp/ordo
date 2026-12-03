/**
 * B1 "Pictures on": the message contract between the output's link, asset and render workers for pictures
 * (design/29 §1.6 "B1: the chain the outputs ship with"; docs/b1-contracts.md). Types and the renderer-side
 * constants only. The link-side constants (first-draw clock, hold bound, watchdog) are in apps/output
 * `picture-contract.ts`, which re-exports this file.
 *
 * It lives in @ordo/renderer because the worker message unions do (`messages.ts`, which adds these variants to
 * ToRender, FromRender, ToAsset and FromAsset): the renderer package cannot import from apps/output.
 *
 * Every variant here is dormant until its track wires it: nothing on main sends a `flipCue`, `expectFlip`,
 * `ring`, `picture`, `watch` or `stall` message, and the receivers' stubs answer `unsupported` or nothing.
 *
 * Time. Every `at` that crosses a thread is `monoNow()`: `performance.timeOrigin + performance.now()`, monotonic
 * within the page and comparable between its workers (each worker's `performance.now()` alone starts at its own
 * origin). Deadlines are never computed from hub time or `Date.now()` (Q127.a); `Date.now()` is a trace field only.
 */

/** The monotonic clock every cross-thread `at` of this contract uses (see the header). */
export function monoNow(): number {
  return performance.timeOrigin + performance.now();
}

// ---- constants (renderer side) ----

/**
 * A screen never decodes a picture wider or taller than this (Q110.c, Q106): a wider window (a `?res=3840x2160`
 * override) upscales the 1920 copy when it composites. A row wider than this is refused by the asset worker
 * (`PictureReport.outcome` 'refused'), never decoded.
 */
export const PICTURE_MAX_WIDTH = 1920;
export const PICTURE_MAX_HEIGHT = 1080;

/**
 * A frame longer than this is a stalled frame in the flip ring (design/29 B1 §1.4). An engineering choice, not an
 * owner bound: round 8 lowered it from 100 to 25 ms (605d348, lost; rebuilt); Phase 0 kept it (notes/phase0.md).
 */
export const RING_STALL_MS = 25;

/**
 * Records the render flip ring holds before it wraps (`RingSnapshot.dropped` counts what it lost). Sized from the
 * Phase 0 rate on the LibreOffice hub under load (2 CPUs, GOs every 150 ms): about 21 records/s; the theoretical
 * coalesced maximum is 43.3 records/s x 333 s (arm N's 222-GO window at 1.5 s) x 2 = 28,800, rounded up to 2^16.
 */
export const FLIP_RING_RECORDS = 65_536;

// ---- link -> asset ----

/**
 * Queue rank in the asset worker, highest first (design/29 B1 §1.2, the Q119 rank and cancel rule):
 * R0 the newest live GO's fallback; R1 the newest live GO's picture; R2 the next cue's picture (its arm);
 * R3 everything else. A job is never started while a job of a higher rank waits, and a non-preemptible decode
 * (R2, R3) is not started at all while an R0 or R1 job waits (admission).
 */
export const RANK_LIVE_FALLBACK = 0;
export const RANK_LIVE_PICTURE = 1;
export const RANK_NEXT_PICTURE = 2;
export const RANK_OTHER = 3;
export type PictureRank =
  | typeof RANK_LIVE_FALLBACK
  | typeof RANK_LIVE_PICTURE
  | typeof RANK_NEXT_PICTURE
  | typeof RANK_OTHER;

/** Whether a job of this rank is a live cue's (R0, R1): admission holds every lower-ranked decode while one waits. */
export function isLiveRank(rank: PictureRank): boolean {
  return rank <= RANK_LIVE_PICTURE;
}

/**
 * The picture of one layer of a cue: decode the file `hash` (a 1920 PNG or WebP the link knows is in its cache)
 * at `w` x `h` and send it to the render worker as the layer's content under `key`.
 *
 * - `gen`: the asset worker generation the link sent it to (the supervisor's `gens.asset`, or the link's count of
 *   its own respawns on top of it): every report echoes it, and a report of another generation is discarded.
 * - `fallbackFor` is never set on a picture: it marks the fallback (a 'slide' `AssetJob` with role 'live') of the
 *   picture key it stands in for, so the asset worker and the trace can pair the two.
 */
export type PictureJob = {
  kind: 'picture';
  layer: number;
  key: string;
  hash: string;
  w: number;
  h: number;
  cue: number;
  role: 'live' | 'armed';
  rank: PictureRank;
  gen: number;
};

/** The fields a slide `AssetJob` carries when it is a picture's fallback (`messages.ts` adds them, optional). */
export type FallbackFields = {
  /** The picture key this live draw stands in for. */
  fallbackFor?: string;
  /** The asset worker generation the job was sent to (see PictureJob). */
  gen?: number;
};

/**
 * Link -> asset messages of the contract (added to `ToAsset`).
 *
 * - `picture`: a PictureJob. Cancel is the existing `{t:'cancel', keys}`: a queued job is dropped and never
 *   reports; a decode already started cannot be pre-empted, its bitmap is closed when the decode resolves, and its
 *   span ends then (not at the cancel).
 * - `watch`: start the heartbeat (`AssetBeat`, every `beatMs`) and the per-job spans (`JobSpan`), stamped `gen`.
 *   Absent (main today): no beats, no spans.
 * - `stall`: test mode only (the host's chaos hook): block the worker's thread for `ms`, the watchdog's e2e.
 */
export type ToAssetPicture =
  | { t: 'picture'; job: PictureJob }
  | { t: 'watch'; gen: number; beatMs: number }
  | { t: 'stall'; ms: number };

// ---- asset -> link ----

/**
 * The outcome of a picture job (added to `FromAsset` as `t: 'picture'`). A cancelled job never reports.
 *
 * - 'delivered': the bitmap went to the render worker; `decodeStartAt`/`decodeEndAt` bound the real decode
 *   (createImageBitmap called and settled), `bytes` the file's size.
 * - 'refused': the row is wider than PICTURE_MAX_WIDTH (or taller than PICTURE_MAX_HEIGHT); nothing decoded.
 * - 'error': the file could not be read or decoded (`error` says why; `cause` as `FromAsset` 'error').
 * - 'unsupported': this worker has no picture path (the T0 stub; main). The link treats it as an error.
 */
export type PictureReport = {
  t: 'picture';
  layer: number;
  key: string;
  gen: number;
  outcome: 'delivered' | 'refused' | 'error' | 'unsupported';
  decodeStartAt?: number;
  decodeEndAt?: number;
  bytes?: number;
  error?: string;
  cause?: 'unavailable' | 'invalid' | 'missing';
};

/** The asset worker is alive (after `watch`): every `beatMs` while it runs, `at` from monoNow(). */
export type AssetBeat = { t: 'beat'; gen: number; at: number };

/**
 * A job's span in the asset worker (after `watch`), for the watchdog and the Q115.a causal check. 'start' when the
 * job starts running (not when it is queued); 'end' when its work really settled: for a decode, the
 * createImageBitmap promise settled and, for a cancelled one, its bitmap closed; never at the link's cancel.
 * `pool` names the decode permit pool ('picture' for picture jobs, 'general' otherwise) and `lane` the raster lane,
 * so a decode outside the picture pool is attributed (design/29 B1 §1.5).
 */
export type JobSpan = {
  t: 'span';
  phase: 'start' | 'end';
  key: string;
  kind: 'picture' | 'fallback' | 'slide' | 'image' | 'warm' | 'other';
  lane: string;
  pool: 'picture' | 'general' | 'none';
  gen: number;
  at: number;
  /** 'end' only: the job was cancelled before it delivered. */
  cancelled?: boolean;
};

export type FromAssetPicture = PictureReport | AssetBeat | JobSpan;

// ---- link -> render ----

/** One layer of a cue's flip. */
export type FlipLayer = { layer: number; key: string };

/**
 * Flip EVERY layer of a cue on one frame (the B1 GO): `at` hub time as `flip`'s, `seq` the link's flip number
 * (answered by `FlipAck.seq`). The existing per-layer `flip` stays for the base path.
 */
export type FlipCue = {
  t: 'flipCue';
  layers: FlipLayer[];
  at: number;
  fadeMs: number;
  cue: number;
  seq: number;
};

/**
 * The cue's armed targets: from now until its `flipCue`, no later offer (the next cue's arm) evicts any of these
 * keys from its layer (the eviction-safe stack, Track A). A newer `expectFlip` replaces the set.
 */
export type ExpectFlip = { t: 'expectFlip'; layers: FlipLayer[]; cue: number };

export type ToRenderPicture = FlipCue | ExpectFlip | { t: 'ring' };

// ---- render -> link ----

/**
 * The answer to a `flipCue`, revalidated at flip time (design/29 B1 §1.2): 'ok' when every layer's key was held
 * and the flip is scheduled; 'missing' names the keys no longer held (evicted between the link's probe and the
 * flip), and the link starts their fallback at once. 'unsupported': this renderer has no `flipCue` (the T0 stub).
 */
export type FlipAck = {
  t: 'flipAck';
  seq: number;
  cue: number;
  outcome: 'ok' | 'missing' | 'unsupported';
  missing?: string[];
};

/** A key a layer now holds (armed or live), with the monotonic time it arrived; `seq` counts these reports. */
export type PictureHeld = { t: 'pictureHeld'; layer: number; key: string; at: number; seq: number };

/**
 * One record of the render flip ring. 'go': a flip requested (`flipCue` received); 'flip': the cue presented;
 * 'stall-run': consecutive frames longer than RING_STALL_MS, run-length coalesced: `at` the first such frame's
 * start, `frames` how many, `maxDur` the longest, `totalDur` their sum (exact frame counts, design/29 B1 §1.4).
 * For 'go' and 'flip' `frames` is 0 and the durations 0; `cue` is -1 on a stall run.
 */
export type RingRecord = {
  seq: number;
  kind: 'go' | 'flip' | 'stall-run';
  at: number;
  cue: number;
  frames: number;
  maxDur: number;
  totalDur: number;
};

/**
 * The ring's contents, oldest first. `seq` is the number of records ever written (the newest record's `seq` + 1);
 * `dropped` how many were overwritten (`seq - records.length` once wrapped). Every arm asserts `dropped === 0`.
 */
export type RingSnapshot = { records: RingRecord[]; seq: number; dropped: number; capacity: number };

export type FromRenderPicture = FlipAck | PictureHeld | { t: 'ring'; ring: RingSnapshot };
