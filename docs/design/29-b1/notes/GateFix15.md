# GateFix15: epoch 15's tier 3 stop (e2e-chromium-3840, void cap) diagnosed; no code cause, nothing changed

Worktree /home/user/wt/GateFix15, branch b1r/GateFix15 from origin/claude/gallant-cray-w126y8 at 5e2ac69 (the gate's
epoch 15 notes). Runs below started 06:44Z-06:46Z on 2026-12-12 (`date -u`), each under the heavy lock, retries 0,
workers 1, after `pnpm build` (20 s).

## What stopped

Epoch 15 (O71) at code key e78dc5b36d8d1971 stopped with `GATE STOP tier 3 e2e-chromium-3840 #0: void-cap`: five of the
ten `@w3840` tests ended with `WebGPU device lost 3 times in a minute (...); using Canvas 2D` (or `webgpu` expected, `2d`
received). The part ran without CHROMIUM_KEEP_GL_SWITCHES=1, as O61 says. The gate's own diagnosis (gate.md, Epoch 15)
showed that head and main 4c712d2 fail alike without the switch, and that all ten pass with it.

## Root cause (new here): no shared-image backing for a WebGPU canvas without ANGLE SwiftShader

I re-ran the failing test with `DEBUG=pw:browser`, so Chromium's stderr is in the log. The flip ring does not apply: no
flip is late. The ledger and the traces show only the losses and the fall back to 2d. In the live-frame (A) trace's log
ring:

```
06:31:40.949 renderer ready: webgpu
06:31:40.969 GPU device lost: Device was destroyed.; rebuilding
06:31:41.587 renderer restored (webgpu)
06:31:41.598 GPU device lost: Device was destroyed.; rebuilding
06:31:41.942 renderer restored (webgpu)
06:31:41.956 GPU device lost: A valid external Instance reference no longer exists.; rebuilding
06:31:42.009 renderer restored (2d)
```

Each loss comes 10-20 ms after the device is ready, at the first present. The product does not destroy the device: the
`destroyed` flag in `createGpuCompositor` (packages/renderer/src/gpu.ts:349-356) hides the loss when it does. Chromium's
stderr in the same window shows what happens, once per loss:

```
ERROR:gpu/command_buffer/service/shared_image/shared_image_factory.cc:882] Could not find SharedImageBackingFactory with
  params: usage: Gles2Read|RasterRead|DisplayRead|WebgpuRead|WebgpuSwapChainTexture|RasterWrite|WebgpuWrite,
  format: RGBA_8888, share_between_threads: 0, gmb_type: empty, size: 1920x1080, debug_label: WebGPUSwapBufferProvider_...
ERROR:.../shared_image_factory.cc:950] CreateSharedImage: could not create backing.
ERROR:gpu/ipc/service/shared_image_stub.cc:246] SharedImageStub: Unable to create shared image
INFO:CONSOLE:0] "A valid external Instance reference no longer exists.", source: http://out1.localhost:.../?...&renderer=webgpu
```

This container's Chromium wrapper (/opt/pw-browsers/chromium-1243/chrome-linux64/chrome, which also covers the
headless shell) removes `--use-angle=swiftshader` unless CHROMIUM_KEEP_GL_SWITCHES=1. Without it, the GPU process has no
GL to back a WebGPU canvas's swap buffer (`Gles2Read|RasterRead|DisplayRead`), so the swap-chain shared image cannot be
created and the device is lost when the canvas presents. The engine's rule of three losses in a minute
(packages/renderer/src/engine.ts:398-408) then moves the window to Canvas 2D, as designed.

The size is not the cause. Every failed backing in these runs is **1920x1080**. In pptx-native :75, all three failures
are on its 1080 WebGPU window, not on the 3840 one. The cause is the switch, on any `renderer=webgpu` window. The
`@w3840` part is simply the first tier 3 run under O61 that opens WebGPU windows without the switch. The picture arms
and tier 0's N-3840 arms ran without the switch and passed because every arm window is `renderer=2d`
(e2e/prerender-arms.ts:83, :92, :1133, :2008, :2297, :2483), which needs no swap-chain backing.

