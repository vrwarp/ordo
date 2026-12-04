# E-arms notes: the arms, the helper tickets, the runner and CI (2026-12-04, 18:16Z-)

Worktree /home/user/wt/E-arms, branch b1r/E-arms, new from origin/claude/gallant-cray-w126y8 ed53b49 (nothing to
stash). Read: the plan with every owner-answer section and O1-O11, recovered-knowledge.md, the notes of E-helpers,
C1-int and JoinFix; guidance 3, 14, 15, 16, 24 and tickets 71-76. Owner answers and O1-O11 won where the guidance
differed (Q141 in classifyLost, Q130 in arm I, Q140 in arm H). All timed runs: heavy lock per run, `taskset -c 0,1`,
not niced, retries 0, ORDO_PRERENDER=on; unlocked work on 2,3 at nice 19. Red outputs below are quoted from the
runs (logs in the scratchpad, ea/).

## 1. Helper tickets (pure, unit-tested; each rule a committed mutation, each run red)

### 74: report-only and the rank test

- `gatedWith` (e2e/reportonly.ts): a report-only arm prints a failed verdict and the deadline; an ERROR (a throw:
  dropped records, a crash) fails it like a blocking arm; `Gated.outcome` is never 'error'; on a report-only deadline
  it says errors after it are not seen. ea1 red: "a report-only arm whose judging THROWS fails" (1 failed | 8 passed);
  e11 regenerated and red.
- e2e/ranktest.ts: an empty side or a non-finite value throws (no figure, no windows: never "no alarm");
  `censorWindow` (an undrawn GO gets a censored delay above its window's drawn ones, counts late; per GO the censored
  GOs tie at the top rank); `minAttainableP` with `canAlarm`/`blind` and the headline "BLIND for" / "NO TEST";
  `splitInterleaved`, `upper95` (Clopper-Pearson), `realAa`; `chooseArmERule` names the resampled and the real A/A.
  Reds: ea2 ("an empty side throws"), ea3 (non-finite), ea4 (4 censored cases), ea5 (pooled re-censoring), ea6
  ("rankGate says a figure cannot alarm"), ea7 (4, incl. "1/252"), ea8 (2 real A/A), ea9 (split and drift); e14
  regenerated, red. The synthetic censored case needed 5 undrawn GOs a window: with 3 the per-GO p was 0.0208, above
  the 0.01 family alpha (recorded, not loosened: the case asks for an alarm on a clear cost).

### 71: classifyLost per GO

- `holdInputsFor` (the largest lag gap overlapping [GO, flip], clipped; the GO's own give-up, by gen or inside its turn
  and not after its flip); `holdsByIndex` (renamed from `holds`, keyed by GO index; an unknown index throws); a link
  stall over 150 ms fails a hold (`lagFullMs`); GO marks in receipt order or a throw; gen matching (the ring's `go`;
  a base-path flip, go 0, is matched by cue inside the turn, T10b: adaptation to the ring as built); a repeated cue
  without gen throws unless allowed; class 'standin' (first flip the stand-in, in bound, not replaced before the
  successor) not lost and counted apart, a replaced one 'ok' with `replacedAt`; `dueFrom` (late send: deadline and
  hold from it); `excused` and `excusedVerdict`; `s1Residue` with `max` and the stand-in-only count; `sentAt`
  printed; Q141: `schedMs` on a GO mark is subtracted from a stand-in hold only.
- Reds: ea10 (T6 and the Q116 cue-lateness case), ea11 (T2, T3), ea12 (T5), ea13 (T8, T9), ea14 (T19), ea15 (T20),
  ea16 (T11, T13), ea17 (T23), ea18 (T26), ea19 (T22), ea40 (Q141). e1 and ab48 regenerated, red.

### 72: the causal check

- `role`/`jobKind` required (throws, `assertTraceFields`); live = 'fbstart' or role 'live' (no order rule); picture
  work = kind 'picture' only; the wait's OWN span (key, kind, start) excluded, not every span of the key (a cue's own
  picture job blocking its fallback is an offender); a live send that never started, is not superseded and is older
  than a frame at `takenAt` is an offender; `minJudged` required (`judgedShort`); `unattributedBound`; the head line
  prints the largest offender overlap.
- Reds: ea20 (T1), ea21 (T2), ea22 (T4), ea23 (T4c), ea24 (T5), ea25 (T6), ea27 and ea28 (T8); e5-e8 red (e6-e8
  regenerated). STAYED GREEN, not committed: ea26 (no own-span exclusion): the wait's own span starts at the wait's
  end, so it never overlaps the wait; an equivalent mutation, T6b stays a pin.
