# JoinFix notes: closing the Join (2026-12-04, 17:00Z-)

Worktree /home/user/wt/JoinFix, branch b1r/JoinFix, new from origin/claude/gallant-cray-w126y8 6fc6619 (nothing to
stash). Read: the plan with every owner-answer section, O1-O11, recovered-knowledge.md, notes C1-int, C2, HubOps;
guidance 23 (L2), 36 (backlog). Owner answers Q139-Q142 and O11 decided every item here; nothing conflicted.
All timed runs: heavy lock, `taskset -c 0,1`, not niced; unlocked work on 2,3 at nice 19.

## 1. Q139: a fresh asset-worker generation is SILENT at 400 ms until its first job ends

- `apps/output/src/watchdog.ts`: state `warmAt` (the `at` of the generation's first job end), event `jobEnd`;
  SILENT is judged against `FRESH_SILENT_MS` (= `JOB_HARD_LIMIT_MS`, 400, new in `picture-contract.ts`) while
  `warmAt` is null, `HEARTBEAT_MISS_MS` (120) after. `watch` (a new or respawned generation) starts fresh. HUNG is
  unchanged. `Judgement.fresh` and the 'stall' trace record's `fresh` say which limit applied.
- Host wiring (`picture-link.ts`, the watchdog's caller): a job end of the current generation is a span end that is
  not a cancel, a picture report, a stand-in report or a fallback `done`. The L2 page rig feeds it the same way.
- Docs: design 29 chain item 4 states the grace; docs/b1-contracts.md has the constant (bounds.test.ts checks both).
- Red first (17:04Z-17:13Z): watchdog.test.ts with the module reverted: the Q139 cases "expected 'silent' to be 'ok'"
  (20 of 22 red, most on the unknown event). picture-link.test.ts with the wiring reverted: "expected [] to deeply
  equal [ 3 ]" and the beat-gap cases. Committed mutations: jf1 (no job-end feed: "expected [] to deeply equal
  [ 3 ]", fake and real sides), jf2 (no grace: "expected [ 3 ] to deeply equal []", "expected [ 4 ] ..."). c1l, c1m,
  c1o, c1p, c1r, c1s, m11, f24, f29 regenerated against the new lines and re-run red.
- L3 runs (below): 3 full-file runs at 8cafde0, 36/36 passed, no respawn outside the stall arms (gens 0 only; the
  stall arms 0,1 by design): no class-W false respawn.

## 2. O11: the longest beat gap per run, warm and fresh apart

- The watchdog state keeps the generation's longest gap between consecutive beats (on the beats' own `at`), fresh
  (began before the first job end) and warm apart; `picture-link.ts` traces each new maximum (by at least 1 ms) as
  'beatgap' {gen, gapMs, fresh} (per generation, not per GO: outside LINK_TRACE_PER_GO). `e2e/armhelpers.ts`
  `beatGaps()` reads a run's maxima; every arm of `e2e/prerender.spec.ts` prints them, and the three arms with no
  fault injected (stand-in prepared, P1 missing, S7c) fail on a warm gap of 120 ms or more. Red first: the helper
  cases "(0, beatGaps) is not a function"; mutation jf5 (every gap fresh) red in watchdog and picture-link units.
- **Defect found and fixed.** The first three full runs (17:15Z-17:22Z, build c6c922d) failed O11: warm gaps of
  248.5 (stand-in prepared), 247.5 and 154.2 (S7c), 162.3 (P1 missing) ms with no fault injected; also S7b once ("a
  flip of A after the newer GO": A's stand-in presented 70 ms after its give-up) and Q125 jump 2 of 4 (holds 184.1,
  190.2 with sched 0). Chrome traces of the stand-in arm (CDP tracing, 17:22Z-17:30Z): the GPU process's
  VizCompositorThread used 76-77 % of a core (a software composite every 17.9 ms, 14 ms CPU each), the whole browser
  96-98 % of a core, and the asset thread's long tasks were mostly waiting for a core (a 117 ms BlobReaderClient
  task with 20.5 ms of thread CPU; a 150 ms first-draw task with 13.4 ms). The cause is Playwright's trace
  screenshots (`trace: 'retain-on-failure'` records a screencast): with `--trace off` Viz fell to 12 % and the
  browser to 22 %; with `screenshots: false` to 12 % and 25 %. Fix (8cafde0): `prerender.spec.ts` and
  `prerender-lo.spec.ts` keep the trace on failure without screenshots. No bound changed. Arm H's earlier batches
  ran with the screencast on both arms of each comparison; their absolute holds include that load.
