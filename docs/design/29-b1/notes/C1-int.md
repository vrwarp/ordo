# C1-int notes: the real pair, the first arms, arm H (2026-12-04, 09:36Z-)

Worktree /home/user/wt/C1-int, branch b1r/C1-int from origin/claude/gallant-cray-w126y8 7c8ba14 (new worktree, nothing
stashed). Read: rebuild plan (owner answers, O1-O10), recovered-knowledge.md, notes C1, AB2, Freeze; guidance 23, 78,
79, 18. Owner answers and O1-O10 won where the guidance differed (none conflicted in this step's items).

## Step 0 (entry check)

A, B and C1 are on the branch; both real cap sets are true (AB2 flipped the `it.fails` cap tests to `it`); the contract
has the 'go' trace kind with mono receipt, 'standin', 'stall', 'respawn', ring `what`; `stallAsset` wired, test mode
only. The chaos hooks guidance 78 P-a needs (`pictureDelay`, `pictureFail`, `fallbackDelay`) did not exist: built here.

## Step 1: L1, the race on the real render side and the real asset queue (node, one ManualClock)

- The two real adapters moved to test utils (apps/output/src/render-side.real.test-util.ts, asset-side.real.test-util.ts);
  their contract files keep their cases (73 before and after).
- apps/output/src/picture-link.test.ts: the rig takes `pair: 'fake' | 'real'`; EVERY existing race case runs on both
  pairs (25 x 2). On the first run 24 of 25 passed on the real pair; the one red was the adapter, not the product: the
  real adapter did not apply `blockOf` to a stand-in draw (the fake does: "a draw job") and posted from a blocked
  thread. Both fixed in the adapter (a post waits for the thread, as on the real worker).
- New cases R1 (three port delays 0/16/48 ms), R3, R4, R6, R7, R9, R10 on both pairs (guidance 23 step 1). R2 and R8 are
  the existing cases "a flipAck 'missing' of the picture ..." and "a re-draw of the cue on screen ..." now on the real
  pair; R5 (rerank behind another R2 job) is covered by the contract's Q4/Q5 and the D7 case, not added.

### A product defect the real pair found (fixed)

R1 and R3 were RED on both pairs at the head: the GO's `expectFlip` named only the slide's FALLBACK key, so a picture
that landed first was unprotected and an arm that overtook the GO's flipCue evicted it ('missing', then the stand-in
at +150). Real-pair trace of R1 at 16 ms port delay: `pictureHeld pic|..1` then `pictureGone pic|..1 evicted` and
`pictureHeld pic|..9` on one seq, then `flipAck missing [pic|..1]`. Red quotes (09:43Z): "expected 'standin' to be
'picture'" (delay 0), "expected [] to have a length of 1 but got +0" (16, 48). The realistic trigger is the base path's
armed slide job of a PLAIN next cue (link-core `ensureContent(..., 'armed')` runs in the GO's sync) landing between the
picture and its flipCue.
Fix (commit "B1 expectFlip may protect two keys of one layer"): LayerStack keeps a second expected key (`expectKey2`;
`expectFlip('')` clears both; CueFlips already calls it per listed layer), the fake models it, a render contract case
pins it (fake and real), and PictureLink's GO-turn expectFlip names `[fallback, picture, ...companions]`.
Red without the stack change (09:45Z): stacks.test "expected { live: '', armed: 'P', queued: 'M' } to deeply equal {
live: '', armed: 'P', queued: 'F' }"; contract case (fake and real) "expected [ 'M', 'P' ] to deeply equal [ 'F', 'P']". Mutations: ci1 (link names the fallback only): 8 red (R1 x3, R3, both pairs); ci2 (one key a layer): the stack case
and the real contract case; m2 regenerated (13 red incl. R1/R3 real); m2b now also reds R1/R3 on the real side.

Finding, not fixed (no realistic trigger seen): with a link->render delay longer than the stand-in draw, the stand-in
reaches the render before the GO's expectFlip and is refused ('pictureGone standIn refused'): the two arrive on
different ports. Observed only with the rig's artificial 16/48 ms render delay.

## Step 3: L3, the first arms (e2e/prerender.spec.ts, hub without LibreOffice, PR CI file)