- NOT built (open): 1.7 per-slice reasoning. The link trace has no slice records (picture-contract.ts: the asset
  worker's slice ends are watchdog progress events, not trace kinds), so a span is judged start to settle; a picture
  job that yields between slices counts as running through its yields (false positives possible, never a miss).

### 73: memory

- `memBounds(sampling, {ceilingBytes, growthRatio})`: both bounds required, a timed-out or stopped sampling fails;
  `parsePssKb`, `sumPss` (an exited process counts 0, any other unreadable process throws, no browser or renderer
  throws), `procPssReader(browser)` (CDP SystemInfo.getProcessInfo, /proc/<pid>/smaps_rollup, Linux only);
  `bitmapBalance` (render and asset counters, cross-check, cap per layer, all-zero fails).
- Reds: ea30-ea39 (ea34 first stayed GREEN: the renderer case also failed through "no readable renderer"; the case now
  makes the GPU process unreadable, then red); e9 red (5 s timeout), e10 regenerated red.
- NOT built (open): 1c, the bitmap counters in the asset and render workers and the host readout; arm N therefore
  judges PSS only, `bitmapBalance` has no caller yet.

### Helpers for the arms (e2e/armhelpers.ts)

`goMarks` (GO number as gen, schedMs), `giveupMarks`, `jobCosts`, `armIOutcome` with `Q118_WAIT_LIMIT_MS` = 156 (the
longest wait of the Q118 data: round 8's arm I failures of 156, 112 and 45 ms, recovered-knowledge.md item 3; Q130.a,
O8). armIOutcome: 'pass'; on the LO hub 'q118' when every offender started and waited at most 156 ms,
pictureBlockedMs 0 and enough waits judged (it prints one `I-Q118 form=causal wait=.. overlap=.. key=..` line per
offender); else 'fail'. Unit cases in e2e/armhelpers.armi.test.ts.

## 2. The arms (e2e/prerender-arms.ts)

The arms of C1-int's prerender.spec.ts moved into `pictureArms(o)` and `armH(o)` (e2e/prerender-arms.ts), registered
by prerender.spec.ts (hub without LibreOffice, port prerender 0, arm H on 1) and prerender-lo.spec.ts (hub with
LibreOffice, port prerender-lo 1, arm H on 0). Tags (Q124.a, guidance 24): on the LO hub every arm is @nightly; on
the hub without LO, @nightly = E, E4k, J, K, L, M, N; untagged (PR job) = H, I, P1 x3, Q, S7a-d, stall S2-S4,
stand-in, Q125 jump/away. M is registered only without LO. Arm H is last in both files. The beforeAll asserts the
hub's LibreOffice state from /capabilities ('available' exactly on the LO registration).

New arms (each prints what it judges; thresholds not owner-pinned are named RECONSTRUCTION in the code):
- I: jumps in PAIRS (the second 120 ms after the first, inside its picture work: the Q118 form), then 1.5 s; the
  hardened causal check with minJudged = GOs - 1; Q130 verdict on the LO hub. The first form (jumps at 1.5 s) was
  green, and m14e (a picture job busy-looping its thread 100 ms) STAYED GREEN against it (18:44Z: no live send ever
  coincided with picture work): the arm was redesigned. m14e RED 18:47Z: "causal check (Q115.a) FAIL: 41 live waits
  judged, max 116.6 ms, p99 99.2 ms, 8 with picture work running", I-FAIL form=causal, waits 17.2-116.6 ms.
  The unattributed bound is not applied: the base path traces no job sends, so the off window has no waits (open).
- L: 3 windows of Next at 170 ms then a 1.5 s tail, each against a ?picture=off window; lost 0, every frame drawn,
  the burst's last GO ok, S1 residue at most 2 (proposal of guidance 3 A7), excused <= off + 2; costs printed.
- J (seeded random order, 30 GOs, 400-1500 ms) and K (revisits A,B,A,B and jumps), each without and with a slow
  decode (150 ms): lost 0, superseded 0, a stand-in never the end state of a GO followed by 2 s, and Q119 rank on the
  asset side (no armed job of a later cue starts before a GO's first live job).
- Q: a 3840 window from the cue before (its picture armed): the link flips `pic|<file>|1920`, nothing of a 3840 file,
  the canvas is 3840x2160 and the picture's colour is at 90 % of its width and height. O11 judged last.
- N: 222 GOs at 1.5 s, PSS of every Chromium process every 10 s; under gatedWith (deadline 120 s for the judging):
  rings and trace at most half full, none lost, memBounds ceiling 680 MB (518 and 506 MB max of the first two runs
  x 1.3) and growth 1.15.
- M (no LO only): render worker killed, asset worker killed, page reloaded: the worker generations change and the
  screen's cue mark shows the live cue again; the next GO in bound, no flip of another cue after it.
- E, E4k: 15 (E4k 5) interleaved windows a side; per-window and per-GO rank tests with smallest attainable p, medians,
  each window's first-GO delay, resampled A/A and power, the Q103.a rule; non-blocking (prints; throws only on an
  invalid measurement).
- S7d: picture AND fallback failing (new test-mode hook `fallbackFail`, asset worker; unit case red first through
  ea44): the stand-in at +150..183.3 is the only presentation of the cue; the next GO in bound.
- H on the hub without LibreOffice: C1-int's arm H (Q140 gate) as `armH`, PR job.

## 3. Runs (each new arm once per hub, retries 0, ORDO_PRERENDER=on, lock, taskset 0,1)

Hub without LibreOffice (prerender.spec.ts):
- I 18:42Z (first form) green; pairs form 18:45Z, 18:46Z green (41 waits, max 8.9 / 12.5 ms); 20:20Z in the PR file.
- L 18:51Z green: pictures 13/13 ok in each of 3 windows; off lost 5, 5, 6 (the base path at 170 ms: unseen and one
  late); residue 0; no stand-in; picture p95 34.6-143 ms.
- J, K: green 19:01Z after the hook change (decode 150 ms) below; J seed 20261204.
- Q: 19:16Z-19:25Z, 11 runs of the final form: 8 green, 2 VOID by a watchdog HUNG 423-449 ms after the GO, 1 O11
  (warm 128.3 ms); the jump form before it failed O11 in 3 of 5 (section 6, finding F1, F2).
- N 19:28Z green: 222/222 ok; PSS 437-518 MB (max in the warm-up), late/early medians 449.6/445.4 MB, slope 1.6
  MB/min; flip ring 1267 of 65,536, trace 4175 of 131,072.
- M: 19:28Z, 19:44Z, 20:23Z, 20:30Z red (finding F5: after the render worker restart the screen holds no live key
  for 20 s); the first two were test defects (the ring does not answer while the render worker is down; the cue mark
  helper reads slide keys only), fixed.
- E and E4k 19:45Z-20:01Z (15.0 min): printed, not judged. E: per-window "ALARM (BLIND for: late flips per window)",
  p95 per window p 3.3e-6; per GO p 0.0028; medians 11.5 vs 11.1 ms; resampled A/A 4.0 %, power 14.5 %: the rule is
  the per-window gross-regression gate. E4k: medians 83.6 vs 14.7 ms, per GO p 1.3e-22, first-GO 79-166 ms vs 21-32.
- H (moved, PR job) 20:02Z green: 200 GOs, 0 late plain, plain P50 15.3 / P99 30.5 ms.
- PR file whole (15 + pre-flip + H) 20:18Z-20:22Z: 15 passed, 2 failed: S7d (F3) and pre-flip safety (F4).
- S7d 20:23Z red (F3); pre-flip 20:03Z red (F4).

Hub with LibreOffice (prerender-lo.spec.ts, every arm @nightly; /capabilities says libreoffice available 24.2.7.2
and nproc 2 from the E run on; the 19:34Z run predates that check: /health, which it printed, has no such field):
- 19:34Z-19:39Z: stand-in, Q125 jump/away, stall S2-S4, P1 x3, S7a-c, I, L, J, K, Q: 17 passed (4.8 min). I: 41
  waits, max 15.1 ms, no offender. L: pictures 13/13 ok x3, off lost 6, 6, 6, residue 0.
- N 19:39Z-19:45Z green: PSS 439-506 MB, medians 458.7/449.2 MB.
- E, E4k 20:03Z-20:18Z (14.9 min): E per GO p 5.5e-9, medians 13.1 vs 9.7 ms; E4k medians 76.9 vs 14.7 ms.
- H 20:22Z-20:25Z green (the moved arm). S7d 20:26Z red (F3).

## 4. Mutation rows of this step

| id         | test                         | mutation                                                    | red (quoted)                                                      |
| ---------- | ---------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| m14e       | arm I (e2e, m14 e2e half)    | a picture job busy-loops 100 ms after its read              | "8 with picture work running", I-FAIL form=causal (18:47Z)        |
| m17        | arm Q (e2e)                  | Canvas 2D draws a covering picture 1:1 (opaque path)        | "pixel at 90 % {r:0,g:0,b:0}, the picture's [65,90,150]" (19:22Z) |
| ea44       | asset.worker unit (S7d hook) | the fallbackFail hook does nothing                          | "the chaos fallback failure (E-arms S7d) ..." 1/97                |
| ea43       | arm tags (unit)              | the LO registration's PR arms untagged                      | "the LibreOffice file has tests and every one is @nightly"        |
| ea41, ea42 | tools/arms-ran (unit)        | skipped counts as passed; fewer reported than listed passes | "fails on one skipped arm"; "fails when the report has fewer ..." |
| ea1-ea40   | helper units (above)         | one per rule                                                | each red, section 1                                               |

Stayed GREEN and not committed (recorded): a18 against arm Q (the picture takes the opaque 'copy' path, not the
non-opaque one a18 breaks; m17 is the e2e row); b1 (picture queue in arrival order) against J and K (19:05Z: live jobs
are always sent before armed ones, so arrival order is rank order: rank stays unit-only, b1/f11/f21); ea26 (above).
J, K, L have no e2e mutation that goes red deterministically: their rules are held by the unit rows (classifyLost,
rank, give-up clock) and the table says unit-only for them.

## 5. Mutation runner (ticket 75) and CI (ticket 76)

- tools/mutate.mjs rewritten: Run/Expect/Build/Timeout header, async spawn, verdicts 0 red / 1 green / 2 runner error
  (could not start, killed, timeout, no tests, red for another reason, baseline red, stale, lock, dirty files) / 3 not
  restored / 130 interrupted; a baseline run on the clean tree (cached per command; --no-baseline); the lock
  tools/mutations/.applied (gitignored); Build after apply and again after revert; --all [--unit] [--grep] writing
  test-results/mutations.json; --learn writes a red run's failed tests as Expect lines; --run runs the patch's own Run
  lines. Self-tests in a throwaway git repository (tools/mutate.runner.test.ts, 15 cases); against the old runner 10
  of them red (ea/runner-red.log). tools/mutate.test.ts checks every header (Run names its id, Expect compiles and
  follows a Run, at most one Build) and that no mutation is left applied.
- 63 C1/C1-int patches had no Run line (their red test file only in prose): a Run line each from that prose. The 11
  e2e patches build through a `Build:` line (the old `bash -c 'pnpm -s build && ...'` left the dist mutated after the
  revert) and ask Playwright for a JSON report. jf7's compound command exited 0 when both tests were red (the old
  runner read that as GREEN too): two Run lines now.
