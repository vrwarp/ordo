# Handoff: the Canvas 2D GPU-crash test (chaos-output.spec.ts) - FIXED

> **Fixed (2026-12-24, after PR 76).** The product now holds the last frame through a GPU process crash under a Canvas
> 2D window; the known-failure entry `canvas2d-gpu-crash-black` and its wrapper are removed, and the test's poll runs
> as written (3000 ms, `> 30`). Section 0 is what was found and changed. Sections 1 to 8 are the handoff as it was
> written before the fix, kept for the record; where they disagree with section 0, section 0 is right.

## 0. Resolution

### What was wrong

1. **A Canvas 2D window told nobody that its context was lost** (section 4): no hold was raised, the window showed
   the lost canvas (black) until Chromium restored the context (a 0.5 s timer) and the new GPU process had drawn it.
2. **The hold canvas loses its pixels in the same crash.** Not known before: the `willReadFrequently` hold canvas
   (`HOLD_CPU_CANVAS_ON`) gets `contextlost` 15-60 ms after `Browser.crashGpuProcess` and is restored blank about
   0.5 s later (what it holds is a drawing of the render worker's GPU-backed copy). This is why both fix attempts of
   section 5 still showed a white or black first frame with the hold up, and it answers the first open question of
   section 7. It is also why the WebGPU sibling test passes: its first frame after the crash is **white** (765), which
   `neverBlack` accepts.
3. **The first screenshot after the crash is slow whatever the page does.** The new GPU process starts cold: on
   SwiftShader its threads run flat out for about 1.5 s on two free CPUs (4-5 s with two CPU hogs) redrawing every
   page of the browser (the operator page too), and the screenshot's copy waits behind that. A bare page (section 4's
   probe) is back in 0.1 s; this suite's browser is not. So the test's one or two samples inside 3 s come back at
   1.4-2.4 s here and about 2.8-2.9 s on a slow runner (section 2.4), and what counts is what the screen shows
   **then**. The "1.2-1.9 s with no animation frame" of ADR 0020 and section 7's second question are this cold start,
   made longer by the window's own 1080p draws, copies and read-backs queued into it. No hypothesis of section 6 was
   involved.

### What changed

- `packages/renderer/src/engine.ts`, **`CANVAS2D_LOSS_HOLD_ON`** (on; `EngineOptions.holdOn2dLoss`): `contextlost` on
  the Canvas 2D canvas tells the main thread `onLost` at once (the hold goes up, `gpuLost` counts it). Under the hold
  nothing is drawn and no copy is taken. The restored context is drawn again `CANVAS2D_RESUME_MS` (3 s) after the
  browser restored it, or at once when a flip (a GO) is to be shown; after `CANVAS2D_RESUME_FRAMES` drawn frames
  `onRestored('2d')`, and the main thread uncovers the canvas on the copy of that frame (the path a WebGPU rebuild
  already used). Unit test: `engine.canvas2d-loss.test.ts` (both ways).
- `apps/output/src/hold-canvas.ts` and `host.ts`, **`HOLD_BACKUP_ON`** (on): the hold's picture is kept a second time
  as bytes (`HoldBackup`, read with `VideoFrame.copyTo`, never blocking the main thread). A cue's picture is read
  once, after the hold has shown that cue for `HOLD_BACKUP_SETTLE_MS` (1 s): a read is GPU process time, and with a
  read at every new cue a GO's flip that met one came late (CI shard 2 of the first push: units-live "a GO to a slide
  not prepared" 18.8 ms against 17, slide-media "boxed clips" a missed sample; units-live here 0 of 5, 9 of 10 with
  the settle time, 4 of 5 on the base). When the hold canvas loses its context, a fresh hold canvas painted from those
  bytes takes its place and the hold goes up at once (hold reason `gpu`, 1 s, until the render worker's own `lost`
  holds it). With no bytes kept yet nothing is done, as before the fix. Unit tests: `hold-canvas.test.ts`.
- `e2e/known-failures.ts` and `e2e/chaos-output.spec.ts`: the entry and the wrapper are gone; the test is unchanged
  otherwise.

### What was measured (2 pinned CPUs, this suite's SwiftShader launch)

| Run set                                    | Before the fix                                 | After the fix                        |
| ------------------------------------------ | ---------------------------------------------- | ------------------------------------ |
| Screen frames after the crash (screencast) | black from about 0.13 s to 0.8-1.7 s           | no black frame (9 runs)              |
| First sample, no load                      | 1.58-1.62 s, **black** (4 runs)                | 1.35-1.62 s, the picture (5 runs)    |
| First sample, one CPU hog                  | 1.66-2.24 s, **black**; picture at 2.28-3.37 s | 1.39-1.61 s, the picture (6 of 6)    |
| The poll under one hog                     | 2 of 6 past 3000 ms (a fail)                   | 6 of 6 inside                        |
| First sample, two CPU hogs                 | 3.2-4.3 s, **black** (3 runs)                  | 3.7-5.5 s, the picture (see "Limit") |

