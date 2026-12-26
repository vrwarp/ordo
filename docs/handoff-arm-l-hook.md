# Handoff: arm L's hooked window loses 1 or 2 of 13 GOs on CI

> **Fixed (2026-12-24).** The lost-GO verdict blocks again: the
> `arm-l-hook-lost-go` entry and its `knownFailure()` wrapper are removed. The cause and the fix are in "Resolution"
> below; the rest of this document is the handoff as it was written, kept as the record.

## Resolution

**Cause.** Read from the two failing CI traces of run 51633999719 (`702f8ae6`, both hubs). Every lost GO has the same
shape, and no GO that was shown has it:

- The give-up asks for the stand-in's flip at +151 to +153 ms.
- The cue's own picture is held 11 to 12 ms later (+162 to +165 ms), before the stand-in's frame is drawn, and its
  flip is asked for at once. The first one or two GOs of the window are the ones where the picture lane is free, so
  the hooked 150 ms decode ends just after the give-up. That is why GO 0 and GO 1 were the ones lost.
- The stand-in's frame then flipped both (GateFix16: the picture as a cut). Since the copy-hold fix, `copyPending`
  uploaded the picture on that frame, as "what the due flip shows". On CI's runner an upload holds the render worker
  30 to 45 ms.
- The frame ended after the next GO (+180 to +184 ms), and the GO guard (O46) took the whole frame back. Neither the
  stand-in nor the picture was ever drawn: `unseen`.

**Fix.** The frame a stand-in flips on uploads nothing.

- `LayerStack.flipShowsBitmap` is false while a stand-in's flip is pending, so `copyPending` copies neither the
  stand-in nor the cue's picture on that frame. For the picture this is the fix. For a stand-in that no earlier frame
  copied it is no gain in time: it is drawn as it came, and that draw uploads it too (10 to 36 ms on 2 pinned CPUs,
  as its copy took).
- A real flip due on the same frame, whose content still waits for its GPU copy (`Compositor.copyWaits`), is held one
  frame (`LayerStack.flipBehindStandIn`, `RenderEngine.tickLayers`). The picture is copied and flips on the next
  frame, over a stand-in that was shown. A picture that needs no copy still flips on the stand-in's frame as a cut.
- Tests, red before the fix: `canvas2d.copy-hold.test.ts` (two cases) and `engine.copy-hold.test.ts` (two cases).

**Measured.**

- CI, nightly run 51666772356 on the fix (`7d874152`, by `workflow_dispatch`): all three jobs green. Arm L's hooked
  window lost 0 of 13 on both hubs (lo job 159709051816, no-lo job 159709051358, where the hold bound blocks: 0 of 13
  over). It is one run for each hub; before the fix 8 of 14 job runs lost a GO.
- Locally without load, 2 pinned CPUs on the LibreOffice hub and 4 CPUs on the other: the hooked window lost nothing
  in 36 of 37 and 10 of 10 runs. The one loss (GO 2, never drawn, successor at +199 ms) was not captured: that run
  had no diagnostics on, and unit suites were running on the machine's other two CPUs. In the 27 runs with
  diagnostics, all 351 stand-in flips were drawn, 8.5 to 9.8 ms (median) and at most 28.9 ms after they were asked
  for.

**After the merge (PR 83).**

- CI on the merged code: the hooked window lost 0 of 13 in 6 of 6 nightly jobs (3 on each hub).
- The one local loss was never captured, but a later one was (one CPU hog, an experimental upload order on), and is
  its likely cause: the GPU was behind, and drawing the stand-in held the render worker 95 ms, past the next GO. A
  stand-in needs one full-size upload before it can be shown; when no frame before its flip made it, the flip's own
  frame pays for it.
- The LibreOffice hub's jobs of other branches that hold PR 83 (8 jobs, to 2026-12-25 04:12Z): 0 of 13 lost in each.
- S7e (a window opened on a live pictured cue) failed in 5 of the 27 nightly jobs on the LibreOffice hub read (3 of 7
  on PR 76, 1 of 3 on PR 83, 1 of 17 on other branches), before and after PR 83. The traces read show the same kind
  of wait. Diagnostics on CI (run 51692171289, S7e 40 times): with no upload between the cue's first send and its
  first flip, the flip came within 71 ms (35 runs); with one, it came after 75 to 184 ms (5 runs). In the failing run
  the stand-in's copy took 84 ms (the window's first, 63 ms of it in `transferToImageBitmap`) and the picture's 39 ms,
  while the fallback, ready at 76 ms, waited behind both.
- Three scheduling changes were tried here for S7e and none is in the code:
  - no upload at all while a cue waits for its first flip: arm L's hooked window lost GOs in 3 of 14 local runs (the
    stand-in was never copied before its flip);
  - as that, but the waiting cue's stand-in copied 80 to 110 ms into the wait: S7e on CI failed 12 of 40 (a fallback
    later than 80 ms waited behind the copy);
  - as that, but the stand-in copied early as today, so only the picture's copy waits: on one CI runner, each window
    at random with the change or without (run 51703426055, S7e 90 times), 3 of 37 failed with it and 5 of 44 without,
    first flip median 72.3 against 66.2 ms. No difference that 81 windows can show.
- PR 86 (`d67eeac0`) is the fix on main: a stand-in waiting in its slot is not copied once its cue's GO has come
  (`LayerStack.standInAwaitsSlide`), so the fallback no longer waits behind that copy. A stand-in the give-up shows is
  drawn as it came. Pictures are copied as before. Nightly run 51729428771 on its code: S7e's first flip at 116.3 ms,
  the hooked window 0 of 13 lost on both hubs (one run for each).
- What to watch: in arm L's hooked window every cue is a jump, so with PR 86 its stand-ins are drawn with no GPU copy,
  and that draw holds the render worker while the GPU is behind (see the later local loss above). If that window
  loses GOs again, look there first. A stand-in needs one full-size upload before it can be shown; making it off the
  render worker's thread, or making the stand-in smaller, would end that. Both are design changes.

No rule in "Rules" was changed. Arm L 3840 is unchanged (report-only, O32): 6 and 7 of 13 lost in its hooked window
in that run.

## Original handoff

This document is self-contained. It was written at `702f8ae6` (the head of PR 76, vrwarp/ordo) on 2026-12-24.
Nothing here needs the machine it was written on: every log line that matters is quoted, and the instrumentation
patches are inline.

If, by the time you read this, the test prints a warning and passes instead of failing (the owner asked for that
until this is fixed), the failure underneath is the same: look for the `arm L hook pictures: N/13 lost` line in the
job log. The goal is a hooked window that loses nothing on CI, with the test blocking again.

## The test

- File: `e2e/prerender-arms.ts`, the arm L block (`nightlyAt(res)(...)`, about line 1807 at `702f8ae6`). It is
  shared by two specs: `e2e/prerender.spec.ts` (hub without LibreOffice) and `e2e/prerender-lo.spec.ts` (hub with
  LibreOffice).