- Expect lines: `--learn` sweeps in a separate worktree (E-arms-check, CPUs 2,3, --no-baseline: the whole suite was
  green at that head): 169 patches in the first pass (19:35Z-19:50Z), 64 more (the C1 patches with their new Run
  lines) and ea43, jf7, l2a after fixes: every unit mutation but ab44-ab47 now names its failed tests. jf7 and l2a
  needed their Run lines repaired (jf7 inverted, l2a had prose in its command); ea43 needed the runner to keep
  PLAYWRIGHT_JSON_OUTPUT_FILE away from a vitest run.
- CI: playwright.config.ts `ORDO_E2E_NO_PICTURE_ARMS` (testIgnore of both arm files) and `forbidOnly` under CI;
  ci.yml shards set it and grep-invert '@nightly(\s|$)', then fail a _prerender_ test that passed only on its retry
  (`tools/arms-ran.mjs --no-flaky`); new job picture-arms (retries 0, --forbid-only, list, run, every listed arm ran
  once and passed: `tools/arms-ran.mjs`, unit-tested, ea41/ea42); nightly.yml: permissions read, more paths, the
  '@nightly(\s|$)' list and run with --forbid-only, the every-arm-ran check, and a step that shows arm I's I-Q118
  lines as a warning (Q130.a: the arm itself passes in that form). e2e/prerender-nightly.test.ts reads the tags from
  Playwright's own list (the arms are registered by a function, so the spec text cannot be read for them).
