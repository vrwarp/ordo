# Guidance 30: banded picture draws (the post-B1 plan Q118 deferred)

Read-only advisor note. Read: notes/phase0.md, notes/B.md, guidance 2, 5, 18, recovered-knowledge 200-213,
asset.worker.ts, lanes.ts, decode.ts, gpu.ts, canvas2d.ts on the branch (b7c1515). Nothing was run. Where I
state browser behaviour (how Chromium decodes and uploads) it is from knowledge, not measured here; each such
claim has a measurement step in section 6.

## 0. Verdict first

1. **"Banded picture draw" as Q118 worded it (4 strips of a draw with a yield) has almost nothing left to band
   in the rebuilt code.** Round 8's failure was "112 ms behind a 178 ms picture draw slice" in the lost code. In
   the rebuild a B1 picture is never drawn on the asset thread: asset.worker.ts:231-280 reads the file, calls
   `createImageBitmap(blob)` (asynchronous, off the thread) and hands the bitmap to the render worker. The
   synchronous cost on the asset thread per picture is a few ms. So the old 178 ms slice should not exist any
   more, IF B's path is what C1 wires. Confirm that with the trace before planning anything (section 6 step 1).
2. **The render worker's upload is already banded on WebGPU** (gpu.ts:106-116, 1153-1250: 8 MiB strips, 4 ms a
   frame, `UP_DUE` for a late flip). A 1920x1080 picture is 8,294,400 bytes: one strip. No work needed there.
