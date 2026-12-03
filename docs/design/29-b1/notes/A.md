# Track A notes: renderer (stacks, cue flip, flip ring, composite scale) (2026-12-03, 09:38Z-)

Worktree /home/user/wt/A, branch b1r/A from origin/claude/gallant-cray-w126y8 697615f. Plan section 4 "Track A"
against T0's contract (`packages/renderer/src/picture-contract.ts`) and its shared render side suite. Nothing
stand-in-specific is built (Q129 is open); see "Stand-in (Q129)" below for how the design stays open to (a).

## 1. Eviction-safe stacks, flip ack missing(key), flip ring (30a1eb1)

- What:
  - `LayerStack` (packages/renderer/src/stacks.ts): `expectFlip(key)` (the next cue's armed target, from the
    `expectFlip` message) and `holdFlip(key)` (an acknowledged `flipCue`'s target, until it presents or is
    superseded) protect a key from eviction, from the armed stack AND from the one-deep queue. A later arm queues
    (latest wins) and is promoted after the flip. When the queue itself holds a protected target (armed during a
    fade), a newcomer is let go and its bitmap released; the link sees it is not held (`held`) and re-arms it
    (link-core.ts 'held' handling, main). The two protections are separate fields, so the next cue's
    `expectFlip` never unprotects a GO that has not presented. `protects(key)`, `holds(key)` (live, armed or
    queued). `reset()` clears both. The base path's `flipPending` protection is unchanged.
  - `CueFlips` (new, packages/renderer/src/cue-flip.ts, listed in NOT_PIXELS: presentation only, bake does not
    reach it): the render side of the contract on the engine's stacks. `flipCue` writes ring `go`, REVALIDATES at
    flip time (every layer's key held: live, armed or queued; '' is a clear and always fine) and answers `ok` or
    `missing` with exactly the keys gone (no layer flips on missing); on ok it holds each target and requests
    every layer's flip for the same hub `at`, so the engine's tickLayers flips the cue's layers on one frame (its
    upload hold works per `at`). `presented(at)` after each frame: a cue whose layers are all live with its keys
    gets ring `flip` and its holds released; a cue one of whose layers can no longer show its key (a newer flip on
    that layer, a reset) is superseded: holds released, no flip record. A hold shared with a still-pending cue
    (same layer, same key) is kept. Every offer the stack keeps is reported as `pictureHeld` (counting seq,
    monotonic at); a newcomer that was let go is not reported. `afterFrame(at)` records the previous frame (start,
    rAF gap) into the ring, then settles cues.
  - `FlipRing` (packages/renderer/src/ring.ts, replaces T0's stub): typed arrays (Uint8/Int32/Float64) of
    FLIP_RING_RECORDS (65,536), written in place (no allocation per record; `@hot` lint green). GO and flip records
    with seq; consecutive frames over RING_STALL_MS (25, strictly greater) run-length coalesced into one record
    {at of the first, frames, maxDur, totalDur}; a GO, a flip or a frame within 25 ms ends a run; a run is only
    extended while it is the newest record. `dropped` = seq - capacity once wrapped (exact). Snapshot oldest first.
  - render.worker.ts: offers (asset port, link `content`, early offers) go through `CueFlips.offer`; `flipCue`,
    `expectFlip`, `ring` go to it (T0's 'unsupported' stub answers are gone); the engine's rAF is wrapped so
    `afterFrame(timeOrigin + ts)` runs after each engine frame. engine.ts is NOT edited (it is a digested source
    of the picture version; see stopAndAsk 1).
- Dormancy: nothing on the link sends flipCue/expectFlip/ring yet (C1). The only new traffic on the base path is
  one `pictureHeld` message per kept offer, which link-core's onRender ignores (`default: return`); the link's own
  message stream is untouched.
- Tests:
  - packages/renderer/src/stacks.test.ts "B1 eviction safety" (7): plan test 1 (offer(A); expectFlip(A);
    offer(B) before requestFlip(A) keeps A; B queued and promoted after the flip), latest queued wins, test 2
    (20 later arms never evict while expectFlip(A) is set; lifting it restores main's replacement), protected
    target in the queue during a fade (newcomer let go, A promoted and flipped on one frame), holdFlip vs
    expectFlip independence, holds()/reset, test 7 lateFlips unchanged.
  - packages/renderer/src/cue-flip.test.ts (8): test 3 (three-layer cue: the next cue armed between expectFlip and
    flip, and once more after the ack, evicts none; all three layers flip on the frame at 100; one ring flip
    record; holds released), test 4 (evict after the probe, before the flip -> missing(['s1']), no layer flips,
    ring has the GO only), queued target ok and on time, next cue's expectFlip does not unprotect a pending GO, a
    superseded cue releases its holds and records no flip, pictureHeld seq and no report for a let-go newcomer, ring
    frames from rAF gaps, ring answer.
  - packages/renderer/src/ring.test.ts (6): test 6 (GO/flip seq; coalescing with exact frame counts, the 25 ms
    boundary, a GO/flip ending a run; dropped exact on overflow, newest kept oldest first; capacity 1; bad
    capacity refused; size derived from Phase 0: 43.3 records/s x 222 GOs x 1.5 s x 2 = 28,838 <= 65,536 and the
    default ring driven through that window at the worst shape drops 0).
  - apps/output/src/render-side.contract.test.ts: T0's `renderSideContract('real', ...)` on the REAL RenderEngine
    (no-op compositor, manual rAF and clock) + CueFlips + FlipRing: 8/8 green, suite unchanged. The adapter sets
    the engine's frame period to 0 (the contract's frame model: a flip presents on the first frame at or after its
    `at`; the engine's flipDue otherwise flips half a frame early, on the rAF whose vsync is at or after `at`) and
    feeds the ring the contract's frame durations directly (the worker's rAF-gap path is cue-flip.test.ts's).
- Red (committed mutations, `pnpm mutate <id> -- <cmd>`, all exit 0 = went red; 09:55Z):
  - m2 (protects() always false): 12 failed | 25 passed. "expected { live: '', armed: 'B', queued: '' } to deeply
    equal { live: '', armed: 'A', queued: 'B' }" (stacks test 1); "expected 'missing' to be 'ok'" (contract
    multi-layer); "expected { live: '', armed: 'A', queued: 'Z' } to deeply equal { ... queued: 'N' }" (expectFlip
    vs held GO); contract "expected { live: '', armed: 'C', queued: '' } to deeply equal { live: '', armed: 'A',
    queued: 'C' }".
  - m2b (expectFlip protects only the first layer of a cue): 2 failed | 14 passed. "expected 'missing' to be 'ok'"
    (contract multi-layer), cue-flip multi-layer ack red.
  - m9 (ring default 256): 1 failed | 5 passed. "flip ring dropped 28582 of 28838 records in arm N's window:
    expected 28582 to be +0".
  - a4 (no revalidation at flip time, always ok): 3 failed | 13 passed (contract "evicted after the probe", "one
    missing layer", cue-flip test 4).
  - a6 (no coalescing): 4 failed | 18 passed (ring coalescing, rAF gaps, contract coalescing: "expected [[ 'go',
    10, 4, +0, +0, +0 ], ...(5) ] to deeply equal [ ...(3) ]").
- Green: renderer + output 157 files, 1781 tests (09:56Z, after rebase on 202602a's parent); tools/mutate.test.ts.

## 2. Composite scale on WebGPU (00ecb64)

- What: `StackContent.scale` / `Stack.scale` (bitmaps only; `compositeScale`: finite, clamped to [1, 8], anything
  else 1) and `AssetToRender.scale` (messages.ts, optional), carried through queue promotion, in-place fade and
  clear. gpu.ts: the bitmap is uploaded at its own size at its offset (unchanged), the rect uniform is the scaled
  size (scissor and mask follow), p.z/p.w carry source A/B's scale, and the 't' sample goes through `bitmapUv`:
  `(r.xy + clamp((pos - r.xy)/s, 0.5, size - 0.5)) / dims` with the existing linear sampler, so a scaled sample
  never reads past the bitmap's edge texels (the layer texture is not cleared outside them). At s = 1 every
  fragment centre inside the rect maps to itself: identical to frameUv for 1:1 bitmaps. Scenes keep frameUv.
  compositor.ts `opaqueLive` counts the scaled size (a 960-wide opaque bitmap at scale 2 covers 1920).
- Tests: gpu.sprites.test.ts "WebGPU composite scale" (5): a half-size opaque bitmap at scale 2 uploads at its
  size, rect 0,0,W,H, p = [1,1,2,1], replace pipeline over the full frame; a crossfade writes each side's scale;
  scale 1 leaves rect and uniform unchanged; the WGSL uses bitmapUv with the clamp in single, pair (9) and replace
  pipelines and scenes keep frameUv; a step-for-step mirror of bitmapUv is the identity at scale 1 for every
  fragment centre and reads edge texel centres at scale 2 (unit-only mirror; the pixel proof is arm Q, E's).
  stacks.test.ts "composite scale" (3): clamping, carried through queue/flip/clear, opaqueLive with scale.
- Red: a17 (rect not scaled): 2 failed | 22 passed, "expected [ +0, +0, 32, 18 ] to deeply equal [+0, +0, 64,
  36 ]"; a17b (sample not clamped): 1 failed | 23 passed (the WGSL text pin: unit-only, labelled so).
- Green: renderer + output 158 files, 1814 tests (+ tools/mutate.test.ts), typecheck, biome 0 errors / 31 warnings.
- Golden (compositor, `pnpm --filter @ordo/renderer golden:compositor`, heavy lock, 10:05Z): the same outcome at
  head and on main 14a1c07 (/home/user/wt/phase0-meas): "Error: uploads did not settle", "compositor none",
  "2 failure(s)": WebGPU on SwiftShader is not acquired in this container (Phase 0 saw the same for pptx-media), so
  the WebGPU half of the golden cannot run here; the PR CI goldens job (pinned container) is the real gate. Docker
  is unavailable for tools/golden-docker.sh. No golden config changed; no picture re-recorded.

## 3. Canvas 2D composite scale: ready, held (10:12Z)

- The change (canvas2d.ts: drawSource's bitmap destination `b.width * s.scale` x `b.height * s.scale`, the opaque
  'copy' path the same, `coverOf` the scaled rect) and 4 tests in canvas2d.sprites.test.ts (a 1920x1080 bitmap at
  scale 2 drawn over 0,0,3840,2160; an opaque scaled picture copied with nothing under it; a crossfade into a scaled
  picture mixed over the scaled rect; scale 1 is exactly the 1:1 call) are written and run: green with the change,
  3 of the 4 red without it ("expected [ [ 'clearRect', +0, +0, ...(2) ], ...(2) ] to deeply equal ...").
- Held, not pushed: canvas2d.ts is a digested source of the picture version, so the guard
  (packages/renderer/src/prerender-version.test.ts) goes red with "The drawing sources changed (digest
  d4cd4cd327d05bab93bd0e5bd17d5b83ff2f88bd07b481765661a9686a4a4bcd)" (same pixels at scale 1: record at version 1),
  and the plan makes that digest Integrate's. The diff is kept outside the branch until the orchestrator answers
  (stopAndAsk 1); the digest above is valid only on top of 416dc6e's renderer sources.

## 4. Later push (416dc6e)

- CueFlips.presented reuses one settled list (it runs every frame while a cue is pending). Checks at the pushed head
  after the rebase: typecheck, biome (31 warnings), renderer + output + tools/mutate.test.ts 158 files, 1834 tests.

## What stays open

- Canvas 2D composite scale: canvas2d.ts is a digested source of the picture version (prerender-version.test.ts);
  any edit turns the guard red until RECORDED is re-recorded, and the plan makes that digest Integrate-only
  (stopAndAsk 1). Until then a bitmap with scale > 1 draws 1:1 on Canvas 2D while opaqueLive (shared) treats it as
  covering the frame. Dormant: nothing sends `scale` yet (B's picture job must set it to window width / 1920).
- Sender contract for B and C1: `AssetToRender.scale` = window width / 1920 for a picture decoded at 1920 on a wider
  window; a window narrower than 1920 must get a picture decoded at its own size (createImageBitmap resize) with
  scale 1: scales below 1 are clamped to 1 because the WebGPU layer textures are frame-sized and a wider bitmap
  would be cut at upload.
- Ring time base: GO and flip `at` are monoNow() of the render worker (timeOrigin + performance.now()), frames are
  timeOrigin + rAF ts; `flipCue.at` itself stays hub time (as the per-layer flip's).
- The decor fuzz test (packages/renderer/src/decor/decor.fuzz.test.ts, "drawn > 50 within 1.5 s") failed once in
  a full run at load average 11 (25 drawn) and passes alone: a load-dependent pre-existing test, not touched here.
- Stand-in (Q129): nothing built. Option (a) fits as is: the stand-in bitmap arrives as an ordinary offer under its
  own key on the cue's layer (CueFlips.offer, pictureHeld), the link protects it with expectFlip/flipCue like any
  target, and a `flipCue` to the stand-in key at +150 is revalidated the same way. Memory for two extra 1080
  bitmaps per layer would need a per-layer stand-in slot in LayerStack (today live/armed/queued only); that is the
  one renderer change (a) would add, and it is not started.