- Shard counts re-derived (2026-12-04, `--list`, chromium + webkit-ipad + webkit-ipad-portrait, ORDO_E2E_WEBKIT=1):
  with ORDO_E2E_NO_PICTURE_ARMS=1 93 and 93 (unchanged); without it 101 and 99 (the 14 PR arms would land in the
  shards). The picture-arms job lists 15 tests (14 + S7d) on the hub without LO; nightly lists 28 + S7d on LO.
- design/23 "CI" updated.

## 6. Open items and findings (for the orchestrator)

Findings (product; each seen in a run quoted above; not fixed here: they are in C1/A/B code):
- F1 (O11, Q142 at 3840): on a 3840 window the slide draw (one turn, Q142's exception measured at 1080) passes
  HEARTBEAT_MISS_MS during the first draws: warm beat gaps 134.3, 176.8, 178.7 ms in 3 of 5 runs of the jump form of
  arm Q, fresh gaps up to 329.7 ms and once a respawn. O11 makes a warm gap of 120 ms with no fault a defect to fix
  before merge; 3840 no-LO arms are blocking (gate tier 6). Asked.
- F2: a GO to the ARMED cue whose picture had been sent armed earlier is judged HUNG 400-450 ms after the GO: the
  picture is reranked live at the GO but no jobstart, jobend, held or gone of it follows (arm Q 3840, 2 of 11; arm K
  with a held delivery). The link's view keeps a picture outstanding that the asset worker no longer works on.
- F3: S7d: a picture that fails AND a fallback draw that fails: the stand-in is HELD at +8 ms, but at +30 ms the link
  cancels the picture and fallback and flips the base path's slide key ('flip other'), which was never drawn; the
  ring records no flip of the cue: the screen stays on the previous slide although a stand-in was ready (Q131 says the
  previous slide stays only until the stand-in or the slide is ready). The asset worker also reports a failed fallback
  draw to nobody (span start and end, no 'done', no 'error': unit case in asset.worker.test.ts). Both hubs, every run.
- F4: pre-flip safety: with the capability off under ORDO_PRERENDER=auto (store open) the Go live lists the picture
  rows and the output's fill downloads every seeded picture file (6 of 6), although it draws on the base path (no
  picture job, arm or give-up; only base flips). Plan 1.7 / guidance 24 want zero picture requests. Mutation m22
  (rows listed with the capability off) is red on the picture-path records (20:23Z: 1/1). Only before the switch
  commit; at the switch the arm moves to ORDO_PRERENDER=off (the arm throws until then, guidance 77).
