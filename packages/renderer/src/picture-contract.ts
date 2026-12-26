/**
 * B1 "Pictures on": the message contract between the output's link, asset and render workers for pictures
 * (design/29 §1.6 "B1: the chain the outputs ship with" and its constants block). Types and the renderer-side
 * constants only. The link-side constants (first-draw clock, hold bound, watchdog) are in apps/output
 * `picture-contract.ts`, which re-exports this file.
 *
 * It lives in @ordo/renderer because the worker message unions do (`messages.ts`, which adds these variants to
 * ToRender, FromRender, ToAsset and FromAsset): the renderer package cannot import from apps/output.
 *
 * FROZEN (the B1 contract freeze, ADR 0017 and design/29 b1:chain, with the stand-in slot rule O5): the union
 * members, case labels and field names below change only with a decision recorded there; bodies may change.
 * Recorded change: ADR 0018 (B2) adds the optional `PictureJob.draw` (a composite picture); nothing else.
 * Every switch over these unions ends in `unhandled(m)`, so a new member is a build failure, never a silent drop.
 *
 * Rules every side codes to (the decisions of the freeze):
 *
 * - D1 Ids. `gen` is the asset worker generation, taken ONLY from `gens.asset` in the `ports` message (no private
 *   counter). `go` is the link's GO number (1, 2, ...; one per GO receipt; a duplicate copy of the same GO keeps
 *   the first). `job` is the link's send number, unique per send in a link lifetime; spans, reports and
 *   `pictureHeld` echo it (0: main's unranked path, or unknown). `seq` on FlipCue is the flip number. All four
 *   restart at 1 with a new link; the render side resets its own counters on new ports.
 * - D2 Stand-in keys. `standInKey(k) = 'si:' + k`, k the layer's live-draw (fallback) key of that cue. A stand-in is
 *   NEVER a stack offer: content with `standIn` set goes to the layer's stand-in slot only, and a key starting
 *   'si:' that comes without `standIn` is refused (`pictureGone` 'refused', bitmap closed). `cancel` is by key, so
 *   the distinct key keeps a fallback cancel from cancelling its stand-in.
 * - D3 Slot (amended by O5: the held cue outranks the expected cue). One stand-in slot per layer, outside the
 *   stacks, owned by the HELD cue (a `flipCue` answered 'ok' and not yet presented or superseded) first, else by the
 *   EXPECTED cue (`expectFlip.cue`). A stand-in for any other cue is refused on arrival (`pictureGone` 'refused'),
 *   and so is one that would displace the held cue's. An `expectFlip` or `flipCue` that leaves the slot's owner
 *   neither held nor expected closes it ('released'). A `flipCue` layer with `standIn: true` MOVES the slot's
 *   bitmap into the layer when the flip presents (the slot is empty after; the moved content is then the live
 *   content, never closed by the move). When the owner cue presents with a non-stand-in key the slot is closed
 *   ('released'). So a layer holds at most one slot bitmap plus what it shows: the owner's "about two 1080
 *   bitmaps" (Q129 a). A stand-in is a first-draw thing only: nothing flips a stand-in over a cue already shown.
 * - D4 Order. The link sends `expectFlip(N+1)` only after `flipAck(N)` 'ok'; at a GO receipt for a cue that is not
 *   the expected one (a jump) it sends `expectFlip(N)` BEFORE that cue's stand-in job, or the slot refuses it.
 * - D5 Probe. Only `pictureHeld.slot === 'stack'` makes a layer ready for a flip of the real key; a held stand-in
 *   never does (it makes the layer ready for a `standIn: true` flip only).
 * - D7 Promotion at a GO is `rerank`, never cancel + resend (a decode in flight would be thrown away and redone).
 * - D8 One spelling: 'standin' everywhere (job kind, span kind, trace kind, `ContentWhat`, `shown`). Identifiers
 *   in code may read `standIn`; a string VALUE is always 'standin'.
 * - Same key sent again to the asset worker: waiting -> replaced (the new `job`; the old one never reports); in
 *   flight and not cancelled -> the running job adopts the new `job`, rank, role and go, ONE report, and its end
 *   span carries the new `job`; in flight and cancelled -> the old one settles silently (end span `cancelled`),
 *   the new one is a new job.
 * - A report, span or beat whose `gen` is not the current `gens.asset` is dropped by the link before any other
 *   handling. After a new `watch` the asset worker sends nothing of an older gen: waiting work of the older gen
 *   is dropped, work in flight settles silently (no span, no report) and closes its bitmap.
 * - Without `watch` (main; `?picture=off`; hub prerender off): no beat and no span; `standIn`, `admit` and
 *   `rerank` are ignored, and no content carries `what`/`standIn`/`job` (the base-equals-main test covers it).
 * - Queue start rule: each kind (picture decode, fallback draw, stand-in draw) starts its most urgent waiting job
 *   when its slot is free; a non-live job (rank >= R2) never starts while ANY live job (rank <= R1, or a live
 *   stand-in) waits; a live job of another kind may start beside a waiting one. A fallback or stand-in draw is
 *   sliced (at most `watch.sliceMs` per slice, no await inside a slice): a waiting live stand-in runs at the next
 *   slice boundary of a fallback draw, before its next slice. Within a rank a stand-in starts before a picture.
 * - Spans end when the work settled (decode settled and, for a cancelled one, its bitmap closed; a draw's last
 *   slice), never at the link's cancel and never at an admission-held delivery; the report comes at delivery.
 *
 * Time. Every `at` that crosses a thread is `monoNow()`: `performance.timeOrigin + performance.now()`, monotonic
 * within the page and comparable between its workers (each worker's `performance.now()` alone starts at its own
 * origin). Deadlines are never computed from hub time or `Date.now()` (Q127.a); `Date.now()` is a trace field only.
 */

