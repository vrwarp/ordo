# B1 contracts (temporary; T0, deleted at Integrate)

The B1 "Pictures on" (0.13.0) contract between the output's link, asset and render workers, frozen so that Tracks A
(render stack and ring), B (asset worker) and C1 (link) build in parallel and merge in any order. Plan:
docs/design/29-b1/rebuild-plan.md section 4 (T0), owner answers and orchestrator decisions O1-O10. The chain itself is
design/29 §1.6 "B1: the chain the outputs ship with". Until Integrate, this file is the contract's prose; the code is
the source of truth.

## The freeze (2026-12-04)

The contract was re-frozen in one step before the feature work of the rebuild's second half (guidance 21, 41-47, as
amended by O5). From the freeze on, a track changes case BODIES only: a union member, a `case` label, a field name or a
contract constant changes only through the orchestrator. Every switch over the contract's unions ends in
`default: unhandled(m)` (packages/renderer/src/picture-contract.ts), so a new member is a build failure, never a silent
drop. The decisions are stated in the header of packages/renderer/src/picture-contract.ts; in short:

- D1 ids: `gen` only from `gens.asset`; `go` the link's GO number; `job` the link's send number (echoed by spans,
  reports and `pictureHeld`); `seq` the flip number. All restart at 1 with a new link.
