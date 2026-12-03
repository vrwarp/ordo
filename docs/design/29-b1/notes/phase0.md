# B1 rebuild, track phase0: Phase 0 measurements (plan section 3 items 1-5)

Worktree /home/user/wt/phase0 (branch b1r/phase0), measurements from a detached scratch worktree with the measurement
patch applied. Base: claude/gallant-cray-w126y8 at 14a1c07 = main 4c712d2 plus the B1 docs only (no code change).
Machine: 4 CPUs, 15 GB, Node 22, Playwright 1.63.0 Chromium (WebKit not installed), LibreOffice 24.2.7.2, no hub
Chromium (pictures of many-point shapes off). Runs stamped from `date -u`, 2026-12-03 08:13Z to 09:08Z, every heavy run
under `flock /dev/shm/b1/heavy.lock nice -n 19`.

Commits: 0d52f66 tools/b1-phase0 (measurement spec, its own playwright config, summariser, instrument.patch); the
docs/design/29-b1 formatting commit before it (pnpm lint failed on the branch: biome formats markdown, the three B1
notes had no blank line after headings; text unchanged); this notes commit with the plan's section 9.

## Item 1: baselines

- Bundle check on main (`pnpm build` then `node tools/bundle-report.mjs --check`): PASS, exit 0. No Q126.
  - output: initial 186,355 B (gzip 56,174) against the baseline 185,256 B: +0.6 % of the +8 % budget (limit 200,076 B,
    headroom 13,721 B). Workers: asset 537,393 B, link 352,310 B, render 187,118 B (not in the budget).
  - operator: initial 599,976 B against 558,385 B: **+7.4 %** of +8 % (headroom 3,079 B); regular total +5.5 %; compact
    first load 321,586 B gzip (headroom 278,414 B under 600,000). The "+7.4 % of +8 %" of earlier rounds is the
    OPERATOR's figure (Q99.a), not the output's; the output has ample room, the operator almost none.
  - stage: initial 405,056 B, +1.0 %.
- e2e counts per CI shard (`ORDO_E2E_WEBKIT=1 pnpm e2e --list --shard=k/2 --project=chromium --project=webkit-ipad
  --project=webkit-ipad-portrait`; without ORDO_E2E_WEBKIT=1 the WebKit projects are not defined here): shard 1/2 = 93
  tests in 31 files (93 chromium); shard 2/2 = 93 tests in 39 files (67 chromium, 13 webkit-ipad, 13
  webkit-ipad-portrait). Total 186. ci.yml's comment still says 169 tests, 91/78: stale (Track E re-derives).

## Item 2: pptx-media.spec.ts:133 x20 on main (baseline)

Command: `pnpm e2e e2e/pptx-media.spec.ts:133 --project=chromium --repeat-each=20 --retries=0`, run twice.

| run            | CPUs           | result      | failing assertion (count)                                                                                                                                               |
| -------------- | -------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A 08:15-08:28Z | taskset -c 0,1 | 0/20 passed | L247 compositor 'webgpu' expected, got '2d' (16); L315 flip skew <= 100 ms (2: 179.5 ms, 11678.2 ms); L607 telemetry error "WebGPU device lost 3 times in a minute" (2) |
| B 08:28-08:38Z | 4, unpinned    | 0/20 passed | L247 (18); L315 flip skew (2: 215.5 ms, 11034.6 ms)                                                                                                                     |

- The 100 ms flip-skew assertion is line 315 (`expect(flipSkew).toBeLessThanOrEqual(SKEW_MS)`, SKEW_MS 100, 17 with
  ORDO_E2E_REAL_GPU=1), as the plan says; line 316 is the start skew.
- Of the 6 runs whose WebGPU window got a device and reached line 315, 4 failed the skew (179.5, 215.5, 11,034.6,
  11,678.2 ms) and 2 passed it (16.2, 13.7 ms; both then failed at L607 on repeated device loss).
- In THIS container SwiftShader WebGPU is mostly not acquired (34 of 40 runs fell back to Canvas 2D), so the rate is
  dominated by the environment, not comparable with round 8's "main 2/20". The Integrate x20 at head must run in the
  same container, same two commands, and compare per assertion (L247 share and L315 skews), not the pass count.
- Logs: scratchpad b1r/p0/pptx-main*.log and .json (not durable; the table above is the record).

## Items 3 and 4: fallback draw cost and worker load at 1080 (LO hub, taskset -c 0,1)

