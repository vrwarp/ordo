# B1 contracts (temporary; T0, deleted at Integrate)

The B1 "Pictures on" (0.13.0) contract between the output's link, asset and render workers, frozen by T0 so that Tracks
A (render stack and ring), B (asset worker) and C1 (link) build in parallel and merge in any order. Plan:
docs/design/29-b1/rebuild-plan.md section 4 (T0). The chain itself is design/29 §1.6 "B1: the chain the outputs ship
with". Until Integrate, this file is the contract's prose; the code is the source of truth.

## Files

| File                                                             | What                                                                                             | Owner after T0                           |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| packages/renderer/src/picture-contract.ts                        | message types, ranks, renderer-side constants, `monoNow()`                                       | T0 (orchestrator)                        |
| apps/output/src/picture-contract.ts                              | re-exports the above; link-side constants, link trace types, the `?picture=off` grammar          | T0 (orchestrator)                        |
| packages/renderer/src/messages.ts                                | the worker unions; T0 added the B1 variants once                                                 | needs an owner (see "Ownership" below)   |
| apps/output/src/picture-fakes.test-util.ts                       | FakeRenderSide, FakeRing, FakeAssetSide, ManualClock, job builders                               | T0                                       |
| apps/output/src/picture-contract.suite.test-util.ts              | the ONE shared contract suite: `renderSideContract(name, make)`, `assetSideContract(name, make)` | T0                                       |
| apps/output/src/picture-contract.test.ts                         | type-level checks; the suite on the fakes                                                        | T0                                       |
| apps/output/src/bounds.test.ts                                   | constants against design/29 and the table below                                                  | T0                                       |
| packages/renderer/src/ring.ts                                    | `FlipRing` STUB (empty)                                                                          | A                                        |
| packages/renderer/src/stacks.ts `LayerStack.expectFlip`          | STUB (protects nothing)                                                                          | A                                        |
| apps/output/src/render.worker.ts                                 | STUBS: `flipCue` answered 'unsupported', `expectFlip` ignored, `ring` answered empty             | A                                        |
| apps/output/src/asset.worker.ts                                  | STUBS: `picture` answered 'unsupported', `watch` and `stall` ignored                             | B                                        |
| apps/output/src/link-trace.ts                                    | `LinkTrace` STUB (empty)                                                                         | C1                                       |
| apps/output/src/host-protocol.ts `ChaosHooks.stallAsset`         | optional hook, not wired                                                                         | C1                                       |
| e2e/ports.ts rows `prerender`, `prerender-lo`, `prerender-spare` | ports of the B1 specs                                                                            | T0 (E requests through the orchestrator) |

