# 51 - TICKET: Canvas 2D composite scale (canvas2d.ts), whole-pixel rects, explicit smoothing, digest

Builds on guidance 13 (findings 1, 2, 5, 6). Read at origin/claude/gallant-cray-w126y8 (read-only, nothing built
or run). Held change: scratchpad/b1r/wip-AB2.patch. Line numbers are of the branch.

## Verdict on the held patch (wip-AB2.patch)

Its three canvas2d.ts hunks are right in place and intent (copy draw :150-154, coverOf :237-243, drawSource :297).
Do NOT apply it as is. Four changes:

1. Fractional destination: `b.width * top.scale` is not a whole pixel for 76 widths (guidance 13 #6). On the
   `'copy'` draw a fractional right/bottom edge writes a semi-transparent column = dark line on the alpha:false
   canvas. Use one shared whole-pixel helper (below).
2. The RECORDED digest `d4cd4cd3...` in the patch is stale (valid only on 416dc6e sources). Drop that hunk;
   recompute after the last merge, once, by Integrate.
3. Smoothing is implicit (browser default). Set it explicitly (below).
4. Tests miss: fractional scale, the copy-covers-frame guard, scene base stays 1:1, smoothing state.

## 1. Code changes

### 1a. compositor.ts (in NOT_PIXELS: no digest effect) - new helper, next to `opaqueLive` (:95-108)

```ts
/**
 * The whole device px a bitmap of `px` covers at composite scale `scale` (`Stack.scale`). Both compositors and
 * `opaqueLive` use it, so "covers the frame" and the drawn rect can never disagree by a float (1920 * (1923 / 1920)
 * is 1922.9999...). Scale 1 returns `px` untouched.
 */
export function drawnPx(px: number, scale: number): number {
  /* @hot */
  return scale === 1 ? px : Math.round(px * scale);
}
```

compositor.ts:106-107 becomes
`drawnPx(b.width, s.scale) >= width && drawnPx(b.height, s.scale) >= height`.

### 1b. gpu.ts:941-942 (in NOT_PIXELS)

`u[o + 2] = b ? drawnPx(b.width, s.scale) : 0; u[o + 3] = b ? drawnPx(b.height, s.scale) : 0;`
Leave the p.z/p.w scale uniform (:774-775, :794-795, :818) as is: the UV is clamped to texel centres (:158-163),
the rounding moves the rect by < 0.5 px. Check the gpu.sprites.test.ts mirror of the rect still passes (integer
scales are unchanged).

### 1c. canvas2d.ts (digested today)

Import `drawnPx` from './compositor.ts' (line 5 block, beside `opaqueLive`).

- :150-155 copy draw:
```ts
const top = f.layers[first]!.liveStack;
const b = top.bitmap!;
// Covers the frame (opaqueLive): whole px, never short of the frame ('copy' would leave the rest black).
ctx.drawImage(b, 0, 0, drawnPx(b.width, top.scale), drawnPx(b.height, top.scale));
```

- :237-243 coverOf, SRC_BITMAP branch only:
  `x1 = s.x + drawnPx(b.width, s.scale); y1 = s.y + drawnPx(b.height, s.scale);`
- :297 drawSource, SRC_BITMAP branch only (comment as in the patch):
  `if (b) ctx.drawImage(b, s.x, s.y, drawnPx(b.width, s.scale), drawnPx(b.height, s.scale));`
- :302 (SRC_SCENE base) and :305 (over) stay 1:1. `Stack.scale` is 1 for scenes (stacks.ts:488); do not read it.
- Explicit smoothing (guidance 13 #5). Add a module function and call it on every context made:
```ts
/** Bilinear, as the WebGPU sampler (gpu.ts:483 linear/linear, no mips): a fallback must not change sharpness. */
function bilinear(c: OffscreenCanvasRenderingContext2D): void {
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'low';
}
```
Call sites: constructor after :108 (`ctx`) and :112 (`sctx`); sceneTarget :485 (`scenectx`); maskTarget :496
(`maskctx`). These are Chromium's defaults, so pixels at scale 1 are unchanged. Context state is lost when a
canvas is resized: the compositor never resizes its canvases (engine.ts:332 makes a new compositor); say so in
the comment. Never 'high', never nearest.
- x/y stay as they are (stacks.ts `offset` already rounds them).

### 1d. prerender-version.test.ts - route (a) of guidance 13 #2 (preferred)

- :39-56 add to NOT_PIXELS, after `'gpu.ts'`: `'canvas2d.ts': 'the Canvas 2D presenter',`
- Why it is a proof: `bake.ts`, `frame.ts`, `units.ts` only use the _function_ `canvas2d()` of units.ts (:677);
  the only importers of the file canvas2d.ts are engine.ts:2, the two canvas2d tests and golden/canvas-scene-page.ts.
  Guard (c) (:213-220) fails if bake's closure reaches it (it would only via engine.ts: NOT verified by running;
  run `pnpm --filter @ordo/renderer test prerender-version` first; if (c) is red, fall back to route (b)).
- The file list is part of the digest, so RECORDED.digest changes ONCE: record the new digest printed by the
  failing test (:201-207), with one comment line in the file's convention:
  `// B1 (same slide pixels, PRERENDER_VERSION unchanged): canvas2d.ts, the Canvas 2D presenter, is no drawing`
  `// source of a picture (NOT_PIXELS, guard (c)); its composite scale changes no bitmap at scale 1.`
- Route (b) (only if (c) is red): keep it digested, record with the patch's comment text, same version.
- Either way: PRERENDER_VERSION stays; ONE record, by Integrate, on the final merged tree (never per track).

## 2. Tests

All in packages/renderer/src/canvas2d.sprites.test.ts unless said. Take the patch's four tests unchanged
(`describe('Canvas 2D composite scale ...')`, `big()` = 3840x2160 compositor), and add:

| #   | name                                                                               | setup                                                                                                                                                           | assertion                                                                                                                                                          | red-first mutation                                                                          |
| --- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| T1  | patch: 'draws a 1920x1080 bitmap at scale 2 over the whole 3840x2160 frame'        | as patch                                                                                                                                                        | drawsOf('main') = fillRect + `['drawImage','pic',0,0,3840,2160]`                                                                                                   | drawSource back to `b.width, b.height`                                                      |
| T2  | patch: 'an opaque scaled picture is copied over the frame, nothing under it drawn' | as patch                                                                                                                                                        | exactly one draw, 3840x2160                                                                                                                                        | copy draw back to `b.width, b.height` (the black-three-quarters bug)                        |
| T3  | patch: 'a crossfade into a scaled picture mixes over the scaled rect'              | as patch                                                                                                                                                        | scratch: clearRect 0,0,3840,2160 + both draws                                                                                                                      | coverOf back to unscaled -> clearRect is 0,0,1920,1080                                      |
| T4  | patch: 'scale 1 draws exactly the 1:1 call of before'                              | as patch                                                                                                                                                        | last draw `['drawImage','band',100,700,800,200]`                                                                                                                   | `drawnPx` without the `scale === 1` shortcut returning `px + 0.5                            | 0`... or simply `* 2` |
| T5  | 'a fractional scale draws a whole-pixel rect that covers the frame'                | compositor 1923x1082 (recorder), bitmap 1920x1080, `opaque: true, scale: 1923/1920`                                                                             | drawsOf('main') = `[['drawImage','pic',0,0,1923,1082]]` (both integers; note 1080*1923/1920 = 1081.69 -> 1082)                                                     | replace `drawnPx` by `px * scale`: opaqueLive false -> fillRect appears and width 1922.9999 |
| T6  | 'the copy draw never ends short of the frame' (guard of guidance 13 #1)            | loop widths [1921,1923,1930,2560,3440,3840,5120,7680] with height = round(w*9/16), bitmap 1920x1080 opaque, scale w/1920                                        | whenever `opaqueLive(layer,w,h)` is true, the single drawImage has dw >= w and dh >= h and both `Number.isInteger`; and for the 16:9-exact ones opaqueLive IS true | copy draw uses `b.width`                                                                    |
| T7  | 'a scene base ignores a scale'                                                     | offer `{kind: SRC_SCENE, bitmap: bitmap('base',1920,1080), scale: 2, plane/video as the existing scene tests in canvas2d.scene.test.ts}` on the 3840 compositor | base drawn `1920,1080`                                                                                                                                             | add `* s.scale` at :302                                                                     |
| T8  | 'every context is set to bilinear, low'                                            | construct + `prepare` a scene (makes scenectx) + a masked video case if cheap                                                                                   | log.main, log.scratch, log.scene contain `['imageSmoothingEnabled=', true]` and `['imageSmoothingQuality=', 'low']` (the recorder logs sets as `key=`)             | delete the `bilinear(c)` call in sceneTarget; or set 'high'                                 |
| T9  | 'a scaled non-opaque picture fading alone is drawn scaled with its alpha'          | 3840 compositor, offer P scale 2 not opaque, requestFlip with a 1000 ms fade from empty, now mid-fade                                                           | main has `['globalAlpha=', ~0.5]` then `['drawImage','pic',0,0,3840,2160]`                                                                                         | drawSource unscaled                                                                         |

compositor.test.ts (or wherever opaqueLive is tested; grep `opaqueLive(`):
- T10 'drawnPx: identity at scale 1, whole px otherwise': `drawnPx(1920,1)===1920`, `drawnPx(801,1)===801`,
  `drawnPx(1920,1923/1920)===1923`, `drawnPx(1080,2)===2160`. Mutation: `Math.floor` -> 1922.
- T11 'opaqueLive holds on a float-edge width': layer with 1920x1080 opaque bitmap, scale 1923/1920 ->
  `opaqueLive(ls,1923,1081)` true. Mutation: back to `b.width * s.scale >= width` -> false.

gpu.sprites.test.ts: T12 the rect uniform of a bitmap at scale 1923/1920 is 1923 (u[o+2]); mutation: unrounded.

prerender-version.test.ts: no new test; guards (b)(c) at :209-220 are the test of 1d. Red-first: add the
NOT_PIXELS line and import './canvas2d.ts' from bake.ts locally -> guard (c) red (do not commit).

Golden (after this lands; new cases only, no re-record; guidance 13 #8): golden/compositor-page.ts add
`scaled-opaque` (320x180 opaque at scale 2 on W=640), `scaled-fractional` (480 wide at 4/3), `scaled-fade`;
probe right and bottom edge columns + one interior pixel; WebGPU vs 2D at the existing tolerance. Assert the
existing cases' PNGs are byte-stable (that is the pixel proof of "explicit smoothing = default").

e2e: arm Q with `renderer=2d` at `?res=3840x2160` samples a bottom-right pixel of the picture (blocking), and
mutation m17 must be run against Canvas 2D (T2's mutation is its unit twin).

## 3. Order and dependencies

1. compositor.ts `drawnPx` + opaqueLive + T10/T11 (no digest effect; can go first, alone).
2. gpu.ts:941-942 + T12.
3. canvas2d.ts (1c) + T1-T9, and prerender-version.test.ts (1d) in the SAME commit; the digest is recorded by
   Integrate on the merged tree (run the test, copy the printed digest). If any other digested file changes in a
   later merge, record again there, not in a track.
4. Must be on the branch before or with the first producer that sets `scale` (asset.worker.ts:159 forwards
   `a.scale`; nothing sets it yet). Never the producer without this.
5. Then golden cases, arm Q on 2D, m17.

## Not verified (advisor; no builds)

- That guard (c) passes with canvas2d.ts excluded (engine.ts must not be in bake.ts's closure).
- That the mocked `prepare` path in T8 creates the 'scene' recorder in the order ['scratch','scene','mask'] (the
  stub at sprites.test.ts:64-76 names them by creation order).
- Chromium's edge behaviour for a destination rect larger than the frame by < 1 px (T5's 1082 on a 1082 frame is
  exact; with a 1081 frame the rect overhangs by 1 px, which is clipped: fine).
- Out of scope here, still open from guidance 13: bitmap wider than the frame (#3), non-16:9 windows (#7).
