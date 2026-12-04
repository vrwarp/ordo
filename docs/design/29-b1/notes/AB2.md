# AB2 notes: Tracks A and B, second round on the frozen contract (2026-12-04, 03:04Z-)

Worktree /home/user/wt/AB2, branch b1r/AB2 from origin/claude/gallant-cray-w126y8. The worktree held an unexplained
dirty tree at 38ee080 (the Canvas 2D scale of wip-AB2): stashed as `restart-AB2`, read: it is exactly 906cbf7
(absorbed by the Freeze), so nothing of it was re-applied. Tickets 48-57 (guidance), O5 and the owner answers.
Checks run in a second worktree /home/user/wt/AB2-check at the commit to push.

## Track A (commit "B1 AB2 Track A")

What and where (packages/renderer unless said):

- stacks.ts: a per-layer stand-in slot outside the stacks (`standIn`, `standInCue`, `putStandIn`, `dropStandIn`,
  `flipStandIn`, `cancelStandInFlip`, `cancelFlip`). On its frame the slot's content REPLACES the live content (no
  crossfade; a running fade ends first; armed, queue and a pending real flip untouched; the pre-draw upload takes the
  new live copy whole, gpu.ts `drainUploads(false)`). `promoteQueued` became a `move` that empties its source (one
  owner of every bitmap). `drawnPx`, `pictureFits`, `pictureAspectOk`. reset() drops the slot; resetUploads keeps it.
- cue-flip.ts: the O5 slot owner rule in CueFlips (held cue first, else expected; refused/evicted/released), a
  `standIn: true` layer revalidated against the slot for its cue, NO hold for a stand-in layer: the same cue's real
  target keeps its hold and pending flip (parked) and flips over the stand-in later (second flip record of the same
  go); a newer cue's flip of a layer drops an older cue's pending flip there, real or stand-in (an older cue never
  shows after a newer one); a cue's slot is released when its real key presents (so a still-pending stand-in flip
  never shows over it); a double stand-in give-up is flipped once ('ok', no second flip); pictureGone 'refused' and
  'evicted' (one seq with pictureHeld, the loser first; a key that was shown is never gone; bounded per layer);
  the present step runs while a cue is expected (S10, `presents`); ring go/flip with flipSeq, go, worst what and
  drawn; flips stamped monoNow at the frame callback (never before their go), frame gaps from the rAF times.
  Deviation from guidance 48: the owner rule lives in CueFlips (it knows the held cues), not in LayerStack, and the
  stand-in moves into the live stack directly (guidance 48's takeStandIn/'wait' into armed would have needed the
  parking dance of guidance 49 step C; moving into live leaves armed/queue/flip untouched, which IS the parking).
- ring.ts: flipSeq, go (Int32), flags (2-bit WHAT_CODES + drawn bit) written on every record (a reused slot keeps
  nothing). picture-contract.ts: `RingRecord.drawn` (guidance 50: a flip whose frame the engine did not draw),
  `WHAT_CODES`; FLIP_RING_RECORDS stays 65,536, re-derived with 4 records a GO: ceil((30 + 6.67 x 4) x 333 x 2) =
  37,740 (bounds.test.ts, ring.test.ts, docs/b1-contracts.md).
- engine.ts: `framesDrawn` (last statement of drawFrame), `offerStandIn`, `flipStandIn`, `close`; tickLayers holds a
  stand-in flip of a cue while another layer of the same `at` is uploading (one frame).
