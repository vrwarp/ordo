# 32 - Venue GPU run (post-B1 real-hardware validation; closes Q109.b and rebuild-plan.md:212)

Read on origin/claude/gallant-cray-w126y8. Not verified: anything about real hardware (none here); the B1 arm specs
(H, I, L, E, Q, N ...) are not on the branch yet, so I name them by the plan's letters only.

## 0. What exists today (grep results) and what is broken about it

- `ORDO_E2E_REAL_GPU` exists, but it ONLY tightens bounds; it does not change how Chromium starts:
  - e2e/outputs.spec.ts:25,31 (skew 17 ms, late 50 ms, else 100 ms / unbounded), :104
  - e2e/pptx-media.spec.ts:39 and e2e/slide-media.spec.ts:37 (skew 17 vs 100 ms)
  - e2e/phones-live-load.spec.ts:22,168 (missed frames == 0 only then)
  - docs/design/23-testing.md:23,188 says "a run on a real GPU without the SwiftShader flag": nobody removes the flag.
    e2e/chromiumargs.ts:9-14 hardcodes `--use-angle=swiftshader --use-vulkan=swiftshader`, playwright.config.ts:45 uses
    it for every Chromium project, and Playwright's default is the headless shell (no display, no vsync).
    Scenario: owner runs `ORDO_E2E_REAL_GPU=1 pnpm e2e` on the venue PC -> still SwiftShader, headless, now judged by
    17 ms bounds -> fails for the wrong reason. The switch is unusable as it stands. No B1 code reads it.
- `pnpm --filter @ordo/renderer bench:venue` exists (packages/renderer/bench/venue.ts:10-34, gpu-venue.page.ts,
  venue.page.ts): adapter, upload at once and in strips, 5-layer compose, live run with a late flip per second,
  slide raster; budgets checked; JSON to `venue-results/<host>-<date>.json`. Procedure in
  docs/design/14-output-renderer.md "Measuring on venue machines" (about lines 1122-1175); its table has an empty
  "(venue PC, to be measured)" row. It has never been run on a GPU. It knows nothing of B1 pictures.
