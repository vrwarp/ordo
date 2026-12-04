# 52 - Ticket: one drawn-size helper, wide-bitmap check, non-16:9, scaled compositor goldens

Builds on guidance 13 (findings 3, 6, 7, 8). Read at origin/claude/gallant-cray-w126y8; line numbers are of that
branch. Advisor only: nothing built or run. All paths under packages/renderer/.

## Part 1 - one drawn-size helper (13 finding 6)

Today three places compute the drawn size on their own:
- src/compositor.ts:106-107 `b.width * s.scale >= width` (opaqueLive)
- src/gpu.ts:941-942 `u[o+2] = b.width * s.scale` (rect uniform)
- src/canvas2d.ts:154 (copy draw), :242-243 (coverOf), :297 (drawSource): all unscaled `b.width` (13 finding 1)

Change:
1. src/stacks.ts, next to `compositeScale` (line 526), add:

   ```ts
   /** The whole-pixel size a bitmap stack is drawn at: its size times its composite scale, rounded (a float
    *  product such as (1923/1920)*1920 must not fall a hair short of the frame). */
   export function drawnWidth(s: Stack<{ width: number; height: number }>): number {
     /* @hot */ const b = s.bitmap; return b ? Math.round(b.width * s.scale) : 0;
   }
   export function drawnHeight(...)  // same with height
   ```

   At scale 1 both return b.width / b.height exactly (integers), so every existing pixel is unchanged.
2. compositor.ts:106-107 -> `drawnWidth(s) >= width && drawnHeight(s) >= height`.
3. gpu.ts:941-942 -> `u[o+2] = drawnWidth(s); u[o+3] = drawnHeight(s)`. The shader's `sc` (gpu.ts:774-775,
   794-795, 818) stays `s.scale`; `bitmapUv` (gpu.ts:158-163) derives `size = r.zw / s`, which is now off by at
   most 0.5/s texel, inside its clamp. Do not change the WGSL.