| run (2026-12-12, head 5e2ac69 = code key e78dc5b36d8d1971)           | result                              | backing failures |
| -------------------------------------------------------------------- | ----------------------------------- | ---------------- |
| pptx-native.spec.ts `@w3840`, no switch, `DEBUG=pw:browser` (06:44Z) | 1 failed (`webgpu` exp., `2d` rec.) | 3, all 1920x1080 |
| pptx-text.spec.ts:83 (1080 only), switch off (06:45Z)                | 1 passed (10.9 s)                   | 3, all 1920x1080 |
| pptx-text.spec.ts:83, CHROMIUM_KEEP_GL_SWITCHES=1 (06:45Z)           | 1 passed (11.8 s)                   | 0                |

Logs: scratchpad gf15/pn-noswitch.log, pt83-sw0.log, pt83-sw1.log.

## Fix: none possible in code without weakening O61

- Product: nothing to fix. A canvas that cannot be presented loses its device, and the engine falls back to 2d and
  reports it. This is the designed behaviour, and main does the same.
- Tests: the five failures are true. Each asserts that the window draws on WebGPU (`compositor` `webgpu`, telemetry
  `error` empty), and in this environment without the switch it does not. Accepting 2d or ignoring the error would
  loosen them.
- Gate: there are two ways to make tier 3 pass. One is to run e2e-chromium-3840 with the switch. The other is to keep
  the windows on GPU some other way past the wrapper, for example `--use-angle=vulkan`, which the wrapper does not
  remove and which puts all drawing on SwiftShader again. Both contradict O61 ("every e2e run that opens a 3840 window
  runs without CHROMIUM_KEEP_GL_SWITCHES=1"), and the second also defeats its purpose. Treating the five as voids beyond
  Q134's cap would loosen a bound. Each needs the owner. So no failing-first fix exists for this step: nothing was
  committed except these notes, and no gate run was made or rerun.

## Lens 4 (test honesty) review, guidance/26 lens 4, items 2 and 6

No fix moved the head, so there is no new test to review. I applied lens 4 to the five tests that stopped the gate, and
to the 1080 suite's WebGPU checks that this diagnosis touches.

1. The five `@w3840` tests (effect-units :101, :168; live-frame :360 (A); pptx-lineart :65; pptx-native :75). Claim: the
   outputs draw correctly on WebGPU. The weakest program that passes would have to keep `compositor` `webgpu` and the
   error empty to the end of the test. A device that never presents fails that, as here. Honest: they went red for the
   stated reason, and no test was skipped or loosened.
2. Finding (not fixed here, outside this step): pptx-text.spec.ts:157 checks `expect.poll(... compositor).toBe('webgpu')`
   once, before it draws, and never checks the error at the end. Without the switch, the run above passed with three
   WebGPU swap-buffer failures in the run (the same signature that moved the `@w3840` windows to 2d). Its drawing checks
   pass on Canvas 2D too. So the weakest program that passes, a WebGPU path that loses its device at every present and
   draws on 2d, has the defect the test's "on WebGPU" heading claims to exclude. With the switch (CI and the gate's 1080
   part) the WebGPU path works, so nothing is hidden today. pptx-media, slide-media and pptx-lineart's 1080 part use the
   same pattern (grep `toBe('webgpu')`) and should be checked the same way. A fix would add an end-of-test check that
   `compositor` is still `webgpu` and `error` is empty. It would be red first when run without the switch (as above) and
   green with it. It is listed as an ask, not done, because it is not this step's cause.

## Open items

- The tier 3 items not run (picture-arms, picture-arms-3840, phones, shell, fidelity-pro7, fidelity-census,
  goldens-local) wait for the owner's ruling (O71).

## Asks for the owner

1. (blocking for another epoch) The cause is now known: without CHROMIUM_KEEP_GL_SWITCHES=1, this container's Chromium
   cannot present any `renderer=webgpu` canvas (no shared-image backing for the WebGPU swap chain, at 1920x1080 as well
   as 3840). O61's no-switch rule therefore cannot pass on any test that asserts WebGPU, at any size. The arms (all
   `renderer=2d`) are unaffected. Possible rulings: narrow O61 to runs whose windows are all `renderer=2d` (the arms and
   the timing Run lines), so e2e-chromium-3840 runs with the switch as CI does; or another ruling.
2. (not blocking) picture-arms-3840 is all `renderer=2d` and should be unaffected without the switch. Confirm it stays
   under O61.
3. (not blocking) Should the 1080 WebGPU checks (pptx-text :157 and its kin) also assert, at the end of the test, that
   the window is still on WebGPU and its error is empty, failing-first as described under lens 4?