import type { AssetJob } from './messages.ts';

/** Doc aliases only (no brand): which clock a number is on. FlipCue.at is the ONLY HubMs in this contract. */
export type MonoMs = number;
export type HubMs = number;

/** The monotonic clock every cross-thread `at` of this contract uses (see the header). */
export function monoNow(): MonoMs {
  return performance.timeOrigin + performance.now();
}

/**
 * Compile-time exhaustiveness for every switch over the contract's unions (`default: unhandled(m)`). At run time
 * (a newer peer after a partial reload) it is a no-op, never a throw: throwing in `onmessage` would kill the lane.
 */
export function unhandled(_m: never): void {}

// ---- constants (renderer side) ----

/**
 * A screen never decodes a picture wider or taller than this (Q110.c): on a wider window (a `?res=3840x2160`
 * override) the render worker scales the 1920 copy to the window once, when it receives it (O28, Q158, replacing
 * Q106's upscale at composite; renderer `prescale.ts`). A row wider than this is refused by the asset worker
 * (`PictureReport.outcome` 'refused'), never decoded.
 */
export const PICTURE_MAX_WIDTH = 1920;
export const PICTURE_MAX_HEIGHT = 1080;

/**
 * A frame longer than this is a stalled frame in the flip ring (ADR 0017 Q111.a). An engineering choice, not an
 * owner bound: round 8 lowered it from 100 to 25 ms (605d348, lost; rebuilt); Phase 0 kept it (ADR 0017, Context).
 */
export const RING_STALL_MS = 25;

/**
 * Records the render flip ring holds before it wraps (`RingSnapshot.dropped` counts what it lost). Sized from the
 * Phase 0 rate on the LibreOffice hub under load (2 CPUs, GOs every 150 ms): about 21 records/s. The theoretical
 * coalesced maximum: 30 stall runs/s (60 Hz alternating stalled and short frames) plus, with B1's stand-in, up to
 * FIVE records per GO (go + flip of the stand-in at +150, go + flip of the picture later, and O46's `seen`) at 6.67
 * GOs/s = 63.3/s; x 333 s (arm N's 222-GO window at 1.5 s) x 2 = 42,180, rounded up to 2^16. Memory: 42 B a record (kind 1, cue 4,
 * frames 4, flipSeq 4, go 4, flags 1, at/maxDur/totalDur 3 x 8) = 2.75 MB, allocated once in the render worker.
 */
