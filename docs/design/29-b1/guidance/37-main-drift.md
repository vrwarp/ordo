# 37 - main drift and the pre-existing flakes

Read at 2026-12-04 00:45Z. Read-only; nothing run (no builds, no e2e). Rates quoted are from the branch notes.

## A. main vs the branch base

- `origin/main` = 4c712d2 (2026-11-28, "ci: move actions to Node 24 majors; publish the shell") = the merge base
  of `claude/gallant-cray-w126y8` (b7c1515, 58 commits ahead). **main has not moved. Nothing landed, no conflicts.**
- The check costs 2 s; repeat it at three points, because a move changes the baselines, not only the merge:
  1. before the flip commit, 2. before the gate starts, 3. right before the PR is opened.
     `git fetch -q origin main && git rev-parse origin/main` must print 4c712d2. If it does not: the main baselines
     (pptx-media x20, chaos (d), bundle figures, "main 14a1c07" golden comparison in notes/A.md) are void for the
     files that moved and must be re-taken on the new main before any head-vs-main statement goes in the PR.
- Files the branch MODIFIES (32; everything else is added), i.e. where a late main commit would conflict. The four
  most likely to be touched by unrelated work: `.github/workflows/ci.yml`, `package.json`, `e2e/ports.ts`,
  `docs/design/23-testing.md`. The four where a conflict is dangerous rather than tedious (resolve by hand, rerun
  their unit files and the mutation patches that target them, since `tools/mutations/*.patch` apply by context):
  `packages/renderer/src/stacks.ts`, `gpu.ts`, `packages/domain/src/goLive.ts`, `apps/output/src/asset.worker.ts`.
  Also `docs/design/29-b1/flip.patch` is a context patch on the default switch: after any rebase run
  `git apply --check` on it before Integrate relies on it.
- notes/A.md compares goldens with "main 14a1c07". That is not 4c712d2. Either it is an older main or a worktree
  commit; the PR must not quote it as "main". Re-state against 4c712d2 or name it as what it is.

## B. The flakes, ranked by what they can hide in B1

Rule used: a red test is fixed or explained by a measured cause; none is skipped, retried to green or loosened.
"Fix" below never lowers a bound.

### 1. chaos-output.spec.ts step (d) (spec line ~474-522; failed 1 of 1 at head in C2, never run on main here) - REAL, B1-relevant, decide BEFORE the flip

- What failed: "the picture was lost during a device-loss rebuild", black frames after the first good frame while
  `gpuLost` went 0 -> 3. This is the assertion doing its job: a black frame reached the screen during a rebuild.
  It is not an acquisition problem (the step exists because SwiftShader loses the device; line 475-477).
- Why it is not yet attributable: C2's note argues "not C2" from `outputResolution` being unchanged at 1280x720,
  but C2 also changed the hold image (`host.ts snapshotSize`: half the output, floor 640x360) and the hold image
  is exactly what covers a rebuild. The run was not repeated and main was not run. One sample, no baseline.