- F5: arm M: after the render worker is terminated (Supervisor restart, its generation changes) the renderer holds no
  live key on the slide layer for 20 s with a pictured cue live (liveSince, plan 1.2: render restart is one of the
  blocking cases).
- F6 (hook artifacts, recorded): a chaos 'deliver' hold of 400 ms is judged HUNG when a GO reranks the held picture
  live; at 300 ms two of 30 GOs of arm J flipped the picture at +320/+343 ms with NO stand-in at +150; two chaos
  decode delays in a row (300 + 300 ms) hold a live picture 600 ms with no progress and the watchdog judges it HUNG
  (the same would happen behind a real slow non-preemptible decode: a live picture waiting for the picture slot makes
  no progress). J/K use a 150 ms decode delay.
- Arm E prints an ALARM at 1080 on both hubs (per GO, p95 per window); non-blocking by Q105.b, printed for the PR.

Open (plan items of this step not done):
- Ticket 72 1.7 per-slice causal reasoning: the trace has no slice records (a contract change of picture-contract.ts).
- Ticket 73 1c: bitmap counters in the workers and the host readout; `bitmapBalance` has no caller.
- The unattributed-wait bound of arm I against the off arm: the base path traces no job sends (no off waits).
- liveSince e2e (late send, take-over, hub restart with a live cue mid-flight; S7e/S7f): not built. Arm M covers the
  render and asset restarts and a reload (red, F5).
- Q2 of arm Q (a cue edited across a 3840 and a 1920 window on one hub): not built; S7c covers one window.
- Expect lines for the 13 e2e mutations (m11, m14e, m16, m17, m18a-c, m18e, m22-m25) and hubops-record, and for the
  four golden:compositor mutations ab44-ab47 (their command writes no JSON report): their reds are by exit code
  ("unverified"); `pnpm mutate --all --unit` therefore refuses ab44-ab47, and no CI step runs the sweep yet.
- E-arm mutations deterministically red for J, K, L: none found (b1 green); unit-only.
- The 30-run and 15-run gate counts are the gate's (this step ran each arm once per hub).

Asks: F1, F3, F5 need a product decision or fix before the gate (F1: O11 at 3840 against Q142's one-turn draw; F3:
what a GO shows when the fallback draw fails; F5: the live cue after a render restart); F4 whether the output should
skip picture files when the capability is off.

## 7. Checks and pushes

- Pushes: 18:32Z 2ce52ef, 18:40Z 8644016, 19:15Z 2df46f6, 19:43Z 3f3b736, 19:59Z dc3c4e9, 20:19Z 776a41b, then this
  notes' head. Before each: typecheck 0, lint 0 errors, vitest e2e + tools (+ asset.worker.test.ts after the hook) in a
  clean check worktree at the pushed sha (the last: 69 files, 906 tests).
- Whole suite at a0d9bc4 (the head before these notes; lock held, nothing else heavy, 20:29Z-20:38Z): typecheck 0,
  lint 0 errors, `pnpm test` 623 files: 7748 passed, 1 skipped, 1 failed: apps/hub/test/review2.test.ts item 6 "a
  runaway parse fails inside its worker" (26,976 ms against its 20,000 ms wall-clock bound), the pre-existing
  load-sensitive bound JoinFix recorded (code identical to main); alone at taskset 0,1 right after (20:40Z): passed
  in 19,289 ms. Not loosened.

## 8. Continuation 2 (2026-12-04, 20:45Z-)

Same worktree and branch, at origin e24cc2b (nothing unpushed, tree clean). Scratch logs in the scratchpad, ea2/.

### 8.1 Ticket 73 1c: bitmap counters (done)

- apps/output/src/bitmap-count.ts: `installBitmapCounter(globals)` patches `createImageBitmap`,
  `OffscreenCanvas.prototype.transferToImageBitmap` and `ImageBitmap.prototype.close` once (a WeakSet of open counted
  bitmaps); `received`, `transferred`; `noCount` in production. Installed on `globalThis` (the worker's `self`; in the
  asset unit tests `self` is a fake scope while the bare `createImageBitmap` is the global).
- Wiring: render worker installs in a test-mode `init` (first statement), counts asset content received (bitmap and
  over) and the snapshot it transfers to the window; the asset worker installs in a test-mode `init`, counts every
  transfer to the renderer (4 sites) and the window's SVG answer. Readout `{ t: 'bitmapCounts', id }` on
  ToRender/ToAsset, answered on FromRender (`held`: the distinct bitmaps of every layer's live, armed, queued, incoming
  and stand-in stacks, `LayerStack.addBitmaps`, plus offers waiting for the engine) and AssetToMain (`cached`: the
  decoded-image LRU plus the geometry units). host.ts `bitmapCounts()` (2 s timeout each), `__ordo.bitmapCounts`,
  e2e/armhelpers.ts `bitmapCounts(page)`.