Hooks (asset.worker.ts, host.ts ChaosHooks, messages.ts `ToAsset` 'chaos', main thread and test mode only, as `stall`):
`pictureDelay(ms, 'decode'|'deliver')` (deliver holds the FINISHED bitmap before the renderer: guidance 78's m25 design
point), `pictureFail(key|'*', atMs)`, `fallbackDelay(ms)`; a respawned worker starts without them. Unit case red first
(10:00Z, the change reverted: "expected { t: 'picture', ... } to match object { key: 'ch3', outcome: 'error', ...}");
mutation ci3 (honoured from the link port): "... to match object { key: 'ch2', outcome: 'delivered' }".

Arms (each reads trace then ring through `snap`, holds judged by holdVerdict with the give-up lateness):
standin-prepared (10 paced GOs: no stand-in, no give-up, every first flip picture/fallback within 183.3), Q125 jump
(stand-in at +150..183.3 then the full slide within STANDIN_REPLACE_MS 2000, reconstruction), Q125 jump away (vacuity
guard: cue 9's picture job ended before the GO away), stall S2 and S3 (picture AND fallback held back in the old
worker; exactly one respawn within WATCHDOG_E2E_LIMIT_MS of the GO; full slide within STALL_FULL_SLIDE_MS 3000,
provisional; after the respawn; generation +1), S4 (nothing wanted: no flip, S4_RESPAWNS 0 per O4), P1 error
(pictureFail '*': the corrupt-file path; P1 'missing' not built), P1 late (deliver 400: exactly one picture replace
after the fallback, pinned), S7a (pictureFail at 140: fallback posted at the GO, within a frame), S7b (superseded GO).

Runs (heavy lock, taskset 0,1, not niced; build at each code change): 10:01Z 7/10 (S2/S3/P1 test defects: S2's
fallback drew before the stall, spans carry no `go` (matched through 'send' key+job now), P1's next GO on the base
path writes no ring flip); 10:04Z 10/10 green (stand-in 7.5-55 ms holds; Q125 jump GO->standin 170.9 ms, GO->fallback
752 ms; S2 respawn +173, full slide +501; S3 respawn +82, full +786; S7a fallback posted +0.6 ms).
Margin note: the Q125 stand-in hold was 178.7, 170.2, 170.9 ms in three runs against 183.3 (the give-up fires at 150,
the stand-in presents 20-29 ms later at load 13-19): a real risk for this arm on a loaded 2-CPU box.

Mutations (committed; each applied, built, the named tests run, reverted; logs scratchpad c1int/mut-*.log):
- m11 (watchdog never judges): S2 AND S3 red ("respawns in 5 s"), 10:07Z. Plan row m11 "about 10 s" is about 5-6 s
  with the Supervisor (guidance 23); the stand-in bound is not what reddens.
- m18a (fallback and its 'fbstart' posted 1500 ms after the GO): S7a red, 10:08Z.
- m23 (flip path prefers the slot's stand-in over a held picture): standin-prepared red, 10:10Z (the give-up form of
  guidance 78 is unreachable for prepared cues, as it foresaw).
- m24 (renderer drops the full slide of a cue showing its stand-in): first form (`standInFlipCue === cue`) stayed
  GREEN in e2e (the slot owner is cleared once the stand-in presents); regenerated to also test the live key is a
  stand-in: Q125 jump red "replaced by the full slide", 10:19Z; unit cue-flip red too.
- m25 (link flips a picture held after its cue stopped being live): jump away red, 10:12Z.
- STAYED GREEN, recorded, not committed as reds: c1ab (no picture cancel at a newer GO) and m6 (cancelSuperseded
  off) against S7b, even after S7b clears its hooks and waits 1.5 s more for a leftover job: A's picture never starts
  and A's fallback never starts in either mutant. Something on the asset side drops a superseded job by another path
  (not identified). S7b pins the outcome (nothing of A runs or flips after B), not the link's cancel: open item.

## Step 4: arm H as code

- `?h=` (switches.ts, test mode only, unknown token refuses the switch): order, nonext, admit, nofill; carried
  main -> host -> link init -> LinkCore -> PictureLink; telemetry echoes `armH`. PictureLink: `order` arms at the GO
  (no D4 wait), `nonext` sends no next picture (stand-in kept), `admit` posts `admit {goAt, ADMIT_WINDOW_MS, go}` at
  each GO (traced); LinkCore: `nofill` leaves picture files out of the fill. Red (toggle code reverted): the three
  toggle cases "expected [ { t: 'picture', ... } ] to deeply equal []", "expected [] to have a length of 1", "expected
  [] to deeply equal [ [ 10, 200, 1 ], [ 310, 200, 2 ] ]"; switches case red likewise.