- B1 interaction (three paths, all on this step's route): (a) hold image size/timing (C2); (b) the third loss
  sets `gpuDisabled` (engine.ts:377) and the engine moves to Canvas 2D on a fresh canvas (engine.ts:326-331),
  the moment a 2D first frame with a picture scaled by `Stack.scale` is drawn; (c) `adoptStacks` re-uploads every
  held bitmap after each rebuild, and with pictures on those are 1920x1080 (8.3 MB each = the whole
  UPLOAD_BUDGET_BYTES of one frame, gpu.ts:115), so the rebuilt compositor needs more frames before it can draw
  the live cue than it did with text-only stacks.
- Do, in this order, before the flip commit: `CHAOS_DEBUG=1`, retries 0, x20 on a 4c712d2 worktree and x20 at head
  (pre-flip), same container, same lock, same CPU layout. Record per run: failed or not, the timeline lines of the
  bad samples (hold=, why=, gpuLost=). Then x20 with the flip.
  - main also fails at a similar rate with `hold=false` on the black samples -> pre-existing product defect
    (cover dropped before the rebuilt compositor drew). Fix after B1 in its own PR, listed in the B1 PR body
    with both rates. Do not let it sit in a gate tier at zero tolerance meanwhile: report per-assertion.
  - head worse than main, or bad samples appear only after the 2D switch -> B1 defect, blocks the flip.
  - Scenario to look for in the timeline: `hold=true` and black -> the hold image itself is black/late (C2's
    snapshot path); `hold=false` and black -> uncovered too early (engine `snapNotBefore`/SNAP_SETTLE_MS path,
    engine.ts:392-396).
- Guidance 13 item 9 proposes a 3840 variant of (d); that only makes sense after this baseline exists.

### 2. pptx-media.spec.ts:315 flip skew (4 of the 6 runs that reached it: 179.5, 215.5, 11,034.6, 11,678.2 ms) - two different things; the 11 s one is REAL

- The 11 s pair. Reading of the code (not run): `slideFlipAt` is stamped at engine.ts:518-526 only when the slide
  layer's `flipPending` clears. A flip whose armed stack is not `ready` waits for its upload (stacks.ts:296-304),
  and uploads happen only through `c?.uploadDue` (engine.ts:517), which is skipped while `this.compositor` is null
  (rebuild, engine.ts:383-403: 50 ms then 500 ms per attempt, each followed by a full re-upload). After a device
  loss every armed stack is un-ready again. So a GO that lands inside a rebuild sequence is held on the WebGPU
  window until the rebuild finishes; three losses then a canvas swap is about 10 s. The 2D window flips on time,
  hence an 11 s skew. Both 11 s runs fit this; the two runs that passed L315 then failed L607 with "lost 3 times",
  i.e. the same loss sequence fell after the GO instead of across it.
  This is a hypothesis until one run prints it. Discriminator, cheap, no assertion changed: in the existing
  `console.log` at line 311 add per window `flips[i] - clipStart`, `telemetry.gpuLost`, `telemetry.compositor`
  and the telemetry note. If the late window is always the WebGPU one with gpuLost >= 1 at the GO, it is confirmed.
  The alternative (the window got no rAF until `bringToFront`, line 303) would show the late window being whichever
  was brought to front second, with gpuLost 0.
- Is it a real defect: yes as a product property ("a GO during a device-loss rebuild is late by the rebuild
  time on that output"), no as a regression. On a real GPU a loss is rare, so the venue risk is low but not nil
  (driver reset, sleep/wake). It predates B1.
- Does B1 make it worse: yes, in two ways. (a) The rebuild re-uploads 8.3 MB pictures at one per frame budget, so
  the window is longer. (b) B1 adds a deadline world on top (flipCue, the +150 stand-in, the flip ring): guidance
  13 line 68-76 already shows the ring can record a flip the screen did not show during a rebuild. The reverse case
  is not covered there: a cue held for upload across a rebuild must end in exactly one of "flipped late and counted
  late" or "stand-in shown", never silently pending. Add one unit test in cue-flip.test.ts / stacks.test.ts:
  armed picture, `ready` reset (adopt), GO due, 40 frames with no compositor, then upload -> the late counter rises
  once, the ring holds one flip with its true time, no second flip.
- The 179.5 / 215.5 ms pair: no loss needed. On software WebGPU a flip waits for `uploadDue` under 4 ms / 8 MB per
  frame while the 2D window draws at once; at a few frames per second on 2 shared CPUs that is 100-200 ms. Cause is
  the machine; SKEW_MS is already 100 for software and 17 with ORDO_E2E_REAL_GPU=1 (line 39). Not a product defect.
  B1 does not change this deck's plan (LO hub, guidance 15 item 6) so no change is expected, but n = 6.
- When to fix: the rebuild-lateness is fixed AFTER B1 (own PR: flip-after-rebuild policy for the engine, which is
  digested). B1's duty before merge is the unit test above plus the per-window log line, and the head-vs-main
  table per assertion. Never widen SKEW_MS.

### 3. pptx-media.spec.ts:247 `compositor` toBe 'webgpu', got '2d' (16/20 pinned, 18/20 unpinned, on main) - ENVIRONMENT, but it removes coverage B1 needs

- Cause: with `renderer=webgpu` the fallback-adapter refusal is bypassed (engine.ts:217), so '2d' means either
  `createGpuCompositor` threw (no adapter / requestDevice failed; note "WebGPU unavailable, using Canvas 2D: ...",
  engine.ts:323, retried only after 60 s, far beyond the 15 s poll) or three losses inside the first 15 s
  (`gpuDisabled`, final). notes/A.md saw the same container fail the goldens with "compositor none", which points
  to the first: SwiftShader/Vulkan is not coming up in this container at all on most launches. The numbers are
  almost the same pinned and unpinned (16 vs 18), so it is not CPU starvation and not a timing bound.
- Real defect: not in the product (falling back to 2D is the designed behaviour, design/27 7.2). The test is right
  to fail: it was asked for WebGPU and did not get it.
- Does B1 make it worse: no path found. B1 touches shader text (`bitmapUv`, gpu.ts:153-163) which runs after
  acquisition. But watch one thing: a WGSL error in a new pipeline would surface as `onError`/a rebuild loop and
  also end in '2d'. So at head the L247 failures must be split by the telemetry note, not counted: "no adapter" /
  "requestDevice" = environment; "GPU: ..." or "GPU rebuild failed" = suspect B1.
- The cost to B1: every B1 change in gpu.ts (scale uniform p.z/p.w, clamped sampling, 1920 picture on a wider
  window) has no end-to-end evidence in this container. Unit tests pin the WGSL text only (notes/A.md says so).
  The PR CI goldens job in the pinned container is the only real gate for it. State that in the PR in those words
  and make the goldens job required, not informational, for the flip PR.
- Fix, before B1's gate (small, no loosening): make the failure say why. Replace the bare poll's message with the
  telemetry note (`expect.poll(..., { message: note })` or a preceding log), in pptx-media and in B1's own WebGPU
  arms (guidance 13 item 9 already asks arms to record compositor and gpuLost). Then one investigation, after B1,
  of why SwiftShader WebGPU fails to come up here (one page, `chrome://gpu` dump or `requestAdapter()` result and
  `adapter.info` under CHROMIUM_ARGS); guidance 8 item 13 needs the same answer.

### 4. decor.fuzz.test.ts "never throws ... within 1.5 s" (25 drawn at load 11; passes alone) and its siblings - TEST DESIGN, not B1, fix AFTER (or first, if it reddens the gate)

- Cause: the loop runs "until 700 ms of wall clock" (line 126) and then asserts `drawn > 50` (line 151). Under
  load the count is whatever the scheduler gave. Two defects in the test, both independent of B1: the pass
  depends on load, and the fuzz coverage (how many of the seeded cases run) differs per machine, so a failure
  found on a fast machine cannot be reproduced on a slow one.
- Same family seen in the notes, all in full `vitest run` under nice 19 beside another run: table.fuzz 2246 ms vs
  2000 and textwarp 5.49 ms vs 5 (notes/B.md:64, load 13.7); review2 "item 6 runaway parse" 21 s (notes/D.md:180).
- Does B1 make it worse: only by adding load (about 40 new test files, a browser-bundled worker test, runs
  launched two at a time by the orchestrator). No decor/table/textwarp source is touched by the branch.
- Fix that strengthens, for a follow-up PR: fixed iteration count from the seed (e.g. the count a developer
  machine reaches today, measured once), and the time bound read from process CPU time, which the repo already
  has for exactly this reason (packages/domain/src/timing.test-util.ts:19-24, beside `budgetMs`). Same change for
  table.fuzz and textwarp. Not in the B1 PR (unrelated files, review noise).
- For B1 now: (a) never run two full vitest runs at once and call the result a gate (notes/D.md:174 did; the
  pre-push unit run must be alone under the lock); (b) a red in this family is recorded with load average and the
  alone-rerun result, as notes A/B/D did. That is a diagnosis, not rerun-until-green, only if the rule is written
  down before the gate: "these four named tests, load > N at start, alone-rerun green x3" and nothing else.

## C. Order of work

1. Now, parallel to everything (needs only a 4c712d2 worktree): chaos (d) x20 on main and at pre-flip head with
   CHAOS_DEBUG=1. It is the only flake that can turn out to be a B1 defect, and its baseline does not exist.
2. Before the gate: the two log additions (pptx-media line 311 per-window flip/gpuLost/compositor; L247 note in
   the message), and the cue-held-across-rebuild unit test. All three are additions; none changes a bound.
3. At Integrate: pptx-media x20 at head read per assertion AND per telemetry note; chaos (d) x20 with the flip.
4. In the PR body: main = 4c712d2 confirmed at open time; the four flakes with cause, main rate, head rate, and
   for each "fixed here / follow-up issue #"; the sentence that gpu.ts changes are gated by the CI goldens job only.
5. After B1, separate PRs: GO-during-rebuild lateness (engine), SwiftShader acquisition in the dev container,
   count-based fuzz tests on CPU time.

## D. Not verified

- Nothing was executed; the 11 s explanation and the "SwiftShader does not come up" reading are from code and
  notes. Each has a named one-run discriminator above.
- Open PRs against main were not listed (the API call returned nothing); a queued PR from another branch could
  still land before B1. The three-point fetch check in A covers it.