- `pnpm soak` exists (tools/soak/src/main.ts:1-20, headed by default, "run it on the presentation PC with a real
  GPU"). Pass = missed 0, longTasks 0, gpuLost 0, presented > 0 (report.ts:142). It launches Playwright's bundled
  Chromium (main.ts:190, no `channel`), with `--enable-unsafe-webgpu` and three anti-throttling flags, viewport
  1280x720. It records no compositor name, no upload ms, no GPU memory, no flip ring, no picture counters.
- The engine refuses a software adapter (engine.ts:219) unless `?renderer=webgpu` (switches.ts:56
  allowFallbackAdapter); 3 losses in 60 s demote to Canvas 2D for the session (engine.ts:376-378).
  UPLOAD_BUDGET_BYTES 8 MiB, UPLOAD_BUDGET_MS 4 (gpu.ts:115-116); sampler linear/linear (gpu.ts:483).
- Deployment says displays at 1920x1080 60 Hz, Chrome stable (docs/design/22-deployment.md:158-162). A 4K TV is
  outside that written setup, so the run also decides whether design/22 may say "4K allowed".

## 1. Ranked guidance

### R1 (highest). The first venue run needs NO new code and should happen before pictures are enabled at the venue

Three existing tools, in this order, on the real PC, physically at the PC:
1. `chrome://gpu` by hand (2 min): "WebGPU: Hardware accelerated", adapter name, driver date. Copy the page to a file.
2. `bench:venue` (10 min): the microbench row for design/14.
3. A rehearsal with the real outputs and the operator Diagnostics table (design/14 step 4; DiagnosticsPanel.tsx:166,178
   shows uploadMs and gpuMB per output, 'none (2D)' if fallen back), then download the operator log.
   This already answers the three biggest unknowns (is WebGPU acquired at all; is the strip upload within 4 ms; does the
   live run miss frames at 4K). Do not wait for the script of R3 to get these.

HARD RULE for the owner: not over Remote Desktop / remote-support tools. An RDP session on Windows commonly presents
a software adapter (Microsoft Basic Render Driver), which `isFallbackAdapter` turns into Canvas 2D: the run would
silently measure the wrong path. First line of every result must be adapter + `compositor`; a result with
`fallback: true` or compositor '2d' where WebGPU was wanted is "NOT RUN", never "passed" (same rule as
guidance/13-compositor.md:143).

### R2. Launch like the venue, not like the suite

The suite's flags hide exactly what the venue run is for. Each of these must be OFF in the venue run:
- `--use-angle=swiftshader --use-vulkan=swiftshader --enable-features=Vulkan` (the point).
- `--enable-unsafe-webgpu`: off first. If WebGPU is only acquired with it, that is a finding (design/22:162 "last
  resort, record it"), because the venue's own Chrome will not have it.
- `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows`
  (chromiumargs.ts:26-28, soak main.ts:194-196): real output windows get occlusion and background throttling. A venue
  run with them proves nothing about an output window half covered by the operator window on a one-screen setup.
- `--force-color-profile=srgb`: the TV's profile / HDR mode is part of what is tested (see risk G9).
- `--font-render-hinting=none`: irrelevant on Windows; drop.
- headless: must be headed, `channel: 'chrome'` (Chrome stable, what design/22 installs), window on the target
  display, fullscreen, in front.
  Exact proposal (a small post-B1 PR, test-infra only):
```ts
// e2e/chromiumargs.ts
export const REAL_GPU = process.env.ORDO_E2E_REAL_GPU === '1';
export const GPU_ARGS = REAL_GPU
  ? []
  : [
      '--enable-unsafe-webgpu',
      '--use-angle=swiftshader',
      '--use-vulkan=swiftshader',
      '--enable-features=Vulkan',
    ];
export const VENUE_ARGS = [
  '--autoplay-policy=no-user-gesture-required',
  '--use-fake-ui-for-media-stream',
  '--disable-popup-blocking',
];
export const CHROMIUM_ARGS = REAL_GPU ? VENUE_ARGS : [...GPU_ARGS, ...COMMON_ARGS];
// playwright.config.ts use: REAL_GPU ? { headless:false, channel: process.env.ORDO_E2E_CHANNEL ?? 'chrome' } : {}
```
plus: the four specs import `REAL_GPU` from chromiumargs.ts instead of re-reading the env (one definition), and a
guard in a global setup: with REAL_GPU, open one output, read telemetry; if the adapter is a fallback or compositor
is '2d', abort the whole run with "no hardware WebGPU: nothing was measured". Specs that pass `renderer=webgpu`
(allowFallbackAdapter) must drop that parameter under REAL_GPU so the production refusal path is the one exercised.
Pixel goldens and fidelity are EXCLUDED under REAL_GPU (real GPUs and ClearType differ; they are container-pinned by
the plan): `--grep-invert` them, do not re-record.
Bounds: replace the constant 17 ms by `frameMs + 1` with frameMs measured from the page's rAF interval (see G3:
a 4K TV on HDMI 1.4 is 30 Hz; 17 ms would be unpassable and 33 ms is the honest bound there).

### R3. What to run (matrix), cheapest decisive first

Hardware A "typical church PC": Windows 11, 4-core CPU with integrated graphics, 8 GB, Chrome stable, mains power.
Display 1: the 1080p projector/monitor. Display 2: a 4K TV over HDMI. Record for each: resolution, refresh (Hz),
Windows scale %, HDR on/off, cable/port (HDMI 1.4 vs 2.0). If a second machine is at hand (discrete GPU, or a Mac),
steps 1-3 only.

Compositor x size matrix for every measured step: {webgpu (default), `?renderer=2d`} x {default 1920 render,
`?res=3840x2160`}. Why 2D on a real PC: it is what the output falls to after 3 losses, and on real Chrome an
OffscreenCanvas 2D context is GPU-accelerated, so `drawImage(bitmap)` is itself a texture upload with NO strip
budget. CI's '2d' (software raster) says nothing about it. Scenario: 3 losses -> 2D -> first draw of a 1920 picture on
a 3840 canvas uploads it in one go -> possible long frame exactly on the fallback path. Only this run shows it.

| #   | Step                                                                                                                                                                                                                                                                                                                             | Tool                                                                      | Time      | Hands                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------- | ------------------------------ |
| 1   | Adapter and environment                                                                                                                                                                                                                                                                                                          | chrome://gpu + bench:venue header                                         | 2 min     | owner copies chrome://gpu      |
| 2   | Microbench                                                                                                                                                                                                                                                                                                                       | `bench:venue --channel chrome`, once cold, once after step 5 (thermal)    | 2 x 8 min | keep window in front, no mouse |
| 3   | Picture microbench (NEW case, R4)                                                                                                                                                                                                                                                                                                | bench:gpu `--case picture`                                                | 3 min     | none                           |
| 4   | B1 arms on the GPU, local no-LO hub on the PC: Q (compositor; blocking here), rapid-GO (Q109.b; blocking here), H and E (plain-GO lateness, pictures on vs `?picture=off`), I (pictureBlockedMs == 0; permit wait printed), L, liveSince/stall, and the four REAL_GPU specs (outputs, pptx-media, slide-media, phones-live-load) | `ORDO_E2E_REAL_GPU=1 pnpm e2e --project=chromium --grep @venue`           | 30-40 min | none; do not touch the PC      |
| 5   | Soak with a picture deck against the REAL hub (NAS), real output windows on both displays, 60 min, GO every 10 s, with a rapid-GO burst each 5 min                                                                                                                                                                               | `pnpm soak --hub ... --playlist <synthetic> --minutes 60` (+R5 additions) | 60 min    | none                           |
| 6   | Memory (arm N idea) at 3840: 30 min of picture GOs, GPU memory sampled                                                                                                                                                                                                                                                           | soak + Windows counters (R5)                                              | in step 5 | none                           |
| 7   | Device loss, by hand (R6)                                                                                                                                                                                                                                                                                                        | checklist                                                                 | 15 min    | owner                          |
| 8   | Eyes (R7)                                                                                                                                                                                                                                                                                                                        | checklist                                                                 | 10 min    | owner                          |

Not in the venue run: J, K and the 2-CPU LO-hub arms (they test the hub's CPU under LibreOffice; the hub is the NAS,
not this PC; the containers cover them), mutations, goldens, phones/WebKit projects.
Run counts: the 30-run acceptance of the plan is not affordable by hand. Venue: H x10 and L x10 (zero failures bounds
the rate at 26 %, plan line 155): state that bound in the result, do not call it the gate's confidence.
Tag: add `@venue` to the arms/specs above so one grep selects them; do not build a second config.

### R4. bench additions (the B1 paths bench:venue does not measure)

In packages/renderer/bench/gpu-venue.page.ts, a `picture` case, each figure p50/p95/max over 60 iterations:
1. Upload of one 1920x1080 decoded picture bitmap (8,294,400 bytes: just under the 8 MiB strip budget, so ONE strip
   and one frame; assert `framesPerUpload == 1`, a regression to 2 would be a real late-flip cause) : CPU ms of the
   call and done-minus-empty. Use a bitmap made as the asset worker makes it (`createImageBitmap` of an encoded
   file in a worker, the B1 decode options), NOT a canvas-made bitmap: a decoded bitmap may be CPU-backed while a
   canvas one is GPU-backed, and the two take different copy paths in the browser's GPU process.
2. The same bitmap composed onto a 3840x2160 target with the rect-uniform scale (plan line 18), GPU ms by timestamp
   query; and onto 1920 at scale 1.
3. Back-to-back: 10 different pictures armed 100 ms apart (rapid GO), report frames from each arrival to its flip
   and the longest rAF interval.
4. First-use cost: time from a fresh device to the first presented picture frame (pipeline/shader compile on a real
   driver; SwiftShader's figure is meaningless). This is the venue counterpart of Q113.a's printed first-GO number.
5. Device rebuild: `device.destroy()` with one live and one armed picture, ms until the next presented frame with
   the picture back (engine.ts:367 re-uploads every held bitmap; B1 raises how much is held).
   Add to bench:venue's verdict: 1 and 2 against the existing 4 ms budgets; 3-5 printed (no budget exists; R8 proposes).

### R5. soak additions (small, tools/soak)

- `--channel chrome` (default on win32/darwin), `--venue-flags` = R2's list instead of main.ts:193-197,
  `--res 3840x2160`, `--renderer 2d`, `--burst N` (N GOs 100 ms apart every 5 min), `--picture off` for the control.
- Per output, per second sample add: compositor, renderNote, uploadMs, gpuMB, rAF interval p50/max, and the B1
  counters as the arms read them (flip ring: late ms per GO and `dropped`; pictureBlockedMs; held/giveup/fallback
  starts). Report: late-flip ms p50/p95/max split picture cues vs plain cues; `compositor changed` events.
- Pass adds: compositor constant and equal to the expected one for the whole run; ring dropped == 0.
- A Windows side-car (PowerShell, started by the script): every 10 s
  `Get-Counter '\GPU Process Memory(*)\Dedicated Usage','\GPU Process Memory(*)\Shared Usage','\GPU Engine(*)\Utilization Percentage'`
  and CPU frequency/throttle (`\Processor Information(_Total)\% Processor Performance`) to CSV. Reason: guidance/12's
  PSS reader counts SwiftShader textures as process memory; on a real GPU the textures live in driver/shared GPU
  memory that PSS and `performance.memory` do not see. Arm N's container figure cannot be compared with a PC figure.
- Privacy: the report must not carry playlist/deck/cue names or text. Use a synthetic picture deck for anything
  committed (e2e/prerender-seed.ts / pptxdecks.ts generators); a run on a real sermon deck is welcome for realism
  but its files stay on the PC and only numbers are copied. Add `--anonymize` (cue ids -> indexes) and make it the
  default for `--out`.

### R6. Device loss on real hardware (by hand; the script only records)

Script: starts a recorder window on the operator that logs per output `gpuLost`, compositor, hold, the "GPU device
lost: <reason>; rebuilding" line (link-core.ts:2332), ms from loss to next presented frame; plays a picture cue and
keeps one armed. Owner performs, WAITING 90 s BETWEEN EVENTS (3 losses within 60 s demote to 2D for the session,
engine.ts:376-378, and would spoil the later events):
a. TV off, 10 s, on. b. HDMI unplug/replug. c. Win+L, unlock. d. Display sleep and wake (or Win+Ctrl+Shift+B,
the Windows graphics-driver reset: the cleanest real loss). e. Change the TV's resolution 4K -> 1080 -> 4K.
f. Scripted, last: a tab navigating to `chrome://gpucrash` three times within a minute, to see the demotion to 2D and
that pictures still show there.
For each: did a loss occur (many of a-e are not losses on a good driver: also a result), was the screen ever white
or black with content live (host.ts:926 black hold only before any frame), ms to picture back, compositor after,
did a GO pressed during the rebuild flip (guidance/13-compositor.md:75).

### R7. Eyes checklist (10 min, what no counter sees)

1080 picture on the 4K TV at default render and at `?res=3840x2160`: softness of text inside pictures, a seam or
dark/light line at the picture edge (clamp + linear), banding; fade between two pictures: tearing or a stepped
fade (vsync); a video cue under a picture cue: stutter; alpha video (design/14 already asks); colours against the
same picture on the operator's own monitor with the TV in HDR and SDR mode. A phone video at 240 fps slow motion of
a GO on both displays side by side is the only skew measurement between two physical displays: count frames.

### R8. Numbers and pass criteria

Blocking (the run "passes"):
1. Hardware adapter, compositor 'webgpu' on every output without `--enable-unsafe-webgpu`, for the whole run.
2. bench:venue: no figure over its existing budget (raster p95 10/30/12 ms; 4K strips CPU p95 and done-minus-empty
   p95 <= 4 ms; 4K compose GPU p95 <= 4 ms); R4.1 one strip, R4.2 <= 4 ms.
3. Step 4: every @venue arm green at retries 0 with the real-GPU bounds (skew <= frameMs+1, late <= 50 ms);
   rapid-GO: zero lost by classifyLost; pictureBlockedMs == 0; ring dropped == 0; H: no plain GO later than its
   bound in 10 runs with pictures on.
4. Soak 60 min: missed 0, gpuLost 0, lateFlips 0 (report.ts:142 as is), compositor constant.
5. Unperturbed runs: gpuLost == 0. R6: never white/black with content live; picture back after each loss.
   Printed, compared, not blocking (no budget exists; these runs set them): pictures-on minus `?picture=off` median
   flip lateness (expect < 1 frame; arm E's rank test if >= 15 windows a side); first-GO cost; device rebuild ms
   (proposed target <= 2 s, owner to confirm); GPU shared memory: plateau within 10 min and slope under 5 % over the
   last 30 min; bench cold vs after-soak (thermal) within 25 %; the '2d' column of the matrix.
   A 30 Hz display is reported as such and judged with frameMs 33.3: it is not a failure of the code, it is a
   deployment finding (use the HDMI 2.0 port or run that output at 1080p60, as design/22:158 already says).

### R9. Hand vs script

Owner once (about 30 min): install Node 22, pnpm, git; `git clone`, `pnpm install`, `pnpm build`;
`pnpm exec playwright install chromium` is NOT needed (channel chrome). Before each run: mains power, close other
programs, connect both displays at native resolution, sit at the PC (no RDP), start the script, hands off, then do
R6 and R7 when the script asks, and send the result folder.
Script `pnpm venue:gpu [--hub https://hub...] [--pin ...] [--quick]` (new, tools/venue/run.ts, about 150 lines,
orchestration only): preflight (Chrome present, power source, displays via `window.getScreenDetails()` or
`screen.*`, refuses when the adapter is a fallback) -> steps 2-6 in order -> prompts for 7-8 with y/n/notes ->
writes `venue-results/<machine>-<date>/{summary.md, bench.json, e2e-report.json, soak.json, gpu-counters.csv,
loss.json, eyes.json, chrome-gpu.txt}` and one line for design/14's table. `--quick` = steps 1-3 and a 10 min soak
(for the second machine, and for the repeat after a Chrome or driver update).
Later, better: the hub-served bench page design/14 already names as the follow-up (nothing to install). It can carry
R4 but not the arms; it does not replace this run, it replaces its repeats.

### R10. How results feed back

- Commit `docs/measurements/venue/<machine>-<date>.json` and fill design/14's venue row (the procedure's step 3);
  add the B1 columns (picture upload, scaled compose, first GO, rebuild ms, GPU memory plateau).
- Outcome -> action table to put in the plan:
  | Outcome                                           | Action                                                                                                                                                                                                                |
  | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | all blocking pass                                 | PR note "no real-GPU run" (guidance/19-docs-pr.md:188) and rebuild-plan.md:212 replaced by the row; Q109.b closed as "report-only on SwiftShader, blocking in the venue run"; 0.13.x may enable pictures at the venue |
  | upload over 4 ms                                  | lower UPLOAD_BUDGET_BYTES until within (design/14 step 3), re-run steps 2-3, record both                                                                                                                              |
  | webgpu fails, 2d passes                           | venue runs `?renderer=2d` with pictures on; file the driver finding                                                                                                                                                   |
  | pictures-on lateness > 1 frame vs off, or H fails | venue keeps `?picture=off` (the kill switch, switches.ts:50) / prerender off on the hub; the ring records of the failing GOs go back as the bug report                                                                |
  | 3840 fails, 1920 passes                           | design/22 keeps "1080p only"; `?res=3840x2160` stays an unsupported override                                                                                                                                          |
  | losses on a-e                                     | record which event; if the driver loses the device on TV power-cycle, design/22 gains "TV on before Chrome"                                                                                                           |
  | 30 Hz or mixed refresh                            | design/22 note; replace the 17 ms constants by measured frameMs (R2)                                                                                                                                                  |
- Every number that becomes a CI bound must name its machine row; SwiftShader bounds are not tightened from one PC.
- Repeat `--quick` after each Chrome major or driver update and before the first service with pictures.

## 2. B1 risks that only a real GPU shows (ranked by likelihood x damage)

G1. WebGPU not acquired at all (old iGPU driver, blocklist) -> the venue is on accelerated Canvas 2D, a path with
no strip budget and no CI coverage that resembles it. Likely on older church PCs.
G2. Upload cost. `copyExternalImageToTexture` (gpu.ts:1242) of a CPU-backed decoded bitmap crosses to the GPU
process and the driver; UPLOAD_BUDGET_MS counts only the worker's CPU time of the call, so a slow driver copy
shows as missed frames with `uploadMs` looking fine. Only done-minus-empty and the live missed count see it.
G3. Vsync and refresh. Headless has no display: every lateness figure so far is timer-paced. Real: 60 vs 59.94 vs
50 Hz, 4K at 30 Hz on HDMI 1.4, two outputs on displays with different refresh (skew between outputs up to one
frame of the slower), rAF of an occluded or backgrounded window. Any `FRAME_MS`-style 16.7 constant in a verdict
is wrong at 30/50 Hz.
G4. Device loss with pictures held: rebuild re-uploads all held bitmaps; with 1920 pictures live + armed that is
more bytes than before B1, in one burst, possibly outside the strip budget; GO during rebuild; three real
losses (a flaky HDMI link) -> silent demotion to 2D for the whole service.
G5. First-use compile: pipeline creation on a D3D driver at the first picture GO (the cold first GO that Q113.a
excludes from verdicts is the one the congregation sees).
G6. GPU memory on an iGPU: shared with system RAM, 8 GB machines; 3840 targets plus held pictures; invisible to
the PSS reader; exhaustion presents as device loss (G4), not as an exception.
G7. Throttling the suite switches off (occlusion, background timers) and thermal/power-plan throttling after an
hour (bench cold vs hot).
G8. Scale filtering: 1920 -> 3840 linear with clamp on a real sampler; Windows display scale (150-300 % on a 4K TV)
changes devicePixelRatio and so which path a default output takes: the default 1920 render scaled by the
browser's compositor vs `?res=3840x2160` scaled by ours. Measure both; they are different code.
G9. Colour: the suite forces sRGB; a TV in HDR or wide-gamut mode shows whether decoded pictures and the slide
raster agree in colour (a picture of a slide next to the same slide drawn live is the test).
G10. Hardware video decode with `importExternalTexture` (gpu.ts:976) beside picture uploads: contention on the
same queue; design/27:3602 already lists it as unverified.
G11. Timestamp queries may be absent or quantised on the venue adapter: GPU ms columns fall back to
done-minus-empty; the report must say which was used.

## 3. Order of work (post-B1)

1. Now, no code: R1 on the venue PC (owner, 30 min). 2. PR "venue run": R2 (chromiumargs/config/guard, @venue tag),
   R4, R5, R9 script, design/23:23,188 corrected to say what the switch really does. 3. The full run (2.5 h, one
   evening). 4. R10 commits. Until step 1 is done the PR text must keep "no run on a real GPU".