- Title: `arm L: rapid GOs: none lost, the residue against ?picture=off bounded @nightly`. The same block also
  defines `arm L 3840: ...` (`@nightly @w3840`), covered below as a possibly related symptom.
- CI: workflow `.github/workflows/nightly.yml`, job `arms`, which runs on PRs too:
  - `Picture arms @nightly (lo)`: `e2e/prerender-lo.spec.ts`, pinned to 2 CPUs (`taskset -c 0,1`).
  - `Picture arms @nightly (no-lo)`: `e2e/prerender.spec.ts`, all 4 CPUs of the runner.
  - Both run `pnpm e2e --project=chromium --grep '@nightly(\s|$)' --retries=0 --forbid-only <spec>`. The
    `nightly-<hub>` artifact (traces, `test-results`, the HTML report) is kept 14 days.

### What arm L does

Three plain windows (w0, w1, w2), then one hooked window. In each, Next is pressed through all 13 cues 170 ms apart
(`L_GAP_MS`), once with pictures and once with `?picture=off` (sequential windows), and the two sides are compared.
The plain windows pass on CI every time; only the hooked window loses GOs.

### What the hooked window does differently

- Every GO is a jump of two: cues `2, 4, 6, 8, 10, 12, 1, 3, 5, 7, 9, 11, 13`, 170 ms apart (the last one held for
  `STANDIN_REPLACE_MS + 500`). So no cue is the armed one before its GO, and no picture is prepared ahead.
- Before the window, two chaos hooks are set: `pictureDelay(JK_DECODE_MS = 150, 'decode')` (each picture decode
  starts 150 ms late) and `fallbackDelay(L_FALLBACK_DELAY_MS = 250)` (the fallback is held 250 ms).
- So every GO is shown by its **stand-in** at the 150 ms give-up: neither the picture nor the fallback can be ready
  by then. A GO is **lost ("unseen")** when it is never drawn with pictures, although the `?picture=off` side drew
  it. That means the stand-in did not reach the screen before the next GO superseded the cue, about 170 to 200 ms
  later.
- The hooked window's verdict:
  - Every lost GO fails the arm.
  - The 183.3 ms stand-in hold bound blocks on 4 CPUs only. On fewer, it is report-only (O37, Q164,
    `hookedStandinHolds` in `e2e/reportonly.ts`), but an unseen GO still blocks.
  - At least one stand-in must be shown, or the arm is void: `void: the hooked window showed no stand-in (O22 not
    reached)`.

### How to run it locally

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm exec playwright install --with-deps chromium
# The LibreOffice hub, as the lo job runs it (2 pinned CPUs; needs libreoffice-impress installed):
CHROMIUM_KEEP_GL_SWITCHES=1 CI=1 taskset -c 0,1 pnpm e2e --project=chromium --retries=0 --reporter=list \
  --repeat-each=10 -g 'arm L: rapid GOs' e2e/prerender-lo.spec.ts
# The hub without LibreOffice, as the no-lo job runs it (all CPUs):
CHROMIUM_KEEP_GL_SWITCHES=1 CI=1 pnpm e2e --project=chromium --retries=0 --reporter=list \
  --repeat-each=10 -g 'arm L: rapid GOs' e2e/prerender.spec.ts
```

- `-g 'arm L: rapid GOs'` picks the 1920x1080 arm only. The CI set is `--grep '@nightly(\s|$)'`.
- Earlier local runs used `CHROMIUM_KEEP_GL_SWITCHES=1 CI=1`, as above.
- To add CPU load, run a hog on the same CPUs: `taskset -c 0,1 python3 -c 'while True: pass' &`.
- **It barely reproduces locally.** On a 4-CPU box:

  | Code                            | Hub, CPUs              | Lost GOs     |
  | ------------------------------- | ---------------------- | ------------ |
  | `73d641b8`                      | LO, 4 CPUs, x20        | 0 in 20 runs |
  | `73d641b8`                      | LO, 2 pinned CPUs, x10 | 1 in 10 runs |
  | `73d641b8`                      | no-LO, 4 CPUs, x10     | 0 in 10 runs |
  | `883cf409` (stand-in queue fix) | LO, 2 CPUs, x10        | 0            |

  The one local loss was a different kind from CI's: the stand-in flip was sent at +154 ms and the next GO came at
  +167.6 ms, before the next frame. Use the CI traces (see "Suggested next steps").

## CI history (PR 76)

Job ids are under `https://github.com/vrwarp/ordo/actions/runs/<run>/job/<job>`. "Hook lost" is the hooked window's
count from the `arm L hook pictures: N/13 lost` line. Confirm with `gh api
repos/vrwarp/ordo/commits/<sha>/check-runs` (REST; GraphQL is refused in these sessions).

| Commit     | What it added                                | Nightly run | lo job: hook lost                                 | no-lo job: hook lost                                                          |
| ---------- | -------------------------------------------- | ----------- | ------------------------------------------------- | ----------------------------------------------------------------------------- |
| `b8c4b7ea` | (before the three fixes)                     | 51560659617 | 159354816888: **1/13** (GO 8, cue 5)              | 159354816800: **3/13** (GO 0, 10 and 11)                                      |
| `403271f7` | merge of the armed-picture resend `2bd8d14a` | 51571283333 | 159390354542: 0/13 (job red on other arms)        | 159390354985: 0/13                                                            |
| `1be6b0eb` | (unrelated merge)                            | 51588360546 | 159447445524: **1/13** (GO 5, cue 12)             | 159447445025: **1/13** (GO 0, cue 2; the job was canceled later, after arm L) |
| `73d641b8` | (unrelated merge)                            | 51596341238 | 159474063429: **1/13** (GO 4, cue 10)             | 159474064223: **1/13** (GO 2, cue 6; the job was canceled later, after arm L) |
| `f59cf24e` | merge of the copy-hold fix `22fa5893`        | 51610504716 | 159521481099: 0/13                                | 159521481769: 0/13                                                            |
| `cc9bf667` | (a golden)                                   | 51619442752 | 159551311406: 0/13 (job red on arm L 3840, below) | 159551311833: 0/13                                                            |
| `702f8ae6` | merge of the stand-in copy queue `883cf409`  | 51633999719 | 159600035934: **2/13** (GO 0 and GO 1)            | 159600036228: **1/13** (GO 0)                                                 |

- That is 8 of the 14 job runs; every one of them reached the arm (the two canceled no-LO jobs were canceled
  after arm L had run and failed). The rate did not visibly change across the three fixes: losses before them
  (`b8c4b7ea`) and after all three (`702f8ae6`).
- The lost GO is not always the same one: GO 0, 1, 2, 4, 5, 8, 10 and 11 have each been lost. GO 0 was lost in 4
  of the 8 failing job runs (`b8c4b7ea` no-LO, `1be6b0eb` no-LO, and both `702f8ae6` jobs).
