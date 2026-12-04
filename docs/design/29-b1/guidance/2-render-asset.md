# Guidance 2: renderer (Track A) and asset worker (Track B), second round

Read at origin/claude/gallant-cray-w126y8 38ee080, 2026-12-04 00:38Z-00:50Z. Read-only review; nothing was run.
Line numbers are from that head. Items are ranked, most important first. "Confirmed" = read in the code;
"risk" = follows from the design and needs a test to settle.

## 1. Bugs and risks in what is on the branch

1. **Confirmed: a live picture waits behind a blocked fallback slot.** apps/output/src/picture-decode.ts `pump()`
   picks the single most urgent waiting job and returns if that job's slot is busy. Scenario (rapid GO): GO1's
   fallback is running and awaiting a 12 MP photo decode; GO2 cancels it (a running job only unwinds when that
   decode settles), then queues fallback2 (R0) and picture2 (R1). `best` is fallback2, the fallback slot is busy,
   `pump` returns, and picture2 does not start although the picture slot is free. The picture (tens of ms) is
   delayed by the old fallback's decode (up to about 1 s): GO2 is late for no reason. Fix: pick the most urgent
   waiting job per kind, keeping the admission rule (no R2/R3 start while any R0/R1 waits). Test: fake host,
   fallback running and cancelled but not settled; enqueue R0 fallback + R1 picture; expect the picture started.

2. **Confirmed: the picture is sent without `scale`, without `opaque`, and is not decoded at `job.w` x `job.h`.**
   asset.worker.ts `decodePicture` calls `createImageBitmap(blob)` bare (line 259) and `deliver` (about line 295)
   posts only layer/key/kind/bitmap/cueIndex.
   - Wide window: a 1920 bitmap is drawn 1:1 in the top-left quarter of a 3840 frame.
   - Narrow window (for example 1280): the bitmap is wider than the frame; WebGPU cuts it at upload
     (gpu.ts 1138, 1167), Canvas 2D crops it. The sender must pass resizeWidth/resizeHeight and scale 1.
   - No `opaque`: every whole-slide picture goes through the blend path, with the clear and every layer under it
     drawn each frame. The opaque flag must come from data the link has (never guessed from the file type).
     Round-2 rule to pin in one helper with a table test: `scale = max(1, width / 1920)`; below 1920 decode at the
     window size. Also send the same `scale` on the stand-in if it is drawn at 1920 for a wider window.

3. **Ordering trap: `scale` must not be sent before the Canvas 2D change lands.** compositor.ts `opaqueLive`
   (94-108) already counts `b.width * s.scale`, but canvas2d.ts 154 still draws `drawImage(b, 0, 0, b.width,
   b.height)` in 'copy' mode. An opaque 1920 picture with scale 2 on Canvas 2D then shows a quarter-size picture,
   clears the rest of the frame and skips every layer under it. Land the canvas2d change and the digest re-record
   first (or in the same commit as the sender), and add an output-level test that fails on this combination.

4. **One digest re-record, one owner.** prerender-version.test.ts digests canvas2d.ts and also
   apps/output/src/decode.ts, pictures.ts and prepare/frame.ts. The Q128 50 ms caps on picture prepare will most
   likely touch those files, and a stand-in draw mode will touch the slide raster sources. If Track A re-records for
   canvas2d.ts while Track B edits prepare code, the two digests conflict and one of them is silently stale.
   Sequence it: all digested edits of round 2 (canvas2d scale, prepare slicing, stand-in draw mode) merge first,
   then one re-record commit on top. stacks.ts, cue-flip.ts, ring.ts and gpu.ts are not digested; keep the stand-in
   slot there.

5. **Confirmed: a key sent at a higher rank while it is already decoding is decoded twice.** picture-decode.ts
   `enqueue` replaces only a waiting entry of the same key. Scenario (the arm H shape): the next cue's picture
   (R2) is decoding, GO arrives, the link sends the same key at R1. The second entry waits for the single slot,
   decodes again, delivers again. Cost: one extra decode holding the only picture slot at live rank (blocks all
   R2/R3 admission), and a second offer of the armed key, which on WebGPU sets `ready = false` again
   (stacks.ts `assign`) and can push the flip one frame or more. Fix: if a running, not cancelled entry has the
   same key and hash, raise its rank and drop the newcomer. Test for both the single delivery and the rank.

6. **Confirmed: the replace-on-enqueue is by key only, not by kind.** `this.waiting.filter((w) => w.key !== e.key)`
   drops a waiting picture when a fallback with the same key is queued, with no report and no span. Whether this
   bites depends on C1's keys (not on the branch yet): if the fallback draws under the picture's key so the flip
   target is one key, the picture job vanishes and the link waits for a report that never comes. `cancel(keys)`
   has the same shape in both the queue and the lanes. Either make it (kind, key) or state in the contract that
   the two keys always differ, with a contract test.

