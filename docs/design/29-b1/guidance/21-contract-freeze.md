# 21. Contract freeze: exact shapes for one commit before C1 and AB2 restart

Read at origin/claude/gallant-cray-w126y8 b7c1515 (contract files unchanged since 38ee080); wip-C1.patch and
wip-AB2.patch read. Nothing run. Builds on guidance 1 (items 2, 4, 5, 13-19), 5 (items 4, 5, 6) and 7 (items 1-4);
this file turns them into shapes. RC = packages/renderer/src/picture-contract.ts, OC = apps/output/src/picture-contract.ts,
MSG = packages/renderer/src/messages.ts, FK/SU = the fakes and the contract suite in apps/output/src.

Who and how: ONE commit by the orchestrator (T0 owns both files), types + constants + bounds.test.ts + fakes + suite
cases together. Neither worker edits RC/OC/MSG unions afterwards; a wanted change is a message to the orchestrator.
wip-C1.patch's OC hunk is absorbed (its names `pcancel`, `standin`, `jobKind`, `role` are kept below), so C1 drops
that hunk on restart. wip-AB2.patch touches no contract file (Canvas 2D scale only) and re-applies as is.

## 0. Decisions the freeze makes (each is a sentence in the file header; D3 and D6 are readings of owner text: tell the owner)

- D1 Ids. `gen` = asset worker generation, taken ONLY from `gens.asset` in the `ports` message (no private counter).
  `go` = the link's GO number (1, 2, ...; one per GO receipt, a duplicate copy of the same GO keeps the first).
  `job` = the link's send number, unique per send in a link lifetime; spans, reports and `pictureHeld` echo it.
  `seq` on FlipCue stays the flip number. All four restart at 1 with a new link; the render side resets on new ports.
- D2 Stand-in keys. `standInKey(k) = 'si:' + k`, k = the layer's live-draw (fallback) key of that cue. A stand-in
  is NEVER a stack offer: content with `standIn` set goes to the layer's stand-in slot only, and a key starting
  `si:` without `standIn` is refused. `cancel` is by key, so the distinct key is what keeps a fallback cancel from
  cancelling its stand-in.
- D3 Slot. One slot per layer, owned by the EXPECTED cue (`expectFlip.cue`). A stand-in for another cue is closed on
  arrival (reported `pictureGone`). A newer `expectFlip` for another cue closes it. A `flipCue` that targets it
  MOVES the bitmap into the layer (it is then the pending/live content, protected like `holdKey`); the slot is
  empty after. When the cue presents with a non-stand-in key the slot is closed. So at most: one slot bitmap + one
  on screen = the owner's "about two 1080 bitmaps" per layer. Consequence, stated: a stand-in is a first-draw
  thing only; nothing flips a stand-in over a cue already shown (guidance 1 item 14).
- D4 Order rule (already plan 1.2 test 2, now contract text): the link sends `expectFlip(N+1)` only after
  `flipAck(N)` 'ok'; and it sends `expectFlip(N)` at GO receipt when N is not the expected cue (jump), BEFORE the
  stand-in job, or the slot refuses the stand-in.
- D5 Probe. Only `pictureHeld.slot === 'stack'` makes a layer ready. A held stand-in never does (guidance 1 item 5).
- D6 Watchdog (Q128 a made testable). SILENT: no beat at all for 120 ms. HUNG: beats arrive, but for 400 ms no
  slice end and no decode/read settle of any LIVE-role job while one is outstanding. Both judged only while a live
  job is outstanding and only after the generation's first beat. See section 4.