- D2 stand-in keys: `standInKey(k) = 'si:' + k` (k the layer's fallback key); a stand-in is never a stack offer.
- D3 slot, as amended by O5: one stand-in slot per layer, owned by the HELD cue (a flip acknowledged and not yet
  presented) first, else by the EXPECTED cue; refused for any other cue; moved into the layer by a `standIn: true` flip;
  released when its cue presents the real key or is neither held nor expected.
- D4 order: `expectFlip(N+1)` only after `flipAck(N)` 'ok'; at a jump, `expectFlip(N)` before N's stand-in job.
- D5 probe: only `pictureHeld.slot === 'stack'` makes a layer ready for the real key.
- D6 watchdog (O4): SILENT = no beat of the current generation for 160 ms at 1920x1080 (Q144; scaled with the
  window, Q143; a fresh generation's grace, Q139, Q145; below); HUNG = beats but no progress (`liveWork` did not rise:
  no slice end, no decode/read settle, no report) of a started live job for 400 ms (O15); judged only with a live job
  outstanding and after the generation's first beat. A verdict acts only after a ping is confirmed (Q146, below).
- D7 promotion at a GO is `rerank`, never cancel + resend.
- D8 one spelling: every string value is 'standin' (job kind, span kind, trace kind, `ContentWhat`, `shown`).
- Picks the freeze made where the guidance left a choice: a span ends at the work's settle, never at an
  admission-held delivery (the report comes at delivery); a key resent in flight is adopted and its end span carries
  the NEW job number; after a new `watch`, older-generation work in flight settles silently (no span, no report, its
  bitmap closed) and older waiting work is dropped; without `watch`, `standIn`, `admit` and `rerank` are ignored; the
  queue starts per kind the most urgent waiting job (a live job of another kind may start beside a waiting live job;
  a non-live job never starts while any live job waits); within a rank a stand-in starts before a fallback, a fallback
  before a picture; a draw takes its slot at once and starts at the next thread turn (a cancel read before then drops
  it unstarted); a `pictureGone` for an evicted key comes before the evicting key's `pictureHeld`; a slot closed by a
  newer `expectFlip` is 'released' (no fourth `why`).

## Files

| File                                                             | What                                                                                               | Owner after the freeze    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------- |
| packages/renderer/src/picture-contract.ts                        | message types, ranks, stand-in keys, `worstWhat`, `unhandled`, renderer-side constants, `monoNow`  | orchestrator              |
| apps/output/src/picture-contract.ts                              | re-exports the above; link-side constants, link trace, `TRACE_REQUIRED`, `PictureClient`, switch   | orchestrator              |
| packages/renderer/src/messages.ts                                | the worker unions with the B1 variants and the `AssetToRender` fields `what`, `standIn`, `job`     | orchestrator (unions); A  |
| apps/output/src/picture-fakes.test-util.ts                       | FakeRenderSide, FakeRing, FakeAssetSide, ManualClock, caps, job and send builders                  | orchestrator              |
| apps/output/src/picture-contract.suite.test-util.ts              | the ONE shared contract suite: `renderSideContract(name, make, caps)`, `assetSideContract(...)`    | orchestrator              |
| apps/output/src/picture-contract.test.ts                         | type-level checks, the fakes' own cases, the suite on the fakes                                    | orchestrator              |
| apps/output/src/bounds.test.ts                                   | constants against design/29 and the table below; `TRACE_REQUIRED`, `traceMissing`                  | orchestrator              |
| apps/output/src/render-side.contract.test.ts                     | the suite on the real stack and ring; render caps                                                  | A                         |
| apps/output/src/picture-decode.test.ts                           | the suite on the real picture queue; asset caps                                                    | B                         |
| packages/renderer/src/ring.ts                                    | `FlipRing`; snapshot writes `flipSeq` 0, `go` 0, `what` 'other' until A records them (cap `ring`)  | A                         |
| packages/renderer/src/cue-flip.ts                                | `CueFlips`; `pictureHeld` echoes `what`, `job`, `cue`; no slot, no `pictureGone` yet (caps)        | A                         |
| apps/output/src/render.worker.ts                                 | closes a stand-in content until A builds the slot; `default: unhandled`                            | A                         |
| apps/output/src/picture-decode.ts, asset.worker.ts               | `standIn`, `rerank`, `admit` accepted and IGNORED until B builds them (caps); `default: unhandled` | B                         |
| apps/output/src/link-core.ts                                     | `pictures?: PictureClient` (undefined: pictures off), fed only by `onRender`/`onAsset`             | C1                        |
| apps/output/src/link-trace.ts                                    | `LinkTrace` STUB (empty)                                                                           | C1                        |
| apps/output/src/host.ts, host-protocol.ts                        | picture members named as no-ops in `onRender`; `ChaosHooks.stallAsset` not wired                   | C1                        |
| e2e/ports.ts rows `prerender`, `prerender-lo`, `prerender-spare` | ports of the B1 specs                                                                              | orchestrator (E requests) |

## Capabilities (caps)

A suite case that needs a capability a real side has not built yet is skipped for that side (never deleted, never
loosened); the fakes have every cap. Each real runner has an `it.fails('every ... contract cap is built')` that is
flipped to `it` at C1 integration, so a missing capability cannot reach the gate unnoticed (gate check: no
`it.fails('every` left, every cap `true`).

| Side   | Cap      | Owner | What it covers                                                                                        |
| ------ | -------- | ----- | ----------------------------------------------------------------------------------------------------- |
| render | `slot`   | A     | the stand-in slot (S1-S10, S5b), and the present step running while a cue is expected (S10)           |
| render | `gone`   | A     | `pictureGone` reports (S2, S5, S8, S12, S13)                                                          |
| render | `ring`   | A     | ring `flipSeq`, `go`, `what` (S3, S4, S7, S11)                                                        |
| asset  | `rerank` | B     | `rerank` and the same-key adopt of a job in flight (Q4-Q7b)                                           |
| asset  | `admit`  | B     | the admission window, the armed stand-in's order, the per-kind start rule (Q2, Q3, Q3b, Q3c, Q5)      |
| asset  | `beats`  | B     | the beat fields, a 'work' beat per slice end and settle, slices, the live stand-in, gens (Q1, Q8-Q11) |

## Time

Every `at` that crosses a thread is `monoNow()` = `performance.timeOrigin + performance.now()`: monotonic within the page
and comparable between its workers. Deadlines never use hub time or `Date.now()` (Q127.a); `Date.now()` is the link
trace's `t` only. The 150 ms clock starts at the link's local receipt of the GO. `FlipCue.at` is the only hub time.

## Messages

Link to asset (`ToAsset`):

- `{t:'picture', job: PictureJob}`: `{kind:'picture', layer, key, hash, w, h, cue, role, rank, gen, job, go}`. A row
  wider than 1920, taller than 1080 or not positive is refused, never decoded.
- `{t:'job', job, role?, fallback?}`: the existing slide job; as a fallback it carries
  `fallback: {fallbackFor, rank: 0, gen, job, go}` (all required); without it, main's unranked path.
- `{t:'standIn', job, meta: {layer, key, cue, role, gen, job, go}}` (`key` = `standInKey(fallback key)`): the cue's
  stand-in for one layer, text and colours only, one slice; live at RANK_LIVE_STANDIN (-1, ordering only), armed at R2
  ahead of that cue's picture.
- `{t:'rerank', items: [{key, job, rank, role, go}]}`: a waiting job moves; one in flight is relabelled; an unknown
  key or job number is ignored.
- `{t:'admit', goAt, windowMs, go}`: no armed job starts or is delivered in [goAt - windowMs, goAt + windowMs); the
  worker's own one-shot timer ends it; a newer admit replaces the older; `goAt: null` clears.
- `{t:'cancel', keys}` (existing): a queued job is dropped and never reports; a decode already started is not
  pre-empted: its bitmap is closed when it resolves and its span ends then, never at the cancel.
- `{t:'watch', gen, beatMs, sliceMs}`: start the heartbeat (one at once) and the job spans, stamped `gen`; slices
  capped at `sliceMs` (SLICE_CAP_MS).
- `{t:'stall', ms}`: test mode only, block the thread for `ms` (watchdog e2e).
- `{t:'ping', gen, seq}` (owner Q146): the watchdog reached a verdict and asks whether the worker turns; after `watch`
  of `gen` the worker answers at its next turn with one `pong`; otherwise nothing.

Asset to link (`FromAsset`):

- `{t:'picture', layer, key, gen, job, outcome, decodeStartAt?, decodeEndAt?, bytes?, error?, cause?}`; outcome
  'delivered' | 'refused' | 'error' | 'unsupported'. A cancelled job never reports.
- `{t:'standIn', layer, key, cue, gen, job, outcome, drawStartAt?, drawEndAt?, error?}`; outcome 'delivered' | 'error' |
  'unsupported'. A cancelled stand-in never reports.
- `{t:'done', ..., gen?, job?}` (existing; a fallback's answer echoes its `fallback` ids).
- `{t:'beat', gen, at, why, work, liveWork, liveOpen}`: once at `watch` and every `beatMs` (`why` 'timer'); at every
  slice end and decode/read settle (`why` 'work', `work` +1, `liveWork` +1 for a live-role job); `liveOpen` the
  live-role jobs received and not ended.
- `{t:'span', phase, key, job, kind, role, lane, pool, gen, at, cancelled?}`: start when the job starts running, end at
  the real settle. `kind` 'picture' | 'fallback' | 'standin' | 'slide' | 'image' | 'warm' | 'other'; `job` 0 and `role`
  'none' for main's unranked jobs. `pool` 'picture' for picture decodes.
- `{t:'pong', gen, seq, at, running}` (owner Q146): the answer to a ping, at the worker's next turn; `running` lists the
  queue's jobs that started and have not ended, each `{key, job, role, lastWorkAt}` (its last progress: start, slice
  end, read or decode settle). Not progress itself and not traced.

Ranks (highest first): a live stand-in (-1, ordering only), R0 the newest live GO's fallback, R1 its picture, R2 the
next cue's picture (and an armed stand-in), R3 everything else. See "The freeze" for the start rule.

Asset to render (`AssetToRender`, existing `content`): B1 adds `what?` ('picture' | 'fallback' | 'standin' | 'other';
absent = 'other'), `standIn?: {cue}` (to the slot only), `job?` and `gen?`. Main's path sends none of them.

Link to render (`ToRender`):

- `{t:'flipCue', layers:[{layer, key, standIn?}], at, fadeMs, cue, seq, go}`: every layer of the cue on one frame; a
  `standIn: true` layer flips the slot's stand-in.
- `{t:'expectFlip', layers, cue, go}`: until the cue's flip, no later offer evicts these keys (a newer one replaces the
  set); opens the slot for `cue`; the present step runs every frame until the cue flips or a newer cue is expected.