The test itself, as written and unwrapped, with the WebGPU crash test beside it, on 2 pinned CPUs with one CPU hog:
10 of 10 each, and 6 of 6 each again with the settle time. The whole `chaos-output.spec.ts`: 8 of 8.

### Limit, and what is left

- **The test still has a time limit the product does not control.** `expect.poll` needs one sample to come back
  inside 3000 ms, and a sample is a screenshot behind the new GPU process's cold start. With two CPU hogs the first
  sample took 3.7-5.5 s here (before the fix 3.2-4.3 s, and black): the poll then fails on time, with the picture on
  the screen throughout. A slow CI runner measured about 2.8-2.9 s before the fix; nothing in the fix adds GPU work
  before the first sample (it removes the window's own), but the margin on such a runner is small. If it fails there
  again, the failure will read "Received" undefined or a timeout, not 0: bring that to the owner as a limit of the
  measurement, not a black screen.
- **The WebGPU window's first frame after a crash is white** when its hold comes down (measured once: 765 at 2.6 s).
  The hold itself now shows the picture when its bytes are kept (its canvas is recovered too), but the rebuilt WebGPU
  canvas is uncovered before its first frame is on the screen. Not touched here; `neverBlack` does not see it.
- **A crash within a second of a GO** finds the bytes of the cue before it (the hold shows that cue, and says so in
  `holdCue`), or none after the first GO of a window (the hold is the lost canvas, as before the fix). The WebGPU
  crash test crashed right after the first copy and was in the second case: measured, that hold is white for about
  0.5 s (the context is lost) and then black until the rebuild at about 2 s (the browser restores the context blank).
  The test failed when a sample met the black part (CI, 2026-12-26) and passed on the white one. It now waits for the
  kept bytes (`holdKept` of the window's test state) and checks the picture itself, so white fails too. The limit
  itself stands.
- A GO in the 3 s after the browser restored the context is drawn at once and uncovers the canvas early; the new GPU
  process may then still be cold, and that frame can come late (as every frame did before the fix).

## 1. The test

- File: `e2e/chaos-output.spec.ts`, test at line 1012: "a GPU process crash under a Canvas 2D window: the pictures
  come back, the next GOs flip" (added in fb65dec5, close-016 leak check).
- Set-up: a fresh hub, a song with a navy PNG background, one audience output opened with `&test=1&renderer=2d`
  (Canvas 2D compositor, GL switches kept by `webgpuLaunch()`, so the 2D canvas and the GPU assist run on the GPU
  process). GO cue 0, wait for compositor `'2d'`, then `neverBlack(o, 2000)`.
- The crash: `Browser.crashGpuProcess` over a browser CDP session.
- What fails: lines 1046-1054, a poll of the centre pixel's `r + g + b`, `{ timeout: 3000, intervals: [100] }`,
  must become `> 30`. On failure: "Received 0" at line 1054.
- After it (not the failing part): `neverBlack(o, 3000)`, compositor still `'2d'`, two more GOs each
  `expectCue(..., 30_000)` and `neverBlack(o, 2000)`.
- `pixel()` is a 1 x 1 `page.screenshot` (line 85). Each poll sample is one screenshot, so a slow screenshot eats the
  3000 ms budget (see 2.4).
- The sibling WebGPU test at line 952 ("a GPU process crash mid-service") passes on the same runners: its check is
  `neverBlack(2000)` with no deadline on the first sample, and the WebGPU path raises the hold (see 4).

### Local command

Build first (`pnpm install --frozen-lockfile && pnpm build`, at least `apps/output` after any output change: the e2e
serves the built app). Then, on 2 pinned CPUs as CI-like:

```sh
mkdir -p /dev/shm/b1 && flock /dev/shm/b1/heavy.lock taskset -c 0,1 \
  env CHROMIUM_KEEP_GL_SWITCHES=1 CI=1 npx playwright test --project=chromium --retries=0 \
  -g "GPU process crash under a Canvas 2D window"
```

For load like a slow runner, run a CPU hog on the same CPUs for the duration:
`taskset -c 0,1 python3 -c 'while True: pass' &` (kill it after). CI runs the e2e with `ORDO_CI=1` and one retry
(`.github/workflows/ci.yml`, job "End-to-end (shard N of 2)"); the test is in shard 1.

## 2. CI facts

### 2.1 Runs of shard 1 ("End-to-end (shard 1 of 2)")

All on `vrwarp/ordo`. The job's overall result is often red for other tests; the column is this test only.

| Commit   | Run id      | Job id       | Runner | Median duration ratio | WebGPU upload 1080 p95 | This test           |
| -------- | ----------- | ------------ | ------ | --------------------- | ---------------------- | ------------------- |
| 0f64c7d5 | 51530483735 | 159255522185 | slow   | 1.32                  | 222.2 ms               | pass 18.2 s         |
| 9557dbc8 | 51551020749 | 159322839798 | fast   | 0.98                  | 80.5 ms                | pass 15.5 s         |
| b8c4b7ea | 51560659634 | 159354959116 | slow   | 1.34                  | 294.8 ms               | pass 17.7 s         |
| 403271f7 | 51571283331 | 159390519298 | fast   | 1.00                  | 94.5 ms                | pass 15.9 s         |
| 1be6b0eb | 51588360510 | 159447435626 | fast   | 1.00 (the reference)  | 84.8 ms                | pass 15.8 s         |
| 73d641b8 | 51596341309 | 159473889847 | slow   | 1.31                  | 272.1 ms               | FAIL 11.2 s, 11.5 s |
| f59cf24e | 51610504693 | 159521300485 | slow   | 1.34                  | 198.7 ms               | FAIL 11.7 s, 11.7 s |
| cc9bf667 | 51619442789 | 159551312377 | slow   | 1.34                  | 195.5 ms               | FAIL 11.5 s, 11.6 s |
| 702f8ae6 | 51633999844 | 159600036664 | fast   | 0.93                  | 89.1 ms                | pass 15.5 s         |

"FAIL a, b": the first attempt and the retry (a retry runs on the same runner). Job logs:
`gh api repos/vrwarp/ordo/actions/jobs/<job id>/logs`; check runs of a commit:
`gh api repos/vrwarp/ordo/commits/<sha>/check-runs`.

- **Every failure is on a slow runner** (3 of 3 commits, 6 of 6 attempts). Slow runners also passed it twice
  (0f64c7d5, b8c4b7ea) with the same code path for this test, so it is a timing tail on slow runners, not a
  regression of one commit.
- Shard-1 logs of 16 other commits from Dec 21 to Dec 24 morning (median ratios 0.97-1.19) have no line for this
  test, so they say nothing about it either way.

### 2.2 Fast vs slow runner: how to tell

- **Per-test duration ratio.** For each test of the shard-1 log taking over 3 s in the reference run (1be6b0eb), take
  its duration in the run divided by the reference; the median of those ratios is about 1.0 on fast runners and
  1.31-1.34 on slow ones. Script (run in a directory of job logs named `run-<sha8>.log`, reference `1be6b0eb.log`):

```python
import re, statistics, os
def load(f):
    d = {}; g = []
    for l in open(f, encoding='utf-8', errors='replace'):
        m = re.search(r'([✓✘])\s+\d+ \[chromium\] › (\S+?:\d+):\d+ › (.*)\((\d+(?:\.\d+)?)(m|s)\)\s*$', l)
        if m:
            v = float(m.group(4)) * (60 if m.group(5) == 'm' else 1)
            if 'retry' not in l: d[m.group(2)] = v
            if 'GPU process crash under a Canvas 2D' in m.group(3): g.append(m.group(1) + str(v))
    return d, g
base, _ = load('1be6b0eb.log')
for f in sorted(os.listdir('.')):
    if not f.startswith('run-'): continue
    d, g = load(f)
    r = [d[k] / base[k] for k in d if k in base and base[k] > 3]
    if r: print(f[4:12], round(statistics.median(r), 2), ' '.join(g))
```

- **Bench page** (`e2e/bench-page.spec.ts:27`, same shard) prints
  `WebGPU google swiftshader; upload 1080 p95 X ms, 4K p95 Y ms; ...`: fast runners 80-96 ms, slow ones 195-295 ms
  (one run, 99691428, 149 ms, ratio 1.06, did not run this test). `grep -m1 -oE 'upload 1080 p95 [0-9.]+ ms'`.
- Runner image, Chromium (Chrome for Testing 153.0.8010.12) and mesa are the same in every run; region and worker
  differ per run.

### 2.3 What the failures look like

Both attempts end at line 1054 with "Received 0" after the 3000 ms poll, total 11.2-11.7 s (passes take
15.5-18.2 s). The CI trace shows the screen was not black before the crash.

### 2.4 The trace (run 51619442789, cc9bf667; Playwright trace of the test runner)

The test launches its own browser, so the trace holds only the runner's calls: no page console or network events from
the output window.

- First attempt: `Browser.crashGpuProcess` at 8362 ms into the test. The poll's first screenshot starts at +6 ms and
  **returns at +2944 ms**, black. It is the only sample inside the 3000 ms window.
- Retry: the first screenshot takes +6 to +2783 ms, black (Received 0). The second starts at +2888 ms and ends at
  +3021 ms, past the deadline.
- So "every sample black" is really one or two samples: **on a slow runner a screenshot taken right after the crash
  stalls about 2.8 s** while the GPU process comes back, and the 2D window is still black when it is taken.

## 3. Local measurements (2 pinned CPUs, `taskset -c 0,1`)

Time from `Browser.crashGpuProcess` to the first centre sample with `r + g + b > 30` (a temporary log-only print;
the test's poll and threshold were untouched and the print was reverted).

| Run set                                      | Commit   | Passed | Crash to non-black (min / max / mean) |
| -------------------------------------------- | -------- | ------ | ------------------------------------- |
| 4 CPUs (`taskset -c 0-3`)                    | 73d641b8 | 15/15  | 1530 / 2143 / 1756 ms                 |
| 4 CPUs                                       | 1be6b0eb | 15/15  | 1426 / 1971 / 1727 ms                 |
| 2 CPUs, extra load                           | 73d641b8 | 8/8    | 1987 / 2646 / 2212 ms                 |
| 2 CPUs, extra load                           | 1be6b0eb | 8/8    | 1752 / 2511 / 2158 ms                 |
| 2 CPUs, the test alone x10 (no timing print) | 73d641b8 | 10/10  | (21.5-23.5 s a run)                   |

A finer timeline at cc9bf667 (head, unchanged product), sample times in ms after the crash, value `r + g + b`
(127: the navy picture; 0: black):

| Run      | Samples               | First non-black |
| -------- | --------------------- | --------------- |
| no hog 1 | 1619:0 2051:127       | 2051 ms         |
| no hog 2 | 1475:0 1713:127       | 1713 ms         |
| hog 1    | 549:0 2433:127        | 2433 ms         |
| hog 2    | 306:0 1806:0 2649:127 | 2649 ms         |
| hog 3    | 376:0 1643:0 1990:127 | 1990 ms         |

- Locally the window comes back 1.7-2.65 s after the crash; the first screenshot takes 0.3-1.6 s and is black.
  33 of 33 local runs passed: locally there is more slack than on a slow CI runner, and **no local failure was ever
  reproduced** at head or base.
- ADR 0020 (around lines 186-195) recorded the same shape earlier: most of the time is Chromium's GPU process restart
  (the 2D context back about 0.6 s after the crash, then 1.2-1.9 s with no animation frame), and on a more loaded
  machine 0fd83f1a took 2.9-3.8 s, past the 3 s.

## 4. The product mechanism

- `packages/renderer/src/engine.ts`, `createCompositor()`, Canvas 2D path: it builds a `Canvas2DCompositor` and only
  listens for `contextrestored` (GateFix9: it sets `drawnBy = null` so the next frame redraws the blank restored
  context). **Nothing listens for `contextlost`.** The host (`apps/output/src/host.ts`) is told nothing, no hold is
  raised, and the window shows the lost canvas, black, until Chromium restores the context and a frame redraws the
  pictures.
- WebGPU path: `createGpuCompositor(..., onLost)` calls `deviceLost()`, which calls `host.onLost(reason)` at once (the
  main thread raises the hold: `HoldReason 'lost'`, its CPU copy of the last frame, `hold-canvas.ts`, covers the
  screen), destroys the compositor, rebuilds on a fresh canvas (`GPU_LOSS_FRESH_CANVAS_ON`, `requestCanvas`), and
  reports `onRestored(kind)`; the hold comes down on a later copy. The path: `apps/output/src/render.worker.ts`
  (`onLost` posts lifecycle `'lost'`) to `apps/output/src/host.ts` (`case 'lost'`: `raiseHold('lost')`, black if no
  copy was painted yet; snapshots taken around the loss or during the restore probation are dropped; `case
  'snapshot'` with `restoredSnapPending` lowers the hold 100 ms after the rebuilt compositor's first copy).
- Plain-page probe (a Playwright page with an OffscreenCanvas 2D in a worker, animated with rAF, no ordo code):
  after `Browser.crashGpuProcess`, `contextlost` fires at about 30 ms and Chrome restores the context at about 530 ms,
  about 800 ms of black. In the same probe a fresh canvas swapped in on `contextlost`, or a CPU hold canvas
  (`willReadFrequently`) shown on `contextlost`, was **never black**. In ordo the window stays black far longer
  (1.7-2.65 s locally) than the bare restore.

## 5. Fix attempts (neither committed)

1. **Treat a 2D context loss like a WebGPU device loss**: on `contextlost` run `deviceLost` (rebuild on a fresh
   canvas, `giveBack` first). First non-black 1.3-3.07 s (one run 3069 ms, past the wait), and the first sample
   after the crash was often **white** (765) instead of black:

   | Run      | Samples           |
   | -------- | ----------------- |
   | no hog 1 | 1320:765 1625:127 |
   | no hog 2 | 1724:765 2137:127 |
   | hog 1    | 2039:765 2870:127 |
   | hog 2    | 1987:765 2798:127 |
   | hog 3    | 2244:0 3069:127   |

   A black flash swapped for a white one; not committed.

2. **Raise the hold on `contextlost`** (the patch below): `host.onLost` at once, `onRestored('2d')` only after a
   frame has drawn the restored context, and drop snapshots taken across the loss (a copy of a lost canvas is
   white). Its unit test failed before and passed after, the engine tests passed 56/56, renderer typecheck and biome
   were clean, and the real test passed 3/3 under the hog (as it already did locally before). But the **first
   post-crash frame was still white or black** in every run: even the main thread's CPU hold canvas is not on screen
   in the first composited frame after the GPU process restart. Last two rounds:

   | Run      | Samples (round g)         | Samples (round h, the saved patch) |
   | -------- | ------------------------- | ---------------------------------- |
   | no hog 1 | 1622:765 2010:127         | 1407:765 2029:127                  |
   | no hog 2 | 1369:765 1708:127         | 1688:0 2092:127                    |
   | hog 1    | 2546:765 3229:127         | 2650:765 3628:127                  |
   | hog 2    | 1730:0 2290:127           | 1525:0 1948:127                    |
   | hog 3    | 310:765 1753:765 2205:127 | 2107:0 2981:127                    |
   | hog 4    |                           | 2079:765 2767:127                  |

   Not committed: it does not make the first sample after the crash show the picture, so it would not make the test
   pass on a slow runner, and it adds white frames.

The attempted patch (against cc9bf667; `git apply` it to start from there):

```diff
diff --git a/packages/renderer/src/engine.canvas2d-loss.test.ts b/packages/renderer/src/engine.canvas2d-loss.test.ts
new file mode 100644
index 00000000..41677d71
--- /dev/null
+++ b/packages/renderer/src/engine.canvas2d-loss.test.ts
@@ -0,0 +1,181 @@
+import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
+import { CANVAS2D_LOSS_HOLD_ON, RenderEngine } from './engine.ts';
+
+/**
+ * PR 76 CI (chaos-output "a GPU process crash under a Canvas 2D window"): a Canvas 2D window's context lost with the
+ * GPU process raises the main thread's hold at once (`onLost`: its CPU copy of the last frame covers the lost canvas),
+ * and once the browser has restored the context and a frame has drawn the layers on it again, `onRestored('2d')` (the
+ * next copy uncovers it). Before, nothing was told: the window showed the lost canvas, black, until the browser's own
+ * restore and a redraw (measured 1.7-2.6 s after `Browser.crashGpuProcess` on two pinned CPUs; on the slower CI runners
+ * the one screenshot the test's 3 s allowed, taken 2.8 s after the crash, was black, 6 of 6 attempts).
+ * `CANVAS2D_LOSS_HOLD_ON`, read as an injected default (`EngineOptions.holdOn2dLoss`), tested both ways.
+ */
+
+type Listener = () => void;
+
+class LossCanvas {
+  readonly width = 64;
+  readonly height = 36;
+  readonly listeners = new Map<string, Listener[]>();
+  fills = 0;
+  getContext(): unknown {
+    return new Proxy(
+      {},
+      {
+        get: (_t, k) => (k === 'fillRect' ? () => this.fills++ : () => undefined),
+        set: () => true,
+      },
+    );
+  }
+  addEventListener(type: string, fn: Listener): void {
+    const l = this.listeners.get(type) ?? [];
+    l.push(fn);
+    this.listeners.set(type, l);
+  }
+  fire(type: string): void {
+    for (const fn of this.listeners.get(type) ?? []) fn();
+  }
+}
+
+const FRAME_MS = 16;
+
+async function make(holdOn2dLoss?: boolean, snapEveryMs = 0) {
+  const events: string[] = [];
+  const canvas = new LossCanvas();
+  let pending: ((ts: number) => void) | null = null;
+  let ts = 0;
+  const engine = new RenderEngine(
+    {
+      canvas: canvas as unknown as OffscreenCanvas,
+      width: 64,
+      height: 36,
+      testPixel: false,
+      forceCanvas2d: true,
+      clear: { r: 0, g: 0, b: 0, a: 1 },
+      clockOffset: 0,
+      gpuRetryMs: 0,
+      gpuFence: false,
+      gpuUpload: false,
+      ...(holdOn2dLoss !== undefined ? { holdOn2dLoss } : {}),
+    },
+    {
+      raf: (cb) => {
+        pending = cb;
+        return 1;
+      },
+      wallNow: () => ts,
+      setTimeout: () => 0,
+      onLost: (reason) => events.push(`lost:${reason}`),
+      onRestored: (k) => events.push(`restored:${k}`),
+      onSnapshot: (b) => events.push(`snapshot:${(b as unknown as { n: number }).n}`),
+      requestCanvas: async () => {
+        events.push('needCanvas');
+        return new LossCanvas() as unknown as OffscreenCanvas;
+      },
+    },
+  );
+  expect((await engine.start()).kind).toBe('2d');
+  // Copies only where a test asks (a stubbed createImageBitmap); the main thread's side is host.ts.
+  engine.setSnapshot(snapEveryMs, 64, 36);
+  const frames = (n = 1) => {
+    for (let i = 0; i < n; i++) {
+      const cb = pending;
+      pending = null;
+      cb?.((ts += FRAME_MS));
+    }
+  };
+  return { engine, events, canvas, frames };
+}
+
+describe('RenderEngine: a Canvas 2D context lost with the GPU process (PR 76 CI)', () => {
+  beforeEach(() => {
+    vi.stubGlobal('OffscreenCanvas', LossCanvas);
+  });
+  afterEach(() => {
+    vi.unstubAllGlobals();
+  });
+
+  it('ships on', () => {
+    expect(CANVAS2D_LOSS_HOLD_ON).toBe(true);
+  });
+
+  it('raises the hold at the loss, and says restored once the restored context is drawn, not before', async () => {
+    const { engine, events, canvas, frames } = await make();
+    frames(3);
+    canvas.fire('contextlost');
+    // The hold goes up in the same turn as the loss: the main thread's copy covers the lost canvas.
+    expect(events).toEqual(['lost:the Canvas 2D context was lost']);
+    expect(engine.telemetry().gpuLost).toBe(1);
+    frames(5);
+    expect(events, 'nothing is restored while the context is lost').toHaveLength(1);
+    const before = canvas.fills;
+    canvas.fire('contextrestored');
+    expect(events, 'not before a frame has drawn the restored context').toHaveLength(1);
+    frames(1);
+    expect(canvas.fills, 'the frame after the restore draws (the clear colour is filled)').toBe(before + 1);
+    expect(events).toEqual(['lost:the Canvas 2D context was lost', 'restored:2d']);
+    // No fresh canvas: the browser's restored context is drawn on.
+    expect(events).not.toContain('needCanvas');
+    frames(5);
+    expect(events).toHaveLength(2);
+  });
+
+  it('a second loss after the restore raises the hold again; a restore with no loss told says nothing', async () => {
+    const { events, canvas, frames } = await make();
+    frames(2);
+    canvas.fire('contextrestored');
+    frames(2);
+    expect(events).toEqual([]);
+    canvas.fire('contextlost');
+    canvas.fire('contextlost');
+    expect(events, 'one loss told once').toHaveLength(1);
+    canvas.fire('contextrestored');
+    frames(1);
+    canvas.fire('contextlost');
+    canvas.fire('contextrestored');
+    frames(1);
+    expect(events).toEqual([
+      'lost:the Canvas 2D context was lost',
+      'restored:2d',
+      'lost:the Canvas 2D context was lost',
+      'restored:2d',
+    ]);
+  });
+
+  it('hands the main thread no copy taken across the loss or before the restored context is drawn', async () => {
+    const asked: ((b: unknown) => void)[] = [];
+    vi.stubGlobal('createImageBitmap', () => new Promise((r) => asked.push(r)));
+    const { events, canvas, frames } = await make(true, 100);
+    // An unchanged frame is drawn again (and copied) at the floor, IDLE_REDRAW_MS.
+    frames(20);
+    expect(asked.length).toBeGreaterThan(0);
+    // A copy asked before the loss that comes back after it: the lost canvas's pixels (white), not the picture.
+    canvas.fire('contextlost');
+    asked.shift()!({ n: 1, close: () => undefined });
+    await Promise.resolve();
+    frames(20);
+    for (const r of asked.splice(0)) r({ n: 2, close: () => undefined });
+    await Promise.resolve();
+    expect(events).toEqual(['lost:the Canvas 2D context was lost']);
+    // The restored context drawn: the copy of that frame is handed over (it uncovers the window).
+    canvas.fire('contextrestored');
+    frames(1);
+    expect(asked).toHaveLength(1);
+    asked.shift()!({ n: 3, close: () => undefined });
+    await Promise.resolve();
+    expect(events).toEqual(['lost:the Canvas 2D context was lost', 'restored:2d', 'snapshot:3']);
+  });
+
+  it('switch off (as before): a lost Canvas 2D context tells nothing; the restored one is still drawn', async () => {
+    const { engine, events, canvas, frames } = await make(false);
+    frames(3);
+    canvas.fire('contextlost');
+    frames(3);
+    const before = canvas.fills;
+    canvas.fire('contextrestored');
+    frames(1);
+    expect(canvas.fills).toBe(before + 1);
+    expect(events).toEqual([]);
+    expect(engine.telemetry().gpuLost).toBe(0);
+  });
+});
diff --git a/packages/renderer/src/engine.ts b/packages/renderer/src/engine.ts
index b2000bbf..de90f5f4 100644
--- a/packages/renderer/src/engine.ts
+++ b/packages/renderer/src/engine.ts
@@ -86,6 +86,8 @@ export type EngineOptions = {
   gpuRetryMs?: number;
   /** A lost WebGPU device is rebuilt on a fresh canvas (`GPU_LOSS_FRESH_CANVAS_ON`, the default). */
   freshCanvasOnLoss?: boolean;
+  /** A Canvas 2D context the browser lost holds the main thread's copy until it is drawn again (`CANVAS2D_LOSS_HOLD_ON`). */
+  holdOn2dLoss?: boolean;
   /** WebGPU upload budget per frame (GpuInit; defaults in gpu.ts), for the venue measurements. */
   uploadBudgetBytes?: number;
   uploadBudgetMs?: number;
@@ -129,6 +131,16 @@ export const GPU_RETRY_MAX_MS = 15 * 60_000;
  * read as an injected default (`EngineOptions.freshCanvasOnLoss`) and tested both ways; a test never edits it.
  */
 export const GPU_LOSS_FRESH_CANVAS_ON = true;
+/**
+ * PR 76 CI (chaos-output "a GPU process crash under a Canvas 2D window"): a Canvas 2D context lost with the GPU process
+ * (`contextlost` on the canvas) tells the main thread `onLost` at once, so it shows its CPU copy of the last frame (the
+ * hold, HOLD_CPU_CANVAS_ON) over the lost canvas; once the browser has restored the context and a frame has drawn the
+ * layers on it again, `onRestored('2d')` (Canvas 2D: no probation, the next copy uncovers it). Before, nothing was told:
+ * the window showed the lost canvas, black, until the browser's own restore and a redraw (measured 1.7-2.6 s after
+ * `Browser.crashGpuProcess` on two pinned CPUs). A compile-time constant read as an injected default
+ * (`EngineOptions.holdOn2dLoss`) and tested both ways; a test never edits it.
+ */
+export const CANVAS2D_LOSS_HOLD_ON = true;
 
 /** Snapshots (the hold image and the program view) are never taken more often than this. */
 export const SNAP_MIN_MS = 140;
@@ -178,6 +190,12 @@ export class RenderEngine {
   private running = false;
   private rebuilding = false;
   private gpuContextUsed = false;
+  /** PR 76 CI: the Canvas 2D context was lost (`onLost` told) and the browser restored it: say restored once drawn. */
+  private canvas2dRestored = false;
+  private canvas2dLost = false;
+  /** PR 76 CI: Canvas 2D context losses so far, and their count when the copy on its way was asked (`onSnapDone`). */
+  private losses2d = 0;
+  private snapLosses = 0;
   private gpuDisabled?: string;
   private lossTimes: number[] = [];
   private gpuRetryDelay = 0;
@@ -257,8 +275,9 @@ export class RenderEngine {
   private snapOpts: ImageBitmapOptions = { resizeWidth: 640, resizeHeight: 360, resizeQuality: 'low' };
   private readonly onSnapDone = (b: ImageBitmap) => {
     this.snapBusy = false;
-    if (this.rebuilding || !this.compositor) {
-      // Copied from a canvas whose device was lost meanwhile: its pixels are not the picture (white).
+    if (this.rebuilding || !this.compositor || this.canvas2dLost || this.snapLosses !== this.losses2d) {
+      // Copied from a canvas whose device was lost meanwhile: its pixels are not the picture (white). PR 76 CI: so is a
+      // copy of a Canvas 2D canvas lost while it was taken, or not restored and drawn again yet (`canvas2dLost`).
       this.snapSeq = -1;
       b.close();
       return;
@@ -461,9 +480,23 @@ export class RenderEngine {
       gpuAssistFor(this.opts.canvas, this.opts),
     );
     // GateFix9: a 2D context the browser restored after a loss starts blank; the next frame draws it (`showsDrawn`).
-    this.opts.canvas.addEventListener?.('contextrestored', () => {
+    const canvas = this.opts.canvas;
+    const hold = this.opts.holdOn2dLoss ?? CANVAS2D_LOSS_HOLD_ON;
+    canvas.addEventListener?.('contextrestored', () => {
       this.drawnBy = null;
+      if (hold && this.opts.canvas === canvas && this.canvas2dLost) this.canvas2dRestored = true;
     });
+    // PR 76 CI: the hold covers a lost context until the restored one is drawn (`CANVAS2D_LOSS_HOLD_ON`). Only the
+    // canvas drawn on counts (one given up before may still report).
+    if (hold)
+      canvas.addEventListener?.('contextlost', () => {
+        if (this.opts.canvas !== canvas || this.kind !== '2d' || this.canvas2dLost) return;
+        this.canvas2dLost = true;
+        this.canvas2dRestored = false;
+        this.losses2d++;
+        this.gpuLost++;
+        this.host.onLost?.('the Canvas 2D context was lost');
+      });
     this.kind = '2d';
     if (note) this.error = note;
     this.adoptStacks(this.compositor);
@@ -759,6 +792,8 @@ export class RenderEngine {
     // close-016 leak check: a lost GPU put the memory bitmaps back in place of its copies: the frame is drawn again.
     // close-016 hold: while a flip is due, only what that flip shows is copied (`Compositor.copyPending`).
     if (this.compositor?.copyPending?.(this.inputs, this.flipComing())) this.drawnBy = null;
+    // PR 76 CI: the restored Canvas 2D context is drawn on the next frame that draws, and copied right after it.
+    if (this.canvas2dRestored) this.drawnBy = null;
     const cp = g !== undefined && this.checkpointIfFlips();
     this.tickFrame(now, frameMs);
     const c = this.compositor;
@@ -819,6 +854,12 @@ export class RenderEngine {
     if (cp) this.commitLayers();
     this.remember(c, ts);
     this.clock.tick(ts);
+    if (this.canvas2dRestored) {
+      this.canvas2dRestored = false;
+      this.canvas2dLost = false;
+      this.snapLast = 0;
+      this.host.onRestored?.('2d');
+    }
     // Canvas 2D never presents garbage: its first frame can be copied at once (review F2).
     if (this.snapNotBefore === 0) this.snapNotBefore = this.kind === '2d' ? now : now + SNAP_SETTLE_MS;
     if (
@@ -845,6 +886,7 @@ export class RenderEngine {
         if (!fading) this.snapFlips = flips;
         const live = this.layers[LAYER_INDEX.slide]!.liveStack;
         this.snapCue = live.key !== '' ? live.cueIndex : this.markerLive;
+        this.snapLosses = this.losses2d;
         createImageBitmap(this.opts.canvas, this.snapOpts).then(this.onSnapDone, this.onSnapFail);
       }
     }
```

## 6. Hypotheses ruled out

The first failure (73d641b8) came right after the PRERENDER_VERSION 1 to 2 change (1be6b0eb to 73d641b8), so that was
checked first.

- **PRERENDER_VERSION.** `git diff 1be6b0eb..73d641b8` touches 11 files: `apps/hub/src/prerenderkeys.ts`,
  `apps/hub/src/slidetasks.ts`, hub tests, `PRERENDER_VERSION` in `packages/domain/src/prerender.ts`, domain tests,
  `packages/renderer/src/prerender-version.test.ts` and docs. No renderer, output or e2e source. `PRERENDER_VERSION`
  and `prerenderKey` appear in no non-test file of `apps/output/src` or `packages/renderer/src`. The test uses a fresh
  hub, so every key is computed at the new version on both sides. Local timing at the two commits is the same
  (section 3), and 702f8ae6 (version 2) passed on a fast runner.
- **Hub or operator churn.** This test's hub logs (port 16057) have the same request lines at head and base: auth,
  media, songselect, PUT presentation, settings, playlists, goLive (6437 bytes both times), auth, settings. No bake,
  picture-key or prerender traffic, no repeated writes.
- **CI keyed on the version.** No cache key, env or harness setting reads it; runner image, Chromium and mesa are the
  same in every run.
- **Stand-by or picture keys.** A song has no picture rows, so the output's picture link is never created and nothing
  calls `prerenderKey` or `standbyId` (`apps/output/src/picture-link.ts` header: "A cue with no picture row never
  reaches it"). The Canvas 2D window has no picture keys in this test.

What does fit: the runner class (section 2.1). Every failure is on a slow runner; every fast-runner run passed.

## 7. Open questions

- Can the **first composited frame after a GPU process restart** show anything ordo holds? In attempt 2 even the
  main thread's CPU hold canvas was not on screen in that frame (white or black). Is that frame the browser's own
  (the compositor's surface not yet re-established), whatever the page draws? The plain-page probe was never black
  with a hold canvas, so something differs in ordo: the output window's layer tree (video elements, the hold canvas'
  size and CSS, the transferred OffscreenCanvas of the render worker), or timing under load.
- Why does ordo's window stay black 1.7-2.65 s locally when a bare OffscreenCanvas 2D is restored in about 530 ms?
  The ADR's split (context back at about 0.6 s, then 1.2-1.9 s with no animation frame in the render worker) points at
  the worker's rAF stopping after the restart; what restarts it?
- How much of the slow-runner failure is the **screenshot stall** (about 2.8 s for the first screenshot after the
  crash, section 2.4) and how much is the window itself? A page-side timestamp of the first non-black frame (e.g.
  from the render worker's telemetry) would separate the two; the CI trace has no page events.

## 8. Suggested next steps

1. Reproduce the slow-runner shape locally: 2 pinned CPUs plus one or two hogs, or a CI run with extra timing
   prints (log-only, reverted after). Record the first-screenshot duration and the page-side time of the first drawn
   frame after the crash.
2. Instrument the output window: `contextlost` / `contextrestored` times in the render worker, the worker's first
   rAF after the restore, the main thread's first rAF, and the hold canvas' visibility, all against the crash time.
3. Rebuild the plain-page probe step by step towards the output window (a hold canvas the size and CSS of ordo's, a
   transferred OffscreenCanvas in a worker, a video element) to find what makes the first frame white or black.
4. Chrome flags to look at, with the GL switches the e2e uses (`e2e/chromiumargs.ts`, `webgpuLaunch()`): how the GPU
   process restart is handled (e.g. whether the display compositor runs in the GPU process or the browser process),
   and whether a software-composited fallback after the crash shows the page's last frame. A flag only helps if the
   venue's shell (`apps/shell`) can set it too; a test-only flag does not fix the product.
5. A presenter-level black-frame guard: the main thread keeps the hold canvas up (or a CSS background of the last
   copy) from `contextlost` until the render worker reports a drawn, copied frame on the restored context, and the
   hold is a plain DOM layer that does not depend on the GPU process. Attempt 2 is the start of this; what is missing
   is making the hold itself visible in the first frames after the restart.
6. Whatever the fix: failing-first (a unit test that pins the new behaviour, e.g. the patch's
   `engine.canvas2d-loss.test.ts`), then the real test x10 under the lock on 2 CPUs with a hog, the WebGPU crash test
   (line 952) alongside, and a CI run on a slow runner (check the ratio and the bench p95 of that run, section 2.2).

**Do not** change the test, its 3000 ms poll, its `> 30` threshold or the `neverBlack` windows, and do not skip,
quarantine or retry-loop it. If the conclusion is that the product cannot beat the browser's restart, bring the
measurements to the owner.
