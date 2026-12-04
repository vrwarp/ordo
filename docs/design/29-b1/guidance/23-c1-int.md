# 23. C1-int: real-stack integration, stall smoke, and how it shares the machine with arm H

Read-only advice from branch head b7c1515 (docs) / 38ee080 (code). Nothing was run. Builds on 1-race.md (items
1, 6-10, 14-17, 22, 26, 29) and 18-arm-h.md; it does not repeat them. Time figures are estimates, not
measurements, except where a source is named.

## Facts that shape the step (checked in the tree)

- The "real" contract runs today are NOT the real workers. `apps/output/src/render-side.contract.test.ts:116` runs
  RenderEngine + CueFlips + FlipRing in node with a NullCompositor and a manual rAF; `picture-decode.test.ts:172`
  runs PictureQueue on a ManualClock with timer decodes. Both suite interfaces are synchronous
  (`picture-fakes.test-util.ts:80` RenderSide.frame/take, `:274` AssetSide.advance/take), so the suite cannot be
  pointed at a Worker over postMessage unchanged.
- Root `vitest.config.ts` is `environment: 'node'`; there is no vitest browser mode. "Browser vitest" in this repo
  means the pattern of `asset.lanes.browser.test.ts`: esbuild-bundle the real worker plus a page util, run them in
  headless Chromium from a node test, `describe.skipIf(!executablePath)`.
- B notes line 76: no headless case yet for a real picture decode (real createImageBitmap, OPFS). B notes 69-71:
  slices not capped at 50 ms at that head (AB2 is doing it).
- `host-protocol.ts:192` `stallAsset?` is "absent until Track C1 wires it in host.ts"; the worker's `stall` spin is
  capped at 30 s (`picture-decode.ts:87`).
- host.ts:251: the Supervisor restarts an asset worker after 5 s without its 250 ms main-thread heartbeat. So with
  the link watchdog DISABLED a 10 s stall ends at about 5-6 s, not 10 s (plan 1.3 and m11 say "about 10 s").

## Which layer tests what (ranked rule: lowest layer that can go red for the right reason)

| Layer                                    | File (proposed)                                                                         | What only this layer can show                                                                                                                               | Timed asserts?                                       |
| ---------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| L1 node vitest, real pair in one process | `apps/output/src/link-core.realpair.test.ts`                                            | link send order against the real LayerStack/CueFlips and the real PictureQueue: order pin, eviction, `missing`, cross-layer, rank/re-rank, cancels          | fake clock only, exact                               |
| L2 headless Chromium from vitest         | `apps/output/src/picture.workers.browser.test.ts` + `picture.workers.page.test-util.ts` | real threads: real decode, real beats during a cold decode, real slice lengths, a real spin, clock agreement between workers, bitmap transfer render<-asset | counts and order asserted; milliseconds printed only |
| L3 Playwright, no-LO hub                 | `e2e/prerender-int.spec.ts` (own file, 20-orchestration line 137)                       | host.ts respawn and port re-wire, Supervisor interplay, flip ring + link trace end to end, stand-in on screen                                               | yes, under the heavy lock at `taskset -c 0,1`        |

Reason for "milliseconds printed only" at L2: the unit suite is run unlocked by every worker before every push
(20-orchestration line 76-79). A millisecond assert there becomes the flaky test nobody may loosen. All blocking
time bounds live in L3.

L2 must not pass by being skipped: C1-int's acceptance run sets `ORDO_TEST_CHROMIUM` and greps the vitest JSON
report for the test as `passed`, not `skipped`.

## Step-by-step plan

Unlocked work (edit, typecheck, vitest) always as `taskset -c 2,3 nice -n 19`. Timed runs: `flock
/dev/shm/b1/heavy.lock taskset -c 0,1` with NO nice (3-tests-gate recommendation b), one lock per run, `uptime` and
`date -u` printed first, fresh hub per run.

### Step 0. Entry check (15 min, no lock)

Stop and report (do not start) unless all hold:
1. A, B (with the 50 ms slice cap and the stand-in job) and C1 are on the branch; `pnpm test` shows
   `renderSideContract('real')` and `assetSideContract('real')` green with the same case count as the fake run.
2. The contract has: a `go` trace kind with mono receipt, a stand-in mark on ring flip records and trace, the
   stand-in message/slot, `stallAsset` wired in host.ts and reachable only in test mode (1-race items 4, 13).
3. The Q128(a) reading is pinned in bounds.test.ts (1-race item 2).
   If 2 or 3 is missing, C1-int cannot write honest assertions; that is a contract push by the owner track, not a
   C1-int workaround.