export const FLIP_RING_RECORDS = 65_536;

// ---- stand-in (Q129 a; D2, D3) ----

export const STANDIN_KEY_PREFIX = 'si:';

/** The stand-in key of a layer's live-draw (fallback) key (D2). */
export function standInKey(fallbackKey: string): string {
  return STANDIN_KEY_PREFIX + fallbackKey;
}

export function isStandInKey(key: string): boolean {
  return key.startsWith(STANDIN_KEY_PREFIX);
}

/**
 * What a content is, set by the asset worker on `content` (`AssetToRender.what`) and echoed by `pictureHeld` and
 * the flip ring. Absent = 'other' (the base path).
 */
export type ContentWhat = 'picture' | 'fallback' | 'standin' | 'other';

/** Worst first: a cue's flip record carries the worst `what` among its layers. */
export const WHAT_ORDER: readonly ContentWhat[] = ['standin', 'fallback', 'picture', 'other'];

/**
 * The flip ring's 2-bit code of each ContentWhat (index = code). 0 = 'other', so a zeroed slot and a stall run read
 * 'other' with no write. At most four members fit the code (ring.ts `WHAT_MASK`).
 */
export const WHAT_CODES: readonly ContentWhat[] = ['other', 'picture', 'fallback', 'standin'];

/** The worst `what` of a cue's layers (WHAT_ORDER); 'other' for none. One implementation for every writer. */
export function worstWhat(ws: readonly ContentWhat[]): ContentWhat {
  for (const w of WHAT_ORDER) if (ws.includes(w)) return w;
  return 'other';
}

// ---- link -> asset ----

/**
 * Queue rank in the asset worker, highest first (ADR 0017 Decision 6, the Q119 rank and cancel rule):
 * R0 the newest live GO's fallback; R1 the newest live GO's picture; R2 the next cue's picture (its arm);
 * R3 everything else. See the header's start rule: a non-live job (R2, R3) never starts while a live job waits.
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

/** Ordering only, not a fifth queue: a waiting LIVE stand-in runs before the next slice of any other job. */
export const RANK_LIVE_STANDIN = -1;
export type JobRank = PictureRank | typeof RANK_LIVE_STANDIN;

/** Whether a job of this rank is a live cue's (live stand-in, R0, R1): no lower rank starts while one waits. */
export function isLiveRank(rank: JobRank): boolean {
  return rank <= RANK_LIVE_PICTURE;
}

/** Fields every ranked job carries (picture, fallback slide job, stand-in); D1. `go` 0 = an arm, no GO yet. */
export type JobIds = { gen: number; job: number; go: number };

/**
 * The picture of one layer of a cue: decode the file `hash` (a 1920 PNG or WebP the link knows is in its cache)
 * at `w` x `h` and send it to the render worker as the layer's content under `key`, with `what: 'picture'`.
 * Every report and span echoes `gen` and `job`; a report of another generation is discarded by the link.
 *
 * B2 (ADR 0018) `draw`: a COMPOSITE picture of a slide with a live set. The "picture" is this slide job (the live
 * set over the picture file as its page picture, `picturedForm`, under the same `key`) drawn by the asset worker's
 * slide path and sent with `what: 'picture'`, `job` and `gen`; it takes the picture slot and rank as a decode does,
 * its report is the same `PictureReport` (`decodeStartAt`/`decodeEndAt` bound the draw), its failure goes to that
 * report only, and a cancel frees the slot at once and drops any late delivery. The 1920 cap still applies to
 * `w`/`h`. Absent: the B1 decode.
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
  draw?: Extract<AssetJob, { kind: 'slide' }>;
} & JobIds;

/**
 * The fallback fields of a `{t:'job'}` send (`messages.ts`): a slide job drawn live in place of the picture
 * `fallbackFor`. All required: a job without them is main's unranked path, never a fallback. Its content carries
 * `what: 'fallback'` and its `done` echoes `gen` and `job`.
 */
export type FallbackFields = { fallbackFor: string; rank: typeof RANK_LIVE_FALLBACK } & JobIds;

