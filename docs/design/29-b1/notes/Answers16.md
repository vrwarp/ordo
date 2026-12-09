# Answers16: O48 (Q170), arm J 3840's page-side gap traced; O50, fx3's row (2026-12-09)

Worktree /home/user/wt/Answers16, branch b1r/Answers16, from origin/claude/gallant-cray-w126y8 at 9d1bbe7. Commits:
ed130dc (O50: fx3's row in plan section 6), fdac0c3 (renderer: the Canvas 2D opaque draw is 'source-over', not 'copy';
its test case), f72a332 (mutation o48 and its plan row), dcd64c0 (ab16 and ab44 rebased onto the new draw), and these
notes with the release-notes entry. APP_VERSION unchanged (0.12.5). No test, bound or tolerance was loosened, skipped or
voided. Raw logs: scratchpad a16/ (per run `<tag>.out`, `<tag>.ps`, `<tag>.hub.log`; the measuring spec
a16/o48-drain.spec.ts and the experiment patches a16/exp\*.patch, none committed).

## 1. Where the time goes (arm J 3840, the switch on, at 9d1bbe7)

`CHROMIUM_KEEP_GL_SWITCHES=1`, `taskset -c 0,1`, heavy lock, `DEBUG=pw:api` (every Playwright call with the worker's own
timestamp), every output line stamped, the hub log, and every 2 s the CPU share and RSS of each process under the run
(a /proc sampler). Run J3840-sw, 00:18:19-00:37:14Z, 18.8 min, passed (report-only verdict `fail`: the hooked window lost
GO 4, hold 187.7 against 183.3 ms, O32).