- compositor.ts / gpu.ts / canvas2d.ts: `drawnPx` for opaqueLive, the WebGPU rect uniform and every Canvas 2D bitmap
  draw (copy draw, coverOf, drawSource); explicit `bilinear` (imageSmoothingEnabled, quality 'low') on every Canvas 2D
  context (canvas2d.scene.test.ts's two call-for-call lists gain the two setters made once at context creation).
- apps/output/src/render.worker.ts: stand-in content to the slot through CueFlips; `offerContent` refuses a B1
  content (one with `what`) that does not fit the frame or is opaque and does not cover it (`pictureFits`,
  pictureGone 'refused'); afterFrame(rAF time, drawn, monoNow).
- Picture version: canvas2d.ts and engine.ts added to NOT_PIXELS (guard (c) green: bake.ts reaches neither), digest
  recorded in the same commit (2b0be2b9...), PRERENDER_VERSION unchanged (route (a) of guidance 51 1d).
- apps/output/src/render-side.contract.test.ts: every render cap true (slot, gone, ring), the cap test flipped from
  `it.fails` to `it`; the engine pool grew to 192 (S8's property makes one side per run).

S5/S9-S12 (guidance 46 open points), pinned consistently with O5: S5 a slot closed by a newer expectFlip is
'released' (no 'superseded'); S9 a flipCue naming the stand-in key WITHOUT `standIn` is 'missing' (D2 strict); S10
counts present-step runs (`CueFlips.presents`), the idle baseline subtracted; S11 a superseding flipCue on the SAME
layer leaves go, go, one flip; cues on disjoint layers both flip (the multi-layer case); S12 the loser's
pictureGone before the newcomer's pictureHeld, one seq.

Tests: cue-flip.test.ts +21 (stamps, ids, undrawn, stand-in parked/supersede/once/mixed/never-over-shown, gone
order/shown/flip-evicted, bounded), ring.test.ts +6, stacks.test.ts +10 (drawnPx, float-edge opaqueLive,
pictureFits, pictureAspectOk, slot move/fade/gated/replace/cancel), canvas2d.sprites +4 (fractional, copy never
short for 8 widths, bilinear, scaled fade), gpu.sprites +1 (whole-pixel rect).

Red first (committed mutations, `pnpm mutate <id> -- <Run line>`, exit 0 = red; 03:18Z):
- ab1 (stall run skips the ids): 3 failed, "expected [ …(3) ] to deeply equal [ …(3) ]" (a reused slot).
- ab2 (flip stamped with the rAF time): "expected [ [ 'go', 105 ], [ 'flip', 100 ] ] to deeply equal [[ 'go', 105
  ], [ 'flip', 106 ] ]". ab3 (drew ignored): "expected [ true ] to deeply equal [ false ]".
- ab4 (stand-in layer takes the hold): "expected 'si:A' to be 'A'". ab5 (older real flip kept under a newer
  stand-in): "expected 'A' to be 'si:N'". ab6 (slot not released at the real present): green at first (prune
  released it); the case "a cue's pending stand-in never shows after its own real key presented" was added, then
  red: "expected 'si:A' to be 'A'". ab7 (O5 off): S5b "expected 'si:G' to be 'si:F'". ab8 (no sweep): S12 "expected
  [ [ 'pictureHeld', 'B' ], …(1) ] to deeply equal [ [ 'pictureHeld', 'B' ], …(2) ]". ab11 (double give-up flips
  twice): "expected [ [ 2, 'standin' ], [ 3, 'standin' ] ] to deeply equal [ [ 2, 'standin' ] ]". ab12 (present step
  only while pending): S10 "expected +0 to be 5". ab14 (D2 off): S8 "expected [ Array(1) ] to deeply equal []".
- ab9 (drawnPx float): 4 failed. ab10 (pictureFits true): "expected true to be false". ab13 (smoothing 'high'):
  "main: expected [ …(2) ] to deeply equal [ …(2) ]". ab15 (rect float): "expected [ +0, +0, 49, 27.5625 ] to deeply
  equal [ +0, +0, 49, 28 ]". ab16 (copy draw 1:1): 3 failed. Regenerated, still red: a4 (7 failed), a17 ("[+0, +0,
  32, 18 ] ... [ +0, +0, 64, 36 ]"), a18 (3 failed), f27, m2b ("expected 'missing' to be 'ok'").
- By temporary edit (not committed): pictureAspectOk `return true` -> "expected true to be false"; `move` keeping
  the source bitmap -> "expected { id: 'si:a', closed: false } to be null".

## Track B (commit "B1 AB2 Track B")