4. canvas2d.ts (with the held change of 13 finding 1, same PR):
   - :154 `ctx.drawImage(b, 0, 0, drawnWidth(s), drawnHeight(s))` where `s = f.layers[first]!.liveStack`
   - :242-243 `x1 = s.x + drawnWidth(s); y1 = s.y + drawnHeight(s)`
   - :297 `ctx.drawImage(b, s.x, s.y, drawnWidth(s), drawnHeight(s))` (SRC_BITMAP only; a scene's base has scale 1)
     Whole-pixel destination means 'copy' never writes a semi-transparent last column.
5. Known remaining difference: Canvas 2D stretches by drawnWidth/b.width, WebGPU by `s.scale`; they differ by
   under half a pixel over the whole width when the product is not an integer. Accept for B1 and say so in the
   helper's comment; the golden's fractional case uses an exact product (below) and a unit test covers the edge.

Digest: stacks.ts and canvas2d.ts are digested (prerender-version.test.ts NOT_PIXELS has only gpu.ts and
compositor.ts). This rides the single record Integrate makes for 13 finding 2; do not record per track and do
not raise PRERENDER_VERSION (pixels at scale 1 are identical).

Tests (src/stacks.test.ts: it is the one test file that already covers opaqueLive):
- `drawn size is whole pixels and never short of the frame`: for W of 1923, 1930, 1931, 1938, 2560, 3840 make a
  stack with a {width:1920,height:1080} bitmap, scale W/1920, opaque, x=y=0; assert `drawnWidth === W` and
  `opaqueLive(ls, W, Math.round(W*9/16))` is true. Red-first: revert compositor.ts:106 to `b.width * s.scale >=
  width` -> 1923 fails.
- `scale 1 is the bitmap size`: 640x360, scale 1 -> 640, 360; a null bitmap -> 0.
- canvas2d (mock ctx recording drawImage args, as the existing canvas2d test does): `copy draw covers the frame
  when opaqueLive`: 1920x1080 at scale 2 on 3840x2160 -> the drawImage call under globalCompositeOperation 'copy'
  has dw=3840, dh=2160. Red-first: restore `b.width, b.height` at :154 -> dw=1920. Second assertion: every
  recorded dw/dh is an integer for W=1923.
- gpu rect (the JS mirror in gpu.sprites.test.ts): rect uniform z/w equal drawnWidth/drawnHeight for scale 1923/1920.

## Part 2 - wide bitmap (scale < 1) is a checked contract (13 finding 3)

`compositeScale` (stacks.ts:526) turns anything < 1 into 1, gpu.ts:1168-1169 `uploadPart` then cuts the bitmap to
the frame and Canvas 2D draws it 1:1: a 1920 picture on a 1280x720 window is a silent 1.5x crop with `opaque` true.

Change:
1. stacks.ts: add a pure predicate

   ```ts
   /** Whether a picture's drawn rect lies inside the frame (half a pixel of slack). A picture wider than the
    *  window must be decoded at the window's size by the sender; it is never cropped here. */
   export function pictureFits(bw: number, bh: number, x: number, y: number, scale: number, W: number, H: number): boolean {
     const s = compositeScale(scale);
     return x + Math.round(bw * s) <= W + 0.5 && y + Math.round(bh * s) <= H + 0.5;
   }
   ```
2. Call it where a picture is offered to a layer, not in the draw loop: the place that turns the asset worker's
   message into a StackContent (src/asset.worker.ts:159 forwards `a.scale`; the receiver in the render worker /
   engine that calls `LayerStack.offer`/queue with it). Only for content that carries `scale` (a picture; tight
   sprites never carry it, so no existing path changes). On false: close the bitmap, do not offer, report one
   telemetry error (`picture-oversize`, with bw, bh, W, H) and let the cue be drawn live. Never hold a cue for it.
3. Sender side (Track B/C1, the first producer of `scale`): `scale = W / bitmap.width` only when W >= bitmap
   width; when the window is narrower, decode with `resizeWidth: W, resizeHeight: H` (picture-decode.ts already
   refuses > 1920 at :131 and :320; add the window bound there) and send no scale.
4. Do not relax `compositeScale` to accept < 1: downscaling without mips aliases text; the contract is "sender
   resizes".

Tests:
- stacks: `pictureFits`: (1920,1080,0,0,1,1280,720) false; (1280,720,0,0,1,1280,720) true; (1920,1080,0,0,2,3840,
  2160) true; (1920,1080,0,0,0.5,960,540) false (scale < 1 is treated as 1); (1920,1080,0,0,1923/1920,1923,1082)
  true. Red-first: make the function return true -> first and fourth fail.
- offer path unit: offering a 1920x1080 picture with `scale: 1` to a 1280x720 engine -> bitmap.close called once,
  layer's live key unchanged, one error counted. Red-first: remove the call.
- e2e (extend pptx-media.spec.ts near :241, window 1280x720, `renderer=2d`, blocking; webgpu report-only): a
  picture whose right 40 px column is a known colour; sample a pixel at x = W-10 and assert that colour. Red-first
  mutation: sender always sends the 1920 copy with scale 1 -> the pixel is the picture's interior colour.

## Part 3 - non-16:9 windows (13 finding 7)

Decision proposed for B1: **pictures are refused when the window is not the picture's aspect; the cue is drawn
live.** Reason: one scalar scale and stacks.ts:489 (`opaque` only at x=y=0) cannot centre a picture without
losing the opaque path, and the live draw already lays out for the window. Offsets + per-axis rect is a later item.

Change: sender-side predicate next to the scale computation:
```ts
export function pictureAspectOk(bw: number, bh: number, W: number, H: number): boolean {
  return Math.abs(Math.round(bh * (W / bw)) - H) <= 1; // one pixel for odd sizes such as 1366x768
}
```
Not ok -> no picture requested for that window (not "requested then dropped": saves the fetch and decode).
`pictureFits` of part 2 is the renderer-side backstop for the same case (2560x1600 with scale 4/3 fits; so the
backstop does NOT catch a short picture: add `Math.round(bh*s) >= H - 1` to the offer-time check for content with
`opaque: true`, otherwise 160 px of clear colour show under it).

Tests:
- unit: (1920,1080,3840,2160) true; (1920,1080,1366,768) true; (1920,1080,2560,1600) false; (1920,1080,1280,1024)
  false. Red-first: return true.
- e2e in arm Q: one `?res=2560x1600` window on a pictured cue -> telemetry shows the cue drawn live (no picture
  key on the layer) and the bottom-centre pixel (x=W/2, y=H-20) is the slide's colour, not the clear colour.
  Red-first: remove the predicate -> bottom-centre pixel is the clear colour.
- State in PR-4's body: "non-16:9 outputs draw live; no picture speed-up there".

## Part 4 - new compositor golden cases (13 finding 8)

File golden/compositor-page.ts (W=640, H=360 at :35-36).

1. Sources, after `photo` (:178). Each has a solid 16 px band at the right and bottom edges so edge probes have an
   exact colour whatever the filter:

   ```ts
   const EDGE: [number, number, number] = [200, 40, 120];
   function scaledSrc(w: number, h: number, seed: number, alpha = 1): Canvas  // panels(c, seed) then
     // fillRect(w - 16*w/W, 0, ...) and (0, h - 16*h/H, ...) with EDGE; alpha < 1 clears a centre box
   const halfPhoto = scaledSrc(W / 2, H / 2, 5);        // 320x180, scale 2
   const fracPhoto = scaledSrc(480, 270, 6);            // scale 4/3: 640 and 360 exactly
   const halfHole  = scaledSrc(W / 2, H / 2, 7, 0);     // transparent centre box, not opaque
   ```
2. `Content` (:299): add `scale?: number` to the bitmap variant; helper
   `const scaled = (src: Canvas, scale: number, opaque = true): Content => ({ kind: 'bitmap', src, scale, opaque });`
3. `content()` (:609): `return { key, kind: SRC_BITMAP, bitmap: await bmp(c.src), opaque: c.opaque, scale: c.scale };`
   (undefined scale -> 1 via compositeScale, so existing cases are untouched).
4. Reference: `placed` (:713) gets a scale argument; `stackColour` (:727) passes `s.kind === SRC_BITMAP ? s.scale
   : 1`. When scale === 1 keep the existing integer path byte for byte. Otherwise mirror `bitmapUv`:

   ```ts
   const dw = Math.round(p.w * sc), dh = Math.round(p.h * sc);
   if (x < ox || y < oy || x >= ox + dw || y >= oy + dh) return;      // outside the drawn rect: 0
   const px = Math.min(Math.max((x + 0.5 - ox) / sc, 0.5), p.w - 0.5);
   const py = Math.min(Math.max((y + 0.5 - oy) / sc, 0.5), p.h - 0.5);
   bilinear(p, px / p.w, py / p.h, out);   // :694 takes u, v in 0..1 and clamps to texel centres itself (checked),
                                           // so the two Math.min/max lines above are optional
   ```
5. Cases, appended after 'opaque-fade' (:520):

   ```ts
   'scaled-opaque': {
     layers: [bg, slide(sprite(band)), { layer: LAYER_INDEX.props, to: scaled(halfPhoto, 2) }],
     frames: [],
     probes: [edge(W - 2, H / 2, 'right edge'), edge(W / 2, H - 2, 'bottom edge'), edge(W - 2, H - 2, 'corner')],
   },
   'scaled-fade': {            // 1:1 opaque -> scaled opaque, both stacks blended
     layers: [{ layer: LAYER_INDEX.background, from: opaque(photo), to: scaled(halfPhoto, 2), fade: true }],
     frames: [], progress: 0.5,
   },
   'scaled-fractional': {
     layers: [{ layer: LAYER_INDEX.background, to: scaled(fracPhoto, 4 / 3) }, slide(sprite(lowerThird))],
     frames: [],
     probes: [edge(W - 2, 40, 'right edge'), edge(40, H - 2, 'bottom edge')],
   },
   'scaled-over-sprite': {     // a scaled picture with alpha above a sprite layer; and sprite -> scaled fade
     layers: [bg, slide(scaled(halfHole, 2, false), sprite(band)), ],
     frames: [], progress: 0.5,
   },
   'scaled-hole-over-sprite': {
     layers: [bg, slide(sprite(band)), { layer: LAYER_INDEX.props, to: scaled(halfHole, 2, false) }],
     frames: [],
     probes: [edge(W - 2, H / 2, 'right edge')],  // plus one probe inside the hole = band's colour there
   },
   ```

   with `const edge = (x, y, what) => ({ x: x / SCALE, y: y / SCALE, rgb: EDGE, what })`: probes are in 1920-logical
   px and the runner multiplies by SCALE (:915-916), as `centre()` at :317 does. Checked: lowerThird (:190-197)
   paints only rows 0.72H..0.90H (259..324), so the probes at y=40 and y=H-2 are clear of it.
   'scaled-fade' has no edge probe (blend), the three-way comparison covers it.
6. What each case proves and its red-first mutation (run compositor-run.ts once with the mutation, expect the
   named case red, then revert):
   - scaled-opaque: canvas2d.ts:154 back to `b.width, b.height` -> 2D shows a quarter + black: 2D vs WebGPU red,
     edge probes red. gpu.ts:941 without scale -> WebGPU vs reference red.
   - scaled-fade: canvas2d coverOf (:242) unscaled -> hard-edged quarter in 2D, red against WebGPU.
   - scaled-fractional: opaqueLive with `Math.floor` instead of round in drawnWidth -> not opaque, pixels equal,
     so this mutation is caught by the unit test of part 1, not here; here mutate bitmapUv's clamp
     (`size - 0.5` -> `size + 0.5`) -> right/bottom edge probes red on WebGPU (reads uncleared texture).
   - scaled-over-sprite: drawSource (:297) unscaled -> red.
   - scaled-hole-over-sprite: opaque wrongly true for a scaled bitmap -> the hole probe shows clear colour: red.
7. compositor-run.ts:31-35 limits stay (40 / 0.4 %, ref 8 / 0.05 %). If the scaled cases miss the WebGPU-vs-2D
   limit on edges of the panels pattern, do NOT raise the global limits: give `Case` an optional
   `limits?: Partial<Limits>` used for that case only and record the measured fraction in the comment.
8. Byte-stability of the old cases: before the change run `compositor-run.ts --images`, keep the reference
   output hashes of all existing cases; after, assert they are equal (a one-off check in the PR description, plus
   the permanent guard: `placed` keeps the integer path at scale 1 and a unit assertion `compositeScale(undefined)
   === 1`). No stored golden PNG is re-recorded.
9. Canvas-only runs: the golden compares WebGPU with 2D; in containers where WebGPU is not acquired the run
   reports "not run" for the WebGPU half. Make the scaled cases still check Canvas 2D against the reference and
   the probes (blocking), with WebGPU report-only there (13 finding 9).

## Order and dependencies

1. Integrate decides the digest route (13 finding 2); single record after all of the below merge.
2. Part 1 helper + held canvas2d.ts change + unit tests (one commit; red-first shown for each).
3. Part 4 goldens (needs 2; proves 2 with pixels on both compositors).
4. Part 2 `pictureFits` + offer check, Part 3 `pictureAspectOk`: must land BEFORE or WITH the first producer of
   `scale` (Track B/C1). Never a producer without them.
5. e2e (1280x720 right-edge pixel; 2560x1600 live-draw) in arm Q, `renderer=2d` blocking, webgpu report-only.

## Not verified (no builds run)

- The exact receiver of the asset worker's picture message (part 2 step 2): find the caller that builds the
  StackContent with `scale` from asset.worker.ts:159.
- `band`'s extent against the probes of 'scaled-hole-over-sprite' (pick the hole probe from the reference image).
- `src/asset.worker.ts:159` is guidance 13's pointer; that path was not found at the branch tip by this advisor
  (grep for `scale` in a StackContent literal found no producer or forwarder outside gpu.ts): locate the forwarder
  with `git grep -n "scale" origin/claude/gallant-cray-w126y8 -- '*.worker.ts'` before part 2 step 2.
- SwiftShader agreement within refTolerance 8 on scaled cases.