/**
 * The stand-in of one layer of a cue (Q129 a): the slide drawn with text and colours only (no photo, no unit, no
 * await), in ONE slice of at most SLICE_CAP_MS, sent to the render worker's stand-in slot (`standIn`, `what:
 * 'standin'`). Role 'live': ranked RANK_LIVE_STANDIN (ahead of everything, at the next slice boundary); role
 * 'armed': R2, ahead of that cue's picture, held by admission like any armed job. It never takes the fallback slot
 * or the picture decode slot. `messages.ts` sends it as `{t:'standIn', job, meta}`.
 */
export type StandInMeta = {
  layer: number;
  /** standInKey(the layer's fallback key) */
  key: string;
  cue: number;
  role: 'live' | 'armed';
} & JobIds;

export type RerankItem = { key: string; job: number; rank: JobRank; role: 'live' | 'armed'; go: number };

/**
 * Link -> asset messages of the contract (added to `ToAsset`).
 *
 * - `picture`: a PictureJob. Cancel is the existing `{t:'cancel', keys}`: a queued job is dropped and never
 *   reports; a decode already started cannot be pre-empted, its bitmap is closed when the decode resolves, and its
 *   span ends then (not at the cancel).
 * - `watch`: start the heartbeat (`AssetBeat`: one at once, then every `beatMs`) and the per-job spans
 *   (`JobSpan`), stamped `gen`; draw slices are capped at `sliceMs` (SLICE_CAP_MS, Q128 a). Absent (main): no
 *   beats, no spans, and `standIn`, `rerank`, `admit` are ignored.
 * - `rerank`: a waiting job moves in the queue; one in flight is only relabelled (its end span and report carry the
 *   new role/go, its delivery is no longer admission-held). Unknown key, or a key with another job number:
 *   ignored, no answer.
 * - `admit`: no job of role 'armed' STARTS and none is DELIVERED while monoNow() is in [goAt - windowMs,
 *   goAt + windowMs) (a start at goAt + windowMs is allowed); held work resumes at the window's end by the
 *   worker's own one-shot timer, with no other event needed. A newer admit replaces the older (and its timer);
 *   goAt null clears at once. `go` 0 for a predicted GO. Live-role jobs and jobs reranked to live are never held.
 * - `stall`: test mode only (the host's chaos hook): block the worker's thread for `ms`, the watchdog's e2e.
 * - `ping` (owner Q146): the link's watchdog reached a SILENT or HUNG verdict and asks whether the worker of
 *   generation `gen` still turns before it respawns it. After `watch` of that generation the worker answers at
 *   its next turn with ONE `pong` (`AssetPong`) echoing `seq`; without `watch`, or for another generation, it
 *   answers nothing.
 */
export type ToAssetPicture =
  | { t: 'picture'; job: PictureJob }
  | { t: 'watch'; gen: number; beatMs: number; sliceMs: number }
  | { t: 'rerank'; items: RerankItem[] }
  | { t: 'admit'; goAt: MonoMs | null; windowMs: number; go: number }
  | { t: 'stall'; ms: number }
  | { t: 'ping'; gen: number; seq: number };

// ---- asset -> link ----

/**
 * The outcome of a picture job (added to `FromAsset` as `t: 'picture'`). A cancelled job never reports.
 *
 * - 'delivered': the bitmap went to the render worker; `decodeStartAt`/`decodeEndAt` bound the real decode
 *   (createImageBitmap called and settled), `bytes` the file's size.
 * - 'refused': the row is wider than PICTURE_MAX_WIDTH (or taller than PICTURE_MAX_HEIGHT, or not positive):
 *   nothing decoded, no span; or the decoded bitmap came out larger: closed, with a span.
 * - 'error': the file could not be read or decoded (`error` says why; `cause` as `FromAsset` 'error').
 * - 'unsupported': this worker has no picture path (main). The link treats it as an error.
 */
export type PictureReport = {
  t: 'picture';
  layer: number;
  key: string;
  gen: number;
  job: number;
  outcome: 'delivered' | 'refused' | 'error' | 'unsupported';
  decodeStartAt?: MonoMs;
  decodeEndAt?: MonoMs;
  bytes?: number;
  error?: string;
  cause?: 'unavailable' | 'invalid' | 'missing';
};