| step                                                     | from (UTC)   | to           | took        |
| -------------------------------------------------------- | ------------ | ------------ | ----------- |
| plain window (30 GOs)                                    | 00:18:31     | 00:19:02.66  | 31 s        |
| its snap, `page.close`                                   | 00:19:02.667 | 00:19:02.688 | 21 ms       |
| `endService`, verdict, `goLive` (hub: 15 ms)             | 00:19:02.69  | 00:19:02.72  | 30 ms       |
| `browserContext.newPage` (the second output window)      | 00:19:02.722 | 00:27:44.539 | **521.8 s** |
| `goto`, cache ready, cue 0 shown (the output's prepare)  | 00:27:44.546 | 00:27:45.142 | 0.6 s       |
| hooked window (30 GOs), `page.close`                     | 00:27:45     | 00:28:16.285 | 31 s        |
| verdicts, then `browserContext.close` (fixture teardown) | 00:28:16.300 | 00:37:13.990 | **537.7 s** |

So the gap is neither the page's close (16-22 ms), nor the output window's teardown, nor the second window's prepare
(0.6 s): it is one call, the next `newPage`, and after the verdict the context's close. Through both, the hub logged
nothing (0 lines in the gap, 1 in the teardown), the Playwright worker sat at 0% (`do_epoll_wait`), the closed page's
renderer was gone, and the GPU process alone ran:

| span                           | GPU process CPU (2 pinned CPUs) | GPU process RSS                   | renderer | worker |
| ------------------------------ | ------------------------------- | --------------------------------- | -------- | ------ |
| plain window, 31 s             | 180%                            | 806 to 1019 MB                    | 8%       | 2%     |
| gap (`newPage` pending), 520 s | 195%                            | 1020 to 5906 MB, then 578 at once | (closed) | 0%     |
| hooked window, 30 s            | 186%                            | 463 to 897 MB                     | 7%       | 1%     |
| teardown, 535 s                | 195%                            | 979 to 5543 MB                    | (closed) | 0%     |

The GPU process's RSS fell from 5906 to 578 MB in the 2 s in which `newPage` returned. So the time is the GPU-process
queue drain: under `--use-angle=swiftshader` every canvas draw runs on SwiftShader in the GPU process; the output's
render worker presents 60 frames a second (telemetry: 1902 frames in 28 s, fps 60) and the GPU process, on two CPUs,
works about 17 times slower than that; what the page queued is executed after the page has closed, and a new page (its
GPU channel) or the context's close waits for it. Answers12 saw the same mechanism at 1080 (O41).

## 2. Comparisons (one run each, the same conditions)

| run                                | the windows                                    | gap: next `newPage` after a window's close                         | end       |
| ---------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ | --------- |
| arm J 3840, switch (J3840-sw)      | 2 x 31 s                                       | 521.8 s; teardown 537.7 s                                          | 18.8 m    |
| arm L 3840, switch (L3840-sw)      | 7 windows of 7-10 s (pictures, `?picture=off`) | after pictures 136.6, 116.1, 111.6 s; after off 39.4, 37.5, 35.7 s | timed out |
| arm J 1080, switch (J1080-sw)      | 2 x 34 s                                       | 121.6 s; teardown 126.1 s                                          | 5.2 m     |
| arm J 3840, no switch (J3840-nosw) | 2 x 32 s                                       | 0.03 s; teardown under 0.1 s                                       | 1.1 m     |

- Arm L 3840 with the switch ran past its 600 s test timeout in its seventh window's `newPage` (`Test timeout of
  600000ms exceeded`): the drains after its seven windows add up to about 9 minutes. The gate runs the 3840 arms without
  the switch (O41, tier 6), and fx3 no longer selects them (GateFix6); recorded, nothing changed.
- At 1080 the drain is about a quarter of 3840's: it scales with the pixels drawn per frame.
- Without the switch Chromium draws the canvases on the CPU in the renderer and the GPU process only composites: the
  output presents what it can (28 fps at 3840 on two CPUs) and nothing queues (0.1 s).

The cause in detail, with a measuring spec (scratchpad a16/o48-drain.spec.ts, not committed: one output window at
3840 on a fresh hub without LibreOffice, the arms' deck, 27-28 s, then the time the next blank page takes to open and
the GPU process's CPU seconds after the close; the switch on, two pinned CPUs, heavy lock):

| code and window                                               | `newPage` after close                 | GPU CPU-s after close |
| ------------------------------------------------------------- | ------------------------------------- | --------------------- |
| head 9d1bbe7, pictures, 30 GOs                                | 532.2 s                               | 1035                  |
| head, pictures, no GO (cue 0's picture shown 27 s)            | 527.5 s                               | 1029                  |
| head, `?picture=off`, 30 GOs                                  | 202.3 s                               | 390                   |
| main 4c712d2, 30 GOs                                          | 183.8 s                               | 355                   |
| main, no GO                                                   | 168.1 s                               | 325                   |
| main, each slide a full-bleed image under its text, no GO     | 292.6 s                               | 565                   |
| head `?picture=off`, the same full-bleed slides, no GO        | 293.2 s                               | 567                   |
| head, pictures, 30 GOs, no switch                             | 0.1 s                                 | 0                     |
| exp1: the stand-in canvas CPU-backed, 30 GOs                  | 549.9 s                               | 1068                  |
| exp2: and the pre-scale canvas CPU-backed, 30 GOs             | 464.9 s (missed 365 frames, 48.8 fps) | 901                   |
| exp3: the opaque draw 'source-over' in place of 'copy', no GO | 288.5 s                               | 566                   |

Reading:

- The drain is per frame, not per GO: with a picture on screen and no GO at all it is the same as with 30 GOs (527.5
  against 532.2 s). The GOs add GPU memory (peak 5.5 GB with GOs, 1.0 GB without: each GO's pictures and stand-ins,
  scaled to 3840, wait in the queue) but not time.
- Head's base path costs what main's does (`?picture=off` 202 against main 184 s; with full-bleed image slides 293.2
  against 292.6 s).
- A picture on screen cost 1.8 times a main slide with a full-bleed image (527.5 against 292.6 s). The canvases' backing
  was not it (exp1 no change; exp2 made the render worker scale on the CPU and miss 365 frames). The compositor's
  'copy' was: B1's pre-scaled picture is opaque and covers the frame, so the Canvas 2D compositor drew it with
  `globalCompositeOperation = 'copy'` (main's M7 path; main's slides do not reach it, the full-bleed slide included).
  With 'source-over' in its place (exp3) the picture costs what main's full-bleed slide does (288.5 against 292.6 s).
  Chromium's 2D canvas gives a 'copy' draw an extra pass over the whole canvas (it clears the canvas first); that is
  my reading of Chromium's canvas code, not traced in this build: the measurement is the evidence.

So one part is in the product and is fixed (section 3); the rest (about 290 s for 27 s of a full-frame image at 3840,
168-184 s for main's plain slides) is SwiftShader's own cost and main's alike, and goes in the PR's 'Decided by CI'
section (release-notes-draft.md).

## 3. The fix (failing-first) and the gap before and after

packages/renderer/src/canvas2d.ts: an opaque full-frame layer at full weight is drawn 'source-over' over the last frame,
not 'copy'. Nothing else changes: the clear and the layers under it are still skipped, the canvas is `alpha: false`, and
`opaqueLive` guarantees the bitmap covers the frame in whole pixels with alpha 1 (the asset worker marks a picture
opaque only from its file, `opaquePictures`), so every pixel is written as before. WebGPU (`replace-t`) is unchanged.
Comments in canvas2d.ts and stacks.ts, design/14 and design/27 (M7, "Clear") say so.

- Red first (the case changed before the product): canvas2d.sprites.test.ts "draws an opaque full-frame layer over the
  last frame (source-over, never copy) without the clear or the layers under it": `AssertionError: the composite mode at
  the opaque draw: expected [ 'globalCompositeOperation=', 'copy' ] to deeply equal [ 'globalCompositeOperation=', …(1) ]`.
  Green after; renderer canvas2d files 31 of 31.
- Mutation o48 (tools/mutations/o48.patch: 'copy' back): `o48  run 1  1/14  red, 1/14 failed, every Expect matched`,
  `mutation o48: red as expected, reverted`. Plan section 6 row added.
- ab16 and ab44 (the opaque draw's whole-pixel rect) no longer applied (their context named 'copy'): rebased, wording
  only. ab16: `run 1  3/14  red, 3/14 failed, every Expect matched`. ab44 (switch on, heavy lock, 02:20:55-02:21:03Z):
  clean tree `scaled-opaque: ok (ref 0.000% (max 1); 2d 0.000% (max 1); 2d vs ref 0.000% (max 1))`, mutant `MISMATCH
  ... 2d 78.218%`, probes `got 18,22,30 want 200,40,120`, `mutation ab44: red as expected, reverted`.
- Pixels unchanged: `golden:compositor` whole (switch on, heavy lock, to 02:27:08Z) exit 0, every case ok, the opaque
  ones included (`opaque-background`, `opaque-props-hides-below`, `opaque-fade`, `scaled-opaque`, `scaled-fractional`,
  `scaled-over-sprite`, `scaled-hole-over-sprite`: 2d 0.000%).

Before and after (built f72a332; the same conditions as section 1):

| run                                 | before (9d1bbe7)           | after (f72a332)         |
| ----------------------------------- | -------------------------- | ----------------------- |
| arm J 3840, switch: gap (`newPage`) | 521.8 s                    | 413.7 s                 |
| arm J 3840, switch: teardown        | 537.7 s                    | 398.3 s                 |
| arm J 3840, switch: whole test      | 18.8 min, hooked 1/30 lost | 14.7 min, 0/30 and 0/30 |
| drain spec, picture shown, no GO    | 527.5 s (1029 CPU-s)       | 308.0 s (600 CPU-s)     |
| drain spec, pictures, 30 GOs        | 532.2 s (1035 CPU-s)       | 415.0 s (806 CPU-s)     |

After the fix the GOs show in the drain (415 against 308 s): each GO's crossfade draws two full frames into the scratch
canvas and one to the screen, which the 'copy' frames had hidden. That is the base path's fade, as on main.

The 1080 arms without the switch (the gate's timing conditions), one run each, taskset 0,1, heavy lock: after
(dcd64c0, 02:34:44-02:37:39Z) J, K and L passed, every picture window 0 lost (L w0-w2 and hook 0/13, off 4, 6, 5 and
6/13; J 0/30 and 0/30; K 0/25 and 0/25; L's hooked holds 153.0-169.7 ms). Before (ed130dc, 02:38:14-02:41:25Z) the same
command: K passed; arm L's hooked window lost GO 10 (unseen) and arm J's hooked window lost GO 23 (hold 185.5 against
183.3 ms). One run each is not a rate: this says only that the change did not make the 1080 arms worse in this run;
the gate's tiers 4 and 5 judge them.

## 4. O50

Plan section 6 has fx3's row (arms J, K, L at 1080 on the hub without LibreOffice; the flip scheduled at the hub's now +
200 ms; J and K late, L lost; its Run selects the 1080 arms only, GateFix6).

## Checks

| what                                      | when (UTC)              | where                         | result                                                        |
| ----------------------------------------- | ----------------------- | ----------------------------- | ------------------------------------------------------------- |
| `pnpm typecheck`                          | 02:09Z (dcd64c0's code) | CPUs 2,3, nice 19             | exit 0                                                        |
| `pnpm lint`                               | 02:09Z                  | CPUs 2,3, nice 19             | exit 0 (31 warnings, as before)                               |
| tools/ (`vitest run tools/`)              | 02:12Z                  | CPUs 2,3, nice 19             | 48 files, 711 passed (ab16 and ab44 red before rebase)        |
| whole unit suite (`pnpm test`) at dcd64c0 | 02:41:50-03:00:18Z      | heavy lock, CPUs 2,3, nice 19 | exit 0; 629 files, 8020 passed, 1 skipped (the existing skip) |
| `biome check` of every changed file       | before each push        | CPUs 2,3                      | clean                                                         |

## Open items

None of this step's.

## Asks

None blocking. For the owner (non-blocking): the opaque draw's change touches main's M7 path ('copy' since
design/27); it is pixel-equal by the goldens and cheaper in this container. Its cost on a real GPU was not measured
(no GPU here); the venue bench (guidance 32) can confirm it.