Ownership. Phase 0 found the worker unions in packages/renderer/src/messages.ts, not inline in the output's files (plan
section 1 premise corrected). The B1 variants are in their own file (picture-contract.ts) that messages.ts imports, so
later contract changes touch picture-contract.ts (T0) and not messages.ts. Proposed: messages.ts belongs to Track A
after T0 (it is in A's package); B and C1 request changes through the orchestrator. The orchestrator decides.

## Time

Every `at` that crosses a thread is `monoNow()` = `performance.timeOrigin + performance.now()`: monotonic within the page
and comparable between its workers. Deadlines never use hub time or `Date.now()` (Q127.a); `Date.now()` is the link
trace's `t` only. The 150 ms clock starts at the link's local receipt of the GO.

## Messages (all dormant until their track wires them)

Link to asset (`ToAsset`):

- `{t:'picture', job: PictureJob}`: `{kind:'picture', layer, key, hash, w, h, cue, role, rank, gen}`. A row wider than
  1920 or taller than 1080 is refused, never decoded.
- `{t:'job', job, role, rank?}`: the existing slide job; as a fallback it carries `fallbackFor` (the picture key) and
  `gen` (`FallbackFields`).
- `{t:'cancel', keys}` (existing): a queued job is dropped and never reports; a decode already started is not
  pre-empted: its bitmap is closed when it resolves and its span ends then, never at the cancel.
- `{t:'watch', gen, beatMs}`: start the heartbeat and the job spans, stamped `gen`.
- `{t:'stall', ms}`: test mode only, block the thread for `ms` (watchdog e2e).

Asset to link (`FromAsset`):

- `{t:'picture', layer, key, gen, outcome, decodeStartAt?, decodeEndAt?, bytes?, error?, cause?}`; outcome
  'delivered' | 'refused' | 'error' | 'unsupported' (the stub). A cancelled job never reports.
- `{t:'done', ..., gen?}` (existing; a fallback's answer carries its `gen`).
- `{t:'beat', gen, at}` every `beatMs` after `watch`.
- `{t:'span', phase:'start'|'end', key, kind, lane, pool, gen, at, cancelled?}`: start when the job starts running, end
  at the real settle (createImageBitmap settled, a cancelled bitmap closed). `pool` 'picture' for picture decodes.

Ranks (highest first): R0 the newest live GO's fallback, R1 its picture, R2 the next cue's picture, R3 everything else.
A job never starts while a higher rank waits; a decode below R1 never starts while an R0 or R1 job waits (admission).
Older cues' jobs are cancelled at each GO by the link. The admission window around a GO (`ADMIT_WINDOW_MS`) is the
link's.

Link to render (`ToRender`):

- `{t:'flipCue', layers:[{layer,key}], at, fadeMs, cue, seq}`: every layer of the cue on one frame.
- `{t:'expectFlip', layers, cue}`: until the cue's flip, no later offer evicts these keys (a newer one replaces the
  set).
- `{t:'ring'}`: ask for the flip ring.

Render to link (`FromRender`):

- `{t:'flipAck', seq, cue, outcome:'ok'|'missing'|'unsupported', missing?}`: revalidated on receipt. 'missing' names
  the keys no longer held and NO layer flips; the link starts their fallback at once (never waits for the give-up). An
  'ok' flip protects its keys until it presents.
- `{t:'pictureHeld', layer, key, at, seq}` for every content offered.
- `{t:'ring', ring:{records, seq, dropped, capacity}}`: records `{seq, kind:'go'|'flip'|'stall-run', at, cue, frames,
  maxDur, totalDur}`, oldest first; stalled frames (longer than `RING_STALL_MS`) run-length coalesced, a frame at or
  under it ends the run; `dropped` counts overwritten records. Every arm asserts `dropped === 0`.

Link trace (C1): `{seq, t, mono, kind, key, cue, lateness?, pool?, lane?, gen?, cancelled?}`, kinds arm, flip, held,
giveup, fbstart, fbcancel, jobstart, jobend, send, stall, respawn; snapshot `{records, seq, dropped, capacity}`. The
causal check refuses a trace with `dropped > 0`.

Switch: `?picture=off` (test mode only, like `?unitTurnMs=`; C2 parses it): the base path, message stream equal to
main's. Only the value `off` turns pictures off.

## Constants

`bounds.test.ts` fails if a value here and in the code differ. "Owner" values are pinned by owner decisions and are not
re-derived; "engineering" values may be tuned with data, through the orchestrator.

| Constant              | Value | Kind        | Source                                                                                                          |
| --------------------- | ----- | ----------- | --------------------------------------------------------------------------------------------------------------- |
| PICTURE_FIRST_DRAW_MS | 150   | owner       | Q107; from the link's receipt of the GO, monotonic (Q127.a)                                                     |
| FRAME_MS_60           | 16.7  | definition  | one frame at 60 Hz (1000 / 60)                                                                                  |
| HOLD_BOUND_MS         | 183.3 | owner       | 150 + two frames at 60 Hz (33.3), less the timer's own lateness (Q112.a, Q116.a)                                |
| LATE_TIMER_FAIL_MS    | 150   | owner       | Q116.a: the separate check failing a give-up timer more than 150 ms late (source not recovered: reconstruction) |
| PICTURE_MAX_WIDTH     | 1920  | owner       | Q110.c, Q106                                                                                                    |
| PICTURE_MAX_HEIGHT    | 1080  | owner       | Q110.c                                                                                                          |
| HEARTBEAT_MISS_MS     | 120   | owner       | Q123.a                                                                                                          |
| JOB_HARD_LIMIT_MS     | 400   | owner       | Q123.a                                                                                                          |
| WATCHDOG_STANDIN_MS   | 450   | owner       | Q123.a "the stand-in flips about 450 ms after a stall"                                                          |
| HEARTBEAT_MS          | 40    | engineering | three beats inside one miss window                                                                              |
| WATCHDOG_E2E_LIMIT_MS | 1000  | engineering | plan 1.3: tells about 450 ms from the 10 s stall                                                                |
| WATCHDOG_E2E_STALL_MS | 10000 | engineering | plan 1.3                                                                                                        |
| RING_STALL_MS         | 25    | engineering | 605d348 (lost, rebuilt); Phase 0 kept it                                                                        |
| FLIP_RING_RECORDS     | 65536 | engineering | Phase 0: 43.3 records/s x 333 s x 2 = 28,800, rounded to 2^16                                                   |
| LINK_TRACE_RECORDS    | 65536 | engineering | about 12 records a GO x 6.7 GO/s x 333 s x 2 = 53,280, rounded to 2^16                                          |
| LAG_METER_MIN_GAP_MS  | 20    | engineering | Q112.a lag meter (gaps of 20 ms and more)                                                                       |
| ADMIT_WINDOW_MIN_MS   | 170   | measured    | Phase 0: the longest non-preemptible slice, 169.5 ms                                                            |
| ADMIT_WINDOW_MS       | 200   | provisional | arm H (C1 M1) sets it; never below ADMIT_WINDOW_MIN_MS                                                          |

## Open decisions that touch the contract

- Q125 (fallback cost above 100 ms): an idle pre-arm of the next cue's fallback would be a fallback job sent before the
  GO at R2 or R3; the contract carries it unchanged (rank, `fallbackFor`, cancel).
- Q128 (what "stalled" means against Phase 0's job lengths): the constants are Q123.a's; the link's definition of "in
  flight" and of a missed beat is C1's, per the orchestrator's answer.
- Q129 (no stand-in resident in the render worker): a stand-in is content under its own key; under Q129 (a) the asset
  worker sends it with the arm and `expectFlip`/`flipCue` treat it like any key. No new message is needed for (a); (b)
  would need a render message to draw it, added by T0 when decided.

## How a track uses this

- C1 codes against `FakeRenderSide` and `FakeAssetSide` (`ManualClock` time; `unprotected` and `ignoreRank` switches
  model main's stack and an unranked queue).
- A adds a test file that runs `renderSideContract('real', make)` with an adapter over the engine's stacks and `FlipRing`;
  B one that runs `assetSideContract('real', make)` over the asset worker's picture path with fake timers. Done when
  each passes unchanged.
- C1-int runs C1's race tests on the real pair after A and B merge.