- The no-LO job runs on 4 CPUs, where the hold bound blocks, and it lost GOs too. So this is not only the 2-CPU
  tail that O37 made report-only.

### Log excerpts

Timestamps are stripped. The per-GO records are `GO <n> cue <c>: <class>, flip +<ms> (<what>), successor +<ms>`,
measured from the GO.

`1be6b0eb`, lo job 159447445524:

```text
arm L hook pictures: 13 GOs: 1 ok, 11 stand-in only, 0 superseded-unseen, 1 lost (0 late, 1 unseen, 0 stale), 0 excused by lag/timer
  arm L hook pictures GO 0 cue 2: standin, flip +161.7 ms (standin), successor +190.6 ms; 1 stalled frames (+1 runs at the edges)
  arm L hook pictures GO 1 cue 4: standin, flip +169.2 ms (standin), successor +187.0 ms; 0 stalled frames (+1 runs at the edges)
  arm L hook pictures GO 2 cue 6: standin, flip +167.4 ms (standin), successor +183.0 ms; 0 stalled frames (+2 runs at the edges)
  arm L hook pictures GO 3 cue 8: standin, flip +166.6 ms (standin), successor +183.1 ms; 0 stalled frames (+1 runs at the edges)
  arm L hook pictures GO 4 cue 10: standin, flip +166.9 ms (standin), successor +189.1 ms; 0 stalled frames (+1 runs at the edges)
  arm L hook pictures GO 5 cue 12: unseen (LOST), never drawn, successor +197.3 ms; 0 stalled frames (+2 runs at the edges)
  arm L hook pictures GO 6 cue 1: standin, flip +165.6 ms (standin), successor +181.1 ms; 0 stalled frames (+2 runs at the edges)
  ...
  arm L hook pictures GO 11 cue 11: standin, flip +156.3 ms (standin), successor +185.8 ms; 0 stalled frames (+1 runs at the edges)
arm L hook: stand-in holds against 183.3 ms on 2 CPUs: REPORT-ONLY (O37 (Q164): arm L's hooked window below 4 CPUs, the 183.3 ms stand-in hold is report-only (the 2-CPU tail is a known limit)); 0 of 12 over, 0 reported only
arm L hook: 11 GOs shown only by their stand-in (off: 0); stand-in replaced within 2000 ms while live: ok
arm L hook: 12 stand-ins (1 replaced)
arm L: FAIL (fail)
  arm L w0 pictures: 0/13 lost, off 0/13
  arm L w1 pictures: 0/13 lost, off 0/13
  arm L w2 pictures: 0/13 lost, off 0/13
  arm L hook pictures: 1/13 lost (1 unseen), off 0/13
```

`73d641b8`, lo job 159474063429:

```text
arm L hook pictures: 13 GOs: 1 ok, 11 stand-in only, 0 superseded-unseen, 1 lost (0 late, 1 unseen, 0 stale), 0 excused by lag/timer
  arm L hook pictures GO 3 cue 8: standin, flip +171.7 ms (standin), successor +192.8 ms; 0 stalled frames (+1 runs at the edges)
  arm L hook pictures GO 4 cue 10: unseen (LOST), never drawn, successor +198.8 ms; 0 stalled frames (+2 runs at the edges)
  arm L hook pictures GO 5 cue 12: standin, flip +164.7 ms (standin), successor +209.9 ms; 0 stalled frames (+2 runs at the edges)
arm L: FAIL (fail)
  arm L hook pictures: 1/13 lost (1 unseen), off 0/13
```

`702f8ae6`, lo job 159600035934 (after all three fixes):

```text
arm L hook pictures: 13 GOs: 1 ok, 10 stand-in only, 0 superseded-unseen, 2 lost (0 late, 2 unseen, 0 stale), 0 excused by lag/timer
  arm L hook pictures GO 0 cue 2: unseen (LOST), never drawn, successor +184.4 ms; 1 stalled frames (+1 runs at the edges)
  arm L hook pictures GO 1 cue 4: unseen (LOST), never drawn, successor +192.9 ms; 0 stalled frames (+2 runs at the edges)
  arm L hook pictures GO 2 cue 6: standin, flip +160.1 ms (standin), successor +200.1 ms; 0 stalled frames (+2 runs at the edges)
  arm L hook pictures GO 3 cue 8: standin, flip +158.8 ms (standin), successor +182.7 ms; 0 stalled frames (+2 runs at the edges)
  ...
  arm L hook pictures GO 11 cue 11: standin, flip +168.3 ms (standin), successor +182.3 ms; 1 stalled frames (+1 runs at the edges)
arm L hook: stand-in holds against 183.3 ms on 2 CPUs: REPORT-ONLY (O37 (Q164): ...); 0 of 11 over, 0 reported only
arm L hook: 10 GOs shown only by their stand-in (off: 0); stand-in replaced within 2000 ms while live: ok
arm L: FAIL (fail)
  arm L hook pictures: 2/13 lost (2 unseen), off 0/13
```

`702f8ae6`, no-lo job 159600036228 (4 CPUs, the hold bound blocking):

```text
arm L hook pictures: 13 GOs: 1 ok, 11 stand-in only, 0 superseded-unseen, 1 lost (0 late, 1 unseen, 0 stale), 0 excused by lag/timer
  arm L hook pictures GO 0 cue 2: unseen (LOST), never drawn, successor +180.5 ms; 0 stalled frames (+1 runs at the edges)
  arm L hook pictures GO 1 cue 4: standin, flip +153.3 ms (standin), successor +186.0 ms; 0 stalled frames (+2 runs at the edges)
  ...
arm L hook: stand-in holds against 183.3 ms on 4 CPUs: BLOCKING; 0 of 12 over, 0 reported only
arm L hook: clock schedMs max 0.0 p50 0.0 over 14 GOs, rttMs 2/1
arm L: FAIL (fail)
  arm L hook pictures: 1/13 lost (1 unseen), off 0/13
```

`cc9bf667`, lo job 159551311406 (the pass):

```text
arm L hook pictures: 13 GOs: 1 ok, 12 stand-in only, 0 superseded-unseen, 0 lost (0 late, 0 unseen, 0 stale), 0 excused by lag/timer
arm L hook: stand-in holds against 183.3 ms on 2 CPUs: REPORT-ONLY (...); 0 of 13 over, 0 reported only
arm L: pass
```

What these show:

- Across all 14 job runs, every stand-in that was shown flipped at +152 to +178 ms, inside the 183.3 ms bound. The
  give-up timer was at most 4.7 ms late (`timer late` in the `arm L hook GO <n>` hold lines), and the hub clock was
  not involved (`schedMs max 0.0` in every job).
- A lost GO is all or nothing: its stand-in never reaches the screen before the successor GO at +179 to +199 ms.
- The loss is often at the first GO of the window (GO 0, in 4 of the 8 failing job runs) or right after it.