### Step 1. L1 real pair in node (60-90 min authoring, suite run under 10 s)

1. Move the two adapters out of the test files into test utils so one harness can hold both:
   `render-side.real.test-util.ts` (the adapter at render-side.contract.test.ts:116) and
   `asset-side.real.test-util.ts` (RealAssetSide, picture-decode.test.ts:38). The two contract test files import
   them back; their case counts must not change (print before/after).
2. One ManualClock drives link-core, the render adapter and the asset adapter. Bitmaps "posted" by the asset side
   become `offer(layer, key, at)` on the render side after a configurable port delay (0, 1 frame, 3 frames).
3. Cases (each first red by its mutation, patch committed):

| #   | Scenario                                                                            | Expected                                                                                    | Mutation                                    |
| --- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------- |
| R1  | paced Next, cue N+1's arm reaches render before flipCue(N), port delay 0/1/3 frames | flip(N) presented <= GO + 1 frame; exactly one flip record per GO; N+1 queued then promoted | m1 (order), m2 (expectFlip)                 |
| R2  | probe sees key held, next arm evicts it, then flipCue                               | ack `missing`; fallback job started the same tick at R0; due stays goReceipt + 150          | m-probe (treat `missing` as ok)             |
| R3  | two-layer cue, next cue's arm on both layers between expectFlip and flipCue         | no layer evicted; both layers live on the same `frame()` call; one ack                      | m2b (one layer unprotected)                 |
| R4  | two-layer cue, one layer held at +150                                               | one flipCue: held layer real key, slide layer stand-in key; other layers unchanged          | drop the stand-in from the mixed flip       |
| R5  | GO while the cue's picture sits at R2 behind another R2 job (real queue)            | it is the next job started (1-race item 22)                                                 | no re-rank                                  |
| R6  | not-ready GO, setTimeout mocked 35 ms late, real render side sending frames         | give-up at the first frame tick >= due; lateness <= 16.7 ms (1-race item 17)                | tick check removed                          |
| R7  | three sync() calls with picture + fallback + stand-in in flight                     | zero cancels, zero duplicate jobs (1-race item 21)                                          | -                                           |
| R8  | re-draw of the cue already on screen takes 600 ms                                   | no stand-in flip, old content stays (1-race item 14)                                        | liveSince applied to re-draws               |
| R9  | picture lands 1 tick after a newer GO                                               | never presented; bitmap closed; created == closed + held                                    | "only while live" check at report time only |
| R10 | 200 rapid jumps                                                                     | stand-in and picture bitmaps created == closed + at most 2 per layer held                   | -                                           |

Acceptance: 10/10 green, each listed mutation red on its own case and on no unrelated case, wall under 10 s.

### Step 2. L2 real workers in headless Chromium (90-120 min authoring; one run 40-90 s)