3. **What remains non-preemptible after B1** is, in order of expected size on 2 CPUs:
   a. the fallback / slide draw slice on the asset thread ("measured, drawn, taken and sent in one turn",
   asset.worker.ts:1344-1354; Phase 0: p95 28-36 ms, max 169.5 ms) and the warm prepare slice (max 143.4 ms);
   b. the picture decode pool of ONE (asset.worker.ts:194) holding an R2 decode that cannot be cancelled: a
   live R0 picture waits for it to settle. This is exactly the Q118 form ("a picture job was running during
   the wait") and it is the most likely source of arm I's residue in the rebuild;
   c. the decode itself taking a CPU from the link/render/hub on a 2-CPU box (not a queue wait, a scheduling one);
   d. Canvas 2D compositor: a scaled `drawImage` of the picture every frame at 3840 (canvas2d.ts:154, 297).
   This is a per-frame cost, not a GO wait; banding does not help it (guidance 2 section 5 covers it).
4. So the plan should be renamed **"no GO waits behind picture work"** with three small parts (section 3), and
   the literal strip work (section 4) kept as an option only if the measurements ask for it.

## 1. Where the long calls are (numbers from phase0.md, 2 CPUs, LO hub)

| #   | call                                                                                              | thread         | measured                                                                          | can it be cut?                                       |
| --- | ------------------------------------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 1   | slide draw slice: draw + `transferToImageBitmap` + deliver (asset.worker.ts:1347)                 | asset          | p95 28-36 ms, p99 52 / 115 ms, max 98.6 (12 MP) / 169.5 ms (3 MP, rapid Next 150) | yes: Q128 (a), B1                                    |
| 2   | warm prepare slice (pictures.ts `prepareSteps`, decode.ts `preparePicture`, effects.ts:629 steps) | asset          | max 143.4 ms                                                                      | yes: already in bands; one step is not. Q128 (a), B1 |
| 3   | `createImageBitmap(blob)` of a source photo (general pool, 2)                                     | browser thread | 9 photos 1041-1124 ms (12 MP), 640-1273 ms (3 MP)                                 | no (JPEG: scaled decode exists, decode.ts:16-33)     |
| 4   | `createImageBitmap(blob)` of a 1920 picture (picture pool, 1)                                     | browser thread | NOT measured (phase0 "What stays open")                                           | not by crop; see section 4                           |
| 5   | bitmap handover asset -> render (transfer)                                                        | both           | not measured, expected < 1 ms                                                     | no need                                              |
| 6   | texture upload, WebGPU                                                                            | render         | about 2 ms a strip (gpu.ts:111), budget 4 ms                                      | already banded                                       |
| 7   | first `drawImage` of a new bitmap, Canvas 2D                                                      | render         | not measured; at scale 2 a 33 MB scaled blit per frame                            | no (per-frame); guidance 2                           |
| 8   | stand-in: text raster + 8 MB `transferToImageBitmap` per arm                                      | asset          | not measured                                                                      | part of row 1's cap                                  |

Rows 1, 2 and 8 are what a GO's fallback or stand-in queues behind on the asset thread. Row 4 is what a GO's
picture queues behind in the pool. Rows 6-7 are what the flip waits for on the render thread.

## 2. What B1 already does under Q128 (a), and what it leaves

- Q128 (a) caps "slide draw and picture prepare slices at 50 ms". That IS banding of rows 1, 2 and 8: the
  asset-thread half of the deferred plan. Guidance 5 section 3 already asked for one sentence saying so; use
  this one: "Q128 covers every synchronous slice on the asset thread; Q118's deferral covers only (i) the
  decode pool wait and (ii) any single call that cannot be cut under 50 ms."
- The effect on a GO: the longest wait for a turn on the asset thread drops from max 170 ms to about 50 ms plus
  one task hop. HEARTBEAT_MISS_MS 120 >= 2 x 50 + 40 only holds if no single call exceeds 50 ms (guidance 7).
- What Q128 does NOT give: lanes.ts grants "the most urgent waiting slice" only when the running one ends
  (lanes.ts:22-27, 439). 50 ms is still three frames. The 183.3 ms hold bound has room for it; arm I's causal
  rule (a wait of more than ONE frame with a picture job running) does not. A 50 ms cap alone therefore turns
  round 8's 112-156 ms waits into 20-50 ms waits that still trip the rule. Expect the rate of Q118-form
  failures to fall less than the magnitudes do. Do not promise "arm I green" from Q128.
- The caps are only real if the slice is cut where the time is. Row 1 is one closure that draws the whole
  slide; a 12 MP `drawImage` or a text raster inside it cannot be split by a yield. The honest B1 form of the
  cap on row 1 is: (a) the pictures are prepared to device size beforehand so the draw copies 1:1 (already the
  design, asset.worker.ts:360-363), (b) `deliver` and the coverage probe run in their own slices (the probe
  already does, 1426), (c) the draw of a slide with N objects is cut BETWEEN objects into an own canvas per
  job (guidance 2 section 3 item 1: the shared `canvas`/`fresh` at 1150 is corrupted by a props job between
  slices otherwise). Part (c) is the real "banded draw", and it is a B1 item by Q128, not a later one. If AB2
  does not do (c), say so in the PR: "the cap holds for prepare; the slide draw is one slice, max N ms".

## 3. The post-B1 plan, ranked (each is independent; do them in this order)

### P1. Live decode never waits for a later cue's decode (about 60 lines + tests, S)

- Scenario: R2 picture of the next cue starts decoding (pool 1); 10 ms later an unannounced GO to another
  pictured cue; its R0 picture waits the rest of the R2 decode (row 4, guessed 20-80 ms on 2 CPUs), and the
  causal check sees a picture job running during a live wait -> Q118 form.
- Fix: in lanes.ts pools, a job of rank live may take one permit ABOVE the pool's count when every permit is
  held by non-live jobs ("live overcommit 1"), picture pool only. Two decodes then share 2 CPUs for the rest of
  the R2 decode; the live one no longer queues. The R2 result is kept (it is the armed cue's picture) or
  closed if cancelled, as today (B b3).
- The causal check must then judge a live SEND wait, not "an R2 span overlaps": after P1 an overlap without a
  queue wait is legal. e2e/causalcheck.ts already keys on the wait of the live send; add the pool wait of the
  live picture as its own printed figure (`livePictureQueuedMs`), blocking at > one frame.
- Tests: lanes.test.ts "live picture starts while an armed picture decode holds the pool's only permit"
  (order of `started`), "a second live picture does not overcommit twice", "general pool never overcommits".
  Mutation b7: overcommit removed -> first case red. Mutation b8: overcommit for every rank -> third red.
- Alternative that needs no code: C1's admission rule (guidance 18 (e)) already keeps R2 from STARTING near a
  known GO. It cannot help an unannounced GO; P1 can. They compose.

### P2. Slice preemption budget below one frame for work that is not live (M: 150-250 lines + tests)

- Scenario: warm job for cue n+1 is in a 45 ms prepare band (legal under Q128); GO; the live fallback's first
  slice waits 45 ms = 2.7 frames -> causal rule fails if a picture span is open, or arm H sees a late plain GO.
- Fix: two caps, not one. `SLICE_CAP_MS = 50` stays the watchdog's contract (Q128). Add
  `BULK_SLICE_TARGET_MS = 12` (engineering choice, under one 60 Hz frame) for ranks armed/bulk: band heights in
  `prepareSteps` / effects.ts steps and the between-object cut of a warm draw are sized from the measured
  ms-per-megapixel of the previous band (the same self-timing gpu.ts `dueRows` uses, gpu.ts:1200-1215), so a
  slow machine gets thinner bands. Live work keeps large bands (it is the thing being waited for).
- Needs the per-job canvas from section 2 (c); with it, a warm draw can be abandoned between objects when a
  live job arrives (units.ts already has `Hurried`, 128) instead of finished.
- Tests: lanes unit with a ManualClock: "a live slice granted within BULK_SLICE_TARGET_MS + one hop of
  arriving while a bulk job has work left" over a synthetic step list; browser test
  (asset.lanes.browser.test.ts) at taskset 0,1 printing the longest bulk slice, asserting <= 25 ms p99 and
  <= 50 ms max. Mutation: band sizing fixed at the whole picture -> red. Mutation: Hurried check removed
  between objects -> "warm draw finishes after the live arrival" red.

### P3. Render side: nothing to band; two guards (S, 40 lines)

- WebGPU: add a unit case in gpu tests that a 1920x1080 SRC_BITMAP picture at a 3840 output is uploaded at its
  own size in ONE budgeted strip and flips on that frame (pins row 6; guards a future change to upload at
  frame size, which would be four strips = three frames late).
- Do not hand a next-cue picture to the render worker while a GO is unpresented (guidance 18 line 62; C1/A
  hold). Then an armed upload can never sit in the frame a live flip needs. That is B1 scope already.
- Canvas 2D: no upload exists; the cost is row 7 per frame. Out of this plan.

### P4 (only if section 6 says row 4 is long). Strips of the DECODE (L: hub + link + asset + render, 600-900 lines)

- `createImageBitmap(blob, sx, sy, sw, sh)` does NOT band a decode: the browser decodes the whole file and
  crops (PNG and WebP have no region decode; a PNG must inflate every earlier row). Four cropped calls cost
  about four whole decodes. `ImageDecoder` gives no partial rows for PNG/WebP either. Do not build on crop.
- The only real banded decode is at the source: the hub writes each 1920 picture as K files (K = 4, 1920x270)
  under one row (raster-recipe v2: new recipe hash, rasterStore layout, goLive `files` x4, OPFS x4, the
  link's "key held" = all K held), the asset worker decodes strip by strip with a rank check between, and the
  render worker takes K bitmaps as one stack (SRC_BITMAP with parts; gpu.ts already has `stripPart`/`stripRow`
  per stack index, 399-404, built for exactly a multi-part stack). Canvas 2D draws K images.
- Cost: recipe and golden churn, four times the files, PNG compresses worse in strips (no shared filter rows:
  small), edge seams if anything is ever resampled per strip (scale 2 on Canvas 2D: draw strips with
  `imageSmoothingEnabled` and a 1 px overlap, or compose once into a scratch).
- Gain: the longest uncancellable decode drops to a quarter. P1 gets nearly all of that for 5 % of the cost.
  Recommend NOT doing P4 unless the 1920 decode measures above about 60 ms p95 on 2 CPUs AND P1's two
  concurrent decodes are seen to starve the link.

## 4. Interaction with Q128 (a), precisely

- Beats: thinner bulk bands mean more `onProgress('slice')` calls; `pictures.progress()` already rate-limits
  to half a beat (B.md section 2), so no trace or ring growth (guidance 5 line 65 concern stays closed). Keep
  slice ends OUT of the link trace; spans only at job start/end.
- Watchdog: P1 adds a second concurrent decode; "decode settle" progress events get rarer per decode on 2
  CPUs, but the timer beat still runs because the thread is free. No constant changes.
- A hard-stalled asset worker is unchanged by any of this (respawn path).
- The 400 ms no-progress limit: with P2, bulk slices are far below it; no interaction.
- Contract check to add in bounds.test.ts: `BULK_SLICE_TARGET_MS < FRAME_MS <= SLICE_CAP_MS` and
  `HEARTBEAT_MISS_MS >= 2 * SLICE_CAP_MS` (the second is guidance 7's).

## 5. Expected effect (judgement, not measurement)

| arm                              | today (round 8 / plan)                     | after B1 (Q128 cap + admission)                                                  | after P1                                                                                               | after P1 + P2                                                                               |
| -------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| I, LO hub, 2 CPUs                | Q118 form 7-10 % of runs, waits 112-156 ms | waits 20-50 ms, rate maybe 3-8 %: still above one frame when it happens          | the pool-wait share goes; what is left is asset-thread slice waits                                     | under 2 % if the bulk p99 slice is under a frame; residue = single calls that cannot be cut |
| H, LO hub (plain GOs, 43 % then) | 126/188/270 ms late                        | admission + cap should remove the 188/270 class (timer + long draw); guidance 18 | no effect (no picture on a plain GO) unless the plain cue's fallback shared the pool wait: it does not | removes "GO lands in a bulk slice" (up to 50 ms -> about 12 ms)                             |

- The CPU-contention share (a decode or LibreOffice taking the second core while the link needs it) is touched
  by none of this. If section 6 step 1 shows late GOs with no slice or pool wait in the trace, that is this
  class, and the answer is priority, not bands: fewer concurrent decodes near a GO (admission), not more.
  P1 makes this class slightly WORSE (two decodes at once); watch the printed link receipt-to-send figure.
- Acceptance once P1+P2 land: arm I LO x30 at taskset 0,1 with ZERO failures (bound 10 %, plan section 5
  line 155), and the Q118 allowance (k <= 5) deleted in the same commit. Until then the allowance stays.

## 6. Measure before building (one batch, half a day, do it first after B1 merges)

1. Arm I LO x30 at head, taskset 0,1, spans + link trace + flip ring dumped. For every Q118-form failure
   print: live send wait; the running job's kind/rank/chain; whether the wait was for a SLICE turn (asset
   thread busy), for a POOL permit (decode), or neither (CPU). This table picks P1 vs P2 vs neither. If round
   8's "178 ms picture draw slice" class is gone, say so in the plan and rename the item.
2. Row 4: `createImageBitmap` of the real 1920 PNG and WebP pictures of a 30-slide deck, 2 CPUs, idle and
   with one concurrent decode: p50/p95/max. Decides P4 (and whether WebP should be the stored form).
3. Row 1 by step: label slices (guidance 2 section 3 item 1) so "which single call was over 50 ms" is known:
   draw, `transferToImageBitmap`, deliver, effect sprites. Beat lateness as the ground truth for work outside
   `slice` (guidance 2 item 2).
4. Row 6 on SwiftShader and on a real GPU: first `copyExternalImageToTexture` of a fresh bitmap vs later
   strips of the same bitmap (if the first call pays a whole-bitmap conversion, strips do not bound it and
   `UP_DUE`'s timing of the first strip already shows it in `uploadMs`).

## 7. Tests and mutations, summary

| id     | test (file)                                                                                        | mutation that must turn it red                                              |
| ------ | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| b7     | lanes.test: live picture overcommits a pool held by armed                                          | overcommit removed                                                          |
| b8     | lanes.test: general pool and non-live never overcommit                                             | overcommit for all                                                          |
| b9     | lanes.test (ManualClock): live slice granted within target + hop during bulk work                  | bulk band = whole picture                                                   |
| b10    | units/asset.worker.test: warm draw abandoned between objects on a live arrival, canvas not shared  | Hurried check removed; shared canvas restored (corrupt-picture digest case) |
| b11    | gpu test: 1920 picture at 3840 output = one strip, flips same frame                                | upload at frame size                                                        |
| c1     | causalcheck unit on synthetic traces: overlap without queue wait passes; pool wait > 1 frame fails | pool wait ignored                                                           |
| e1     | arm I LO x30 zero failures; printed `livePictureQueuedMs`, longest bulk slice, respawns 0          | busy-loop mutation (exists) still red                                       |
| bounds | BULK_SLICE_TARGET_MS < FRAME_MS <= SLICE_CAP_MS                                                    | constant swapped                                                            |

## 8. Size and order

- Measure (section 6): 0.5 day, no product code.
- P1: S, about 60 lines + 3 unit cases + 2 mutations + causal-check figure: 0.5 day.
- P3 guard: S, 0.25 day.
- P2: M, 150-250 lines (self-timed band sizing, per-job canvas if B1 did not, abandon between objects) + browser
  timing test + gate run x30: 1.5-2 days. Most risk: the per-job canvas (memory: one more 8 MB surface per
  concurrent draw; pool of 2) and goldens (must be byte-identical: band cuts must not change pixels; assert
  the digest of banded vs unbanded draw in a unit test).
- P4: L, 4-6 days with recipe v2 and goldens; recommend against unless step 2 demands it.
- One release (0.13.x or the first item beside Q99.a's lazy picture card), one PR for measure+P1+P3, one for P2.

## 9. Not checked

- AB2's actual Q128 commits and C1 (not on the branch); section 2 may already be partly done or done differently.
- render.worker.ts and stacks handling of a picture bitmap beyond gpu.ts/canvas2d.ts; decode.ts `preparePicture`
  band sizes; effects.ts step sizes (629-640) against 50 ms.
- All browser-internal claims in rows 4, 6, 7 and P4 (crop decodes whole file) are unmeasured here.