/**
 * The outcome of a stand-in job (added to `FromAsset` as `t: 'standIn'`). A cancelled stand-in never reports.
 * 'delivered': posted to the render worker (its slot may still refuse it: `pictureGone`). 'empty': the slide shows
 * no text (a photo-only slide, blank or transparent text): nothing was drawn or sent, so the link never flips a
 * stand-in for it and the previous slide stays until the slide is ready (Q131 a, O5; the stand-in's `empty` flag).
 */
export type StandInReport = {
  t: 'standIn';
  layer: number;
  key: string;
  cue: number;
  gen: number;
  job: number;
  outcome: 'delivered' | 'empty' | 'error' | 'unsupported';
  drawStartAt?: MonoMs;
  drawEndAt?: MonoMs;
  error?: string;
};

/**
 * The asset worker is alive (after `watch`). `why` 'timer': every beatMs (and once at `watch`). 'work': sent at
 * once at a slice end or a decode/read settle, so the longest honest gap between beats is one slice. `work`: count
 * of such events in this generation, any job. `liveWork`: the same for jobs whose role is 'live' at that moment.
 * `liveOpen`: live-role jobs received and not yet ended (a job's last 'work' beat is sent after its end is
 * counted, so it shows it closed). Beats are never written to the link trace. The watchdog's inputs (Q128 a, D6).
 */
export type AssetBeat = {
  t: 'beat';
  gen: number;
  at: MonoMs;
  why: 'timer' | 'work';
  work: number;
  liveWork: number;
  liveOpen: number;
};

/**
 * A job's span in the asset worker (after `watch`), for the watchdog and the Q115.a causal check. 'start' when the
 * job starts running (not when it is queued); 'end' when its work really settled: for a decode, the
 * createImageBitmap promise settled and, for a cancelled one, its bitmap closed; never at the link's cancel nor at
 * an admission-held delivery. `pool` names the decode permit pool ('picture' for picture jobs, 'general'
 * otherwise) and `lane` the raster lane, so a decode outside the picture pool is attributed (ADR 0017 Q115.a).
 * `job` 0 and `role` 'none': a job of main's unranked path (a slide, an image, a warm job).
 */
export type JobSpan = {
  t: 'span';
  phase: 'start' | 'end';
  key: string;
  job: number;
  kind: 'picture' | 'fallback' | 'standin' | 'slide' | 'image' | 'warm' | 'other';
  role: 'live' | 'armed' | 'none';
  lane: string;
  pool: 'picture' | 'general' | 'none';
  gen: number;
  at: MonoMs;
  /** 'end' only: the job was cancelled before it delivered. */
  cancelled?: boolean;
};

/**
 * One run of a PICTURE job of the picture queue (after `watch`, O1 "the causal check reasons per
 * slice"): a run-to-yield slice on the worker's thread ('run'), or a decode of it settling ('decode', from its start to
 * its settle: the decoder's own work, off this thread but on the same CPUs). `from`..`to` on the worker's monotonic
 * clock. Between runs the job waits (a read, a permit, its turn) and holds no CPU a live job could have had.
 */
export type JobSlice = {
  t: 'slice';
  key: string;
  job: number;
  gen: number;
  what: 'run' | 'decode';
  from: MonoMs;
  to: MonoMs;
};

/**
 * The answer to a `ping` (owner Q146), sent at the worker's next turn: `gen` and `seq` echo the ping, `at` is when
 * it was answered (monoNow()). `running`: the jobs of the picture queue that have STARTED and not ended (a picture
 * decode, a fallback or stand-in draw), each with its `role` and `lastWorkAt`, the time of its last progress (its
 * start, a slice end, a read or decode settle). Any message of the generation tells the link the thread turns
 * (it cancels a SILENT verdict); a HUNG verdict is cancelled only by progress of the live job, or by a pong that
 * names the live job running with a `lastWorkAt` within JOB_HARD_LIMIT_MS of `at`. A pong is never progress
 * itself and is never written to the link trace (the link traces the ping's outcome).
 */