- D7 Promotion at a GO is `rerank`, not cancel + resend (a decode in flight would be thrown away and decoded again).
- D8 Spelling: job kind and trace kind are `'standin'` (C1's wip name); the ring/trace `what` value is `'stand-in'`.
  Two spellings on purpose (identifier vs label); if that is unwanted, change `what` to 'standin' NOW, not later.

## 1. RC (renderer picture-contract.ts): additions and changes

```ts
/** Doc aliases only (no brand): which clock a number is on. FlipCue.at is the ONLY HubMs in this contract. */
export type MonoMs = number;
export type HubMs = number;

// ---- stand-in (Q129 a) ----
export const STANDIN_KEY_PREFIX = 'si:';
export function standInKey(fallbackKey: string): string {
  return STANDIN_KEY_PREFIX + fallbackKey;
}
export function isStandInKey(key: string): boolean {
  return key.startsWith(STANDIN_KEY_PREFIX);
}

/** Ordering only, not a fifth queue: a waiting LIVE stand-in runs before the next slice of any other job. */
export const RANK_LIVE_STANDIN = -1;
export type JobRank = PictureRank | typeof RANK_LIVE_STANDIN;

/** What a content is, set by the asset worker on `content` and echoed by the ring. Absent = 'other' (base path). */
export type ContentWhat = 'picture' | 'fallback' | 'stand-in' | 'other';
/** Worst first: a cue's flip record carries the worst `what` among its layers. */
export const WHAT_ORDER: readonly ContentWhat[] = ['stand-in', 'fallback', 'picture', 'other'];

/** Fields every ranked job carries (picture, fallback slide job, stand-in). */
export type JobIds = { gen: number; job: number; go: number /* 0 = an arm, no GO yet */ };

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
} & JobIds;

/** A fallback send: `rank` and the ids are REQUIRED (a job without rank is main's unranked path, never a fallback). */
export type FallbackFields = { fallbackFor: string; rank: typeof RANK_LIVE_FALLBACK } & JobIds;

/** The stand-in of one layer of a cue: the slide drawn with text and colours only (no photo, no unit, no await). */
export type StandInMeta = {
  layer: number;
  key: string /* standInKey(fallback key) */;
  cue: number;
  role: 'live' | 'armed'; // live: RANK_LIVE_STANDIN; armed: R2, ahead of that cue's picture, admission applies
} & JobIds;

export type RerankItem = { key: string; job: number; rank: JobRank; role: 'live' | 'armed'; go: number };

export type ToAssetPicture =
  | { t: 'picture'; job: PictureJob }
  | { t: 'watch'; gen: number; beatMs: number; sliceMs: number }
  /** A waiting job moves in the queue; one in flight is only relabelled (its end span and report carry the new
   *  role/go, its delivery is no longer admission-held). Unknown key or job number: ignored, no answer. */
  | { t: 'rerank'; items: RerankItem[] }
  /** No job of role 'armed' STARTS and none is DELIVERED while monoNow() is in [goAt - windowMs, goAt + windowMs];
   *  held work resumes at the window's end by the worker's own one-shot timer. A newer admit replaces the older;
   *  goAt null clears. `go` 0 for a predicted GO. Live-role jobs and reranked-to-live jobs are never held. */
  | { t: 'admit'; goAt: MonoMs | null; windowMs: number; go: number }
  | { t: 'stall'; ms: number };
// MSG adds to ToAsset (needs AssetJob, so it lives there):
//   | { t: 'standIn'; job: Extract<AssetJob, { kind: 'slide' }>; meta: StandInMeta }
//   and `{ t: 'job'; ... }` gains `fallback?: FallbackFields` (replaces the loose optional fallbackFor/gen/rank).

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
/** A cancelled stand-in never reports. 'delivered': posted to the render worker (the slot may still refuse it). */
export type StandInReport = {
  t: 'standIn';
  layer: number;
  key: string;
  cue: number;
  gen: number;
  job: number;
  outcome: 'delivered' | 'error' | 'unsupported';
  drawStartAt?: MonoMs;
  drawEndAt?: MonoMs;
  error?: string;
};

/**
 * `why` 'timer': every beatMs. 'work': sent at once at a slice end or a decode/read settle (so the longest honest
 * gap between beats is one slice). `work`: count of such events in this generation, any job. `liveWork`: the same
 * for jobs whose role is 'live' at that moment. `liveOpen`: live-role jobs received and not yet ended.
 * The first beat of a generation is sent on `watch` (why 'timer'). Beats are never written to the link trace.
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

export type JobSpan = {
  t: 'span';
  phase: 'start' | 'end';
  key: string;
  job: number /* 0: an unranked job of main's path */;
  kind: 'picture' | 'fallback' | 'standin' | 'slide' | 'image' | 'warm' | 'other';
  role: 'live' | 'armed' | 'none';
  lane: string;
  pool: 'picture' | 'general' | 'none';
  gen: number;
  at: MonoMs;
  cancelled?: boolean;
};
export type FromAssetPicture = PictureReport | StandInReport | AssetBeat | JobSpan;

// ---- link -> render ----
/** `standIn`: flip this layer from its stand-in slot (key = the stand-in key), revalidated like any key. */
export type FlipLayer = { layer: number; key: string; standIn?: true };
export type FlipCue = {
  t: 'flipCue';
  layers: FlipLayer[];
  at: HubMs;
  fadeMs: number;
  cue: number;
  seq: number;
  go: number;
};
/** Also opens each layer's stand-in slot for `cue` (D3) and makes `presented` run every frame until it flips. */
export type ExpectFlip = { t: 'expectFlip'; layers: FlipLayer[]; cue: number; go: number };

// ---- render -> link ----
export type PictureHeld = {
  t: 'pictureHeld';
  layer: number;
  key: string;
  at: MonoMs;
  seq: number;
  slot: 'stack' | 'standIn';
  cue: number /* -1 unknown */;
  job: number /* 0 unknown */;
  what: ContentWhat;
};
/** A key reported held that the layer no longer has, or an offer it did not keep. Only keys never flipped. */
export type PictureGone = {
  t: 'pictureGone';
  layer: number;
  key: string;
  at: MonoMs;
  seq: number /* same counter as pictureHeld */;
  slot: 'stack' | 'standIn';
  why: 'evicted' | 'refused' | 'released';
};
export type RingRecord = {
  seq: number;
  kind: 'go' | 'flip' | 'stall-run';
  at: MonoMs;
  cue: number;
  /** 'go'/'flip': FlipCue.seq and FlipCue.go (0 on a stall run). 'go' here = flipCue RECEIVED, not the operator's GO:
   *  the hold is measured from the link trace 'go' record (OC), never from this. */
  flipSeq: number;
  go: number;
  /** 'go'/'flip': the worst ContentWhat among the cue's layers; 'other' on a stall run. */
  what: ContentWhat;
  frames: number;
  maxDur: number;
  totalDur: number;
};
export type FromRenderPicture = FlipAck | PictureHeld | PictureGone | { t: 'ring'; ring: RingSnapshot };
```

MSG `AssetToRender` gains three optional fields (absent on main: byte-equal base path):
```ts
  /** B1: what this content is (ring `what`); absent = 'other'. */
  what?: ContentWhat;
  /** B1: a stand-in for this cue: goes to the layer's stand-in slot, never the stack (D2, D3). */
  standIn?: { cue: number };
  /** B1: the link's job number, echoed by pictureHeld. */
  job?: number;
```
`FlipAck` is unchanged; 'missing' may now name a stand-in key (slot empty): the link then flips nothing, the
previous frame stays, trace `giveup` with `shown: 'none'`, no retry loop (guidance 1 item 18).

## 2. OC (apps/output picture-contract.ts): additions and changes

```ts
/** Owner (Q128 a): slide draw and picture prepare slices are capped at this. A target per slice, not a guarantee
 *  for one non-preemptible call (Phase 0 saw 143-170 ms single calls): see WATCHDOG_KILLS_PER_GO. */
export const SLICE_CAP_MS = 50;
// bounds.test.ts: SLICE_CAP_MS + HEARTBEAT_MS < HEARTBEAT_MISS_MS (50 + 40 < 120). NOT 2 x slice + beat (= 140).

/** SILENT: no beat of the current generation for this long (was "STALLED when no beat"). Owner 120. */
export const HEARTBEAT_MISS_MS = 120;
/** HUNG: beats arrive, a live job is outstanding, and `liveWork` has not risen for this long. Owner 400. */
export const JOB_HARD_LIMIT_MS = 400;
/** At most this many watchdog kills per GO (`go`); a further verdict for the same go is traced, not acted on. */
export const WATCHDOG_KILLS_PER_GO = 1; // engineering; stops the kill/re-issue/kill loop (guidance 5 item 4)

export type StallWhy = 'silent' | 'hung';

export type LinkTraceKind =
  | 'go' // GO received: mono = the receipt = the 150 ms anchor; go, cue; dup: true on a second copy
  | 'arm'
  | 'flip'
  | 'held'
  | 'gone'
  | 'giveup'
  | 'fbstart'
  | 'fbcancel'
  | 'pcancel' // pcancel: any ranked non-fallback job cancelled (jobKind says which)
  | 'jobstart'
  | 'jobend'
  | 'send'
  | 'rerank'
  | 'admit'
  | 'standin' // the link sent a flipCue that targets a stand-in (why: 'giveup' | StallWhy)
  | 'stall'
  | 'respawn';

export type LinkTraceRecord = {
  seq: number;
  t: number;
  mono: number;
  kind: LinkTraceKind;
  key: string;
  cue: number;
  go?: number; // every record that belongs to a GO; REQUIRED on go, flip, giveup, standin, stall
  job?: number; // REQUIRED on send, jobstart, jobend, pcancel, fbstart, fbcancel, rerank, held
  jobKind?: JobSpan['kind']; // REQUIRED on send, jobstart, jobend, pcancel
  role?: 'live' | 'armed' | 'none'; // REQUIRED on send, jobstart, jobend, rerank
  rank?: JobRank; // send, rerank
  what?: ContentWhat; // REQUIRED on flip (from the ring's rule), held
  flipSeq?: number; // flip, standin
  why?: 'giveup' | StallWhy; // standin, stall
  shown?: 'stand-in' | 'none'; // giveup: what the link could flip at the due time
  goAt?: number;
  windowMs?: number; // admit
  dup?: boolean; // go
  lateness?: number;
  pool?: 'picture' | 'general' | 'none';
  lane?: string;
  gen?: number;
  cancelled?: boolean;
};
/** Enforced by one unit test over a recorded trace (C1) and by causalcheck.ts (delete its local type widening). */
export const TRACE_REQUIRED: Partial<Record<LinkTraceKind, readonly (keyof LinkTraceRecord)[]>> = {
  go: ['go'],
  flip: ['go', 'what', 'flipSeq'],
  giveup: ['go', 'shown', 'lateness'],
  standin: ['go', 'why', 'flipSeq'],
  stall: ['go', 'why', 'gen'],
  send: ['job', 'jobKind', 'role'],
  jobstart: ['job', 'jobKind', 'role'],
  jobend: ['job', 'jobKind', 'role'],
  pcancel: ['job', 'jobKind'],
  rerank: ['job', 'role'],
  respawn: ['gen'],
};
```
LINK_TRACE_RECORDS derivation comment: now about 16 records a GO (go, admit, rerank, standin, gone added), 107/s x
333 s x 2 = 71k: raise to 131_072 or state why 65_536 still holds; do not leave the old sum.
WATCHDOG_STANDIN_MS comment: the stand-in flips at min(GO + 150, stall verdict); 450 is the worst case of HUNG.

## 3. Rules the header text must state (workers code to these sentences)

1. Stand-in order in the asset worker: live stand-in before everything (RANK_LIVE_STANDIN), drawn in one slice
   <= SLICE_CAP_MS with no await; armed stand-in at R2 ahead of that cue's picture. It never takes the fallback
   slot or the picture decode slot.
2. Off path: with `?picture=off`, hub prerender off, or no `watch`: no `standIn`, `admit`, `rerank` is ever sent
   and no content carries `what`/`standIn`/`job` (the "base equals main" test covers these fields).
3. Same key sent again: waiting -> replaced (new `job`, the old one never reports); in flight and not cancelled ->
   the running job adopts the new `job`, rank, role, go, ONE report; in flight and cancelled -> the old one ends
   with `cancelled`, the new one is a new job queued behind it.
4. Mixed cue at +150: ONE flipCue; held layers name their real key, others `standIn: true`; a layer with neither
   is left out (stays as it is).
5. A report, span or beat whose `gen` is not the current `gens.asset` is dropped before any other handling.
6. After a respawn: `watch` is the first message on the new port; the watchdog is idle until that generation's
   first beat; only then are the live cue's stand-in (if not shown), fallback and picture re-issued (new `job`s).

## 4. Watchdog, exactly (pure function C1 writes; unit-tested on a manual clock)

State per generation: `firstBeat`, `lastBeatAt` (the beat's own `at`), `lastLiveWorkAt` (the `at` of the last beat
whose `liveWork` rose, or of the first beat after the oldest outstanding live job was sent), `liveOutstanding`
(live-role jobs sent or reranked to live, not yet reported/ended, in this gen). Checked on every message and tick
(not only a timer), and when the link's own gap since its last turn is >= LAG_METER_MIN_GAP_MS the verdict is
deferred one macrotask so queued beats are read first.

- no verdict when `!firstBeat` or `liveOutstanding === 0`;
- SILENT when `now - lastBeatAt >= 120`;
- HUNG when `now - max(lastLiveWorkAt, oldestLiveSentAt) >= 400` (beats alone do not move it);
- on a verdict: trace `stall` {why, go, gen}; flip the stand-in if the cue is not yet shown (trace `standin`);
  kill + respawn unless WATCHDOG_KILLS_PER_GO is spent for that go.
  Known cost, say it in the notes: one 12 MP decode that honestly takes > 400 ms as a live job is a HUNG kill. If
  arm numbers show it, that goes to the owner, not to a silent constant change.

## 5. Fakes (FK) to change in the freeze commit

Render fake: stand-in slot per D3 (accept only for the expected cue, move on flip, close on newer expectFlip and on
a non-stand-in present); `pictureHeld` with slot/cue/job/what; `pictureGone`; ring `what`/`flipSeq`/`go`;
`flipCue` with `standIn` revalidates the slot; plus guidance 7 items 5.1-5.4 (held only when kept, evicted pending
key not flipped, superseded cue one flip record, queued key 'ok').
Asset fake: `standIn` job (own order, report, span kind 'standin'); `rerank`; `admit` with a one-shot timer on the
fake clock; beat on `watch`, `why`/`work`/`liveWork`/`liveOpen`, `sliceMs` option emitting 'work' beats; option
`hangKey` (a job that beats but never settles) and `blockMs` (no beats); same-key rule 3; `job` echoed everywhere;
two slots by kind (picture, fallback) per guidance 7 item 6.1; `failOf` returning `{error, cause}`.
Both real adapters get a `caps` object `{standIn, rerank, admit, work, gone}` (false until the worker builds it);
SU skips a case whose cap is false; one test `allCaps` is `it.fails` until C1-int and is flipped there, so a
missing capability cannot reach the gate unnoticed.

## 6. Contract-suite cases to add (SU; S = render side, Q = asset side)

S1 stand-in offered for the expected cue -> held slot 'standIn'; the armed picture stays armed (no eviction).
S2 stand-in for a cue that is not expected -> pictureGone 'refused', bitmap closed (created == closed).
S3 flipCue {standIn} at +150 -> ack ok, one flip record what 'stand-in'; slot empty after.
S4 picture lands after S3 while the cue is live -> second flipCue, flip record what 'picture'; exactly 2 flip
records for that go, ordered.
S5 cue flips its picture -> its stand-in is closed (pictureGone 'released'); newer expectFlip closes the old one.
S6 flipCue {standIn} with an empty slot -> 'missing' [key]; nothing flips; previous content still live.
S7 mixed cue: layer A real key + layer B standIn -> one flip, what 'stand-in' (worst).
S8 key 'si:x' offered without `standIn` -> refused; `standIn` content never appears as armed/queued.
S9 only a stand-in held: flipCue naming the PICTURE key -> 'missing' (the slot is not the stack).
S10 expectFlip(N) with nothing held: `presented`/ticks run every frame until N flips or a newer expectFlip.
S11 ring `flipSeq`/`go` equal the flipCue's; a superseded flipCue leaves go, go, one flip.
S12 offer evicted from queued -> pictureGone 'evicted' with the same seq counter, after its pictureHeld.
Q1 live stand-in sent after a fallback that is mid-draw: it runs at the next slice boundary, delivered before the
fallback; span kind 'standin', role 'live'.
Q2 armed stand-in runs before that cue's picture; inside an admit window neither starts.
Q3 admit: R2 job inside [goAt - w, goAt + w] does not start; starts at goAt + w with NO other event; a decode
that settles inside the window is delivered at its end; live jobs unaffected; admit null releases at once;
a cancelled held job never starts or reports.
Q4 rerank waiting R2 -> R1: starts before an older R2; report carries the same `job`.
Q5 rerank in flight: no second decode, one report, end span role 'live'; delivered inside an admit window.
Q6 rerank of an unknown key/job: nothing happens, nothing reported.
Q7 same key resent: waiting (one report, new job), in flight (one report, new job), cancelled in flight (two
spans, old one cancelled, new one reports).
Q8 beats: first beat on `watch`; a 'work' beat at each slice end and decode settle with `work` rising by one;
`liveWork` rises only for live-role jobs; `liveOpen` returns to 0.
Q9 `hangKey` live job: timer beats continue, `liveWork` flat, `liveOpen` 1 (the HUNG input).
Q10 `blockMs`: no beat during the block, span ends after it (the SILENT input).
Q11 every span and report carries `job` and `gen`; nothing of an older gen after a new `watch`.
Q12 without `watch`: no beat, no span, and `standIn`/`admit`/`rerank` answered 'unsupported' or ignored (pick:
ignored, as main's stub).
Link unit tests on the fakes (C1, red first): W1 beats only for 2 s with a live job making 'work' -> no verdict;
W2 Q9 -> HUNG at 400, one kill; W3 Q10 -> SILENT at 120; W4 no live job outstanding + 5 s silence -> nothing;
W5 beats queued behind a 500 ms link block -> nothing; W6 second verdict for the same go -> traced, not killed;
W7 new generation silent 2 s before its first beat -> nothing; P1 probe with only a stand-in held -> fallback
sent at R0, no flip before a real key or +150; G1 duplicate GO 80 ms later -> one 'go' anchor, `dup` on the second;
T1 every record of a recorded run satisfies TRACE_REQUIRED.

## 7. Risks left open by this freeze (ranked)

1. D3 reads "kept for exactly those cues" as "until the cue has shown something else". If the owner meant "as long
   as the cue is live", the slot needs two entries and a refcount; ask once, before A builds it.
2. HUNG kills an honest slow single decode (section 4). Printed per arm: count of 'stall' by `why`.
3. Rapid GOs every 150 ms keep the admit window shut for armed work for good (guidance 1 item 19): the live
   stand-in at RANK_LIVE_STANDIN is the only cover; arm S1 must print stand-in flips and 'none' give-ups.
4. `admit` holds delivery, not the texture upload itself; if arm H still shows late GOs with deliveries outside
   the window, the cause is elsewhere: stop and report, do not widen ADMIT_WINDOW_MS by guess.
5. `HubMs` on FlipCue.at stays the one hub-time field; a scheduled GO (`at` in the future) is not settled here
   (guidance 1 item 16): the hold bound must not count the scheduled wait; C1 states which wins.
