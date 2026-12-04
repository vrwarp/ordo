# 31 — In-flight byte budget (post-B1 plan; advisor, read-only)

Read at origin/claude/gallant-cray-w126y8 (same head as guidance 12). Nothing run. Builds on 12-memory.md (its
table of resident bytes and its PSS reader + bitmap counts are assumed, not repeated). F = one full frame of RGBA
at window size: 8.3 MB at 1080, 33.2 MB at 3840. F19 = one frame at the 1920 cap = 8.3 MB.

## 0. What is not known (say this in the plan before any design is locked)

The cause of the 3840 LO runaway and renderer crash is NOT recorded anywhere I could find (recovered-knowledge.md:35
and :176 name it, no note measures it; arm N's figures were "not obtained at head", recovered-knowledge.md:237).
A budget only bounds bytes it counts. Three candidate causes need three different fixes:
- (a) bitmaps posted to the render worker faster than it takes them (transfer inbox grows on a starved 2-CPU box):
  fixed by the budget only if "sent, not yet received" is counted (section 1, item 4);
- (b) bitmaps dropped without close(), freed only at GC (sawtooth that outruns GC at 33 MB each): fixed by close
  discipline, NOT by a budget;
- (c) window-size fallback rasters (3 x F = 100 MB per job, 12-memory table) plus SwiftShader textures being ordinary
  RAM in CI (332 MB fixed + 199 MB lazy): fixed by capping fallbacks at 1920 (section 3 step 1), no budget needed.
  So step 0 of the work is one report-only run of arm N at 3840 LO with the per-process PSS reader and the ledger
  counters below in observe-only mode, printing peak per category and which process died. Decide the rest from it.
  Do not promise the owner that "the byte budget fixes the crash" before that run.

## 1. What counts (one ledger, in the asset worker: it creates or passes every large allocation)

New `apps/output/src/byte-ledger.ts`, pure, no DOM. `reserve(cat, bytes) -> release()`; `total`, `peak`, per-category.

| #   | Category             | Bytes                                                                                                                                        | Reserved at                                                           | Released at                                                                                                              |
| --- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | file bytes in memory | blob.size when source is 'network' (asset.worker.ts:352) or when `.arrayBuffer()` is taken (:156); an OPFS-backed Blob not yet read counts 0 | before fetch (row's byte size if the row carries it, else on arrival) | decode done or failed                                                                                                    |
| 2   | decode in flight     | row w x h x 4 (header-checked, 12-memory finding 8)                                                                                          | before createImageBitmap (asset.worker.ts:259)                        | bitmap handed on or closed                                                                                               |
| 3   | raster surfaces      | surface + taken bitmap + over = up to 3 x raster size (asset.worker.ts:437, :1152)                                                           | job start                                                             | job end                                                                                                                  |
| 4   | in transit to render | bitmapBytes of every bitmap posted to the render port                                                                                        | at postMessage                                                        | on the render worker's receipt count (new cumulative `{t:'got', n, bytes}` on the existing port, once per frame at most) |
| 5   | images LRU           | `BitmapCache.bytes` (bitmap-cache.ts:56), read not reserved                                                                                  | -                                                                     | -                                                                                                                        |
| 6   | general decodes      | target w x h x 4 of each general-lane decode (pools, asset.worker.ts:191-194; 12 MP = 48 MB)                                                 | job start                                                             | job end                                                                                                                  |

Not in the ledger, and why:
- Render worker resident bitmaps (stacks + Q129 stand-in slots): structurally bounded (layers x 6, 12-memory A);
  reported, not admitted. The render worker sums `bitmapBytes` of what it holds and puts `cpuMB` in telemetry beside
  `gpuMB` (health.ts:23).
- GPU textures: fixed by window size (gpu.ts:553-555) plus lazy fade/over (gpu.ts:640, :678). Not admissible per job.
  They are a constant subtracted when the limit is derived (section 2). Check that `gpuMB` includes the lazy ones;
  if not, add them, else Diagnostics under-reports by up to 199 MB at 4K.
- Cache fill (link-core.ts:2050, concurrency 3; opfs.ts:245-369): bodies stream to OPFS, so memory is chunk buffers.
  Verify by reading opfs.ts that no path buffers a whole body (hash check included); if one does, it is category 1.
  Otherwise the fill gets a fixed 32 MiB allowance and a pause switch (section 3, step 5).

## 2. Limits per window size

Two numbers, both derived in one function `byteLimits(w, h, deviceMemoryGB)` with a unit test that fails when a
number changes (same rule as the plan's "test that fails when a bound changes").

- In-flight limit L (categories 1-4 and 6): `max(64 MiB, 5 x F)`.
  1080: 64 MiB. 1440: 74 MB. 3840: 166 MB. Reason: one window-size fallback is 3 F, one capped picture decode with
  its file is about 1.3 F19, and one bitmap in transit is up to F; 5 F admits exactly that and not a second fallback.
- Cache limit C (category 5): 256 MiB as today (bitmap-cache.ts:11), but 128 MiB when the window is wider than 1920
  or `navigator.deviceMemory <= 4`. Floor under pressure: 32 MiB (pinned keys are never evicted, bitmap-cache.ts:45).
- Derived ceiling for arm N (process tree PSS) = baseline at start of window + L + C + render worst case
  (12-memory table) + fixed GPU. About 0.75 GB at 1080 and 1.2 GB at 3840 with fallbacks capped (step 1); the test
  computes it from the same function, it is not a typed-in constant.
  Always-admit rule (no deadlock): a job is admitted whenever categories 1-3 and 6 are empty, whatever its size.

## 3. Where admission is checked, and what happens at the limit (ranked build order)

1. **Cap fallbacks and stand-ins at 1920 on wider windows, with `scale`** (12-memory findings 4 and 5). This removes
   the window-size term from every CPU category: 4K in-flight falls from 3 x 33 = 100 MB to 25 MB per fallback, the
   stand-in slots from 133 to 33 MB. It is the largest single saving and needs no ledger. Cost: text in a fallback is
   upscaled 2x on a 4K window. Owner question (below). Variant if refused: R1 fallbacks at window size, R2/R3 at 1920.
2. **PictureQueue start gate** (picture-decode.ts:251-260, beside the slot check at :258 and the live-rank check at
   :260): `if (!ledger.admits(cost(best))) { shed(); return; }`. Outcomes by rank:
   - R1 (live cue): never dropped, never errored. `shed()` first cancels WAITING R3 then R2 entries (they have
     reserved nothing, so this only clears the way), then trims the LRU to its floor, then waits for category 4 to
     drain. It starts at the latest when the one running job ends (always-admit rule). Meanwhile the existing +150
     path shows the cue's own stand-in (Q129). Scenario: 4K, rapid GO, ledger full -> the live cue shows its
     stand-in at +150, its picture when admitted; never the previous cue's picture.
   - R2 (next cue): deferred, stays waiting with its key and gen, starts when bytes free. If still waiting at its
     GO it becomes R1 by the link's normal re-send (dedupe by (kind, key), 12-memory finding 6, must be in first).
   - R3 (warm): deferred; dropped with a report `{t:'deferred', key, why:'bytes'}` when cancelled by shed so the
     link can ask again later. Never an error state, never a quarantine.
     **Never stale** is a property of the flip, not of the queue: a deferral must not extend `holdKey`
     (cue-flip.ts:113-138) and must not let an older picture satisfy a newer key. State it as an invariant with a
     test: for every flip, shown key is the live cue's picture, its fallback or its stand-in.
     Watchdog: a deferring worker still heartbeats; add a case to the watchdog test that a job deferred for longer
     than the dead threshold (5 s) does not count as a stall and does not consume the Supervisor restart budget
     (guidance 1 item 7).
3. **In-transit accounting** (category 4): the render worker posts the cumulative receipt count; the ledger releases
   on it. On a port swap or respawn (render.worker.ts:126-131) the ledger zeroes category 4 for the old port, and the
   new asset worker starts with an empty ledger. Until the old worker is gone two caches exist (12-memory A, +0.3 GB
   transient): the new worker starts with C = floor for its first 5 s.
4. **General lanes** (asset.worker.ts:191-194): same ledger, cost from the header size and the downscale target
   (bitmap-cache.ts:18 `downscaleFor`); under pressure the effective pool is 1. Pin `slots` and `pools` with a test.
5. **Link side** (lowest value, do last): the asset heartbeat carries `pressure: boolean`. While true the link sends
   no R3 warm work (link-core.ts:1199-1227) and pauses the cache fill between files (opfs.ts worker loop, :369); the
   fill resumes on the first heartbeat without pressure. C1 must already apply `screenFiles` (notes/D.md:6-32) so a
   screen never downloads 3840 copies (176 of 220 MB in D's synthetic deck); if that slipped out of B1 it is the first
   line of this work, ahead of everything here.

Behaviour summary at the limit: defer first, then show the cue's own fallback or stand-in, cancel only work nobody
is waiting on, never show another cue's bitmap, never raise an error for a deferral.

## 4. Diagnostics

- Asset heartbeat to the link gains `mem: { inflightMB, cacheMB, transitMB, limitMB, peakMB, deferred, shed }`
  (deferred and shed are counts in the last minute). Render telemetry gains `cpuMB`.
- `HealthReport` (health.ts:78) gains `memMB` (= inflight + cache + cpuMB + gpuMB), `memLimitMB`, `memWaited`.
- Diagnostics shows one row, plain words: "Picture memory: 212 of 400 MB. 3 pictures waited for memory in the last
  minute." No top-bar alarm (Q105.d: Diagnostics only; `PerfAlarm` at health.ts:199 is not extended). The numbers
  are the ledger's, so the row must say "pictures and slides being prepared", not total browser memory, which a
  page cannot read (health.ts:176 already says so for GPU).
- Bundle: the operator initial is at +7.4 % of 8 %, 3,079 B headroom (notes/phase0.md:18). The row goes in after
  B2 makes the card lazy (Q99.a), or into a lazy Diagnostics chunk. Have the worker print the bundle delta.

## 5. Tests

Unit (blocking, PR CI):
- Ledger property test: random reserve/release/cancel/error/respawn sequences; total never above L except under the
  always-admit rule; every reserve is released exactly once on ok, error, cancel, stall and port loss.
- PictureQueue with a fake ledger: R1 starts after shed; R2/R3 deferred, not errored; a deferred job starts when
  bytes free (no starvation); deferral does not post an error or a stall.
- `byteLimits` pinned values; `slots`/`pools` pinned.
- Mutations (each must go red): gate removed; R1 dropped instead of deferred; category 4 never released; deferral
  reported as error; cache floor ignored.
  End to end:
- Forced pressure (blocking, 1080, no-LO, PR CI): test mode sets L to 1 x F19. Paced Next over 30 cues plus 20 rapid
  GOs. Assert: every flip shows the live cue's picture, fallback or stand-in (zero stale, zero black), zero error
  states, `deferred > 0` (the gate really fired), and after the limit is restored the live picture arrives.
- Arm N at 3840 becomes blocking: remove 'N' from reportonly.ts:38 (J, K, L stay under Q108: they are timing, not
  memory), update reportonly.test.ts and the E-helpers mutation (notes/E-helpers.md:76-82). Assertions: process-tree
  PSS (12-memory reader) under the derived ceiling at every sample; no renderer or GPU process exit; ledger
  `peakMB <= limitMB`; bitmap counts balanced at quiescence; ring `dropped == 0` (recovered-knowledge.md:237 must be
  fixed first or N cannot be read at all). The 222-GO window must include rapid GOs, a jump, an edit, a picture
  error and one stall (12-memory finding 1), otherwise the gate never fires.
- This reverses Q114 for N only and is an owner decision; N at 3840 LO stays @nightly (not PR CI), blocking there.

## 6. Size and order

Two pull requests after B1.
- PR-A, observe only: ledger with counters but no gate, `cpuMB`, heartbeat `mem`, PSS reader and bitmap counts in
  arm N, the attribution run of section 0. About 450 lines with tests. No behaviour change, safe to land early.
- PR-B, enforce: step 1 (cap) and steps 2-4, Diagnostics row, forced-pressure e2e, N blocking at 3840, docs
  (29-prerender-and-limits.md limits table gets a row; health doc). About 700-900 lines with tests. Step 5 (link
  pause) only if PR-A's run shows the fill or R3 queue in the peak; else leave it out.
  Dependencies: 12-memory findings 2, 3, 6 and 8 fixed in B1 or first here (the gate re-sends and defers, which
  exercises exactly those paths); ring wrap fixed; `screenFiles` applied in C1.

## 7. Owner questions this raises (ask once, with defaults)

1. Fallback slides and stand-ins on a 4K window drawn at 1920 and scaled up (text slightly softer for the moments
   a picture is not ready), saving about 200 MB. Default: yes.
2. Arm N at 3840 on the LO hub becomes a blocking nightly check once PR-B lands (reverses Q114 for N). Default: yes.
3. If the section 0 run shows the crash is cause (b) or (c) alone, ship the cap and close fixes and keep the
   budget as counters only (PR-A), without the gate. Default: yes, the gate is added only if the run needs it.