export type AssetPong = {
  t: 'pong';
  gen: number;
  seq: number;
  at: MonoMs;
  running: { key: string; job: number; role: 'live' | 'armed'; lastWorkAt: MonoMs }[];
};

export type FromAssetPicture = PictureReport | StandInReport | AssetBeat | JobSpan | JobSlice | AssetPong;

// ---- link -> render ----

/**
 * One layer of a cue's flip. `standIn`: flip this layer from its stand-in slot (`key` = the stand-in key),
 * revalidated against the slot like any key against the stack.
 */
export type FlipLayer = { layer: number; key: string; standIn?: true };

/**
 * Flip EVERY layer of a cue on one frame (the B1 GO): `at` hub time as `flip`'s (the only HubMs here), `seq` the
 * link's flip number (answered by `FlipAck.seq`), `go` the GO it belongs to (D1). The per-layer `flip` stays for
 * the base path. A cue with held and unheld layers at +150 is ONE flipCue: held layers name their real key,
 * the others `standIn: true`; a layer with neither is left out (it stays as it is).
 */
export type FlipCue = {
  t: 'flipCue';
  layers: FlipLayer[];
  at: HubMs;
  fadeMs: number;
  /** How the first showing goes (`fxCode`); absent: a crossfade. */
  fx?: number;
  cue: number;
  seq: number;
  go: number;
};

/**
 * The cue's armed targets: from now until its `flipCue`, no later offer (the next cue's arm) evicts any of these
 * keys from its layer (the eviction-safe stack). A newer `expectFlip` replaces the set. Also opens each layer's
 * stand-in slot for `cue` (D3) and makes the render side's present step run every frame until the cue flips or a
 * newer cue is expected. `go` 0: the next cue's arm. `go` > 0: a GO's expectFlip (a newer cue): every older cue's
 * pending stand-in flip, and an older pending real flip on a layer it names, is dropped (Q131: never an older cue
 * after a newer GO).
 */
export type ExpectFlip = { t: 'expectFlip'; layers: FlipLayer[]; cue: number; go: number };

/**
 * A GO for `cue` reached the link (GateFix3): posted in the GO's own handler, before the state is applied and before
 * the GO's `expectFlip` or `flipCue` (the link's plan of the new state can take a frame or more on 2 CPUs), and only
 * when the GO moved the live cue to `cue`. The pending slide-layer flip of an older cue (a B1 upgrade or first flip
 * the link committed before the GO, or the base path's flip of an older plain cue), and every older cue's pending
 * stand-in flip, is dropped at once, so a cue the GO replaces is not drawn after the GO's receipt (O38: such a frame
 * is 'stale'); only a frame already being drawn when this arrives can still show it. The cue's own pending flips
 * and the other layers (rule g companions the new cue may name too) stay.
 */
export type GoSeen = { t: 'goSeen'; cue: number; go: number };

export type ToRenderPicture = FlipCue | ExpectFlip | GoSeen | { t: 'ring' };

// ---- render -> link ----

/**
 * The answer to a `flipCue`, revalidated at flip time (ADR 0017 Decision 2): 'ok' when every layer's key was held
 * (live, armed or queued; '' always) and the flip is scheduled; 'missing' names the keys no longer held (evicted
 * between the link's probe and the flip), NO layer flips, and the link starts their fallback at once. 'missing'
 * may name a stand-in key (the slot is empty): the link then flips nothing, the previous frame stays, trace
 * `giveup` with `shown: 'none'`, no retry loop. 'unsupported': this renderer has no `flipCue`.
 */
export type FlipAck = {
  t: 'flipAck';
  seq: number;
  cue: number;
  outcome: 'ok' | 'missing' | 'unsupported';
  missing?: string[];
};

/**
 * A key a layer KEPT (armed, queued or live in the stack, or in its stand-in slot), with the monotonic time it
 * arrived. `seq` counts held and gone reports on one counter. `cue` -1 and `job` 0 when unknown; `what` echoes
 * the content's (absent: 'other'). An offer that was let go is not reported held: it is reported gone. Only the
 * flip ack is authoritative: a held key may be evicted later (`pictureGone`).
 */
