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

## Open items of this step

- L2 (guidance 23 step 2: real asset and render workers in headless Chromium: conformance subset, cold decode with no
  restart, real hang seen, beats while awaiting, clock agreement, bitmap accounting across a terminate): not built.
- S7c (an edit shows the new picture, never the old; m18c) and P1 'missing' (row listed, file gone): not built.
  guidance 78 P-b (`standInFlips` in flipring.ts + e16), P-d (`'standin'` in reportonly ArmName) and P-e (seedPicture
  raw bytes) not done: the arms read the ring directly and P1 uses chaos `pictureFail` for the corrupt path.
- S7b does not go red under c1ab or m6 (see above): the drop path that also stops A's jobs is to be identified.
- STALL_FULL_SLIDE_MS 3000 is provisional (guidance 23: 2x the worst of 10 measured runs, under 4000): 2 runs
  measured (full slide at +501 and +786 ms in S2/S3), not 10. The L3 file's 5-in-a-row acceptance: 1 full green run
  plus targeted reruns, not 5.
- Arm H: the gate's 30-run acceptance is the release gate's; Step 0 reproduced no late GO; the render-side slowdown of
  plain GOs with pictures on (p99 92 against 49) is attributed to the armed stand-in at each plain GO, not fixed; the
  deferral variant above not built. Variants order, norows, nofill not run (smoke only for echo). H7 not judged (no
  click stamp in the page clock). The A/A pair (offA/offB tolerance) was not applied as a gate.
- Plan section 6 row m11 should read "about 5-6 s (Supervisor)", and m18b/m6's e2e red is not achieved: orchestrator.