- Arms: I (PR, blocking) and N judge `bitmapBalance` at quiescence (polled up to 5 s), layers 1 (RECONSTRUCTION).
- Reds: ea45-ea49 (one per counter rule, bitmap-count.test.ts), ea50 (no count at the deliver post), ea51 (installed
  without test mode; it first STAYED GREEN: the identity case compared with globals the worker's first init had
  already patched; the case now compares with the globals before the import, then red), ea52 (the stack walk misses
  incoming and stand-in), m26 (e2e, the chain proof of guidance 73: the render stacks never close a bitmap):
  21:04Z-21:06Z "arm I: bitmaps render {created 42, received 64, closed 5, transferred 42, held 3} ... FAIL (render:
  59 bitmaps open by the counters, 3 held)" (baseline the same run: balanced).
- Runs (retries 0, ORDO_PRERENDER=on, lock, taskset 0,1): arm I no-LO 21:04Z balanced (render created 38 received 65
  closed 62 transferred 38 held 3; asset 65/65); arm I LO 21:16Z balanced (held 3); arm N no-LO 21:17Z-21:23Z green,
  balanced (render received 643 closed 640 held 3; asset 643 transferred), PSS early/late median 446.0/455.9 MB, max
  465.5 MB in steady state (512 in the warm-up); arm N LO green, balanced (received 642, held 3), 451.5/454.4 MB.

### 8.2 Ticket 72 1.7: the causal check per slice (done)

- Contract: `JobSlice` (FromAsset, packages/renderer picture-contract.ts): one run of a PICTURE job of the queue, after
  `watch`: 'run' (a lanes slice on the worker's thread) or 'decode' (a decode from start to settle: off the thread but
  on the same CPUs, kept as picture work), `from`..`to` on the worker's monotonic clock. Trace kind 'slice' (ONE record
  with the worker's `from`/`to` and `sliceOf`, not the ticket's slicestart/sliceend pair: the link stamps `mono` at
  receipt, so a pair stamped there would carry no run time). TRACE_REQUIRED slice: job, gen, from, to, sliceOf.
  LINK_TRACE_PER_GO 24 -> 28 (slice 4 a GO; arm I measured 22 slices in 15 GOs); 28 x 6.67 x 333 x 2 = 124,320 < 2^17
  (bounds.test.ts went red on the 19th kind first, then green; docs/b1-contracts.md row updated).
- Producer: picture-decode.ts `slice(key, what, ms)` posts for a running, started, unmuted picture entry; asset worker
  lanes `onProgress` calls it. Link: link-core `case 'slice'` -> picture-link `onSlice` (current generation only).
- e2e/causalcheck.ts: `Span.runs` (its slices, or `[[start, end]]` when it traced none), `overlapRuns`; the offender
  rule and the never-started rule use the runs, overlap summed over the picture spans; pictureBlockedMs keeps the
  whole span (a permit is held across yields); a slice with no open span of its key and gen throws.
- Reds: T7, T7b, T7c, T7d, T7e red before the change (5 failed | 23 passed); mutations e8n (offender by whole span),
  e8o (blocked by runs), e8p (slice without a span dropped), e8q (no default run), ea53 (no JobSlice posted), ea54
  (any generation traced), each red; e8 and e8p re-cut on the changed lines (red as before).
- Runs: arm I no-LO 21:34Z with the slices in the trace (22 'slice' records, no throw): 41 waits, max 6.7 ms, 0
  offenders, bitmaps balanced.

### 8.3 Arm Q2 and S7e (new PR arms)

- Arm Q2 (plan arm Q: an edited cue across a 3840 and a 1920 window on one hub): Audience 1 at 1920 and Audience 2 at
  `?res=3840x2160` (two windows of ONE output: the second takes the output over, the first then receives nothing: a
  first form failed "void: the 1920 window did not show the edited slide" with an empty trace after the edit). After
  the edit between two services neither window flips the old picture; both end on the new 1920 picture, nothing of a
  3840 file, colour at 90 % on both. 21:31Z no-LO: every staleness rule passed on both windows (flips after the edit:
  other +22/+8, fallback +1649/+1654, picture +1747/+1735; pixel [210,60,40] both), then FAILED O11 on the 3840 window:
  warm gap 210.3 ms (gen 2), fresh 488.2 ms, generations 0, 1, 2 (two respawns), no fault injected: finding F1 again
  (3840 slide draw), not loosened. The edit is retried while the hub answers 423 (the end of the service applied
  13-14 ms after the event; printed).