export type PictureHeld = {
  t: 'pictureHeld';
  layer: number;
  key: string;
  at: MonoMs;
  seq: number;
  slot: 'stack' | 'standIn';
  cue: number;
  job: number;
  what: ContentWhat;
};

/**
 * A key the layer no longer has, or an offer it did not keep; only keys never flipped (content that leaves the
 * screen at a flip is not reported). 'evicted': replaced by a later offer (the loser of the one-deep queue, an
 * unprotected armed key); 'refused': never kept (a stand-in for a cue that does not own the slot, an 'si:' key
 * without `standIn`, a newcomer let go behind a protected queue); 'released': a stand-in slot closed (its cue
 * presented with the real key, or is neither held nor expected any more). Same `seq` counter as `pictureHeld`;
 * for an offer that evicts another, the loser's `pictureGone` comes before the newcomer's `pictureHeld`.
 */
export type PictureGone = {
  t: 'pictureGone';
  layer: number;
  key: string;
  at: MonoMs;
  seq: number;
  slot: 'stack' | 'standIn';
  why: 'evicted' | 'refused' | 'released';
  /** Which rule refused it (only with `why` 'refused'; diagnostics: the link trace's `gone` record carries it). */
  refusal?: GoneRefusal;
};

/**
 * Which rule refused an offer (`PictureGone.refusal`). A stand-in: 'not-owner' (its cue is neither a held cue nor
 * the expected cue, D3), 'slot-held' (the layer's slot belongs to another held cue, O5), 'malformed' (no such layer,
 * or a key that is not a stand-in key), 'host' (the engine did not keep it: not a bitmap). A stack offer:
 * 'standin-key' (a stand-in key without `standIn`, D2), 'stack' (the layer let it go: behind a protected queue),
 * 'fit' (a picture or stand-in that does not fit the frame, refused before the stacks see it).
 */
export type GoneRefusal = 'not-owner' | 'slot-held' | 'malformed' | 'host' | 'standin-key' | 'stack' | 'fit';

/**
 * One record of the render flip ring. 'go': a flip requested (`flipCue` RECEIVED, not the operator's GO: the hold
 * is measured from the link trace 'go' record, never from this); 'flip': the cue presented; 'stall-run':
 * consecutive frames longer than RING_STALL_MS, run-length coalesced: `at` the first such frame's start, `frames`
 * how many, `maxDur` the longest, `totalDur` their sum (exact frame counts, ADR 0017 Q111.a). For 'go' and 'flip'
 * `frames` is 0 and the durations 0, `flipSeq`/`go` are the FlipCue's `seq`/`go` and `what` the worst ContentWhat
 * among the cue's layers; a stall run has `cue` -1, `flipSeq` 0, `go` 0 and `what` 'other'. `drawn` (flip only):
 * the engine drew the frame the cue went live on (false: the frame was skipped, a compositor rebuilding after a
 * device loss or a draw that threw: helpers count such a flip as not presented); always true on go and stall-run.
 * 'seen' (O46, Q167): a GO the link received reached the render worker (`go` the link's GO number, `cue` its cue,
 * `flipSeq` 0, `what` 'other'); `frames` 1 when its GO counter showed it at a frame, 0 when its `goSeen` message did.
 * One per GO, whichever came first.
 */
export type RingRecord = {
  seq: number;
  kind: 'go' | 'flip' | 'stall-run' | 'seen';
  at: MonoMs;
  cue: number;
  flipSeq: number;
  go: number;
  what: ContentWhat;
  drawn: boolean;
  frames: number;
  maxDur: number;
  totalDur: number;
};

/**
 * The ring's contents, oldest first. `seq` is the number of records ever written (the newest record's `seq` + 1);
 * `dropped` how many were overwritten (`seq - records.length` once wrapped). Every arm asserts `dropped === 0`.
 */
export type RingSnapshot = { records: RingRecord[]; seq: number; dropped: number; capacity: number };

export type FromRenderPicture = FlipAck | PictureHeld | PictureGone | { t: 'ring'; ring: RingSnapshot };