- apps/output/src/picture-decode.ts (PictureQueue), rewritten on the contract: three kinds with their own slots;
  per-kind start rule; a job overtaken between taking its slot and running gives the slot back (`Run.started()`
  returns false; the host runs nothing); same key by kind (waiting replaced, in flight adopted incl. a held one,
  cancelled in flight a new job; a picture only with the same file); `rerank`; the admit window (one one-shot
  timer, held deliveries, cancel closes, rerank to live delivers, capped at ADMIT_WINDOW_MAX_MS 1000 either side);
  generations; beats (cumulative work/liveWork; liveOpen waiting + running + held, a cancelled running one until
  it settles; a queue job's work beats at once, other work at most once per half a beat); timer lateness
  (`takeLateness`); beatMs/sliceMs guards; stand-in kind with 'empty'. Not re-entered (pumping guard, defensive:
  its mutation stayed green because the pump recomputes after every start, so no ab33 patch was kept).
- apps/output/src/picture-decode.test.ts: the real-side adapter now models the worker's thread (draws sliced at
  `sliceMs` and picked per turn: live stand-in, fallback, armed stand-in; decodes off the thread, their start waiting
  for a free thread; messages read at once as the contract models them). All 36 asset contract cases pass with every
  cap true (cap test flipped to `it`); +12 own cases.
- apps/output/src/picture-head.ts (new): PNG IHDR / WebP VP8, VP8L, VP8X heads, `refusePicture` (size 0 or over 32
  MiB, not a PNG/WebP, animated, no size, above 1920x1080).
- apps/output/src/asset.worker.ts: decodePicture (header checked before the decode, plus `pictureAspectOk`: refused
  undecoded with outcome 'refused'; hub read aborted by `lanes.onCancel` or after PICTURE_READ_TIMEOUT_MS 2000;
  decoded at most at the window size with createImageBitmap resize; a read settle is a work event), deliver with
  scale/opaque/what/job/gen, the stand-in job (own chain `standin N`, live at RANK.props, gated on fonts, drawn by
  `standInSlide` on its OWN canvas in one slice 'standin', 'empty' sends nothing), the fallback lane honouring
  `started()`, onProgress naming its job, slice labels at the call sites, `done` gains longestLabel, overCap,
  lateMs. pictures.ts and prepare/frame.ts (digested by the picture version) are NOT edited: the picture prepare
  slices are labelled 'prepare' through the job host.
- lanes.ts: `slice(fn, label)`, JobTiming `longestLabel`/`overCap` (over SLICE_CAP_MS, imported from
  picture-contract.ts), `onProgress(kind, ms, {key, label, rank})`, `LaneJob.onCancel`.
- packages/domain/src/size.ts: `standInSlide` (text, tables and page colour; no picture, video, WordArt bend, 3-D
  look or background picture; `empty` when no visible text).
- Contract: `StandInReport.outcome` gains 'empty' (Q131 a, O5; guidance 55 2.1); FromAsset `done` gains
  longestLabel/overCap/lateMs (optional, diagnostics). C1's picture-link.ts reads stand-in reports without switching
  on the outcome (checked at d7b9bda), so 'empty' needs no link change: no slot pictureHeld follows it.

Red first (committed, 03:42Z-03:46Z, exit 0 = red unless said): ab20 rerank no-op "expected [ 'busy', 'old',
'promo' ] to deeply equal [ 'busy', 'promo', 'old' ]"; ab21 no adopt "expected [ [ 'K', 2 ], [ 'K', 3 ] ] to deeply
equal [ [ 'K', 3 ] ]"; ab22 no window 6 failed; ab23 no delivery hold "expected [ { t: 'picture', … } ] to deeply
equal []"; ab24 liveWork for all "expected [ [ 'work', 1, 1, +0 ] ] to deeply equal [ [ 'work', 1, +0, +0 ] ]";
ab25 timer beat as live progress "expected Set{ '1/1', '2/1', … } to deeply equal Set{ '0/1' }"; ab26 lateness never
noted "expected +0 to be 180"; ab27 beatMs unguarded "Error: a timer period of NaN"; ab28 older gen kept; ab29 no
re-pick at the turn "Property failed after 1 tests"; ab30 no kind order "expected [ 'P', 'si:F' ] to deeply equal ['si:F', 'P' ]"; ab31 unlimited other-work beats; ab32 liveOpen without cancelled running "expected +0 to be 1"; ab34
stand-in in the fallback slot (Q1) "expected 9 to be less than 5"; ab35 empty stand-in sent; ab36 no header check
"expected [ [ 'notpic', 'error' ], … ] to deeply equal [ [ 'notpic', 'refused' ], … ]"; ab37 no abort "expected ['hang1.png' ] to deeply equal [ 'hang1.png', 'hang2.png' ]"; ab42 no read timeout (the read-timeout case, added
after the Track B commit) "expected [] to have a length of 1 but got +0"; ab38 no resize; ab39 no onCancel "expected [ 'run' ]
to deeply equal [ 'queued', 'run' ]"; ab40 last label; ab41 no trim "expected false to be true". Regenerated for the
new queue and red: b1 (7 failed), b2 ("expected 20 to be greater than or equal to 40"), b3 ("expected { created: 1,
closed: +0 } …"), b5, b6 ("expected 10 to be greater than or equal to 80"). tools/mutate.test.ts: 128 passed.