Bundle `asset.worker.ts` and `render.worker.ts`; the page util plays the link (it imports the PURE watchdog/verdict
module and the contract types, nothing else from link-core). No hub. Pictures are made in the page: noise-filled
OffscreenCanvas -> `convertToBlob` JPEG at 12 MP and 3 MP, written to OPFS (noise, so the decode is not trivially
cheap; print the decode p50 so a reader can compare with Phase 0's 587-1027 ms).

1. **Worker conformance subset** (the shared suite cannot run async; say so in the PR instead of claiming it ran):
   six cases replayed over real ports, asserting ORDER and counts only: picture report after decode span end;
   cancel mid-decode -> no report, bitmap closed; R0 fallback starts before a queued R2; no beats or spans before
   `watch`; beats carry the `watch` gen; render side: expectFlip keeps the target, flipCue of an evicted key acks
   `missing`. Label it "conformance subset on real workers (6 of N contract cases)".
2. **Cold decode must not restart** (Q128a): 20 cold jobs, 9 photos x 12 MP each, sequential, with a rapid-GO
   stream of plain jobs beside it. Feed the real beats/spans into the verdict module with the receipt times.
   Assert: STALLED verdicts == 0 (count, not ms). Print: job wall p50/p95, longest gap between progress events,
   SUSPECT count. Expectation after the cap: longest gap under 120 ms; a SUSPECT at L2 is printed, not failed.
3. **Real hang must be seen**: `stall` 2000 ms sent mid-job. Assert: exactly one STALLED verdict, and it comes
   after the last progress event (order). Print verdict time minus last beat `at` (expect 400-520 ms).
4. **Beats while only awaiting**: one job whose decode is a never-settling promise (page util hook). Assert: no
   STALLED from the beat rule; whatever the pinned reading says about the wall limit happens (1-race item 2).
5. **Clock agreement** (see section "Clock" below).
6. **Bitmap accounting across a terminate**: terminate the asset worker with two bitmaps in flight to render;
   render closes or holds them; print created/closed/held (1-race item 6, second half).

Acceptance: all count/order asserts green in 3 consecutive runs on CPUs 2,3; the printed numbers go into the
notes with `nproc`, the taskset and `uptime`.

### Step 3. L3 Playwright smoke (90 min authoring; a run of the file 3-5 min; acceptance about 45 min locked)

No-LO hub, 1080, rows seeded through `e2e/prerender-seed.ts`, ring and trace dumped per test, `dropped === 0` on
both asserted first in every test.

| #   | Test                                                                                             | Assertions (blocking, at taskset 0,1)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1  | Jump to an unprepared photo-heavy cue (cold fallback, Phase 0 deck shape)                        | zero `respawn` records; asset gen unchanged; stand-in flip record at hold <= 183.3 ms (holdVerdict, link `go` mono -> ring flip `at`); a second flip record with the full key, marked not-stand-in, while the cue is live; print time to full slide (expect 0.6-1.4 s)                                                                                                                                                                                 |
| S2  | `stallAsset(10000)` 30 ms after a GO whose cue has only its stand-in held                        | stand-in flip at hold <= 183.3 ms (this is the give-up path, not the watchdog); `respawn` record <= 1000 ms after the last beat before the gap (WATCHDOG_E2E_LIMIT_MS; print the value, expect 400-600); full slide presented <= 3000 ms after the GO (provisional: set it to 2x the worst of 10 measured runs, then pin; must stay under 4000 so it separates from the Supervisor's 5 s restart); exactly one respawn in the next 5 s; gen == old + 1 |
| S3  | same stall, but sent BEFORE the GO with the next cue armed (stand-in already in the render slot) | GO -> stand-in presented <= 183.3 ms with a dead asset thread; then as S2                                                                                                                                                                                                                                                                                                                                                                              |
| S4  | same stall while the live cue is fully shown and nothing is wanted                               | no flip record at all during the stall; the screen key unchanged; respawn count per the pinned rule (0 if the watchdog is armed only while a live cue waits; state which)                                                                                                                                                                                                                                                                              |
| S5  | two-layer cue under paced Next, 30 GOs                                                           | per GO exactly one non-stand-in flip record covering both layers with one `at`; zero `missing`                                                                                                                                                                                                                                                                                                                                                         |
| S6  | 30 GOs at 150 ms spacing over pictured cues                                                      | zero respawns; every hold <= 183.3 ms after the Q112.a subtraction; print how many GOs showed a stand-in or nothing (1-race item 19)                                                                                                                                                                                                                                                                                                                   |

Mutations run at L3 (about 8 min each, build + run): m11 watchdog disabled -> S2 red on the respawn record AND on
the 3000 ms full-slide bound (with the Supervisor's restart it lands at about 5-6 s; correct the plan's "about
10 s"); "stand-in slot never filled" -> S2 and S3 red on the 183.3 bound; "watchdog counts wall time in flight"
(the Q128 c reading) -> S1 red on zero respawns. That third one is the proof that the cold decode case tests
something.

Acceptance: file green 5 times in a row, fresh hub each, retries 0; three mutations red on the named tests only.
A red run is diagnosed from its ring and trace, never rerun to green.

### Step 4. Arm H investigation (2.5-4 h locked; 20-orchestration line 109 gives 2.5-4 h heavy, 4-6 h wall)

Run it AFTER steps 1-3 are green, on the same build, for three reasons: the attribution table of 18-arm-h Step 0
needs the `go` trace record and stand-in marks that step 0 here verifies; a respawn or give-up defect would show up
as "late plain GOs" and be misfiled as H1-H4; and S6 already gives a first reading on the no-LO hub for free.

1. All variants (a)-(g) are test-mode URL switches on ONE build, so no rebuild between variants (each rebuild is
   minutes and changes the cache state). Print the build hash in every log.
2. Batches are backgrounded, one lock per run, logs to a durable path, a ledger line pushed per run
   (20-orchestration line 27). While a batch runs the agent only reads logs and writes notes on CPUs 2,3; no
   vitest, no typecheck, no pnpm install anywhere on the box during the acceptance x30; during the investigation
   batches light work on 2,3 is tolerable because they are for attribution, not for a rate.
3. Order (18-arm-h): on x20 with full dumps (about 100 min at 5 min a run) -> off x10 (50 min) -> classify every
   late GO with the table -> (c) x10 (50 min) -> only what is still open of (f), (g), (b), (d) -> (e) x10.
4. Add two classes to the Step 0 table that this step makes visible: "a `respawn` or `stall` trace record between
   GO and flip" (watchdog false positive: a C1 defect, not arm H) and "a stand-in-marked flip for a plain cue"
   (H3: the plain GO took the wait path).
5. Report per-run AND per-GO late counts. A run has about 190 GOs, so per-GO counts over 20 runs separate a
   variant far faster than 0-or-1 per run; the gate stays per-run as the plan states.
6. Stop rule (5-critic line 18): if after (e) the only residue is a GO landing inside a picture slice that had
   already started, and the slice is at or under the 50 ms cap, report rate and evidence and stop; do not build
   banded draws, do not loosen 183.3.

### Step 5. Close (30 min)

Notes file `docs/design/29-b1/notes/C1-int.md`: the minutes-per-run table (the plan asks for it), the printed L2
numbers, the pinned S2 full-slide bound with its 10 measurements, the H classification table with counts, the
mutation table rows changed (m11 text, the two new mutations), and every item still open.

Budget: steps 0-3 about 5-6 h wall (about 1.5 h locked), step 4 about 4-6 h wall. If the budget must be cut, cut
in this order: S6 repeats, L2 case 6, variants (b) and (d). Never cut S1 with its mutation or the on x20 batch.

## Clock checks across workers (ranked)

1. **Agreement test (L2 case 5).** Each worker answers a ping with its `monoNow()`; the page records its own
   `monoNow()` at send and receipt. Offset estimate = worker time minus the midpoint, taking the ping with the
   smallest round trip of 20. Assert |offset| < 5 ms for asset and render (count-style: a constant error, not a
   timing race), print the max over all 20. Repeat after terminating and respawning the asset worker (a new
   `timeOrigin`) and again 60 s later (drift).
2. **Why it matters where.** Only two figures compare clocks of different threads: the hold (link `go` mono ->
   render ring flip `at`) and the beat age if judged by the sender's `at` (1-race item 10). Everything else should
   use differences on ONE thread's clock: the 150 ms deadline on the link's, beat-to-beat gaps on the asset
   worker's `at`. Check link-core for any other cross-thread subtraction and list them in the notes.
3. **Per-run probe in L3 and in every arm.** Record the three offsets at the start and end of each run in the
   trace. |offset| >= 5 ms makes the run's hold figures unusable: the run fails as an infrastructure failure with
   that message (decided before the run, not after seeing its result).
4. **Wall-clock step.** `timeOrigin + performance.now()` is believed immune to a wall-clock step inside one
   renderer process, but a worker created after a step is the case to worry about and it cannot be produced in the
   test container. State it as "not tested" in the notes; item 3's probe would catch it in the field if the probe
   also runs after each respawn and writes a Diagnostics line.
5. Keep 1-race item 28's source check (give-up and watchdog modules never read Date.now() except for the trace).

## Decisions the orchestrator should take before C1-int starts

1. Accept "conformance subset on real workers" (6 cases, order only) in place of "the shared suite against the
   real workers", and word the PR that way. Making the suite async for all 30-odd cases is about a day and buys
   little over L1 + the subset.
2. The S2 full-slide bound: measure-then-pin (proposed), with the hard rule that it stays under 4000 ms.
3. Correct m11's expected red from "about 10 s" to "about 5-6 s (Supervisor restart)" in plan section 6.
4. S4's expected respawn count (0 or 1) follows from 1-race item 7; pin it.
5. Timed assertions only in L3 under the lock; L2 asserts counts and order. If the owner wants the 120 ms gap
   asserted somewhere blocking, put it in S1 (longest progress gap during the cold fallback < 120 ms at
   taskset 0,1) after AB2's cap has landed, and treat a failure as a Track B defect.

## Not checked

- I did not read C1's or AB2's worktrees (off limits); the stand-in and the cap may already differ from the notes.
- Whether the Phase 0 photo-heavy synthetic deck is on the branch as a reusable seed for S1.
- Run lengths: only the H figure (about 5 min) has a source (3-tests-gate); the rest are my estimates.
- Chromium's behaviour for `timeOrigin` after a wall-clock step is from memory, not verified.