7. **Risk: a hung read blocks pictures for good and the watchdog cannot see it.** `readFile` (asset.worker.ts
   343-358) has no timeout and cancel does not abort the fetch. It runs inside the serial 'picture' chain and the
   single picture slot. Scenario: the fill is still running, a next-cue picture is fetched from a slow hub; every
   later picture, the live one included, waits behind it. Under Q128 (a) the timer heartbeat keeps arriving, so
   the stall is never declared. The visible outcome is "every GO uses the fallback, silently". Add an abort signal
   tied to cancel plus a timeout that reports `unavailable`, and do the read before taking the serial slot.

8. **Risk: Q128 (a) as worded makes the 400 ms limit unreachable.** If a timer heartbeat counts as progress, then
   "400 ms with no progress" implies a missed heartbeat, which already fires at 120 ms. Pin the definition before
   C1 builds on it: I suggest the 120 ms miss means "thread blocked" (timer or slice beats), and job-level hangs
   (read, decode that never settles) are handled by explicit timeouts in the worker, not by the watchdog.
   `AssetBeat` has no reason field today (Track B noted this), so the link cannot tell a timer beat from progress.

9. **Risk: old-generation content reaches the render worker after a respawn.** `AssetToRender` content carries no
   `gen`. Messages already posted on the old asset port (a late fallback, an old picture) are delivered after the
   watchdog respawn and are offered into the stacks, where they can replace the stand-in in place or take the
   queue. Either close the old render-side port at respawn, or stamp `gen` on content and drop older ones (closing
   their bitmaps). Test: respawn with one content message in flight.

10. **Risk: `presented()` treats a stand-in flip as "superseded".** cue-flip.ts `presented`: a pending cue is `gone`
    when its layer's `flipKey` is no longer its key. Scenario: `flipCue` for the real target is acknowledged ok
    and waits (upload, or `at` ahead); the stall path then flips the stand-in on the same layer, which overwrites
    `flipKey` (stacks.ts `requestFlip`). The real cue is settled as gone, its hold is released, and its flip
    request is lost: the screen stays on the stand-in although the real picture is held. The link must re-issue
    the real `flipCue` after any stand-in flip, and the render side should not drop the hold. Unit test in
    cue-flip.test.ts.

11. **Risk: `ring.go` is written on every `flipCue`, including `missing` and (soon) stand-in flips.** One GO can
    then produce up to three `go` records and two `flip` records (missing, stand-in at +150, the real one). Arms
    that pair go and flip per cue will measure the wrong interval, and a stand-in flip at +150 can pass as the
    cue's flip. Add a record kind (or a flag) for stand-in flips and for retries, and update the ring-size
    derivation test (one or two more records per GO is still far under 65,536).

12. **Minor: `opaqueLive` compares a float product with `>=`.** `b.height * s.scale >= height` with
    `scale = width / 1920` is exact for the common sizes I checked by hand (2560, 3200, 3840, 5120), but one ulp
    short turns the opaque path off silently (blend path, no wrong pixels). Compare with a 0.5 px tolerance and add
    a table test of window sizes. Also decide what a non-16:9 window gets (1920 x 1200: the picture is anchored at
    0,0 and 120 px stay uncovered).

## 2. Stand-in slot (Q129 a): design holes to close before coding

1. **Single ownership of the bitmap.** Move the stand-in from the slot into the armed stack when it flips; never
   keep the same ImageBitmap in the slot and a stack. If the slot is evicted and closes a bitmap that is live,
   Canvas 2D `drawImage` throws on every frame and a WebGPU re-upload after device loss fails. Test with a fake
   bitmap that records `close` and a compositor fake that fails on a closed one: flip the stand-in, evict the
   slot, call `resetUploads`, draw.
2. **Slots are keyed by cue, not "latest".** After GO N+1 the armed cue is N+2; its stand-in must not evict
   N+1's until N+1's real target presents. With GOs every 150 ms three cues can be relevant; with two slots the
   oldest pending cue loses (it is superseded anyway). State the eviction rule and test it with 20 rapid arms.
3. **The stand-in must not evict a real target that is one frame from ready.** At +150, if the layer holds the
   real key but it is not `ready` (upload), wait; do not flip the stand-in over it. Flipping the stand-in goes
   through the armed stack and `assign` releases what is there, so check `protects()` for the real key first.
4. **Revalidation.** `flipCue` to a stand-in key must check the slot and answer `missing` if it is not there (the
   link then uses the hold image). `holds(realKey)` must stay false when only the stand-in is present; use a
   distinct key or a flag, not the picture's key.