## Runs

- Track A at 23c34d7 (AB2-check, 03:29Z-03:38Z, taskset 2,3 nice, NOT under the heavy lock: the vitest run includes
  the browser tests; every later full run took the lock): typecheck exit 0, biome 0 errors / 31 warnings, renderer +
  output + tools + e2e unit: 222 files, 2492 passed, 15 skipped.
- Track A rebased at 44c2d1e (heavy lock): typecheck 0, biome 31 warnings, 224 files, 2538 passed, 15 skipped. The
  push then lost a race (two C1 commits); rebased again with Track B.
- Track A + B at 8da9e5d (on c6a50c0, heavy lock, 03:48Z-04:00Z): typecheck exit 0; biome 0 errors, 32 warnings (one
  unused import, removed in 8fdd43c); renderer + output + domain + tools + e2e unit: 273 files, 3085 passed, 0 skipped
  (every contract cap built on both real sides).
- Pushed head 124968f (heavy lock, 04:00Z-04:03Z; the delta from 8da9e5d is apps/output and docs only): typecheck
  exit 0; biome 0 errors, 31 warnings (main's count); output + tools unit: 81 files, 1011 passed. Pushed 04:03Z.

- Whole unit suite at 8e3e816 (`pnpm test`, heavy lock, taskset 2,3 nice, 04:04Z-04:23Z, 1133 s): 611 files, 7375
  passed, 1 skipped (the pre-existing pptx-scene skip), exit 0.
- Later commit 19bbb66: a picture's fallback content carries `what: 'fallback'`, its job and gen (so pictureHeld and
  the flip ring say 'fallback'); main's slide content unchanged. Red: ab43 "expected { t: 'content', … } to match
  object { what: 'fallback', job: 9, gen: 3 }". Checked before its push (0c92f4f, heavy lock, 05:11Z-05:18Z):
  typecheck exit 0, biome 31 warnings, output + tools unit 81 files, 1014 passed; pushed as 6f489c6.
- Whole unit suite at 6f489c6 (heavy lock, 05:18Z-05:40Z, 1321 s): 611 files, 7377 passed, 1 skipped, 1 failed:
  apps/hub/test/review2.test.ts "item 6: a runaway parse" ("expected 24844 to be less than 20000", a wall-time
  bound under the 2-CPU nice load; the known timing-flaky case of recovered-knowledge item 8, untouched here). The
  file alone at 05:40Z (heavy lock): 15 passed.

## Continuation 2 (2026-12-04, 05:42Z-)

Worktree /home/user/wt/AB2 at 712476b (clean, nothing unpushed). The open items of the first round, in order:

- Guidance 52 part 4, the scaled compositor golden cases (commit "scaled compositor golden cases"):
  packages/renderer/golden/compositor-page.ts gains `scaledSrc` (an EDGE band 16 drawn px wide at the right and
  bottom edges), five cases (scaled-opaque, scaled-fade, scaled-fractional at 4/3, scaled-over-sprite,
  scaled-hole-over-sprite with a probe inside the hole) and the reference's scaled sample (`placed` with a scale:
  drawnPx rect, the shader's texel-centre clamp; scale 1 keeps the integer path byte for byte). The scaled cases
  also compare Canvas 2D with the reference (`c2dRef`). compositor-run.ts gains `--case <part>`.
  This container's WebGPU (SwiftShader, Chromium 158) is acquired but draws black and then loses its device; the
  full golden fails here on main too (checked at 4c712d2: "uploads did not settle" after the first case, and
  "Failed to import texture from video" in the scene cases). The page now checks that WebGPU draws (a
  background-only frame against Canvas 2D) and otherwise runs only the Canvas 2D half of the `c2dRef` cases (part
  4.9); the run still FAILS (one failure for the missing WebGPU half; it never passes without WebGPU). A failed run
  whose cases all passed counted 0 failures before only when it had results; that is now 1 (no loosening: a run
  without WebGPU had no results before and failed, it still fails).
  Run (05:49Z, heavy lock): "WebGPU unavailable: WebGPU acquired but its frame differs from Canvas 2D on 100.0% of
  the background"; scaled-opaque, scaled-fade, scaled-fractional, scaled-over-sprite: "ok (webgpu not run; 2d vs
  ref 0.000% (max 1))"; scaled-hole-over-sprite "(max 2)"; exit 1. The WebGPU half of these cases is unrun here.
  Red (committed mutations; the exit code is 1 either way without WebGPU, so the case lines are the evidence):
  ab44 (2D copy draw unscaled) "scaled-opaque: MISMATCH (webgpu not run; 2d vs ref 84.221% (max 244))" and the
  three edge probes "got 0,0,0 want 200,40,120"; ab45 (coverOf unscaled) "scaled-over-sprite: MISMATCH (... 12.297%
  (max 103))" (scaled-fade stays green: its 'from' covers the frame); ab46 (drawSource unscaled) "scaled-over-sprite:
  MISMATCH (... 35.201% (max 107))"; ab47 (a scaled picture always opaque) "scaled-hole-over-sprite: MISMATCH (...
  16.042% (max 255))", "the hole shows the band under it (canvas 2d): got 0,0,0 want 255,255,255".
- e2e/flipring.ts (guidance 50): `classifyLost` takes only drawn flip records as a cue's flip; undrawn ones are
  counted (`undrawn`, printed in the summary line) and `assertAllDrawn(c, arm)` fails them (for every arm but the
  device-loss chaos arm; the arms call it, E's files). Red ab48: "expected [ [ 'ok', 1040 ], [ 'ok', 2030 ] ] to
  deeply equal [ [ 'ok', 1100 ], …(1) ]".
- Guidance 56 C, the shared canvas's one-turn guard (apps/output/src/asset.worker.ts): the slide draw's slice is the
  canvas's draw turn (`inDrawTurn`); `measuring()` outside a turn, or a turn that ends with a picture left on the
  canvas, is counted as `done.canvasOutsideTurn` (cumulative, absent while 0; diagnostics, expected never; counted,
  not thrown: the asset worker has no test-mode flag and the picture may still be whole). messages.ts gains the
  optional field. Every caller of the shared canvas is inside the draw slice (grep: measure() at the scene, slide,
  lower third and props draw closures only). Test: a slide, a scene and a lower third side by side, and every job of
  asset.worker.test.ts before them, carry no `canvasOutsideTurn`. Red: ab51 (turn not opened) and ab52 (a taken
  picture leaves the canvas marked) "expected { t: 'done', layer: 1, …(18) } to not have property
  "canvasOutsideTurn"".
- Guidance 55 tests 10-12 and the own-canvas pin: a live stand-in is drawn while the layer's live draw waits on its
  photo's decode (ab49, chain `layer N`: "expected [] to deeply equal [ [ 'si:fb10', 'delivered' ] ]"); a stand-in
  drawn while the fallback is part-way leaves the fallback's picture whole, its text ops equal to the same slide
  drawn alone (ab50, the stand-in on surface()/take(): "to not have property "canvasOutsideTurn""); an edit replaces
  a held (admit-window) stand-in: one content, of the edited text (ab53, no same-key replacement:
  "expected [ …(2) ] to have a length of 1 but got 2"). Test 11 (fonts) in headless Chromium, the font file's hub read held by the
  test's route: a stand-in sent after the fonts waits for them, one sent before a held load does not (ab57, no gate:
  "expected [ 'si:a:delivered' ] to deeply equal []"); run 06:59Z: 1 passed.