- `{t:'ring'}`: ask for the flip ring.

Render to link (`FromRender`):

- `{t:'flipAck', seq, cue, outcome, missing?}` ('ok' | 'missing' | 'unsupported'): revalidated on receipt. 'missing'
  names the keys no longer held and NO layer flips; the link starts their fallback at once (never waits for the
  give-up). The GO is then a not-ready GO (Q119, F13): the expectFlip, the fallback, the picture if it has no job and
  the live stand-in if the slot lacks it, in that turn. A missing stand-in key: nothing flips, the previous frame stays, no retry. An 'ok' flip protects its keys
  until it presents.
- `{t:'pictureHeld', layer, key, at, seq, slot, cue, job, what}` (`slot` 'stack' | 'standIn') for every content KEPT.
- `{t:'pictureGone', layer, key, at, seq, slot, why}` (`why` 'evicted' | 'refused' | 'released') for a key never
  flipped that the layer let go or never kept; same `seq` counter as `pictureHeld`.
- `{t:'ring', ring}`: `{records, seq, dropped, capacity}`, records
  `{seq, kind, at, cue, flipSeq, go, what, frames, maxDur, totalDur}` (`kind` 'go' | 'flip' | 'stall-run'), oldest
  first; stalled frames (longer than `RING_STALL_MS`) run-length coalesced, a frame at or under it ends the run;
  `dropped` counts overwritten records. Every arm asserts `dropped === 0`. 'go' is the flipCue RECEIVED, not the
  operator's GO.

