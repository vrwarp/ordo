# 13 - Compositors (gpu.ts, canvas2d.ts, composite scale, device loss, fallback, digest, goldens)

Read at origin/claude/gallant-cray-w126y8 @ 38ee080 (read-only; nothing built or run). Line numbers are of that
commit. Ranked: 1 is the worst outcome.

## State in one paragraph

WebGPU composite scale is on the branch (gpu.ts bitmapUv, rect uniform x scale, p.z/p.w; stacks.ts
`compositeScale` clamps to [1, 8]; compositor.ts `opaqueLive` counts the scaled size). **canvas2d.ts is byte-identical
to main**: the Canvas 2D half is written but held outside the branch because of the picture-version digest
(notes/A.md section 3). Nothing sends `scale` yet (asset.worker.ts:159 forwards `a.scale`; no producer sets it), so
the defect is dormant until Track B/C1 sets it. The moment it is set, findings 1 and 2 are live.

## Ranked findings

### 1. BLOCKER - Canvas 2D ignores `scale`, while the shared `opaqueLive` already believes it

- canvas2d.ts:150-154: `opaqueLive(...)` is true for a 1920x1080 opaque picture at scale 2 on a 3840 canvas
  (compositor.ts:106-107), so the 'copy' branch runs `ctx.drawImage(b, 0, 0, b.width, b.height)`.
  Scenario: 3840 window (or `?res=3840x2160`) on Canvas 2D -> the picture fills the top-left quarter and 'copy'
  wipes the rest of the canvas (alpha:false -> black); the clear and every layer under it are skipped too. Three
  quarters of the screen black, with a correct-looking telemetry.
- canvas2d.ts:297 (drawSource bitmap) draws 1:1: a non-opaque or fading picture is a quarter-size picture over the
  clear colour.
- canvas2d.ts:237-243 (coverOf) uses `b.width/b.height` unscaled: once drawSource scales, a crossfade A(1:1 full
  frame) -> B(scaled) is fine only because A grows the rect; sprite -> scaled picture mixes only the unscaled rect,
  so the fade shows a hard-edged quarter and the rest pops at the end.
- Why it matters more than "fallback": Canvas 2D is the DEFAULT here and in CI-like containers. engine.ts:216-220
  refuses a software adapter, phase0 had 34 of 40 windows on '2d', and chaos-output.spec.ts:342 pins 2D. Arm Q
  (`?res=3840x2160` uses the 1920 copy upscaled) and mutation m17 run on Canvas 2D unless `renderer=webgpu` is
  forced, so m17 ("upscale removed") is currently indistinguishable from the unmutated 2D path: the arm would be red
  for the wrong reason, or, if it only checks WebGPU, green while every 2D venue is broken.
- Real venue path: engine.ts:377-378, three device losses in a minute -> Canvas 2D for good; engine.ts:323-337, any
  WebGPU start failure -> Canvas 2D. A 4K venue that loses its GPU lands exactly in this bug.
- Guidance: land the held canvas2d.ts change in the same PR as the first producer of `scale` (never one without the
  other). All three places: the 'copy' draw, drawSource SRC_BITMAP only (a scene's base stays 1:1; `Stack.scale` is
  1 for scenes, stacks.ts:488), coverOf. Add a guard test that fails if `opaqueLive` is true and the 2D 'copy' draw
  does not cover width x height.

### 2. The digest: how to unblock canvas2d.ts (decision for Integrate)

- prerender-version.test.ts:39-56: gpu.ts and compositor.ts are in NOT_PIXELS ("the WebGPU presenter"), canvas2d.ts
  is not, so it is digested although it is the same kind of file. Importers of canvas2d.ts: engine.ts, two tests,
  golden/canvas-scene-page.ts, bench/sprites.page.ts. The bake closure guard (test at ~line 207, `closureOf(bake.ts)`)
  decides; engine.ts is not in a bake's closure as far as the imports show (not run here: verify by running the
  guard).
- Two valid routes, both need ONE record by Integrate (the file list is part of the digest, so either changes it):
  (a) add `'canvas2d.ts': 'the Canvas 2D presenter'` to NOT_PIXELS (guard (c) proves it) and record; later presenter
  edits never ask again. (b) keep it digested and record "same pixels at scale 1, PRERENDER_VERSION 1" with the
  comment line the file's convention asks for. Prefer (a): it removes the trap that produced this hold.
- Do NOT raise PRERENDER_VERSION for this: stored pictures are unchanged; raising it makes every stored picture
  stale at once. A.md's digest d4cd4cd3... is only valid on top of 416dc6e's sources: recompute after the last merge.