- Guidance 54 C6, the render-side drop: the render side learns the generation from the content (generations only
  grow): `CueFlips.offer` closes content whose `gen` is older than one already seen, before the stack or the
  stand-in slot, and reports nothing (the link drops that generation's reports anyway); main's content (no gen) is
  unchanged; render.worker.ts passes `gen`. cue-flip.ts is not digested (prerender-version.test.ts green). Red ab54:
  "expected [ 'N', 'si:O' ] to deeply equal [ 'O', 'si:O' ]". (An old asset port is closed on `ports`, so this is the
  second line of defence.)
- Guidance 54 tests 12-13 in headless Chromium (asset.lanes.browser.test.ts, a fresh asset worker per window, an
  opaque RGB 1920x1080 PNG built in the page, in OPFS): at 3840 the content is 1920x1080, scale 2, opaque, 'picture';
  at 1280 it is 1280x720, opaque, and its corners, quadrant centres and the split show the source's quadrants
  (resized, never cropped); a 4000x3000 PNG is reported 'refused' ("larger than 1920x1080") with no decodeStartAt
  and nothing sent. Run 06:57Z: 1 passed. Red: ab55 (height resized from the width) "expected { t: 'picture', … }
  to match object { outcome: 'delivered' }" (the queue refuses the wrong size); ab56 (no header check) "to not have
  property "decodeStartAt"".

Runs of this continuation (heavy lock, taskset 2,3 nice): before the 05:57Z push (e900606): typecheck 0, biome 31
warnings, renderer unit 131 files 1521 passed, e2e flipring + tools/mutate 192 passed. Before the 06:56Z push
(83b3880; a rebase brought C1 commits to apps/output and tools): typecheck 0, biome 31 warnings, renderer + output +
tools + flipring 216 files 2610 passed, then output + tools 84 files 1069 passed after the second rebase.

## Continuation 3 (2026-12-04, 07:30Z-)

Worktree /home/user/wt/AB2 at bcda93c (clean, nothing unpushed). Open item: guidance 56 D, a labelled measurement
run, then capping only what it names (O1).

The run: Phase 0's measure.spec.ts (tools/b1-phase0: LibreOffice hub, `ORDO_PRERENDER=on`, one output at
`?res=1920x1080&renderer=2d&test=1`, a synthetic deck of 30 slides of 9 noise photos and a title, 40 paced jumps, 25
paced Next, 4 x 40 rapid GOs), the whole Playwright process on `taskset -c 0,1`, not niced, under the heavy lock, in a
scratch worktree /home/user/wt/AB2-meas with tools/b1-phase0/instrument-b1.patch applied (the link logs every
link<->asset message in its telemetry; Phase 0's patch no longer applies at B1). `node tools/b1-phase0/labels.mjs
run-N.json` prints the asset `done`'s longest slice by label, the jobs over the 50 ms cap, the beat timer's lateness
(`lateMs`) and the sync draw by phase. Pictures on (the hub's switch on), none made (no bake ran): every cue is drawn
by the fallback, the stand-in path is open; no stand-in or picture job ran in this deck.

- A measurement artefact first (runs 30-36, discarded): the first patch also logged the B1 asset beats and spans
  (about 7,000 records a run), and the spec polls the telemetry, log included, every 500 ms. Per-thread CPU on CPUs
  0-1 (a /proc sampler): the output's renderer main thread 29.5 s against 10.9 s on main, the test runner 44.7 s
  against 13.9 s; the draw slices had tails of 200-480 ms. Without beats and spans in the log (the committed patch)
  the CPU is main's (renderer main 11.5 s, runner 17.0 s) and the tails are gone. For whoever prints numbers from
  e2e arms (guidance 56 test 11): do not poll a growing log.
- Main today in the same container, the same spec (Phase 0's worktree /home/user/wt/phase0-meas, its build, runs 40
  and 41, 3 MP photos, 08:18Z-08:24Z): 271 jobs, longest slice p50 20.2, p95 33.8, p99 49.8, max 75.4 ms; the sync
  draw by phase p95 25.6-53.4 ms, max 75 ms.
- B1 at 4dd5359's code plus the patch, 2^21 px bands (runs 37 and 38, 3 MP, 08:43Z-08:51Z; run 39, 12 MP):
  - 3 MP: 'draw' was a job's longest slice in 89 and 90 jobs: p95 39.8 / 52.8, max 80.7 / 77 ms, 3 and 5 jobs with
    a slice over the cap; 'picture-first' (the first band of a picture prepare: canvas, mipmaps, a full-frame 1080
    target whole) in 44 and 50 jobs: p95 59.2 / 35.6, max 62.5 / 41.9 ms, 3 and 0 jobs over the cap. Beat timer
    lateness per done p50 31, p95 70 / 68.5, max 102 / 157.3 ms.
  - 12 MP: 'draw' max 71.1 ms (3 jobs over), 'picture-first' max 31.6 ms; lateness max 63.5 ms.
  - Nothing else was ever a job's longest slice (frame-split, prepare, replan, probe, standin, picture-band).
- D, the named prepare step: 'picture-first'. At 2^21 px a step a full 1080 target was ONE band. The same runs with
  2^19 px a step (runs 50 and 51, 09:03Z-09:10Z): a picture slice was the longest of only 1 and 2 jobs, max 18.7 /
  24.7 ms, none over the cap; 'draw' max 63.9 / 101.6 ms (2 and 8 jobs over); lateness max 98.9 / 126.2 ms.
  Commit "B1 slice cap: a picture is prepared in bands of 2^19 px": PREPARE_STEP_PIXELS 2^19 (a full 1080 target 4
  bands, 4K 16), a turned (masked, `rotation`) target keeps 2^21 (TURNED_STEP_PIXELS): bands are the one pass byte
  for byte except at a turned picture's own edge, so no picture's pixels move, baked ones included (the bake uses
  the output's decoder and these bands). The digest is recorded at the same version. asset.lanes.browser.test.ts
  at 09:12Z: "4K cover: 16 steps, 0 px differ; sub-pixel contain: 4 steps, 0; ellipse mask, mirrored: 10 steps, 0;
  star mask, mirrored, cropped: 9 steps, 0; turned star mask: 11 steps, 1 px differ (premultiplied up to 1)" (that
  test bands at an explicit 2^19); picture-effects.browser.test.ts green. The two band-mechanics tests of
  picture.test.ts pass their 2^21 step explicitly (same assertions); the default is pinned by a new test.
  Red first: "expected { steps: 1, fills: 1, px: 2073600 } to deeply equal { steps: 4, fills: 4, px: 2073600 }"
  (the new picture.steps.test.ts case on the code before).
- Labels: the picture prepare slices of pictures.ts were unlabelled (the longest slice of 37 of 129 jobs in the first
  run); they are now 'picture-prepare' (a decoder without bands), 'picture-first', 'picture-band'; digest recorded at
  the same version (same calls in the same order). Red first: "expected [ undefined, undefined, …(4) ] to deeply
  equal [ 'picture-first', …(5) ]".
- Not capped, by O1: the slide draw ('draw', one turn on the shared canvas: measure, raster, take and deliver). It
  is over 50 ms in 2-8 of about 140 jobs a run at 1080 on 2 CPUs (max 71-102 ms), as on main (max 75 ms). Splitting
  it needs guidance 56 E (a canvas per chain: a software backing per layer, 8 MB at 1080 and 33 MB at 4K) and the
  memory budget of guidance 12/31 first: asked, not done.
- The beat timer's lateness (the thread's longest stretch without a yield) reached 157 ms with no slice over 102 ms:
  unsliced work (message handling, structured clone, decode handovers) also holds the thread. Printed only, never a
  kill (guidance 56 B); O4's SILENT (no beat for 120 ms) is judged on beats, which a progress beat at a slice end
  also sends, so this is not a measured SILENT gap; the gate should print the longest gap between beats as seen by
  the link (C1/E).

Runs of this continuation (heavy lock): before the 09:04Z push (4dd5359, the labels and the tools): typecheck exit
0, biome 31 warnings, output + renderer + tools unit 215 files, 2599 passed. Before the push of the band cap and
these notes (42a41e2 plus this text, 09:12Z-09:35Z): typecheck exit 0, biome 31 warnings, the whole unit suite
(`pnpm test`) 614 files, 7444 passed, 1 skipped (the pre-existing pptx-scene skip), exit 0.

## Open items of this step (not done)

- Guidance 52 part 4, the WebGPU half of the scaled golden cases: not run here (this container's WebGPU draws black
  and loses its device, on main too); the Canvas 2D half against the reference is green. Needs a machine with a
  working WebGPU (the gate's environment).
- Guidance 56 E (splitting the slide draw on a canvas per chain): not done, asked (the measured draw is over 50 ms
  in its tails as on main; E needs a memory budget decision).
- Note for the orchestrator (not a plan item): a stand-in sent again for a key whose draw is already in flight is
  ADOPTED by the queue (contract: same key in flight is adopted), so an edit arriving in that window keeps the
  older text until the next send. Waiting stand-ins are replaced (tested).