Main has no picture path, so the plain live draw of the slide is measured: it is exactly what B1's fallback draws.
Setup (tools/b1-phase0/measure.spec.ts): hub with LibreOffice and ORDO_PRERENDER=on, one output at `?res=1920x1080
&renderer=2d&test=1`, suite Chromium arguments, whole Playwright process (hub, browser) on CPUs 0,1. Synthetic deck: 30
slides, each one full-bleed photo plus 8 photo tiles (9 pictures, below the 16-picture stand-in cap) and a title; 60
noise photos made by ffmpeg. Phases per run: start; 40 paced jumps (GO to a cue neither armed nor warmed, every 1.5
s) = the cold fallback case; 25 paced Next (1.5 s); rapid Next and rapid jumps at 300 ms and at 150 ms (40 GOs each).
Per-job records from instrument.patch (every link<->asset message with performance.now and Date.now). Runs: 4 with
12 MP photos (4032x3024; runs 0, 1, 2, 9) and 2 with 3 MP photos (2048x1536; runs 20, 21). Summaries:
notes/phase0-summary-4032.txt and notes/phase0-summary-2048.txt (`node tools/b1-phase0/summarise.mjs run-*.json`).

### Fallback draw cost (item 3): link send -> picture delivered, cold live job at the GO

| photos                    | n   | p50     | p95     | p99     | max     | worker CPU busy p95 | sync draw (rasterMs) p95 |
| ------------------------- | --- | ------- | ------- | ------- | ------- | ------------------- | ------------------------ |
| 12 MP, paced jumps        | 153 | 1027 ms | 1322 ms | 1370 ms | 1424 ms | 45 ms               | 32 ms                    |
| 3 MP, paced jumps         | 78  | 587 ms  | 732 ms  | 754 ms  | 754 ms  | 54 ms               | 28 ms                    |
| 12 MP, rapid jumps 300 ms | 21  | 171 ms  | 1011 ms | 1199 ms | 1199 ms | 33 ms               | 26 ms                    |
| 3 MP, rapid jumps 300 ms  | 17  | 212 ms  | 454 ms  | 454 ms  | 454 ms  | 136 ms              | 134 ms                   |

The cold job's time is the image decode (createImageBitmap of each source photo, asynchronous, so not in busyMs):
a warm job decoding 9 photos takes 1041-1124 ms p50 (12 MP) and 640-1273 ms (3 MP). With the pictures prepared (the
usual armed case, paced Next): p50 22 ms, p95 189 ms, p99 507 ms (12 MP, n 100); p50 27 ms, p95 62 ms, p99 113 ms
(3 MP, n 50). The synchronous draw alone: p95 32-36 ms, max 170 ms.

**p95 at 1080 on 2 CPUs is far above 100 ms (1322 ms / 732 ms cold), so Q125 is raised** (stopAndAsk). Round 8's 137 ms
was a warm-ish figure; a photo-heavy cue whose pictures are not decoded cannot be drawn inside 150 ms on 2 CPUs.

### Worker load under GOs (item 4), per GO, link view (4 runs x 40 GOs per phase, 12 MP; 3 MP the same)

| phase                   | jobs sent / GO | warm jobs / GO | keys cancelled / GO | jobs in flight (max) |
| ----------------------- | -------------- | -------------- | ------------------- | -------------------- |
| paced Next 1.5 s        | 1              | 1              | 0-1                 | 1                    |
| paced jump 1.5 s        | 2              | 1              | 2 (max 3)           | 3 (max 4)            |
| rapid Next 300 / 150 ms | 1 (max 2)      | 1              | 2                   | 3                    |
| rapid jump 300 / 150 ms | 2              | 1              | 3                   | 4                    |

Job lengths (every answered job, 6 runs, n 670): worker run time (arrival minus queue wait to delivery) p50 182 ms,
p95 1161 ms, p99 1933 ms, max 2551 ms (12 MP); p50 79, p95 702, p99 1110, max 1362 (3 MP). 231 of 670 jobs ran longer
than 400 ms. Longest synchronous slice on the asset thread: p95 36-45 ms, p99 52 ms (12 MP) / 115 ms (3 MP), max 98.6 ms
(12 MP) / 169.5 ms (3 MP; a sync draw of 169.4 ms in rapid Next 150, and a warm prepare slice of 143.4 ms). Errors 0.

### Constants that follow

- Watchdog Q123 (120 ms heartbeat miss, 400 ms hard limit): **NOT confirmed by the data on main**. (a) A 400 ms hard
  limit on a job in flight would kill a healthy worker on most cold fallbacks: 231 of 670 jobs (and every cold
  photo-heavy live draw, p50 587-1027 ms) run longer, mostly waiting on asynchronous decodes while the thread is
  free. (b) A heartbeat posted from the asset thread misses 120 ms whenever one synchronous slice runs long: 2 slices
  of 670 jobs exceeded 120 ms (143.4, 169.5 ms) with 3 MP photos. Both numbers need either a different definition
  (hard limit on "no progress": no heartbeat AND no settle/slice event, rather than wall time in flight; slices
  capped below the miss time) or larger values. Owner decision, raised as Q128 (stopAndAsk); C1 and B must not pick.
