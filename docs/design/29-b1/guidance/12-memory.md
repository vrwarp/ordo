# 12 — Memory and bitmap lifetimes (advisor, read-only)

Read at origin/claude/gallant-cray-w126y8 38ee080. Not run; every finding is from reading. The link side (C1), the
stand-in slot (Q129) and arm N itself are not built yet, so findings 1-4 and 7 are "will go wrong unless", the rest
are in code that exists. Line numbers are of that head.

## A. Worst-case resident bytes, 2-layer cue (full-frame RGBA; 1080 = 8.3 MB, 4K = 33.2 MB)

Slots per layer in the render worker: live, armed, queued, incoming (stacks.ts:134-155) + 2 stand-ins (Q129: the
armed cue's and the live cue's). The engine keeps every CPU bitmap after upload (device-loss re-upload), so CPU and
GPU copies are both resident.

| Item                                                                                                      | 1080 window     | 4K window                                        |
| --------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------ |
| Render CPU, pictures only: 2 layers x (live+armed+queued) x 8.3 (1920 cap)                                | 50 MB           | 50 MB                                            |
| Render CPU, worst (fallbacks at window size, + incoming): 2 x 4                                           | 66 MB           | 265 MB                                           |
| Stand-in slots, 2 layers x 2, at window size                                                              | 33 MB           | 133 MB (33 MB if capped at 1920)                 |
| GPU textures, fixed: 5 layers x 2 at WINDOW size (gpu.ts:553-555)                                         | 83 MB           | 332 MB                                           |
| GPU lazy, never freed: fade 1/layer (gpu.ts:640), over 2/layer (gpu.ts:678), 2 layers                     | 50 MB           | 199 MB                                           |
| Asset worker: surface + taken bitmap + over, one fallback slot                                            | 25 MB           | 100 MB                                           |
| Asset worker: picture decode in flight (slot 1, pool 1) + file blob                                       | ~10 MB          | ~10 MB (42 MB with a lying 3840 file, transient) |
| Asset worker: images LRU (bitmap-cache.ts:11) + 2 general decodes of 12 MP photos (48 MB each, transient) | 256 MiB + 96 MB | same                                             |
| **Worst case, about**                                                                                     | **0.7 GB**      | **1.4 GB**                                       |
| Steady state, all pictures held, paced Next                                                               | ~0.45 GB        | ~0.7 GB                                          |

Points that follow from the table:
- The 1920 cap saves CPU bitmaps and upload time only. GPU textures stay window-size, so 4K carries 332 MB fixed
  whatever is decoded. Nothing wrong, but the PR text should not claim a 4x GPU saving.
- At 4K the fallback and stand-in paths, not the pictures, set the worst case (they draw at window size).
  "About two 1080 bitmaps" (plan line 316) is 133 MB at 4K for a 2-layer cue unless the stand-in is capped.
- Q114's byte budget is dormant; in-flight bytes are bounded only structurally (picture slot 1, fallback slot 1,
  general pool 2). That holds as long as nobody raises `slots`/`pools` (picture-decode.ts:121-124,
  asset.worker.ts:191-194). Pin both with a test that fails when the numbers change.