Link trace (C1, `LinkTraceRecord`): `{seq, t, mono, kind, key, cue}` plus the optional `go, job, jobKind, role, rank,
what, flipSeq, why, shown, goAt, windowMs, dup, lateness, pool, lane, gen, cancelled, fresh, gapMs, drawMs, from, to,
sliceOf, outcome, by, waitMs`; kinds go, arm, flip, held, gone, giveup, fbstart, fbcancel, pcancel, jobstart, jobend,
send, rerank, admit, standin, stall, respawn, beatgap, slice, ping; required fields per
kind: `TRACE_REQUIRED` (checked by `traceMissing`); snapshot `{records, seq, dropped, capacity}`. The causal check
refuses a trace with `dropped > 0`. The link traces spans of picture, fallback and stand-in jobs only, never beats. It
records only in test mode or with the trace switch on, growing on demand (O9). A first send for a cue already live
counts as a GO (`go` record with `mono` = the send), so `go` is always present on 'stall' and 'giveup'.

`PictureClient` (C1): the link's picture half as link-core sees it (`onFlipAck`, `onHeld`, `onGone`, `onRing`,
`onReport`, `onStandIn`, `onBeat`, `onSpan`, `onSlice`, `onPong`, `onFallbackDone`); link-core holds `pictures?: PictureClient` and feeds it
only from its two port handlers.

Switch: `?picture=off` (test mode only, like `?unitTurnMs=`; C2 parses it): the base path, message stream equal to
main's. Only the value `off` turns pictures off.

## Constants

`bounds.test.ts` fails if a value here and in the code differ. "Owner" values are pinned by owner decisions and are not
re-derived; "engineering" values may be tuned with data, through the orchestrator. The ranks (and RANK_LIVE_STANDIN,
-1, ordering only) are in "Messages".