- The flip ring now records base-path slide flips (CueFlips.baseFlip from render.worker's `flip` with a cue: kind
  'flip', go 0, what 'other', on the frame the key presents): arm H's plain GOs have a presented time. Mutation ci5.
- With pictures off the link trace (test mode) still writes a numbered 'go' per GO (arm H's off windows). Red: "expected
  [] to deeply equal [ [ 'go', 1, 1 ], [ 'go', 2, 2 ] ]".
- e2e/armh-classify.ts (pure; VOID, W, H7, H3, H5, H4, H1, H2, U; 9 unit cases; mutation ci4 swaps H1/H4: "expected
  'U' to be 'H4'"). H7 needs a click stamp in the page clock: the spec sends GOs from node, so H7 is not judged.
- e2e/prerender-lo.spec.ts (LO hub, @nightly): one variant a run (ARMH_VARIANT off/on/order/nonext/norows/admit/
  nofill), 10 windows of 19 GOs at 350 ms after 2 s quiet (reconstruction), deck alternating pictured/plain; guards:
  one go record per GO sent, ring flips recorded, the variant echoed; gate: no plain GO above HOLD_BOUND_MS; prints the
  summary, the late GOs and the five slowest plain GOs attributed. tools/b1/armh-batch.sh runs N runs of a variant,
  each under the lock at 0,1, and appends docs/design/29-b1/notes/armH-ledger.jsonl.

- The base path's slide flip is also traced at its send in test mode ('flip', go 0, what 'other'), so the spec
  splits a plain hold into the link's part (receipt to send) and the renderer's (send to presented). Red: "expected -1
  to be greater than 0". tools/b1/armh-table.py prints the ledger per variant.

### Batches (LO hub, ORDO_PRERENDER=on, taskset 0,1, not niced, one run under the lock at a time, 200 GOs a run)

Ledger: docs/design/29-b1/notes/armH-ledger.jsonl (one line a run). Batch 1 10:52Z-11:21Z (offA x1, on x15; the 16th
run was killed by my tool's 30 min background limit, not by the test; no ledger line), the dumped pair 11:33Z-11:37Z
(on, off; not in the ledger), batch 2 11:37Z-12:46Z (admit x6, off x9, nonext x5, on x5; one run waited 20 min for the lock behind another
worker's vitest). Table (medians over runs; load1
is the box's, other workers ran unlocked work on CPUs 2,3 throughout, load 4-25):

    variant runs void lateRuns latePlainGOs gos plainP50 plainP99 plainMax(max) renderP50 renderP99 linkP99 stallRuns load1(med)
    off 10 0 0 0 2000 12.7 48.8 71.5 11.5 41.2 11.1 531.0 4.3
    on 20 0 0 0 4000 36.3 92.5 158.7 32 94.1 11.2 942.0 6.1
    admit 6 0 0 0 1200 23.1 79.2 108.2 20.8 75.8 9.8 554.0 6.2
    nonext 5 0 0 0 1000 31 82.3 103.3 30.5 78.7 9.2 664 4.4

Reading:
- Late plain GOs (hold above HOLD_BOUND_MS 183.3 or never flipped): 0 in every run of every variant (41 runs,
  0 of 4,100 plain GOs). The round-8 symptom (126/188/270 ms, 3 of 7 runs) did not reproduce on the rebuilt code. By guidance 18
  ("if the on batch shows 0/20, the rebuild has changed the defect: say so and rely on the 30-run gate, do not claim a
  cause") no cause of the round-8 defect is claimed.
- But pictures on makes plain GOs slower, all of it on the RENDER side: plain p99 about 92 ms on against 49 off
  (renderer's part p99 89 against 41; the link's part p99 about 10 in both). The ring has about 1.8x the stalled frame
  time with pictures on (dump pair: 481 stalled frames / 18.1 s against 290 / 10.5 s).
- Attribution of the slowest plain GOs (dumped 'on' run, scratchpad c1int/armh/dump-on.json): classifier H2 (render
  stall run, no picture span or picture arrival in the interval). The records in those intervals are always the next
  (pictured) cue's ARMED STAND-IN: its send at the GO, its draw on the asset thread, its bitmap held by the render 30-58
  ms after the GO, while the plain flip presents at 74-109 ms. The next picture was already in the stack (no picture
  job). So the candidate is the stand-in arm at each plain GO (and the extra render work around it), not the
  picture decode/draw; banded picture draws (Q118, deferred) are NOT what is left, so nothing is asked about them.
- Variants: admit (e) lowers it a little (p99 79), nonext (c) a little (82); neither brings it to off.
- Next experiment (not run): a variant that defers the next cue's armed stand-in until the live flip presented (the
  plan's "deferring picture handover to the render worker while a GO is unpresented", extended to the stand-in), and a
  render-side profile of what the stand-in's arrival costs on Canvas 2D at 2 CPUs.

## Pushes and checks

- 10:34Z pushed 395af9f; 10:52Z pushed d39c4ad. Before each: `pnpm typecheck` 0, biome 0 errors (31 warnings, main's),
  vitest apps/output + packages/renderer + tools/mutate.test.ts + e2e unit: 183 files; at 10:32Z one red (link-core rule
  g's expectFlip layers, my change: updated to name the picture beside the fallback), at 10:51Z four stale mutation
  patches (ab12, c1ag, c1ak, c1ba; regenerated, each re-run red), then green.

## Continuation 2 (2026-12-04, 12:56Z-14:30Z; branch head 7ca602d at start, nothing stashed)

### Helpers (guidance 78 P-b, P-d, P-e)

- P-b `standInFlips` (e2e/flipring.ts): a stand-in and its replacement read from the ring by GO number (the ring has
  no 'replace' kind: a picture/fallback flip of the same GO after the stand-in is its replacement). 7 unit cases.
  Mutation e16 (match by cue only): red "expected [ { cue: 5, go: 2, at: 160, ...(2) } ] to deeply equal [ { cue: 5,
  go: 2, at: 160 } ]" (only the older-GO case reddens; the A,B,A case does not, findLast picks the newest).
- P-d `'standin'` in ArmName (always blocking); red was tsc: "Type '"standin"' is not assignable to type 'ArmName'".
- P-e not done, by design: the hub checks the PNG header on PUT (prerender-seed.ts header comment), so raw corrupt
  bytes are refused; the corrupt path stays chaos `pictureFail` (the test title says so).

### L2: the real asset worker in headless Chromium (apps/output/src/picture.workers.{browser.test,page.test-util}.ts)

The page plays the link with the pure watchdog module on the link's cadence (HEARTBEAT_MS); 1920x1080 noise PNGs in
OPFS (the picture path refuses anything wider, so guidance 23's 12 MP JPEGs do not apply). Asserted: order and
counts; the clock check (a constant error). Run 13:17Z (taskset 0,1, lock, ORDO_TEST_CHROMIUM set, passed not
skipped): conformance subset (asset side, 5 cases: no beats/spans before `watch`, beats carry the watch gen [3],
delivered report after its span end and decode end <= span end, a job cancelled mid-decode never reports and never
reaches the render port, its span ends `cancelled`); clock: min beat lag 0.10 ms over 20 beats, none received before
its stamp (one later run: -0.10 ms, the 0.1 ms timer granularity; the bound is < 1 ms); cold: 20/20 delivered,
verdicts 0, job wall p50 21 ms, max 31 ms, longest gap between progress events 27 ms; hang (stall 2000 ms): exactly
one verdict, 'silent', 142.8 ms after the last beat, after the last progress. Red: l2a (the worker ignores a picture
cancel) "a job cancelled mid-decode never reports: expected 1 to be +0"; m11 "verdicts for one 2 s stall: expected
+0 to be 1" (13:18Z). Not built (open): the render worker's half of the subset, clock agreement of the render worker,
bitmap accounting across a terminate, a decode that never settles.

### L3 additions (e2e/prerender.spec.ts)

- P1 missing: the stored 1920 file is moved aside on the hub's disk (restored after), the row stays listed; the
  output's cache waits for every file but that one. Green: fallback at +51, +47, +17 ms, no picture, next GO in bound.
- S7c: a live presentation is LOCKED until End service (routes.ts assertPresentationUnlocked: 423 "locked" on my
  first try), so the edit comes between two services with the same output window open (its cache holds the old
  file): GO to the edited slide before its new picture exists must never show the old picture (it drew live:
  'other' at +25, +9 ms), then the new picture seeded during the service replaces it (fallback +1607, picture +1702),
  centre pixel of the new picture.
- Red for both: m18c (a picture row matched by presentation only, not the slide) reddens P1 missing ("the fallback of
  cue 5": another slide's picture) and S7c, but S7c on its PRECONDITION ("the old picture was shown before the
  edit"), not on the post-edit oracle. Stayed GREEN and not committed: a stand-by-row mutation (`fits` without
  `!r.standby`: a text edit lists no stand-by for the slide, so nothing old is offered) and m16 (a failed picture
  never shows its fallback: the fallback lands before the failure in every P1 case). The post-edit oracle of S7c and
  the error handling of P1 have no red mutation: open.
- STALL_FULL_SLIDE_MS pinned at 2200 (2x the worst of 16 measured S2/S3 runs, 1097 ms; S2: 440, 501, 573, 1097, 567,
  697, 509, 538; S3: 449, 786, 730, 437, 737, 412, 692, 537 ms). m11 still reddens there (about 5-6 s).
- S7b under m18b (BOTH link cancel paths off: PictureLink's cancel post and LinkCore's cancelSuperseded): still GREEN
  (13:17Z and 13:45Z). The trace shows A's 'pcancel'/'fbcancel' records (emitted, the posts removed), A's picture and
  fallback were sent at +1 ms and never started on the asset side, not even after the hooks were cleared and 1.5 s
  more. So the asset side drops or never runs them by a path other than `cancel` (not identified: candidates are the
  picture queue's slot give-back at `Run.started` while B's live job waits, and the lanes' layer chain). m18b is not
  committed (a green mutation).

### A product defect the L3 runs found: watchdog false positives on a fresh asset worker (class W)

Three of the full-file runs and repeats today showed SILENT verdicts with no stall injected, each on a FRESH asset
worker doing its first draws:
- full run 1 (13:28Z), S4: two respawns (gen 0, then gen 1 750 ms later) during the window's first GO (liveOn), so
  S4 counted 2 respawns against 0.
- full run 2 (13:32Z), S2: 'silent' gen 0 at GO-1391 ms and gen 1 at GO-694 ms (the first GO of the window, cue 4),
  so the respawn budget (2 per 60 s, O4) was spent before the test's own stall: its stall verdict could not respawn
  ("respawns in 5 s: expected 2 to be 1") and cue 11 got no picture-path flip at all (pictures off for the window).
- S3 repeat 2 of 6 (13:35Z): after the injected stall's respawn, the gen-1 worker received its jobs at +50, started
  them at +839/+840/+858 (fallback, picture, stand-in), and was judged 'silent' at +961: its last beat was at about
  +841 and it posted a span at +858, so the thread was alive but ran one slice of more than 100 ms (most likely the
  stand-in or the first fallback slice on cold fonts; gen 2 drew the same stand-in in 25 ms).

In 12 S2/S3 repeats and 3 full-file runs, 3 runs hit it. HEARTBEAT_MISS_MS 120 is owner-pinned (Q123a) and O4 judges
SILENT on beats only, so any single slice above about 120 ms on a fresh worker respawns it, and a cold second worker
can do it again. Not fixed here (it needs an O4/Q128 reading: a span or report of the current generation counted as a
beat for SILENT, a grace until a fresh generation's first job end, or a real cap on the stand-in/first slide slice):
asked (non-blocking). The L3 file then passed 5 full runs in a row (below): the defect is intermittent.

### Arm H batch 3 (LO hub, taskset 0,1, lock per run, 13:48Z-14:16Z, build ac77724, 200 GOs a run)

New variant `defer` (`?h=defer`, test mode: nothing of the next cue, its stand-in included, before ADMIT_WINDOW_MS
after a GO; unit case red first: "expected [ { t: 'expectFlip', ...(4) } ] to deeply equal []"). Plan: offA, defer x5,
order x3, nofill x3, norows x3, offB. Table over the whole ledger (medians over runs; load1 3-5 in this batch):

    variant runs void lateRuns latePlainGOs gos plainP50 plainP99 plainMax(max) renderP50 renderP99 linkP99 load1
    off     12   0    0        0            2400 12.7     48.6     71.5          11.5      41.2      10.9    3.9
    on      20   0    0        0            4000 36.3     92.5     158.7         32        94.1      11.2    6.1
    admit    6   0    0        0            1200 23.1     79.2     108.2         20.8      75.8      9.8     6.2
    nonext   5   0    0        0            1000 31       82.3     103.3         30.5      78.7      9.2     4.4
    defer    5   0    0        0            1000 25.5     91.8     127.1         22.7      88.6      7.6     4.1
    order    3   0    0        0             600 30.3     79.3     113.6         28.4      79.1      9.1     4.3
    nofill   3   0    2        3             600 46.8     152.2    246.9         46.1      152       9       3.9
    norows   3   0    0        0             600 11.6     37.1     53.8          10.3      37        9.4     3.1

Reading:
- The deferral candidate of continuation 1 is REFUTED: holding the next cue's stand-in (and everything else of it)
  200 ms after each GO leaves the plain p99 at 92 ms (render part 89). The plain GOs' render-side slowdown follows
  the rows: norows (d) is at the off level (p99 37), every toggle that keeps the rows stays at 79-92.
- nofill (g, not the shipping behaviour) made 3 plain GOs late in 600 (191, 204, 247 ms), all on cue 19 (the window's
  last cue: plain, after a pictured one, nothing armed after it), class H2 (render stall run, no picture span).
  Cue 19 is also the most frequent slowest plain GO in the 'on' and 'defer' runs (never in off/norows).
- A/A (guidance 79, tolerance max(10 ms, 15%) on plain p99): offA 36.6 ms, offB 48.8 ms: 12.2 ms apart, so the
  proposed A/A FAILS and by that rule batch 3 is void as a comparison. The 12 off runs alone span p99 33.4-61.6 ms,
  so the proposed tolerance is tighter than this box's run-to-run spread; the tolerance is the orchestrator's
  decision (guidance 79 decision 4), not applied as a gate here.
- Late plain GOs on the shipping configuration: still 0 in 20 'on' runs (4,000 GOs). By guidance 18 no cause of the
  round-8 defect is claimed; the 30-run acceptance is the release gate's.

### L3 full-file runs (no-LO hub, taskset 0,1, lock, retries 0, fresh hub each)

13:28Z red (S4: the false positive), 13:32Z red (S2: the false positive), then at build ac77724: 14:17Z, 14:19Z,
14:21Z, 14:24Z, 14:26Z: 12/12 passed each (load1 1.7-4.6): 5 in a row, the step's acceptance. Their stall full-slide
times (827, 898, 532, 422, 534, 890, 828, 790, 822, 920 ms) are all under the pinned 2200.

### Pushes and checks (continuation 2)

- 13:23Z pushed 63badd5 (rebased on 9bd6a8f, docs only from others): typecheck 0; biome 0 errors; vitest apps/output +
  e2e units + tools: 101 files, 1257 tests, first run 2 red (e16's description form; c1ag stale after the defer
  toggle: regenerated, re-run red), then green.
- 13:49Z pushed ac77724: tsc e2e 0, biome e2e/tools 0, vitest tools/mutate + e2e units 308 green.

## Open items of this step (after continuation 2)

- Watchdog false positives on a fresh asset worker (above): not fixed; asked. The L3 file did pass 5 full runs in a
  row afterwards (below), so the defect is intermittent, not gone.
- L2: the render worker's half of the conformance subset, render clock agreement, bitmap accounting across a
  terminate, a never-settling decode: not built.
- S7b: no red mutation (both link cancel paths off stays green: the asset side does not run a superseded GO's jobs by
  another path, not identified). S7c's post-edit oracle and P1's error handling: no red mutation (m18c reddens the
  precondition only; m16 and the stand-by-row mutation stayed green).
- Arm H: no late plain GO on the shipping configuration in 20 runs; the render-side slowdown of plain GOs with
  picture rows (p99 about 92 against 49 off) is not attributed beyond "with rows, on the render side"; the A/A
  tolerance is undecided (proposal fails against this box's spread); H7 not judged (no click stamp).
- Plan section 6 row m11 should read "about 5-6 s (Supervisor)" (orchestrator).
