# GateFix9: gate epoch 9's arm M reload stop (the output page starved after a reload)

Worktree /home/user/wt/GateFix9, branch b1r/GateFix9 from origin/claude/gallant-cray-w126y8 at 3281be6. The stop:
epoch 9 (O53) at code key 8d6732db206879d1, tier 2, mutation ef16's clean-tree baseline (arm M), reload step:
`reload: the live cue again, Expected: 5, Received: null` after 20 s (docs/design/29-b1/notes/gate.md, epoch 9).
Owner ask 1 of that stop: trace why SwiftShader's GPU process uses about 2 CPUs with no GO in flight, and fix it if
it is ours. It is ours: the render worker drew every frame, changed or not. Fixed failing-first below. Ask 2
(smartart.test.ts:431's 5 s bound) is not touched here.

## Diagnosis

Evidence: the gate's ledger and diag-e9a1 (trace, flip ring, `top` samples of the failed runs), then probe runs of arm
M in this worktree (`CHROMIUM_KEEP_GL_SWITCHES=1 taskset -c 0,1 pnpm -s exec playwright test e2e/prerender.spec.ts
--project=chromium --retries=0 -g 'arm M:'`, under the heavy lock). The probes were a local, uncommitted edit of arm M:
GPU-process RSS and CPU over an idle window before each step, a 200 ms evaluate ping after the reload, then per-thread
CPU of every Chromium process from /proc. Logs: scratchpad gf9/ (`<label>-<n>.log`).

1. Every reload freezes the page, not only the failing ones. With a ping running from the reload on, the clean tree
   (base5, 11:58-12:02Z) shows `slow pings 1058+88562`: the first evaluate after the reload took 88.6 s. The passing
   runs print "the live cue 5 shown again within 44474 / 38036 / 79999 ms": the freeze mostly falls inside
   `cacheReady`, which has a longer timeout, and arm M fails only when it reaches the 20 s `heldCue` poll. That is
   the 1-in-3 failure rate the gate saw.
2. The freeze grows with the idle time before the reload (5 s more idle: 38-44 s became 80-88 s), and the GPU
   process's RSS grows about 2 MB/s at 177-182 % CPU while the output is idle with cue 5 live (`gpu rss 243 -> 254
   MB, cpu 180% over 5038 ms`). Work queues in the GPU process faster than SwiftShader runs it; after the reload the
   new page waits behind the queue. This is the growth Answers12 measured on main too (O41), seen from the page.
3. Not `desynchronized: true` (canvas2d.ts): with it false (nodesync, 12:02-12:07Z) the same 177-182 % and
   `slow pings 1259+92642`, a failure.
4. The render worker's frame loop is the cause: drawing only every 30th unchanged frame (a throwaway hack, skip30,
   12:07-12:09Z) brought the GPU process to 2-46 % CPU, its RSS flat, and the reload to 845 / 926 ms (whole test
   36-37 s against 72-130 s).

So the 2 CPUs are the output redrawing an unchanged 1920x1080 frame 60 times a second, each frame composited by
SwiftShader. Main 4c712d2 draws every frame as well (engine.ts onFrame), so it is not new in B1; the gate's
2-pinned-CPU runs with the switch only make it visible. On real hardware it costs GPU time and power for nothing.

## Fix (2414b12, 2158f0b)

packages/renderer/src/engine.ts: a frame that would show exactly what the last drawn frame shows is not drawn
(`unchanged`, `remember`). A compositor draws only the layers' live stacks (the armed stack in a crossfade, the
incoming copy in an in-place fade, weighted by the time), the video frames, the clear colour and the test pixel
(`FrameInputs`; canvas2d.ts and gpu.ts read `now` only through `weight` / `refadeWeight`). A frame is drawn when:

- the compositor is not the one that drew last (a new or rebuilt one; also after a restored 2D context, which
  `contextrestored` marks);
- IDLE_REDRAW_MS (500 ms) of the frame clock passed since the last drawn frame (the floor);
- a layer is fading or in-place fading, or the last drawn frame was within a fade (its end shows full weight);
- a layer's live index or live stack `version` changed (every content change takes a new global version);
- a video slot's version or generation, the clear colour or the test pixel changed;
- a flip is pending with the GO counter's guard (O46's checkpoint frame), as before.

A frame not drawn still uploads armed content (`drainUploads(f, true)`, WebGPU strips) and ticks the frame clock;
it takes no snapshot (the next drawn frame or the floor does). apps/output/src/render.worker.ts: a frame not drawn
because the canvas already shows it counts as drawn for the B1 flip ring (`framesDrawn + framesSkipped`), so the
ring's `drawn` flag keeps its meaning.

Two existing assertions changed with the behaviour, both still exact (engine.frames.test.ts): the video test
expected `['a', 'a', 'b']` (the second frame redrew 'a') and now expects `['a', 'b']` plus a new check that 'a' is
still the presented frame on the frame between; the upload test expected `['submit', 'copy:B:...']` on a frame
that only armed B and now expects `['copy:B:...']` (no draw, the armed upload still happens).

## Red first

The new file packages/renderer/src/engine.idle.test.ts (10 tests) on the old engine (HEAD's engine.ts restored,
12:30Z):

```
× ... > draws a cut, then leaves the canvas showing it while nothing changes   AssertionError: expected 32 to be 2
× ... > draws at least one frame every IDLE_REDRAW_MS                         AssertionError: expected 128 to be 4
× ... > draws every frame of a crossfade, and the frame that ends it          AssertionError: expected 44 to be 14
× ... > draws a new video frame                                               AssertionError: expected 31 to be 1
× ... > keeps uploading armed content on a frame it does not draw             (red)
× engine.frames.test.ts > presents frames by the media time ...   expected [ 'a', 'a', 'b' ] to deeply equal [ 'a', 'b' ]
× engine.frames.test.ts > draws nothing it has not uploaded ...   expected [ 'submit', 'copy:B:layer1-stack0' ] to deeply equal [ 'copy:B:layer1-stack0' ]
```

The tests that the old engine passes (it drew everything) guard the conditions that must draw; each is shown red by
a committed mutation, all run with `pnpm mutate <id> --run` at f399755 (12:47-12:52Z, every Expect matched, exit 0):

| id   | breaks                                                       | red (failed / 10)                                  |
| ---- | ------------------------------------------------------------ | -------------------------------------------------- |
| gf9a | every frame drawn again (the old behaviour)                  | 7: cut, floor, fade, video, pixel, ctx, uploads   |
| gf9b | a running fade counts as unchanged                           | 1: crossfade                                       |
| gf9c | the frame that ends a fade not drawn                         | 1: crossfade                                       |
| gf9d | a new live version counts as unchanged                       | 2: cut, refresh in place                           |
| gf9e | a new video frame of the same generation counts as unchanged | 1: video                                           |
| gf9f | a new clear colour counts as unchanged                       | 1: clear                                           |
| gf9g | a new test pixel counts as unchanged                         | 1: test pixel                                      |
| gf9h | the last drawn compositor not compared                       | 1: context restored                                |
| gf9i | no 500 ms floor                                              | 1: floor                                           |
| gf9j | a frame not drawn uploads no armed content                   | 2: uploads, crossfade                              |
| gf9k | no `contextrestored` listener                                | 1: context restored                                |

gf9e and gf9h first stayed GREEN (12:39Z): the video test's first frame also changed the slot generation, and a
rebuilt compositor renews every stack version when it adopts them, so neither check was the one that drew. The
video test now sends a second frame of the same generation, and the compositor check is held by the 2D
context-restored test (the only path where the compositor is the same and nothing else changed). Rows added to plan
section 6.

## Runs

- Arm M after the fix, 5 runs as ef16's baseline runs it (switch on, taskset 0,1, heavy lock, 12:43:49-12:46:49Z):
  5 of 5 passed, 33-37 s each (72-130 s before). Reload: "the live cue 5 shown again within" 1100, 3249, 4485, 5234,
  1008 ms (38036-88312 ms before); the next GO's holds 7.7-16.5 ms against 183.3. The probe build of the same fix
  (fixb, dbg3, dbg4, 12:14-12:21Z): render worker 2 draws/s while idle (`drawn 30 skipped 271`), GPU RSS flat
  (`160 -> 161 MB` over 15 s), reload 0.9-3.8 s.
- What is left of the GPU process's CPU while idle comes in bursts on SwiftShader's worker threads (Thread<00-03>,
  about 1.3 s each per 5 s window, then about 0.55 s), not tied to the render worker's 2 draws/s; most likely the
  link's live drawing of armed cues and the asset worker's picture decodes. Not chased further: it no longer queues
  (RSS flat) and the reload no longer waits.
- Unit at 2414b12: packages/renderer + apps/output 173 files, 2288 tests passed. Typecheck 0, lint 0 at f399755.
- e2e sanity at f399755 (switch on, no taskset, heavy lock, 12:47:01-13:01:45Z): e2e/prerender.spec.ts (untagged
  arms and pre-flip safety), chaos-output, outputs, slide-media, live-frame and split-full, `--grep-invert @nightly
  --retries=0`: 40 passed (14.7 min).
- Whole unit suite at f399755, twice: niced on CPUs 2,3 while the e2e run held 0,1 (12:52-13:19Z) and alone under
  the heavy lock (13:20:07-13:29:41Z): both times `Test Files 2 failed | 630 passed (632)`, `Tests 2 failed | 8053
  passed | 1 skipped`. The two:
  - packages/pptx-scene/src/smartart.test.ts:431 (5 s bound): `expected 6539.357655 to be less than 5000` (loaded
    run); passed alone right after. The epoch 9 stop's ask 2, not touched here.
  - apps/output/src/picture.workers.browser.test.ts, "conformance subset, cold decodes without a stall verdict, a real
    hang seen once": `the picture was delivered to the render port: expected null not to be null`. That case runs the
    asset worker alone (no render worker, no engine frame loop). Alone, alternating head and 3281be6 (the tree
    before this step, in a temporary worktree) under the heavy lock, 13:30-13:36Z: head 13 of 14 passed (the one
    failure the first run), 3281be6 9 of 10 passed (its failure the last run). So it fails on the tree before the fix
    too; not caused by it, not fixed here, nothing re-run to green.
  So headGreen is false at this head by the definition (typecheck, lint, whole suite green): two known or
  pre-existing flaky tests, listed as asks.

## Lens 4 (test honesty) on the fix, guidance 26

1. Rows and patches: gf9a-gf9k each have a plan section 6 row and a patch; all eleven applied at f399755 and went red
   for the named test with every Expect matched (the runner's JSON report, not the exit code alone).
2. Claim: "the output draws a frame only when what it shows changed, or every 500 ms." Weakest program that passes:
   one that draws on any change of the inputs listed and also on some unchanged frames below the floor; the cut,
   video and fade tests' QUIET windows (30 frames, under 500 ms) assert no extra draw, so it fails. A program that
   misses a visible change outside the listed inputs would pass: the list is complete only while compositors read
   nothing else (canvas2d.ts and gpu.ts read `now` only through the fade weights today). Stated in `unchanged`'s
   comment; a new time-driven input must join it.
3. The render worker's `shownFrames` (a skipped frame counts as drawn for the ring) has no unit test or mutation: the
   worker script is not unit-loaded. The ring records a flip on a skipped frame only when a pending cue's key was
   already live (a re-send); a mutation dropping `framesSkipped` there would likely stay green in every arm. Open
   item, not hidden.
4. Fakes: the `Counter` compositor marks every stack ready on its drains, so it does not model WebGPU's strip gating;
   the real GpuCompositor on the fake device (engine.frames.test.ts, upload test) covers that the armed upload
   happens on a frame that is not drawn.
5. Nothing skipped, no retries, no bound moved; the two changed expectations in engine.frames.test.ts stay exact and
   one gained an assertion. Arm M and ef16 are unchanged.

## Open items

- `shownFrames` in apps/output/src/render.worker.ts is not guarded by a test (lens 4 item 3).
- The gate's own re-run of epoch 9 (or an epoch 10) is the gate's step, not this one; code key changed.

## Asks

- (non-blocking, owner) apps/output/src/picture.workers.browser.test.ts's conformance case fails about 1 in 10 runs
  on this machine, on the tree before this step as well (`the picture was delivered to the render port: expected
  null not to be null`). Say whether it is diagnosed before the next gate epoch; tier 1's O18 re-run alone would
  meet it there.

- (non-blocking, owner) The fix changes main's behaviour, not only B1's: an idle output now draws twice a second
  instead of 60 times. Say whether IDLE_REDRAW_MS = 500 ms is acceptable as the floor, or whether the owner wants a
  different floor (it bounds how long a missed input could leave a stale frame on screen).