## Diagnosis so far

### The loss traced at `1be6b0eb` (render worker blocked by GPU copies)

From the CI trace of run 51588360546 (the lo job's arm L `trace.zip`, the hooked window's snapshot), for GO 5 /
cue 12. Times are ms from the GO.

- +0.3: fallback 30, picture 31 and live stand-in 32 are sent.
- The armed stand-in of cue 11 (job 28) had started just before this GO reached the asset worker. It ran +1.1 to
  +18.6. The live stand-in 32 ran +19.0 to +35.1.
- The render worker's held reports came in this order:
  - +61.9: the previous GO's live picture (cue 10, job 26). It had ended 3.8 ms before this GO.
  - +106.1: the armed stand-in 28.
  - +151.8: the live stand-in 32, 116.8 ms after its draw ended.
- +150.9: the give-up fires with `shown: 'none'`. The stand-in's held report came **0.9 ms too late**, so the give-up
  had nothing to show.
- The next GO came at +197.3, so cue 12 was never drawn.

Why the reports were late: the render worker was blocked by GPU copies made on arrival (`GPU_UPLOAD_ON`).

- In the hooked window, every picture or stand-in held report came at least 44.3 ms after the one before it. The
  gaps sit on a 44.3 to 46 ms floor.
- Fallbacks, which are not bitmaps, were reported 1.7 to 9.9 ms after their draw.
- The render ring shows the render worker saw GOs late: p50 42.1 ms, max 61.8 ms, against p50 1.4 ms in plain
  window w0.
- Each 1920x1080 memory bitmap was copied to the GPU as it arrived. The stand-in is drawn on a CPU canvas
  (`STANDIN_CPU_CANVAS_ON`), so its copy is a full upload, and it blocks the thread while the GPU is busy.
- The cue-12 stand-in queued behind the copies of cue 10's picture and cue 11's armed stand-in.

It was **not** any of these:

- a refusal beyond `ARMED_RESEND_MAX`;
- a refusal reason the resend misses;
- an eviction after a jump. None of the evictions or refusals in that GO touched an armed cue's picture.

### The S7d hold (same mechanism, one cue later)

The S7d prerender test (a picture and its fallback both fail, so the stand-in stays on screen) had the same
mechanism:

- When the give-up flips the live cue's stand-in, the link arms the next cue in the same turn.
- That cue's stand-in and picture reach the render worker before the flip's frame is drawn.
- `Canvas2DCompositor.adopt` (`packages/renderer/src/canvas2d.ts`, called from `apps/output/src/render.worker.ts` on
  every asset message) copied each one at once. That is a 1920x1080 `texImage2D`, which blocks the render worker
  while the GPU is busy, so the flip's frame missed its vsync.

Local instrumented runs (S7d and the Q125 jump test, 15 each, 2 pinned CPUs) at `ebf3b20c`:

- 12 of 15 S7d runs had an arrival copy running between the stand-in's `flipCue` and its frame, 4.6 to 8.9 ms long.
- 7 of 15 missed the vsync, by up to 9.5 ms.
- With the copy-hold fix, no run had a copy in that window, and 1 of 15 missed the vsync.
- At base `0fd83f1a` (before the uploader existed), 4 of 15 missed the vsync, by up to 10.4 ms.

### Fixes already merged in PR 76

| Commit                                                                                       | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `2bd8d14a` (merged in `403271f7`)                                                            | `apps/output/src/picture-link.ts`: when the render worker reports the next cue's picture refused or evicted from a stack, the link clears its job and sends it again, at most `ARMED_RESEND_MAX = 3` times per arm. This fixed a different CI failure (a prepared cue's first flip showing `other`).                                                                                                                                                                                                                          |
| `22fa5893` (d/hold, merged in `f59cf24e`)                                                    | No GPU copy of other content while a flip is due. The engine knows when a layer's or stand-in's flip is due on the next frame (`flipComing`, `LayerStack.flipComing`, `flipShowsKey`, `flipShowsBitmap`). While one is due, content that the flip doesn't show is queued (`adopt(c, later)`) instead of copied, and `copyPending(f, flipComing)` copies only what the due flip shows. Files: `packages/renderer/src/{canvas2d,compositor,engine,stacks}.ts`. Tests: `canvas2d.copy-hold.test.ts`, `engine.copy-hold.test.ts`. |
| `883cf409` (with test `ca94513c` and format fix `d318ce6d`, d/hookgap, merged in `702f8ae6`) | A stand-in is queued for its GPU copy and never copied on arrival. `adopt` sends content with a stand-in key (`isStandInKey`) to the pending queue, so its held report goes out at once. `copyPending` copies it on a later frame while a layer still holds it; one let go first is never copied. Pictures are still copied on arrival, because of arm N's memory ceilings. Test in `packages/renderer/src/gpu-fence.test.ts`.                                                                                                |

**CI still loses 1 or 2 GOs after all three** (`702f8ae6`, both hubs). So something else still delays or drops
the stand-in's held report, or the frame that shows it. The candidates are not ruled out:

- The picture copies, which are still made on arrival. With a jump every 170 ms there is always a picture arriving.
- The GPU fence holding frames.
- The link's GO turn (next section).
- Plain CPU starvation of the render worker on CI's runner.

Since `883cf409`, the stand-in no longer waits for its own copy before its held report. If the report is now
prompt but the frame that draws it is late, the cause is on the frame side.

### Related lead: the link's GO turn is slower at head

The give-up counts from the link's GO turn: the time from the GO's receipt to the job sends
(`due = max(receipt, send) + 150`). Any time spent in that turn is time the stand-in loses.

From the d/hold investigation (S7d + Q125 local runs, 2 pinned CPUs), at head against base `0fd83f1a`:

- alone: median about 2 ms at head, 0.8 ms at base;
- under one CPU hog: max 18 ms at head, 8.7 ms at base.