- After the fix (8cafde0, 17:45Z-17:54Z), longest warm gap per arm over 3 full runs: no-fault arms 77.3, 67.8, 52.4
  (stand-in prepared), 44.2, 68.2, 63.6 (P1 missing), 78.0, 45.7, 76.1 (S7c); every arm at most 109.9. Fresh gaps
  up to 171 ms (covered by Q139's 400). In the 10 Q125 jump runs (a fault injected: the chaos fallback delay) warm
  maxima 46-151.7 ms (three of ten at 121.7, 122.9, 151.7), printed, not judged by O11; none respawned.
- Residual (printed for the gate): on 2 CPUs the asset thread can still be descheduled for 50-100 ms during the
  cache fill before the first GO (trace: an 81.7 ms task with 24.5 ms CPU while the hub serves the fill); the
  closest no-fault warm gap seen after the fix was 117.8 ms (debug run with CDP tracing on).

## 3. Q141: the stand-in hold subtracts the scheduled wait

- `e2e/flipring.ts` `holdVerdict` takes `schedMs` (clamped at 0) and ADDS it to max(lag, give-up lateness): the
  give-up's due already includes the scheduled wait. A missed frame is never subtracted. `prerender.spec.ts`
  `holdOf` passes `schedMs` only when the first flip is the stand-in. Red first: "expected 3.6 to be close to 28.6";
  mutations jf3 (no schedMs) and jf4 (one frame allowed) red; e2 regenerated.
- Q125 jump isolated x10 at 8cafde0 (17:51Z-17:54Z, load1 1.8-2.6): 10/10 passed; stand-in holds 161.3, 167.7,
  168.0, 169.2, 169.2, 170.3, 171.4, 172.2, 173.4, 175.2 ms (sched 0 in nine, 1.0 in one; timer late 0.1-1.4); full
  slide at 615-639 ms. Before the screencast fix (17:23Z-17:26Z, 4 runs): 168.7, 177.6 (sched 14.0, ok by Q141),
  184.1 and 190.2 (sched 0: frame misses, still FAIL as Q141 requires).

## 4. Q140: arm H blocks only on late plain GOs

- `e2e/armh-classify.ts` `armHGate` (pure): blocking = plain GOs over HOLD_BOUND_MS or never flipped; late pictured
  GOs never block; plain P50/P99 returned for the print, never judged (no off/on, no A/A rule).
  `prerender-lo.spec.ts` uses it and prints the split. Red first: "(0, armHGate) is not a function"; mutation jf6
  (pictured GOs block too) "expected [ Array(2) ] to deeply equal []".
- Guidance 36 gains #36 (render-side composite of the outgoing finished picture, deferred by Q140, Q118/O1) and #37
  (the slide draw split, Q142).

## 5. Q142 and the orchestrator's edits

- Design 29 chain item 4: the slide draw itself stays one turn (typically 40-53 ms, at most about 100 ms on 2 CPUs,
  a known exception, Q142); bounds.test.ts pins it (red with the old text: "expected ... to contain 'except the
  slide draw itself, which s...'"); SLICE_CAP_MS's comment names it. New docs/design/29-b1/release-notes-draft.md:
  Q142 and Q140 as known exceptions, Q139 in plain words (Integrate moves it into the PR body / ADR 0017).
- Plan section 6 row m11 now reads "about 5-6 s (Supervisor)"; notes/C2.md section 5 says Q105.d is built
  (HubOps, O6).

## 6. L2: the render worker's half (apps/output/src/picture.workers.{browser.test,page.test-util}.ts)

- Real render worker on a canvas of the page (Canvas 2D): expectFlip(A) then four later arms of other cues on A's
  layer: A kept, flips ok, presents; an unprotected key pushed out by later offers acks `missing` naming it; a key
  never offered acks `missing`. Render clock: every pictureHeld stamp lies between the page's send and its receipt
  (max before send 0, after receipt 0, min lag 0.10 ms over 7). Bitmaps across a terminate: the real asset worker
  feeding the real render worker, terminated with both decodes started: one picture reached the renderer (held,
  flips ok), the other never arrived (acks missing), each key held at most once, the render worker answers after.
  A decode that never settles (chaos pictureDelay 30 s): 37 beats while awaiting, one verdict 'hung' at 427 ms, no
  report, no span end. Run 17:25Z (lock, taskset 2,3): green (and in the pre-push and final unit runs).
- Red: m2 "expected [ 'pic|l2a|1920', ... ] to not include 'pic|l2a|1920'" (ack missing); jf7 (a beat counts as
  progress) "expected [] to deeply equal [ 'hung' ]"; jf8 (held stamped 5 ms early) "a held stamp before its send:
  clocks disagree: expected 4.6 to be less than 1". m2's description names the L2 red.
- The L2 hang case (asset side) now sees its SILENT verdict at about 415-430 ms: a fresh generation (Q139).

## 7. smartart M6 under load: pre-existing, not a regression

- packages/pptx-scene, packages/domain timing util and every file on the parse path are byte-identical between main
  4c712d2 and the branch (only renderer stacks/ring/compositor files and domain goLive/prerender/size changed).
- The failing figure is the WALL-clock bound of 'leaves SmartArt to LibreOffice past the drawings a deck may read'
  (performance.now, budgetMs(5000)); the CPU-time case beside it never failed.
- Same conditions, main worktree at 4c712d2 vs head (lock, taskset 0,1, 17:26Z-17:33Z): alone x5 each: main
  3345-3675 ms, head 3465-3869 ms, all pass; four copies at once x3 each: main 12/12 FAIL (8028-9313 ms), head 12/12
  FAIL (7928-9153 ms). Pre-existing load sensitivity of a wall-clock bound; nothing to fix here, not loosened. For
  the gate: run the unit suite under the lock with nothing else heavy (as below).

## 8. Checks and pushes

- 17:45Z pushed 8cafde0 (no upstream commits since 6fc6619): `pnpm typecheck` 0, `pnpm lint` 0 errors (31
  warnings, main's), vitest apps/output + e2e + tools 101 files, 1289 passed (L2 included).
- Whole suite at 8cafde0 + these notes, lock held, taskset 0,1,2,3, nothing else heavy of mine (17:54Z-18:04Z):
  typecheck 0, lint 0, unit 619 files: 7611 passed, 1 skipped, 1 FAILED: apps/hub/test/review2.test.ts item 6 "a
  runaway parse fails inside its worker" "expected 20003 to be less than 20000" (a wall-clock bound on a V8
  out-of-memory in a CpuPool worker). Its code (apps/hub/src/pool.ts, the fixture oom.worker.mjs) is identical to
  main 4c712d2. Alone at taskset 0,1: main 16,720 ms, head 18,226 ms (both pass, both near the bound); four copies
  at once ran out of memory (the kernel killed a process), one head copy reported 23,616 ms. Same class as smartart
  M6: a pre-existing wall-clock bound sensitive to load; not loosened, not retried here. Listed for the gate.
- The final run at the returned head is in the step's return (headGreen).

## Open items of this step

- None of the plan items is left undone. For the gate and the orchestrator: two pre-existing wall-clock unit bounds
  fail under whole-suite load on this box (smartart M6, hub review2 item 6), identical on main; and the asset thread
  can still be descheduled 50-100 ms during the cache fill on 2 CPUs (closest no-fault warm gap after the fix 117.8 ms
  with CDP tracing on, 109.9 ms in plain runs), so O11's 120 ms rule has a thin margin on a 2-CPU runner.