- A watchdog respawn has two asset workers alive for a moment (old one's 256 MiB cache not yet freed): +0.3 GB
  transient. Arm N's ceiling must either allow it or the stall case must be sampled apart.

## B. Findings, ranked

### 1. Arm N as designed cannot see a bitmap leak (HIGH, test honesty)

e2e/memsample.ts:2-4 says the reader is "a CDP or `performance` heap figure of the output page". ImageBitmap backing
stores are not JS heap, both holders are workers (not the page), and textures are in the GPU process. A leak of one
8.3 MB bitmap per GO (1.8 GB over 222 GOs) leaves the page heap flat: arm N green.
Also: a bitmap dropped without close() is collected at GC, so even an RSS reader shows a sawtooth the thirds-median
hides; only RETAINED bitmaps are true leaks, and those are countable.
Do:
- Reader = summed PSS (/proc/<pid>/smaps_rollup) of every Chromium child process (renderer + GPU; SwiftShader
  textures are ordinary memory there), from Playwright's launched browser pid tree. Not `performance.memory`, not
  `Performance.getMetrics`.
- Add a deterministic count beside the bytes: in test mode each worker counts bitmaps created / received / closed /
  transferred. At quiescence after the window: render `received - closed == held` and `held <= layers x 6`; asset
  `created - closed - transferred == cached`. This is what catches findings 2-5; bytes will not.
- The count check is cheap and exact, so run it in a BLOCKING arm too (Q at 3840, or the no-LO N), because N at
  3840 on the LO hub is report-only (reportonly.ts:38) and that is exactly where the scale path lives.
- memBounds growthRatio (memsample.ts:139-143): with a ~0.7 GB 4K baseline and ratio 1.2 it needs +140 MB between
  the thirds, i.e. about 1 MB per GO. It misses a leak per rare event (cancel, supersede, respawn, missing ack) and a
  tight-sprite stand-in leak. Meanwhile the 256 MiB LRU legitimately fills during the window and can trip it.
  Loop a small cue set so caches saturate inside `warmup`, and make the 222 GOs include rapid GOs, jumps, an edit,
  a picture error and one stall; a paced-Next-only window exercises none of the close paths.

### 2. Stand-in slot ownership: use-after-close (HIGH, not built yet)

Every stack closes what it evicts (engine.ts:92, stacks.ts:432, 460, 481). If the slot keeps its reference after
handing the bitmap to a stack, then: stand-in flips at +150, picture arrives and flips, the next arm evicts the
stand-in from the outgoing stack and closes it; a later watchdog flip for the same live cue offers the closed
bitmap -> `copyExternalImageToTexture` / `drawImage` throws InvalidStateError inside the frame loop.
Do: slot -> stack is a MOVE (slot nulled, needs a re-send to be used again), or the stack's `release` skips bitmaps
the slot owns. Pick one, and test it with a fake bitmap that throws on use after close and counts double closes.
The slot must also be emptied on `reset()` (stacks.ts:378), on engine teardown, on a superseding stand-in for the
same cue, and when a cue stops being armed or live. A.md:135-139 proposes "an ordinary offer under its own key":
that cannot work, a layer has one `expectKey` (stacks.ts:145), so picture and stand-in of the armed cue evict each
other.

### 3. Stand-in flip evicts a picture the link believes is held (HIGH, not built yet)

At +150 the stand-in has to enter the armed stack to flip. If P(N) landed at +149 (pictureHeld already posted,
cue-flip.ts:57-58) or N+1's arm is there, assigning over it closes it (stacks.ts:481). The link then waits for a
picture that is gone: stand-in stays up until the next GO.
Do: the displaced armed content goes to `queued` (if free or unprotected), else is released AND reported not held
so the link re-requests; test: picture arrives one tick before give-up -> picture shown, zero closed-while-wanted.

### 4. Stand-in at window size on a 4K window (MEDIUM)

133 MB extra (table), and on WebGPU the slot bitmap is uploaded only when it flips: 33.2 MB is four 8 MiB strips
(gpu.ts:105-112), so the "+150, at most one frame later" promise slips on 4K. Cap stand-ins at 1920 and send
`scale`, as for pictures (one strip: 8,294,400 < 8,388,608 bytes).

### 5. Picture delivered without `scale` (MEDIUM, exists)

asset.worker.ts:293-303 builds the content message with no `scale` and no `opaque`. render.worker.ts:159 passes
`a.scale` through, stacks.ts:488 makes undefined 1. On a 3840 window the 1920 picture draws 1:1 in the top-left
quarter. Canvas 2D has no scale at all yet (canvas2d.ts untouched; A.md says held). m17 should catch it once arm Q
exists; say so in C1's handover so it is not assumed done. Without `opaque` the full-frame picture also loses the
replace pipeline and the skip of the layers under it.

### 6. Same key twice in the picture queue (MEDIUM, exists)

picture-decode.ts:238 replaces a WAITING entry of the same key and ignores a RUNNING one and the job kind.
- Re-send while running (the link promoting R2 -> R1 at the GO): a second decode runs and delivers again. No leak
  (stacks.ts:221 or :481 closes one), but the armed copy is re-assigned, `ready` goes false (stacks.ts:500) and a
  flip due that frame waits for a second upload: a late flip from a duplicate.
- If C1 gives the fallback the same key as its picture (tempting, one flip key per layer), enqueueing the fallback
  silently drops the waiting picture, which "never reports" (picture-decode.ts:149): the link waits forever. And
  `cancel(keys)` (asset.worker.ts:1693-1694) cancels both.
  Do: dedupe by (kind, key); a re-send of a running, uncancelled key only updates rank. State in the contract that
  fallback and picture keys differ.

### 7. Late bitmap after a respawn has no generation (MEDIUM, C1)

`AssetToRender` content carries no `gen` (messages.ts:79-100); the link discards REPORTS by gen but the bitmap goes
asset -> render directly. Discard relies on the render worker replacing the asset port (render.worker.ts:126-131)
before the old worker's queued message is read. If the watchdog flips the stand-in before the port swap, an old
picture can still land and be held. Either order "ports" before the stand-in flip, or add `gen` to the content
message and drop mismatches (closing the bitmap).

### 8. Decode at file size before the cap check (LOW, exists)

asset.worker.ts:259 `createImageBitmap(blob)` has no resize; the cap is checked on the row (picture-decode.ts:131)
and on the result (:320). A lying file is decoded whole first (3840: 33 MB; larger files more) inside the one
picture slot, delaying a live R1 behind it. Read the header size before decoding (opaque.ts already reads the
first bytes) and refuse there.

### Checked and found sound

- Cancel of a queued, permit-waiting or mid-decode picture: lanes.ts:233-246, asset.worker.ts:237-243,
  picture-decode.ts:316-318. Closed exactly once; `tell` closes a second ok result.
- No render port: picture-decode.ts:325-334 and asset.worker.ts:1456-1459 close before throwing.
- Protected queue target and newcomer (stacks.ts:235-241), duplicate arm of the live key (:219-224), in-place fade
  end and drop (:392-419), promote (:428-456): each releases exactly the displaced bitmap; same-object guards are
  present. Double close of an ImageBitmap is harmless; the risk is only use after close (finding 2).
- A superseded cue's hold is released (cue-flip.ts:113-138); `holdKey` cannot pin a bitmap forever.

## C. Would arm N catch these?

| Finding                       | Arm N as specified                           | With PSS reader + counts              |
| ----------------------------- | -------------------------------------------- | ------------------------------------- |
| 2 use-after-close             | no (shows as a frame-loop error, not memory) | fake-bitmap unit test; e2e stall case |
| 3 picture closed while wanted | no                                           | count + "picture shown" assertion     |
| 6 duplicate decode            | no (no growth)                               | created count per key                 |
| 7 late bitmap                 | no                                           | only a dedicated respawn test         |
| retained leak per GO          | no (page heap)                               | yes, both                             |
| leak per rare event           | no                                           | counts yes, bytes no                  |