| Constant              | Value  | Kind        | Source                                                                                                          |
| --------------------- | ------ | ----------- | --------------------------------------------------------------------------------------------------------------- |
| PICTURE_FIRST_DRAW_MS | 150    | owner       | Q107; from the link's receipt of the GO, monotonic (Q127.a)                                                     |
| FRAME_MS_60           | 16.7   | definition  | one frame at 60 Hz (1000 / 60)                                                                                  |
| HOLD_BOUND_MS         | 183.3  | owner       | 150 + two frames at 60 Hz (33.3), less the timer's own lateness (Q112.a, Q116.a)                                |
| LATE_TIMER_FAIL_MS    | 150    | owner       | Q116.a: the separate check failing a give-up timer more than 150 ms late (source not recovered: reconstruction) |
| PICTURE_MAX_WIDTH     | 1920   | owner       | Q110.c, Q106                                                                                                    |
| PICTURE_MAX_HEIGHT    | 1080   | owner       | Q110.c                                                                                                          |
| HEARTBEAT_MISS_MS     | 160    | owner       | Q144 (was 120, Q123.a, Q128.a): SILENT at 1920x1080 (scaled, Q143, below), judged while a live job is out       |
| JOB_HARD_LIMIT_MS     | 400    | owner       | Q123.a, Q128.a: HUNG, beats but no progress of a started, not-ended live job (O4, O15); not wall time           |
| FRESH_SILENT_MS       | 400    | owner       | Q139: SILENT for a fresh generation at 1920x1080 (scaled, Q145, below); the warm limit after its first job end  |
| SLICE_CAP_MS          | 50     | owner       | Q128.a: slide draw and picture prepare slices                                                                   |
| WATCHDOG_KILLS_PER_GO | 1      | engineering | stops kill, re-issue, kill for one GO                                                                           |
| PING_CONFIRM_MS       | 400    | owner       | Q146: a verdict pings the asset port and acts only when nothing of the generation answers in this long          |
| WATCHDOG_STANDIN_MS   | 850    | owner       | Q123.a "about 450 ms" (the worst case of HUNG) plus Q146's 400 ms ping; the flip is at min(GO + 150, verdict)   |
| HEARTBEAT_MS          | 40     | engineering | a capped slice plus a beat fit inside one miss window (50 + 40 < 160)                                           |
| WATCHDOG_E2E_LIMIT_MS | 1400   | engineering | plan 1.3: tells about 850 ms (Q146) from the 10 s stall; 1000 before Q146, plus its 400                         |
| WATCHDOG_E2E_STALL_MS | 10000  | engineering | plan 1.3                                                                                                        |
| RING_STALL_MS         | 25     | engineering | 605d348 (lost, rebuilt); Phase 0 kept it                                                                        |
| FLIP_RING_RECORDS     | 65536  | engineering | (30 stall runs/s + 4 records a GO x 6.67 GOs/s) x 333 s x 2 = 37,740, rounded to 2^16                           |
| LINK_TRACE_PER_GO     | 29     | engineering | upper bound of records one GO writes (sum in picture-contract.ts; Q146 added one 'ping')                        |
| LINK_TRACE_RECORDS    | 131072 | engineering | O9: 29 x 6.67 GO/s x 333 s x 2 = 128,760, rounded to 2^17                                                       |
| LAG_METER_MIN_GAP_MS  | 20     | engineering | Q112.a lag meter (gaps of 20 ms and more)                                                                       |
| ADMIT_WINDOW_MIN_MS   | 170    | measured    | Phase 0, before the 50 ms slice cap: the longest non-preemptible slice, 169.5 ms; re-measure after it           |
| ADMIT_WINDOW_MS       | 200    | provisional | arm H (C1 M1) sets it; never below ADMIT_WINDOW_MIN_MS                                                          |