5. **Lifetime events.** `reset()` (look or size change) releases the slots; `resetUploads` (device loss) keeps
   them; an asset respawn keeps them (this is when they are needed); a render worker respawn loses them, so the
   link needs a held report for stand-ins as it has `pictureHeld`.
6. **Stale text.** An edit of an armed cue must replace its stand-in; otherwise +150 shows the old text. Key the
   stand-in by the content version and add an assertion to the edit e2e. Never log the stand-in's text in traces.
7. **The +150 budget for a jump.** The live cue's stand-in must outrank its own fallback (it is the +150
   picture), must not take a photo decode permit or pins, and must not wait on a long font gate (`fonts$`).
   Measure GO to stand-in presented on the 2-CPU LibreOffice hub; it is a new hot path (one text raster plus an
   8 MB `transferToImageBitmap` per arm, per GO under rapid Next).
8. **Memory.** Two 1080 bitmaps are about 16.6 MB on the CPU side; on WebGPU the upload happens only at the
   flip. Optional: let the link drop a cue's stand-in once its real key is held.

## 3. 50 ms slice caps (Q128 a)

1. **The shared canvas.** asset.worker.ts has one module-level `canvas` with a `fresh` flag (131, 462, 1150),
   and the draw runs "measured, drawn, taken and sent in one turn" (1344-1354). If the draw is split into slices,
   a props job on another chain can call `surface()` between them and resize or clear the canvas mid-slide: a
   corrupted picture is sent. Either give sliced draws their own canvas, or keep the final draw as one slice and
   cap only the prepare steps. Phase 0 says the draw is p95 28-32 ms and the long slices (143-170 ms) are
   outliers: label slices (`onProgress` gets only a kind and a duration) and find which step they are before
   splitting anything.
2. **Work outside `slice` is not measured.** lanes.ts times only `fn` inside `steps.slice`. Synchronous work between
   awaits (structured clone, `transferToImageBitmap` if moved, OPFS reads, a single 12 MP `drawImage`) is invisible
   to the cap and to `longestMs`. Use the beat timer's own lateness (expected against actual) as the ground truth
   for the longest stretch without a yield, export it, and assert on it.
3. **A cap is only real if a single call fits.** One `drawImage` of a 12 MP bitmap cannot be split. Decode photos
   at the size they are used so the draw is close to 1:1.
4. **False kills are the cost to measure.** A false stall means a respawn, which loses decoded bitmaps and fonts
   and makes the next GO late. Print the respawn count and the largest beat gap in every arm; assert zero respawns
   outside the chaos arm, at taskset 0,1.
5. **Respawn and OPFS.** If the old worker held a sync access handle when terminated, the new worker's first
   read can fail until the lock is released. Extend the stall e2e: after the respawn, a picture read from OPFS
   succeeds (retry on that error).

## 4. Two-layer serial decode

- Fix a deterministic order (back to front) and require both keys held before `flipCue`; the latency is the sum.
- Head-of-line: with one slot, a non-preemptible R2 decode that started just before the GO delays both live
  layers. That is what ADMIT_WINDOW_MS is for; it is not in the worker (Track B's open item). Test: R2 running,
  GO with two layers; record the wait and assert the fallback race still wins within the bound.
- A cancel between the two layers leaves layer one's picture held as an orphan; confirm a later `expectFlip`
  lets it be evicted and its bitmap closed (count created against closed, as the 20-cancel microbench does).

## 5. Hot-path costs to measure

- Canvas 2D at 3840: a scaled `drawImage` of 1920 to 3840 on every frame of a crossfade; check stall runs in the
  ring during a fade on the software path.
- WebGPU: the upload stays at the bitmap's size (good: a 1920 picture is one strip set at 4K). Linear upscale on
  WebGPU and Canvas 2D smoothing differ slightly; the goldens need a tolerance or one reference per compositor.
- The stand-in draw per arm (section 2 item 7).

## 6. Tests, in the order I would add them

1. PictureQueue: picture starts while the fallback slot is blocked (1.1); rank raise instead of second decode
   (1.5); picture and fallback with one key (1.6).
2. Output-level: opaque picture with scale 2 on Canvas 2D covers the frame (1.3); sender table for scale and
   resize, including narrow and non-16:9 windows (1.2, 1.12).
3. cue-flip: stand-in flip does not lose a pending real cue (1.10); ring record kinds per GO (1.11).
4. stacks: stand-in slot ownership, keyed eviction, not over an uploading real target, reset against
   resetUploads (section 2 items 1-5).
5. Worker: read timeout and abort on cancel (1.7); content of an old generation dropped and closed (1.9); beat
   gap and respawn count printed per arm (section 3).

Not checked for lack of time: gpu.ts strip upload internals, ring.ts, link-core (C1 is not on the branch), the
worktrees of the round-2 workers.