- S7e liveSince take-over (plan 1.2): a window opened while a pictured cue is live (cache warm from a window before it
  in the same browser context): no give-up of the cue within 150 ms of its first live send, its first flip within
  183.3 ms of that send, the next GO in bound. 21:23Z no-LO green: sends at +0, give-up 'none' at +151, first flip at
  +68.8 ms ('other': the base path's slide flip, before the picture race); LO 21:25Z green: no give-up, first flip
  +50.9 ms.
- Mutation m19 (plan m19): the first-draw clock gives up at once (due = receipt). Section 8.5.
- e2e/prerender-nightly.test.ts: Q2 and S7e listed as untagged PR arms (red before the arms existed: "arm Q2:: expected
  [] to deeply equal [ false ]").
- Shard counts re-derived 21:5xZ (`--list`, three projects, ORDO_E2E_WEBKIT=1): with ORDO_E2E_NO_PICTURE_ARMS=1 93 and
  93 (unchanged); without it 103 and 102. ci.yml comment updated.

### 8.4 Runner: Expect lines for commands of their own (ticket 75)

- tools/mutate.mjs sets MUTATE_REPORT_FILE for every non-vitest run; a command may write a Playwright-shaped report
  there. golden:compositor writes one (a spec per case, 'the run', 'Canvas 2D draws scene video'). Self-test in
  mutate.runner.test.ts (red first: "expected 'mutation x: baseline skipped ...' to match /every Expect matched/").
- ab44-ab47 still have no Expect lines: their baseline is RED on this machine ("scaled-opaque: ok (webgpu not run ...)
  golden:compositor: 1 failure(s)": the golden never passes without WebGPU), so their earlier "red by exit code" proved
  nothing here. They need a WebGPU-capable runner for `pnpm mutate abNN --learn`.
- LO (21:53Z, arm I and Q2 together): arm I green with slices (41 waits, max 11.2 ms, 0 offenders, bitmaps balanced,
  held 2); Q2: every staleness rule passed on both windows (picture +1863/+1876 ms after the edit, pixel exact), then
  O11 FAILED on the 3840 window: warm 162.4 ms (gen 1), fresh 386.3 ms, one respawn (F1). The 1920 window's warm gap
  was 118.5 ms, 1.5 ms under HEARTBEAT_MISS_MS, with a 3840 window of the same browser drawing beside it.

### 8.5 Expect lines for the e2e mutations (ticket 75 open item)

`pnpm mutate <id> --learn` in this worktree under the heavy lock (baseline on the clean build, mutant build, run,
revert, rebuild), 21:56Z-22:14Z, each red with its Expect lines written: m19 (giveup-clock.test.ts 12/13 failed;
S7e 1/1: "give-ups (ms from the send) [["none",1]]"), m14e (arm I), m11 (stall S2, S3), m16 (P1 error, late,
missing), m17 (arm Q), m18a (S7a), m18b (S7b), m18c (S7c), m18e (S7c), m24 (Q125 jump), m25 (Q125 jump away).
A first sweep (21:54Z) stopped at m19 with "NOT restored ... lock kept": I had committed notes while it ran, so the
tree hash changed under it (code reverted and rebuilt, verified, lock removed by hand); rerun with the tree untouched.
A sweep from a fresh worktree failed its baselines ("Process from config.webServer was not able to start"): a
baseline needs a built dist (recorded for whoever runs the sweep in CI).

- **m23 STAYED GREEN** (22:09Z-22:11Z, baseline and mutant both passed "stand-in: prepared cues never show a stand-in
  ..."): the flip path preferring the slot's stand-in over a held picture no longer reddens the arm at this head
  (C1-int recorded it red at 10:10Z). Not diagnosed here (C1-int's row; the gate's stop rule: a mutation that stays
  green is a STOP). Likely a prepared GO at this head has no stand-in in its slot when it flips (the arm then cannot
  tell); a case where both are present is needed.
- Not learnable here: m22 (baseline red: F4, pre-flip safety), ab44-ab47 (baseline red without WebGPU, 8.4),
  hubops-record (its Run is a compound `sh -c` with a hub rebuild; left as is), Q2's row (Q2 is red at this head on
  O11, F1, so no mutation of it can be verified: when F1 is fixed, add a Run line `-g "arm Q2:"` to m18e).

### 8.6 Findings added

- F7: the 3840 window of arm Q2 fails O11 on both hubs (warm 210.3 / 162.4 ms, respawns), the same 3840 slide draw as
  F1; the 1920 window beside it reached 118.5 ms on the LO hub. F1's ask covers it.
- F8: m23 stays green (8.5).
- Unattributed-wait bound (ticket 72 1.8) against the off arm: structurally not available. The base path
  (?picture=off) must keep the link's message stream equal to base (plan 1.7, C11), so it sends no `watch`, the
  asset worker posts no spans, and the off window traces no waits. The bound would need spans on the base path, i.e.
  a change of the base stream. Asked (non-blocking): keep it printed-only, or trace base-path spans in test mode only.

### 8.7 Open (plan items of this step not done), replacing section 6's list

- S7f liveSince hub restart with a live cue mid-flight (and a late-send case): not built (S7e covers take-over; arm M
  covers render restart and is red on F5; with late rows the cue is already drawn, so the give-up never arms: a
  late-send e2e cannot redden m19).
- Mutation rows not verified: m22 (F4), Q2 (F1), ab44-ab47 (no WebGPU here), m23 green (F8).
- E-arm mutations deterministically red for J, K, L: none (unit-only, as before).
- The 30-run and 15-run gate counts are the gate's.

Checks and pushes of this continuation: 21:16Z 810e9f9, 21:53Z 8af1a7e, then this notes' head; before each,
typecheck 0, lint 0 errors, vitest apps/output + packages/renderer + e2e + tools under the lock (last: 237 files, 2986
tests).

## 9. Continuation 3 (2026-12-04, 22:38Z-)

Same worktree and branch, at origin 2d8ef2d (nothing unpushed, tree clean). Scratch logs in the scratchpad, ea3/.

### 9.1 S7f liveSince across a hub restart (new PR arm; plan 1.2, guidance 24 S7f)

- The case the link can see: across a hub restart the window keeps its picture answer and its live entry, so a cue
  that stays live is not a first send (a re-draw at most). The liveSince case is a GO that lands on the restarted
  hub BEFORE the window is back on it: the window sees the new cue live in the resynced state with no GO event, and
  the link's own GO at its first send anchors the clock. The arm: live on cue 4, `hub.kill()`, 8 s down (the
  window's reconnect backoff, 500 ms doubling to 5 s, is past 2 s), `hub.start()` on the same port and data (this is
  the restart arm, guidance 15 section 8), health `mode` live polled every 50 ms, GO to cue 8 (not armed, so nothing
  of it is held). It requires the trace's 'go' of the cue to have no `schedMs` (a received GO always has one); if
  the window was back first, the attempt is printed and repeated (cues 8, 11, 2), never passed. Asserts as S7e: no
  give-up within PICTURE_FIRST_DRAW_MS of the first live send, the first flip within HOLD_BOUND_MS of it, the next
  GO in bound, O11, dropped 0 (snap).
- Red first: e2e/prerender-nightly.test.ts lists S7f as an untagged PR arm; with the arm reverted, 22:41Z: "Tests 1
  failed | 2 passed" (`expect(tag(a), a).toEqual([false])` for 'S7f').
- Runs (retries 0, ORDO_PRERENDER=on, heavy lock, taskset 0,1): no-LO 22:41Z green, first attempt: "first send
  [fallback 0, picture 0, standin 0]; give-ups [["none",150]]; first flip fallback at +19.8 ms", O11 warm 85.7 /
  fresh 93.5 ms; LO 22:49Z green, first attempt: no give-up, first flip fallback at +40.2 ms, warm 47.8 / fresh
  151.2 ms.
- Mutation m19 gains a Run line for S7f with its Expect line: `pnpm mutate m19 --run` 22:47Z-22:49Z: run 1 unit
  12/13, run 2 S7e 1/1, run 3 S7f 1/1, "every Expect matched" each; S7f's red: "S7f: ... give-ups (ms from the
  send) [["none",7]] ... Error: a give-up of the live cue within 150 ms of its first send (liveSince)".
- The late-send case stays without an e2e: with late rows the cue is drawn on the base path first, so the give-up
  never arms and m19 cannot redden it; it is held by giveup-clock.test.ts and picture-link.test.ts (liveSince rows).

### 9.2 m23 (F8 diagnosed and fixed)

- Why it stayed green: the patch flipped the stand-in and then, in the same `drive`, the held picture. Both flipCue
  messages reach the renderer in one turn; the second supersedes the first before a frame, so the ring never records
  a stand-in flip and the arm cannot see it. "Prefers the stand-in over a held picture" is a flip INSTEAD of the
  picture: the patch now returns after the stand-in flip.
- `pnpm mutate m23 --learn` 22:42Z-22:44Z: baseline green; mutant red: "Error: cue 2 first flip ... Expected value:
  "standin" Received array: ["picture", "fallback"]"; Expect line written (standin-prepared).

### 9.3 Shard counts (ticket 76)

Re-derived 22:51Z (`--list`, three projects, ORDO_E2E_WEBKIT=1, `--grep-invert @nightly`): with
ORDO_E2E_NO_PICTURE_ARMS=1 93 and 93 (unchanged), without it 103 and 103; the picture-arms job lists 20 tests.
ci.yml comments updated (the job's time is not re-timed).

### 9.4 Open (replacing 8.7)

- Mutation rows not verifiable at this head: m22 (baseline red, F4), Q2's row (Q2 red on O11, F1/F7), ab44-ab47
  (no WebGPU here). Each needs the product fix or a WebGPU runner first; none is in this step's code.
- J, K, L: unit-only in the mutation table (guidance 24 G3.B4 allows it); no e2e mutation is red there
  deterministically (b1 green, 4.x).
- The 30-run and 15-run gate counts are the gate's.

Asks: unchanged (F1/F7, F3, F5 before the gate; F4; the unattributed-wait bound, non-blocking).

Checks of this continuation (heavy lock, 22:51Z-23:01Z, at c684d5b + these notes): typecheck 0; biome lint 0 errors
(31 warnings, none new); `pnpm test` 624 files: 7782 passed, 1 skipped, 1 failed: apps/hub/test/review2.test.ts item 6
"a runaway parse fails inside its worker" (20,978 ms against its 20,000 ms bound; the pre-existing load-sensitive
case of section 7, code untouched here); alone at taskset 0,1 right after: passed in 17,123 ms. Not loosened.