The SILENT limit of a warm generation is `silentLimitMs(w, h)`: 160 x max(1, w x h / (1920 x 1080)), capped at 400
(owner Q143, base 160 from Q144; picture-contract.ts). 1920x1080 and smaller: 160 ms; 2560x1440: 284.4 ms; 3840x2160:
400 ms. The window's size is the output's canvas (LinkCore's width and height); O11's warm-gap rule in the arms uses
the same scaled limit.

The fresh grace of a generation is `freshSilentLimitMs(w, h)`: 400 x max(1, w x h / (1920 x 1080)), not capped (owner
Q145). 1920x1080 and smaller: 400 ms; 2560x1440: 711.1 ms; 3840x2160: 1600 ms. It holds only until the generation's
first job ends. HUNG (400 ms with no progress of a started live job) is unchanged and, as O4 states it, needs beats: a
thread that has not beaten for its warm limit is in one long turn and is judged by SILENT (this grace) alone.

Ping before a verdict acts (owner Q146). A SILENT or HUNG verdict first posts `{t:'ping', gen, seq}` and waits up to
PING_CONFIRM_MS (400 ms) on the asset port. Any message of the current generation in that window (a pong, a delayed
beat, a span, a report) cancels a SILENT verdict; a HUNG verdict is cancelled only by progress of the live job (a live
job's work, end or report, a rising `liveWork`) or by a pong that names the live job running with `lastWorkAt` within
400 ms of the pong's `at` (a decode that never settles reports its start as its last progress, so it stays HUNG). Only a
window with nothing of the kind confirms the verdict: then, and only then, the stand-in flips (live cue not shown),
the worker is respawned, and the verdict's state is taken. The respawn budget counts confirmed verdicts only. After a
cancelled SILENT ping the silence counts from the cancel at the earliest, so one message never starts a ping loop. The
link traces one 'ping' record per ping at its outcome (`why`, `gen`, `outcome` 'cancelled' | 'confirmed' | 'void',
`by`, `waitMs`); 'stall' and 'respawn' are written for a confirmed verdict only. A frozen worker is caught at most
400 ms later than before. Why (EFix2 F12): under the 2-CPU load the asset-to-link channel delivered a turning worker's
messages 270-430 ms late.

The stand-in draw in one turn (owner Q147). Like the slide draw (Q142), the stand-in draw stays one turn. A warm
'beatgap' record whose gap is one known one-turn draw (the span of one slide, fallback or stand-in draw of the
generation lies in the gap and covers all of it but at most one beat period, HEARTBEAT_MS) carries `drawMs`; the longest
warm gap without it (bare) is traced as its own series. O11 prints, and does not fail, a warm gap over the limit that
is such a draw when no verdict was confirmed; a bare one over the limit, or any confirmed fault-free respawn, fails.

## Open decisions that touch the contract

- Q125, Q128 and Q129 are answered (a) (plan, owner answers 2026-12-04): the stand-in job, slot and reports above are
  Q129 (a); SILENT and HUNG are Q128 (a) as O4 states them.
- The slot keeps "kept for exactly those cues" as "until the cue has shown something else" (guidance 21 risk 1): if the
  owner meant "as long as the cue is live", the slot needs two entries and a refcount.

## How a track uses this

- C1 codes against `FakeRenderSide` and `FakeAssetSide` (`ManualClock` time; the switches `unprotected`, `ignoreRank`,
  `ignoreAdmit`, `sharedSlots` model main's stack, an unranked queue, no admission and one shared pool).
- A runs `renderSideContract('real', make, caps)` over the engine's stacks and `FlipRing`; B
  `assetSideContract('real', make, caps)` over the asset worker's picture queue with fake timers. Each flips a cap to
  true when it builds it; done when every case passes unchanged with every cap true.
- C1-int runs C1's race tests on the real pair after A and B merge, and flips the two `it.fails` cap tests to `it`.