- Flip ring (plan 1.4): measured peak 8 stall runs in one second (gaps > 25 ms coalesced), phase means 1.3-10.1
  records/s including 2 GO/flip records per GO; peak about 8 + 13.3 = 21 records/s at 150 ms GOs. Formula peak x
  window x 2: arm N's 222 GOs at 1.5 s is about 333 s -> 14,000 records; even the coalesced theoretical maximum (every
  other frame stalled: 30 runs/s, plus 13.3 GO records/s) gives 43.3 x 333 x 2 = 28,800. **65,536 records confirmed**
  (covers a 756 s window at the theoretical maximum). RING_STALL_MS 25 kept: at 60 Hz the frames seen were 52-61/s,
  max gap 100 ms.
- ADMIT_WINDOW_MS input (arm H decides the value at C1 M1): a next-cue warm job is 1 per GO, 0.6-1.3 s wall with
  synchronous slices up to 143 ms; a GO that lands on such a slice waits for it. The window must cover at least the
  longest non-preemptible slice (p99 52-115 ms, max 170 ms here) plus the decode-to-upload step that B1 adds.
- Link trace ring: per GO at most about 2 job + 1 warm + 3 cancel + 3 answers + 1 hurry messages, i.e. about 10
  trace records per GO plus the B1 kinds; a 4096 ring holds about 400 GOs, 65,536 is safe for N.

## Item 5: audit of main

1. Message types: the plan's premise "there is no single messages.ts" is WRONG. `packages/renderer/src/messages.ts`
   (416 lines) holds ToRender, AssetToRender, FromRender, AssetJob, JobRole, DrawingSwitches, WarmJob, ToAsset,
   AssetToMain, FromAsset; link-core.ts, asset.worker.ts, render.worker.ts import them from @ordo/renderer.
   host-protocol.ts holds MainToLink, LinkToMain, ChaosHooks only. Ownership effect: messages.ts is in packages/renderer
   (Track A's package by the plan's file list); T0 must add the B1 variants there (or in the new picture-contract.ts
   that messages.ts re-exports) and the owner list needs a line for it.
2. Stand-in: NOT resident in the render worker. The render worker only holds what the asset worker sent (bitmaps) or
   SRC_EMPTY / SRC_VIDEO content it can be told to flip without an asset job; it has no text or slide drawer. Every
   slide drawing, the stand-in included, runs in the asset worker. The host's hold canvas (main thread copy of the
   last frame) exists. So "flip the stand-in at +150 with no asset job" and "flip the stand-in on a stalled asset
   worker" are not possible on main as specified; raised as Q129 (stopAndAsk).
3. Workers, spawn and respawn: host.ts creates link, render, asset with a Supervisor (packages/client isolation.ts):
   heartbeat `startHeartbeat(scope)` every 250 ms from each worker to the MAIN thread (render: 50 ms), restart after
   no heartbeat for deadAfterMs (link 4000, render RENDER_DEAD_AFTER_MS, asset 5000 ms), restart budget then gaveUp;
   ports re-handed with `ports` after any restart. The link can ask the host for a restart (`restartWorker`, used for
   the render worker on "no frame for 3 s"); the same message can name 'asset'. There is no link-side heartbeat of the
   asset worker and no generation id on asset results today (the supervisor generation is the host's only).
4. Demo hub (apps/demo/src/hub.ts:654): answers `prerender: { state: 'off' }` (no `setting` field, unlike the real
   hub's `{ state, setting }` in apps/hub/src/routes.ts:664). Owner Q120 makes the demo follow the one switch: Track D.
5. Shell output window: apps/shell opens the output page from the hub (window.open features in policy.ts), so it runs
   apps/output main.ts resolution() unchanged (dpr x screen, 3840 cap today). No shell-side resolution code.
6. Link file fill: the link fills EVERY file of `state.resolved.files` (link-core.ts ensureFiles). goLive's
   slideFiles (packages/domain/src/goLive.ts ~602-620) adds the file of every prerender row of a pictured slide with
   no size filter, so with pictures on both the 3840 and the 1920 picture of every slide would be downloaded by every
   output. Track D step 2 / C1: the link skips rows above 1920 or the hub omits them from `files` (plan 1.1).
7. Lint on the branch: `pnpm lint` failed on the pushed B1 docs (format only); fixed in this track. 31 warnings remain
   (main's count).

## What stays open

- Q125 (fallback p95 above 100 ms), Q128 (watchdog numbers), Q129 (stand-in not resident): stopAndAsk.
- Item 6 (arm H) starts at C1 M1, not here.
- pptx-media x20 at head (Integrate) in this same container; WebGPU acquisition here is unreliable.
- The measurement covers the live draw on main; B1's own picture decode (1920 PNG/WebP) is not measured (no path).