- Wrong outcome to avoid: recording the digest per track (two tracks record, the merge conflicts or silently keeps
  one that matches neither tree -> CI red on the merge commit only).

### 3. Bitmap wider than the frame is cropped, not scaled (scale < 1 is clamped to 1)

- stacks.ts `compositeScale` returns 1 for anything < 1; gpu.ts:1168-1169 `uploadPart` cuts the bitmap to the frame;
  canvas2d.ts:297 draws 1:1.
  Scenario: a 1920 picture offered to a 1280x720 window (the size of pptx-media.spec.ts:241 and most e2e windows, and
  of any screen with fewer than 1920 device px, C2.md:15-16) -> the top-left 1280x720 of the picture, i.e. a 1.5x
  zoomed crop, with `opaque` true so nothing reveals it. A.md:127-129 puts the duty on the sender ("a narrower
  window gets a bitmap decoded at its own size"); picture-decode.ts only refuses > 1920 (lines 131, 320), it does
  not check `bitmap.width <= window width`.
- Guidance: make it a checked contract, not a comment: the sender decodes with resize to the window size when
  window < 1920 (and the hub's row size is what the key says), and the renderer side rejects/flags (telemetry error
  - not held) a SRC_BITMAP with `x + width*scale > frame width + 0.5`. Add an e2e/unit at 1280x720 that compares a
    right-edge pixel.

### 4. Flip ring records "presented" while nothing was drawn (device loss, draw throw)

- render.worker.ts:61-65 runs `cueFlips.afterFrame` after every rAF; cue-flip.ts `presented()` settles a cue as soon
  as `liveStack.key` matches. engine.ts:515 ticks the layers and flips before engine.ts:529 `if (!c) return`
  (rebuilding) and before the try/catch of drawFrame (530-534).
  Scenario: GO during a device-loss rebuild (chaos-output (d), or the SwiftShader runs of phase0 with 3 losses) -> the
  stack flips, `ring.flip(cue, at)` is written and the hold released, but the canvas shows the hold image / last
  copy for up to 50 ms + N x 500 ms (engine.ts:388). E's causal/timing check then passes on a time at which the
  picture was not on screen; the same for a frame whose draw threw.
- Guidance: only record `ring.flip` on a frame the compositor drew (engine exposes a "drew this frame" bit or a draw
  counter; engine.ts is digested, so this rides the same record as finding 2), or the ring marks the frame
  `undrawn` and E excludes/reports it. Without it, Q109.b report-only SwiftShader numbers are optimistic.

### 5. Sharpness changes when the compositor changes; define one filter for both

- gpu.ts:483 one sampler `magFilter/minFilter: 'linear'`, no mips: bilinear. Canvas 2D default is
  imageSmoothingEnabled true, quality 'low' (bilinear in Chromium), so they agree today by accident.
  Scenario: someone sets `imageSmoothingQuality = 'high'` for a nicer 4K upscale -> bicubic rings on text edges and
  no longer matches WebGPU; engine.ts:199-204 retries WebGPU every 60 s (doubling), so a 2D venue that regains
  WebGPU visibly changes sharpness on screen mid-service, and a device-loss fallback changes it the other way.
- Guidance: set `imageSmoothingEnabled = true; imageSmoothingQuality = 'low'` explicitly on ctx, sctx and scenectx
  in the constructor/sceneTarget (context state, canvas2d.ts:106-112, 480-487) and say in the comment it must match
  the GPU sampler. Do not use nearest. Upscale is done in encoded sRGB space on both (rgba8unorm, premultiplied
  upload at gpu.ts:499): consistent, keep it.
- Related, cross-area: a pictured cue whose late parts or an edit are then drawn live at the window's own 3840
  (`LayerStack.incoming`, in-place fade) goes soft -> sharp in one refade. That is Q106's accepted cost only if the
  owner knows it is visible as a "focus pull" on every hybrid cue; state it in PR-4's body, and arm Q's fidelity
  check needs a tolerance that a bilinear 2x of text can pass (edges differ by far more than 8/255).

### 6. `opaqueLive` on fractional scales: float edge

- compositor.ts:106-107 `b.width * s.scale >= width`. With scale = W/1920: 76 widths in 1921..7680 give
  (W/1920)*1920 < W in doubles (e.g. 1923, 1930, 1931, 1938 ...); none of 2048, 2560, 2880, 3200, 3440, 3840, 4096,
  5120, 7680, and the 16:9 heights of all /16 widths are exact. So standard sizes are safe; an odd `?res=` is not.
  Outcome there: opaque-first is silently off (clear + blended draw + every layer under it drawn: perf, not pixels)
  on WebGPU; on Canvas 2D the last column can be an anti-aliased edge over the clear colour.
- Guidance: one helper for the drawn size (e.g. `drawnW(s) = min-snapped round(b.width * s.scale)`), used by
  opaqueLive, gpu.ts:941-942 and canvas2d; or have the sender pass the destination size and derive scale. Keep the
  2D destination rect on whole pixels: with 'copy', a fractional right/bottom edge writes semi-transparent pixels =
  a dark line on an alpha:false canvas.

### 7. One scalar scale and x=y=0: non-16:9 windows

- Scenario: `?res=2560x1600` (regex kept by C2) -> picture 2560x1440 at the top, 160 px of clear colour at the
  bottom, not centred; live draw of the same cue lays out for the window. `opaque` is forced false unless x=y=0
  (stacks.ts:489), so a centred picture loses the opaque path. Either refuse pictures (fall back to live draw) when
  the window is not 16:9, or let the sender pass x/y offsets and treat "covers the frame" by rect. Decide and test;
  arm Q's cross-size edit case should include one non-16:9 override or state it is unsupported.

### 8. WebGPU details that are right, and what still has no pixel proof

- Right: bitmapUv clamps to texel centres (gpu.ts:158-163), so the linear tap never reads the uncleared part of the
  frame-sized layer texture; identity at scale 1; scissor follows the scaled rect (cover/grow); upload stays at the
  bitmap's size (a 4K re-upload after device loss is 8 MB not 33 MB: good for chaos (d)); scale survives
  queue/in-place/clear (stacks.ts:400, 439, 468) and device-loss rebuild (it lives in the Stack; adoptStacks
  re-uploads).
- f32: scale in the uniform is f32 (2.1 -> 2.0999999); error over 4032 px is < 0.001 texel. Fine.
- Unproven: every scale test in gpu.sprites.test.ts is a mock or a JS mirror of the WGSL; A.md:97-101 says the
  WebGPU golden could not run in the container. The compositor golden (golden/compositor-page.ts, W=640, cases at
  ~507-520) has no scaled case and compares WebGPU with Canvas 2D at tolerance 40 / 0.4 % (compositor-run.ts:31-35).
  Add, once canvas2d scale lands: `scaled-opaque` (half-size opaque bitmap at scale 2), `scaled-fade` (1:1 ->
  scaled crossfade), `scaled-fractional` (e.g. 480-wide at 4/3), `scaled-over-sprite`, each WebGPU vs 2D vs the
  reference, plus probes on the right and bottom edge columns (the clamp) and one interior pixel. These are new
  cases: no existing golden PNG needs re-recording (plan section 2 "no re-record unless composite changes pixels at
  scale 1" holds; assert the old cases are byte-stable).

### 9. e2e that depends on the compositor kind (phase0 L247, chaos (d))

- pptx-media.spec.ts:247 polls `compositor === 'webgpu'` on `renderer=webgpu`; in this container SwiftShader is
  mostly not acquired or is lost 3 times (engine.ts:377) and the engine then reports '2d' for good (`gpuDisabled`
  also stops the retry, engine.ts:195). That is a main-branch environment failure (0/20 on main), not a B1 one:
  per Q109.b keep it report-only here, gate on the pinned CI container, and never "fix" it by loosening the poll.
- For B1's own arms: record `telemetry.compositor` and `gpuLost` per run and print them with the result; an arm that
  wanted WebGPU and ran on '2d' is "not run", not "passed". Run arm Q twice, `renderer=2d` (blocking, it is what
  most machines get) and `renderer=webgpu` (report-only on SwiftShader).
- chaos-output (d) (spec ~474-522): with pictures on, the rebuild path is createCompositor -> possibly Canvas 2D on a
  fresh canvas. After finding 1 is fixed, add to (d) a 3840 variant asserting a bottom-right pixel of the picture
  after the fallback (today only one pixel near the cue colour is sampled, which the quarter-picture bug passes if
  the sample is in the top-left).

## Order of work

1. Integrate decides finding 2 (NOT_PIXELS vs record) -> Track A pushes the held canvas2d.ts + its 4 tests, with the
   explicit smoothing setting (5) and the whole-pixel destination (6).
2. Contract check for wide bitmaps (3) before any producer sets `scale`.
3. Golden cases (8), arm Q on both compositors with the compositor kind printed (9), m17 run against Canvas 2D.
4. Ring "drawn" bit (4) before E's numbers under device loss are quoted anywhere.

Not verified here (advisor, no builds): that guard (c) passes with canvas2d.ts excluded; Chromium's exact edge
behaviour of a fractional 'copy' drawImage; real-GPU filtering (SwiftShader only, plan line 212).
