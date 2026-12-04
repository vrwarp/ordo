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

## Open items of this step (not done)

- Guidance 52 part 4: the scaled compositor golden cases (scaled-opaque, scaled-fade, scaled-fractional,
  scaled-over-sprite, scaled-hole-over-sprite) are not written: they need the golden page and a browser run, and
  WebGPU is not acquired in this container (Track A notes); the unit pins above cover the arithmetic.
- Guidance 56 C (the shared-canvas one-turn guard) and D (capping named prepare steps): D waits for a labelled
  measurement run (O1: only steps the labels name; `done.longestLabel`, `overCap`, `lateMs` now report them); C not
  built (the 'draw' slice keeps its comment).
- Guidance 54: the browser tests 12-13 (real worker, real PNG at 3840 and 1280); C6's render-side drop of an older generation's content (the render worker has no
  content generation yet; content now carries `gen`).
- Guidance 55 tests 10-12 and the own-canvas pinning test (a stand-in between two fallback slices leaves the
  fallback's frame whole).
- e2e/flipring.ts (E's file) should count a flip with `drawn: false` as not presented (guidance 50); the field is in
  the contract and the fakes now.