It shows in the link trace as gaps around the fallback and picture sends. It drove one earlier hold failure (Q125
at 186.9 ms, where 23.6 ms of it was the link sending the GO's jobs). The link-core and plan changes since
`0fd83f1a` come from the main merges #73 and #74; the cause was not established.

A later instrumented re-measurement used the `GOTURN` patch below. It ran S7d + Q125, 15 each, 75 GOs per set, 2
pinned CPUs; head was `f59cf24e`. "->SENT" is the time from the GO stamp to the picture link's job sends, in ms.

| Set                                    | median | p90   | max  |
| -------------------------------------- | ------ | ----- | ---- |
| head, alone                            | 2.49   | 8.52  | 12.7 |
| base `0fd83f1a`, alone                 | 1.70   | 10.51 | 20.0 |
| head, one CPU hog                      | 1.71   | 10.17 | 53.1 |
| base, one CPU hog                      | 1.02   | 10.04 | 48.8 |
| head with `GPU_UPLOAD_ON` off, alone   | 2.35   | 7.15  | 34.7 |
| head with `GPU_UPLOAD_ON` off, one hog | 1.37   | 12.42 | 30.1 |

- Head's median is about 0.7 to 0.8 ms higher than base's in both conditions.
- The tails are not clearly worse at head in this set. The 18 vs 8.7 ms max from the first measurement did not
  repeat.
- Turning the uploader off did not bring head's median down to base's, so the uploader is not what slows the turn.
- Per phase, most of the head-vs-base difference is in `cancel0 -> SENT` (the picture race's sends: median 1.15 vs
  0.70 ms alone). `recv -> cancel0` (link planning) is about equal (0.42 vs 0.39 ms).
- The four head and base sets (30 runs each) all passed. The uploader-off set under the hog had one failed run.

The analysis script, which reads the `GOTURN {...}` lines a run prints:

```python
import json, sys, statistics as st
def pct(v, p):
    v = sorted(v); return v[min(len(v) - 1, int(round(p * (len(v) - 1))))]
for f in sys.argv[1:]:
    rows = []
    for l in open(f, errors='replace'):
        i = l.find('GOTURN {')
        if i < 0: continue
        try: rows.append(json.loads(l[i + 7:]))
        except Exception: pass
    out = {}
    for r in rows:
        m = dict(r['m'])
        if 'SENT' not in m: continue
        g = {'pre(recv)': m['recv'], 'link(recv->cancel0)': m['cancel0'] - m['recv'],
             'race(cancel0->SENT)': m['SENT'] - m['cancel0'], '->SENT': m['SENT'],
             'after(SENT->end)': m['end'] - m['SENT']}
        for k, v in g.items(): out.setdefault(k, []).append(v)
    print(f"== {f.split('/')[-1]} n={len(out.get('->SENT', []))}")
    for k, v in out.items():
        print(f"  {k:22s} med={st.median(v):7.3f} p75={pct(v,.75):7.3f} p90={pct(v,.9):7.3f} max={max(v):7.3f}")
```

### Possibly related: arm L 3840

The `arm L 3840` test (same block, 3840x2160) is report-only on every CPU count and hub (O32, Q159: "the gap against
main is a known regression"). It passes while printing large losses. Main's own figures, printed by the test, were
1 to 5 of 13 lost per window at 3840 on 2 CPUs. At head it loses far more, and its hooked window loses nearly
everything:

| Commit, job      | w0 / w1 / w2 lost  | hooked window lost           | Test result                                                                |
| ---------------- | ------------------ | ---------------------------- | -------------------------------------------------------------------------- |
| `1be6b0eb` lo    | 12 / 12 / 12 of 13 | 12/13                        | passed (report-only)                                                       |
| `73d641b8` lo    | 12 / 12 / 12 of 13 | 12/13                        | passed (report-only)                                                       |
| `cc9bf667` lo    | 8 / 9 / 11 of 13   | **13/13: no stand-in shown** | **failed**: `void: the hooked window showed no stand-in (O22 not reached)` |
| `702f8ae6` lo    | 3 / 7 / 5 of 13    | 7/13                         | passed (report-only)                                                       |
| `702f8ae6` no-lo | 3 / 2 / 4 of 13    | 3/13                         | passed (report-only)                                                       |

At `cc9bf667`, every GO in the hooked window was unseen and the last was late:

```text
  arm L 3840 hook pictures GO 12 cue 13: late (LOST), flip +311.7 ms (picture); hold 311.7 ms, lag 0.0, timer late 1.8: 309.9 vs 183.3 ms FAIL (...)
arm L 3840 hook: 0 GOs shown only by their stand-in (off: 0); stand-in replaced within 2000 ms while live: ok
    Error: void: the hooked window showed no stand-in (O22 not reached)
      at /home/runner/work/ordo/ordo/e2e/prerender-arms.ts:1905:95
```

At 3840, a stand-in that never reaches the screen within a GO gap is the same symptom at a larger size: bigger
copies, and a 400 ms beat limit instead of 160. A fix for the 1080 hooked window may well move these numbers. Watch
them, but the 3840 timing stays report-only (O32) unless the owner says otherwise.

## Instrumentation to re-apply

Both patches are temporary and were never committed. Both apply cleanly with `git apply` at `702f8ae6`.

### Render-worker timings (`DIAG` and `HOLDDIAG` lines)

The patch below times, in the render worker:

- each frame's copy step and draw (`fdraw`, `fsame`, `fheld`);
- each arrival copy (`adopt`, with its key, size and cue);
- each `flipCue` receipt;
- each ring flip (`ringflip`).

The buffer is flushed to the console 600 ms after a stand-in `flipCue`. The e2e side forwards `DIAG` lines and
prints a `HOLDDIAG` line per judged hold, with the link's sends around it.

- `DIAG_Q` (for example `DIAG_Q='&standin=gpu'`) adds query switches to the arms' windows.
- Compile-time switches (`GPU_UPLOAD_ON`, `GPU_FENCE_ON` and so on) are toggled by editing the constant and
  rebuilding; there is no runtime override.

```diff
diff --git a/apps/output/src/render.worker.ts b/apps/output/src/render.worker.ts
index d3ac5690..1ad869c8 100644
--- a/apps/output/src/render.worker.ts
+++ b/apps/output/src/render.worker.ts
@@ -28,6 +28,24 @@ const scope = self as unknown as {
 // worker's canvas can turn white).
 startHeartbeat(scope, 50);
 
+// DIAG (temporary): render worker timings, flushed to the console.
+const __buf: unknown[][] = [];
+let __until = 0;
+(globalThis as unknown as { __diag: (...a: unknown[]) => void }).__diag = (...a: unknown[]) => {
+  const t = performance.now();
+  __buf.push([Math.round((performance.timeOrigin + t) * 10) / 10, ...a.map((x) => (typeof x === 'number' ? Math.round(x * 10) / 10 : x))]);
+  if (__buf.length > 400) __buf.splice(0, __buf.length - 300);
+};
+const __mark = (): void => {
+  const t = performance.now();
+  if (__until === 0) setTimeout(() => {
+    console.log(`DIAG ${JSON.stringify(__buf)}`);
+    __buf.length = 0;
+    __until = 0;
+  }, 600);
+  __until = t + 600;
+};
+
 let engine: RenderEngine | null = null;
 let canvasWaiter: ((c: OffscreenCanvas) => void) | null = null;
 let early: ToRender[] = [];
@@ -228,8 +246,10 @@ function attachAsset(port: MessagePort): void {
     bitmaps.received(a.bitmap);
     bitmaps.received(a.over);
     const c = assetContent(a);
+    const __a0 = performance.now();
     // close-016 leak: a Canvas 2D output holds the pictures as GPU images (gpu-upload.ts), made once, here.
     engine?.adopt(c);
+    (globalThis as unknown as { __diag: (...a: unknown[]) => void }).__diag('adopt', performance.timeOrigin + __a0, performance.now() - __a0, a.key.slice(0, 14), a.standIn ? 1 : 0, a.role ?? '', a.bitmap?.width ?? 0, a.bitmap?.height ?? 0, a.cueIndex ?? -1);
     // B1: `what`, `job` and the cue are echoed by `pictureHeld` (absent on main's path: 'other', 0, -1); content
     // with `standIn` goes to the layer's stand-in slot, never the stacks (contract D2, D3: CueFlips decides).
     const meta: OfferMeta = { what: a.what, job: a.job, cue: a.cueIndex, standIn: a.standIn, gen: a.gen };
@@ -297,6 +317,8 @@ function handle(m: ToRender): void {
       return;
     // B1 pictures (picture-contract.ts): revalidated cue flips, protected armed targets, the flip ring.
     case 'flipCue':
+      (globalThis as unknown as { __diag: (...a: unknown[]) => void }).__diag('flipCue', m.cue, m.layers.map((l) => l.key.slice(0, 10)).join(','), m.at);
+      if (m.layers.some((l) => l.standIn)) __mark();
       cueFlips!.flipCue(m);
       return;
     case 'expectFlip':
diff --git a/e2e/prerender-arms.ts b/e2e/prerender-arms.ts
index 642d87fc..1be3d37a 100644
--- a/e2e/prerender-arms.ts
+++ b/e2e/prerender-arms.ts
@@ -82,7 +82,7 @@ import { TAG_3840 } from './wide.ts';
  */
 
 const SLIDES = 14;
-const Q = 'test=1&renderer=2d&res=1920x1080';
+const Q = `test=1&renderer=2d&res=1920x1080${process.env.DIAG_Q ?? ''}`;
 /**
  * Q153: arms J, K, L and N also run at 3840. Their timing there is report-only on every CPU count and hub (O32,
  * replacing Q108/Q114's and O27's rules); arm N's memory check at 3840 blocks at MEMORY_CEILING_3840_MB (O34).
@@ -428,6 +428,10 @@ export function pictureArms(o: ArmsOptions): void {
     async function liveOn(context: BrowserContext, start = 0, filesMissing = 0, q = Q): Promise<Page> {
       await event({ k: 'goLive', playlistId });
       const p = await roleWindow(context, PORT, out, { width: 1920, height: 1080 }, q);
+      p.on('console', (m) => {
+        const t = m.text();
+        if (t.startsWith('DIAG')) console.log(t);
+      });
       if (filesMissing === 0) await cacheReady(p);
       // every file but the ones the hub no longer has (they stay "not cached": the fill retries them)
       else
@@ -616,6 +620,7 @@ export function pictureArms(o: ArmsOptions): void {
         HOLD_BOUND_MS,
       );
       const line = `${v.line}; at ahead of hub clock ${g.schedMs ?? '?'} ms (rtt ${g.rttMs ?? '?'})`;
+      console.log(`HOLDDIAG cue ${cue} gmono ${g.mono} flip ${f.at} what ${f.what} giveup ${gu ? gu.mono - g.mono : '-'} late ${gu?.lateness ?? '-'} sends ${JSON.stringify(s.trace.records.filter((r) => r.mono >= g.mono - 1 && r.mono < g.mono + 260 && r.kind !== 'beatgap' && r.kind !== 'slice').map((r) => [r.kind, r.jobKind ?? r.why ?? r.what ?? '', r.role ?? '', r.cue, r.key.slice(0, 8), Math.round((r.mono - g.mono) * 10) / 10]))}`);
       return { g, f, v: { ...v, line } };
     }
 
diff --git a/packages/renderer/src/cue-flip.ts b/packages/renderer/src/cue-flip.ts
index 421cb1c9..3d7b3ed0 100644
--- a/packages/renderer/src/cue-flip.ts
+++ b/packages/renderer/src/cue-flip.ts
@@ -629,7 +629,10 @@ export class CueFlips<B> {
       if (done || gone) {
         settled.push(p);
         doneOf.push(done);
-        if (done) this.ring.flip(p.cue, at, p.seq, p.go, p.what, drew);
+        if (done) {
+          this.ring.flip(p.cue, at, p.seq, p.go, p.what, drew);
+          (globalThis as unknown as { __diag?: (...a: unknown[]) => void }).__diag?.('ringflip', p.cue, p.what, at);
+        }
       } else this.pending[keep++] = p;
     }
     this.pending.length = keep;
diff --git a/packages/renderer/src/engine.ts b/packages/renderer/src/engine.ts
index b2000bbf..59478342 100644
--- a/packages/renderer/src/engine.ts
+++ b/packages/renderer/src/engine.ts
@@ -758,7 +758,10 @@ export class RenderEngine {
     // frame, outside the frame's checkpoint).
     // close-016 leak check: a lost GPU put the memory bitmaps back in place of its copies: the frame is drawn again.
     // close-016 hold: while a flip is due, only what that flip shows is copied (`Compositor.copyPending`).
+    const __d = (globalThis as unknown as { __diag?: (...a: unknown[]) => void }).__diag;
+    const __t0 = performance.now();
     if (this.compositor?.copyPending?.(this.inputs, this.flipComing())) this.drawnBy = null;
+    const __t1 = performance.now();
     const cp = g !== undefined && this.checkpointIfFlips();
     this.tickFrame(now, frameMs);
     const c = this.compositor;
@@ -779,6 +782,7 @@ export class RenderEngine {
       if (cp) this.commitLayers();
       this.framesSkipped++;
       this.clock.tick(ts);
+      __d?.('fsame', performance.timeOrigin + __t0, __t1 - __t0);
       return;
     }
     // close-016 leak: the GPU still runs the last drawn frame (or a picture scaled on receipt): a frame that flips nothing
@@ -803,13 +807,16 @@ export class RenderEngine {
       this.framesGpuHeld++;
       this.framesSkipped++;
       this.clock.tick(ts);
+      __d?.('fheld', performance.timeOrigin + __t0, __t1 - __t0);
       return;
     }
     // GateFix11: a floor redraw of the frame drawn last shows nothing new (no new copy for the hold).
     if (!same) this.shownSeq++;
     this.inputs.flipFrame = this.flipShown();
+    const __t2 = performance.now();
     try {
       this.drawFrame(c);
+      __d?.('fdraw', performance.timeOrigin + __t0, __t1 - __t0, __t2 - __t1, performance.now() - __t2, this.inputs.flipFrame ? 1 : 0, cp ? 1 : 0);
       if (g) this.guardFrame(g, cp, c, now, frameMs);
     } catch (err) {
       if (cp) this.commitLayers();
```

`DIAG` record shapes:

- `[t, 'adopt', start, ms, key, standIn, role, w, h, cue]`
- `[t, 'fdraw', start, copyMs, betweenMs, drawMs, flipFrame, checkpoint]`
- `[t, 'flipCue', cue, keys, at]`
- `[t, 'ringflip', cue, what, at]`

All times are epoch ms, comparable with the trace's `mono` once you subtract `performance.timeOrigin`.

### The link's GO turn (`GOTURN` lines)

The patch below stamps the GO in `LinkCore`'s mirror handler and marks each phase of `onMirrorChange` / `sync`. It
also stamps the picture link's `expect` / `fbSent` / `SENT` (the give-up's send), and records the mirror's reduce
time. One `GOTURN {"t0":..,"red":..,"cue":..,"m":[[phase, ms], ...]}` line is printed per GO, and the e2e side
forwards it.

```diff
diff --git a/apps/output/src/link-core.ts b/apps/output/src/link-core.ts
--- a/apps/output/src/link-core.ts
+++ b/apps/output/src/link-core.ts
@@ -255,6 +255,13 @@ export class SlotMirror {
  * for this output's look, prepares any content the render worker does not hold, schedules the flips and
  * drives the host's media elements.
  */
+const __gtw = globalThis as any;
+if (!__gtw.__gtm) {
+  __gtw.__gtm = (name: string) => {
+    const g = __gtw.__gt;
+    if (g) g.m.push([name, Math.round((performance.now() - g.t0) * 1000) / 1000]);
+  };
+}
 export class LinkCore {
   readonly link: OutputLink;
   private store: StreamStore;
@@ -645,6 +652,8 @@ export class LinkCore {
       // B1: the GO is stamped here, in the handler, before the state is applied (the 150 ms anchor, Q127.a).
       const ev = event as { k?: string; cueIndex?: number; at?: number } | undefined;
       if (ev?.k === 'go') this.lastGoAt = monoNow();
+      const __gw = globalThis as any;
+      if (ev?.k === 'go') __gw.__gt = { t0: performance.now(), red: __gw.__gtRed, cue: ev.cueIndex, m: [] as [string, number][] };
       if (ev?.k === 'go' && typeof ev.cueIndex === 'number') {
         // How far the GO is scheduled ahead of this window's hub clock (its flip waits for it), for the trace.
         const clk = {
@@ -657,8 +666,10 @@ export class LinkCore {
         // so arm H's off windows are measured as its on windows.
         else this.trace.emit({ kind: 'go', key: '', cue: ev.cueIndex, go: ++this.offGoSeq, ...clk });
       }
+      __gw.__gtm?.('recv');
       this.cachedState = undefined;
       this.onMirrorChange(event === undefined);
+      if (__gw.__gt) { __gw.__gtm('end'); console.log('GOTURN ' + JSON.stringify(__gw.__gt)); __gw.__gt = undefined; }
     });
     this.link.mirror.on('gap', ({ have, got }) => {
       this.gaps++;
@@ -1290,6 +1301,7 @@ export class LinkCore {
    */
   private onMirrorChange(fullState: boolean): void {
     const bad = checkInvariants(this.link.mirror.state);
+    (globalThis as any).__gtm?.('inv');
     if (bad.length) {
       if (this.resyncPending && fullState) {
         this.diagLog(`invariants still violated after a resync (${bad[0]}): reloading`);
@@ -1334,9 +1346,13 @@ export class LinkCore {
       // A file given up on (full disk) gets a fresh budget with the new service.
       for (const [h, f] of this.fileFail) if (f.gaveUp) this.fileFail.delete(h);
     }
+    (globalThis as any).__gtm?.('state0');
     this.ensureFiles();
+    (globalThis as any).__gtm?.('files');
     this.sync();
+    (globalThis as any).__gtm?.('sync');
     if (this.link.mirror.ready) this.saveState();
+    (globalThis as any).__gtm?.('save');
     this.queueView();
   }
 
@@ -1481,6 +1497,7 @@ export class LinkCore {
       live = this.preview
         ? planPreview(this.preview.presentation, this.preview.slideId, look, planOpts)
         : planFrame(state, look, planOpts);
+      (globalThis as any).__gtm?.('planLive');
     } catch (err) {
       // The planner clamps and never throws by contract; if it does, keep what is on screen.
       this.diagLog(`plan failed: ${(err as Error).message}`);
@@ -1493,6 +1510,7 @@ export class LinkCore {
       try {
         afterGo = reduce(state, { k: 'go', cueIndex: state.armed, at: 0 });
         armed = planFrame(afterGo, look, planOpts);
+        (globalThis as any).__gtm?.('planArmed');
       } catch {
         armed = undefined;
         afterGo = undefined;
@@ -1508,6 +1526,7 @@ export class LinkCore {
         waitingSound = undefined;
       }
     }
+    (globalThis as any).__gtm?.('planSound');
     this.livePlan = live;
     this.armedPlan = armed;
     this.waitingSound = waitingSound;
@@ -1525,6 +1544,7 @@ export class LinkCore {
     // playing inside the live and armed slides get their slots (the slide jobs below carry them).
     this.markOutgoing(live);
     this.armSlideClips(live, armed);
+    (globalThis as any).__gtm?.('clips');
 
     const clearSig = JSON.stringify(look.clearColor);
     if (clearSig !== this.clearSent && this.renderPort) {
@@ -1540,10 +1560,12 @@ export class LinkCore {
     const livePic = on ? this.pictureFor(live, state) : undefined;
     const armedPic = on && armed ? this.pictureFor(armed, state) : undefined;
     const armedPicHeld = !!armedPic && !!this.pictures?.holds(armedPic.pictureKey);
+    (globalThis as any).__gtm?.('pic');
     // A GO to a pictured cue cancels the older cue's jobs (its fallback is a slide key: the need-set's cancel)
     // before the new live cue's first job, so the worker never starts one of them first (ADR 0017
     // Decision 6). Only on the race path: a plain cue's stream stays the base path's (C11).
     if (livePic) this.cancelSuperseded(false);
+    (globalThis as any).__gtm?.('cancel0');
     if (on) {
       if (livePic) {
         // A cue already on screen by the base path (its slot came late, or its row did) is composited again in
@@ -1551,6 +1573,7 @@ export class LinkCore {
         const f = this.flips[livePic.layer];
         this.pictures!.live(livePic, !!f && f.cue === livePic.cue && f.key === livePic.fallbackKey);
       } else this.pictures!.livePlain();
+      (globalThis as any).__gtm?.('live');
       this.pictures!.arm(armedPic && armedPic.fallbackKey !== live.slide.key ? armedPic : undefined);
     }
     for (const name of PLAN_LAYERS) {
@@ -1577,18 +1600,24 @@ export class LinkCore {
       else if (ap && ap.key !== lp.key && name === 'slide' && this.inflightRole.get(ap.key) === 'armed')
         this.releaseJob(ap.key);
     }
+    (globalThis as any).__gtm?.('layers');
     this.syncVideos(live, armed);
     this.syncAudio(live, armed, state);
+    (globalThis as any).__gtm?.('media');
     if (this.pendingEnded.length && this.link.mirror.ready) {
       const now = Date.now();
       for (const p of this.pendingEnded.splice(0))
         if (now - p.at < PENDING_ENDED_MS) this.onMediaEnded(p.key);
     }
     this.syncProps(false);
+    (globalThis as any).__gtm?.('props');
     this.syncWarm(afterGo, planOpts);
+    (globalThis as any).__gtm?.('warm');
     this.syncWarmUnits(state);
+    (globalThis as any).__gtm?.('warmUnits');
     this.cancelSuperseded();
     this.checkCover();
+    (globalThis as any).__gtm?.('cover');
   }
 
   /**
diff --git a/apps/output/src/picture-link.ts b/apps/output/src/picture-link.ts
--- a/apps/output/src/picture-link.ts
+++ b/apps/output/src/picture-link.ts
@@ -574,12 +574,15 @@ export class PictureLink implements PictureClient {
           go: e.go,
         });
         if (!e.drawn) {
+          (globalThis as any).__gtm?.('expect');
           this.sendFallbackFor(e);
+          (globalThis as any).__gtm?.('fbSent');
           if (!e.picFailed && !e.picJob) e.picJob = this.sendPicture(s, 'live', e.go);
           if (!e.siJob && this.slot.get(s.layer) !== e.siKey) e.siJob = this.sendStandIn(s, 'live', e.go);
           // A scheduled GO (the hub's `at` ahead): the flip waits for it, and so does the give-up.
           const wait = s.at - this.d.hubNow();
           this.giveUp.sent(e.cue, wait > 0 ? this.d.now() + wait : undefined);
+          (globalThis as any).__gtm?.('SENT');
         } else {
           // A re-draw of the cue on screen: no stand-in, no give-up; the old content stays until the new one is held.
           this.sendFallbackFor(e);
diff --git a/e2e/prerender-arms.ts b/e2e/prerender-arms.ts
--- a/e2e/prerender-arms.ts
+++ b/e2e/prerender-arms.ts
@@ -428,6 +428,10 @@ export function pictureArms(o: ArmsOptions): void {
     async function liveOn(context: BrowserContext, start = 0, filesMissing = 0, q = Q): Promise<Page> {
       await event({ k: 'goLive', playlistId });
       const p = await roleWindow(context, PORT, out, { width: 1920, height: 1080 }, q);
+      p.on('console', (m) => {
+        const t = m.text();
+        if (t.startsWith('GOTURN')) console.log(t);
+      });
       if (filesMissing === 0) await cacheReady(p);
       // every file but the ones the hub no longer has (they stay "not cached": the fill retries them)
       else
diff --git a/packages/client/src/mirror.ts b/packages/client/src/mirror.ts
--- a/packages/client/src/mirror.ts
+++ b/packages/client/src/mirror.ts
@@ -52,6 +52,7 @@ export class LiveMirror extends Emitter<{
       return false;
     }
     let failed = false;
+    const __r0 = performance.now();
     const next = safeReduce(this.state, m.event, (err) => {
       failed = true;
       console.error('[ordo] live delta could not be applied', err);
@@ -61,6 +62,7 @@ export class LiveMirror extends Emitter<{
       return false;
     }
     this.state = next;
+    (globalThis as any).__gtRed = performance.now() - __r0;
     this.emit('change', { state: this.state, event: m.event });
     return true;
   }
```

The two patches both touch `liveOn` in `e2e/prerender-arms.ts`. To use both, merge that hunk by hand, forwarding
lines that start with `DIAG` or `GOTURN`.

Earlier measurements ran these tests rather than arm L:

```sh
taskset -c 0,1 npx playwright test e2e/prerender.spec.ts --project=chromium --retries=0 --reporter=list \
  --repeat-each=15 -g 'without LibreOffice.*(S7d|Q125 jump: an unprepared)'
```

For this failure, run arm L with the patches (the `-g` from "How to run it locally").

## Suggested next steps

1. **Read a failing CI trace first; local runs rarely reproduce this.**
   - The `nightly-lo` and `nightly-no-lo` artifacts of run 51633999719 (`702f8ae6`) hold the arm L `trace.zip`.
     They are kept 14 days from 2026-12-24.
   - List the artifacts with `gh api repos/vrwarp/ordo/actions/runs/51633999719/artifacts` and download one with
     `gh api repos/vrwarp/ordo/actions/artifacts/<id>/zip > a.zip`. Unpack it into its own empty directory.
   - The hooked window's snapshot (the flip ring and the link and render trace records the test reads as `s.trace`
     and `s.ring`) is in the trace's recorded call results.
   - For the lost GO (GO 0 / cue 2 in both jobs), lay out every record from the GO to its successor:
     - the stand-in's job start and end on the asset worker;
     - the stand-in's held report on the render worker;
     - the give-up mark and its `shown`;
     - the frames drawn.

     Then compare with the `1be6b0eb` breakdown above. Is the held report still late (something other than the
     stand-in's own copy blocks the render worker: a picture copy on arrival, a fence-held frame)? Or is the report
     on time and the flip frame late? Or was the stand-in job itself late on the asset worker (the GO turn, the
     asset worker's lanes)?
2. If no fresh failing run is available, push the instrumentation to a scratch branch, never to the PR, and let
   the nightly job print `DIAG`/`GOTURN` lines on CI's runner. That is where it fails.
3. Test the GO-turn lead directly. Make the link's GO turn (receipt to `giveUp.sent`) as fast as base's. Then
   bisect the link-core and plan changes from main's #73 and #74 merges against `0fd83f1a` with the `GOTURN` patch.
4. Check whether the first GO of the hooked window is special. The window starts just after the hooks are set,
   so it may meet a cold stand-in path, a first GPU copy or a page warm-up. GO 0 was lost in both `702f8ae6`
   jobs and in the `b8c4b7ea` and `1be6b0eb` no-LO jobs.
5. Write any fix failing-first (a unit test in `packages/renderer` or `apps/output` that was red before), as the
   three earlier fixes were. Then run arm L x10 on 2 pinned CPUs, and under one CPU hog, on both hubs.

## Rules (do not loosen)

- The 183.3 ms hold bound (`HOLD_BOUND_MS`, pinned in `e2e/flipring.test.ts`) stays.
- O37's rule stays: the hooked window's hold bound blocks on 4 CPUs and is report-only below.
- The S1 residue stays at most 2 a window (`L_RESIDUE_MAX`).
- "None lost" stays blocking for every window, the hooked one included.
- The give-up rule, `due = max(receipt, send) + 150`, is pinned by `apps/output/src/giveup-clock.test.ts`. Do not
  move it to win time back.
- `ARMED_RESEND_MAX` stays 3. Arm L 3840's timing stays report-only (O32) unless the owner decides otherwise.
- Do not change the arm's waits, gap (170 ms), hook delays (150 ms decode, 250 ms fallback) or timeouts.
