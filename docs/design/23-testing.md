# Design 23: Testing and verification

## Layers

| Layer       | Tool                                                                                              | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit        | Vitest                                                                                            | `packages/domain` (parsers, arrangement expansion, layout math), `packages/live-state` (reducer determinism, property tests with fast-check), `packages/protocol` (schema round-trips), `packages/importers` (fixtures), hub services with an in-memory SQLite                                                                                                                                                                                                                                   |
| Integration | Vitest + a real hub                                                                               | HTTP API with auth and roles, WebSocket sequencing, media jobs with tiny fixture files: `apps/hub/test` starts the hub in the test process on an ephemeral `127.0.0.1` port with a temporary data directory (the helpers' `tempDir` and `startHub`: folders removed and hubs closed after the test file that made them, so a run leaves no `ordo-*` folder in TMPDIR, `tempdirs.test.ts`); `processes.test.ts` runs the real two-process hub (supervisor, live and library children) from source |
| End to end  | Playwright, headless Chromium with SwiftShader (`--use-angle=swiftshader --enable-unsafe-webgpu`) | Operator, two outputs and the stage on their own origins served by a real hub over HTTP (below); GO and flip timing, clears, looks, degraded mode, relaunch, and the chaos specs                                                                                                                                                                                                                                                                                                                 |
| Soak        | `tools/soak` (Playwright, real GPU on the booth computer or a dev machine)                        | 60+ minutes of the live plan with motion backgrounds, GO every 10 s; asserts zero missed frames and zero long tasks from telemetry                                                                                                                                                                                                                                                                                                                                                               |
| Visual      | Playwright screenshots of outputs vs golden PNGs                                                  | Text rasterizer and looks; per-pixel tolerance for anti-aliasing                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Fidelity    | `tools/pro7-fidelity` (Playwright, headless Chromium `@ordo/renderer`)                            | ProPresenter 7 visual fidelity: scores imported `.pro` slides against reference PNGs using dual-plate RGBA SSIM (`--export-compat`), generates diagnostic strips and clusters, and enforces CI non-regression ratchet against baseline; the golden-pptx census ratchet holds every public deck's slide classes (`census-ratchet.ts`)                                                                                                                                                             |

## The compositor under test

Chromium is launched with `--enable-unsafe-webgpu --use-angle=swiftshader --use-vulkan=swiftshader
--enable-features=Vulkan`. With Vulkan SwiftShader the WebGPU device survives in headless Chromium.
SwiftShader is a software adapter (`GPUAdapterInfo.isFallbackAdapter`), which an output treats as no
WebGPU (design/27 §7.2): an output window gets the Canvas 2D compositor unless its URL has
`?renderer=webgpu`, which keeps the real WebGPU compositor (health reports `compositor: 'webgpu'`, no
device loss); `?renderer=2d` forces Canvas 2D on any machine. Frame timing under software Vulkan is not
meaningful (missed frames are expected); correctness of flips, looks, holds and chaos recovery is.
Lateness bounds are asserted only with `ORDO_E2E_REAL_GPU=1`.

## Multi-origin in tests

Each app runs on its own origin, as in production, but over plain HTTP on `*.localhost`: the hub under
test listens on `127.0.0.1:<port>` with `ORDO_DOMAIN=localhost` and routes by hostname, so the operator
is `http://op.localhost:<port>`, the outputs `http://out<n>.localhost:<port>` and the stage
`http://stage.localhost:<port>`; the API is reached as `http://localhost:<port>/api/v1`. Chromium resolves
every `*.localhost` name to the loopback address by itself (no `--host-resolver-rules`, no hosts file) and
treats `localhost` origins as secure contexts, so service workers, OPFS, WebGPU, `crossOriginIsolated`
and the Cache API work without a certificate. Other browsers do not resolve `*.localhost`; the suite is
Chromium only.

- `playwright.config.ts` starts the hub from `apps/hub/dist` (build first) on the shared port (below,
  `ORDO_E2E_PORT` overrides it) with data in `.e2e-data/web-<port>`, sign-in by `ORDO_DEV_PIN=246810`, `ORDO_TZ=UTC`. Specs share it and run
  one at a time (`workers: 1`).
- Specs that kill or restart the hub own a hub process (`e2e/hubproc.ts`, `HubProcess.fresh(port)`) on their
  own ports, with data under `ORDO_E2E_DATA_ROOT` or `test-results/.e2e-data-<port>` and the hub's log lines in
  `test-results/hub-<port>.log` (appended across the spec's restarts, so CI's uploaded test-results carry
  them; `ORDO_E2E_HUB_STDOUT=1` prints them instead); `ORDO_E2E_HUB_CMD` runs the hub from source instead of
  the build.
- Every hub a test, a spec, a tool or a demo script starts has the free-space floor off (`ORDO_MIN_FREE_GB=0`,
  design/12 Configuration): the floor refuses every upload with 507 when the data volume has less free than the floor
  (5% of the volume, 5 to 25 GB: 12.5 GB on a 250 GB volume; a dev machine, a small CI disk), which says nothing
  about what the test tests. `apps/hub/test/helpers.ts` (`startHub`, `testFloor`; `twoProcesses` in
  `phones-helpers.ts`), `e2e/hubproc.ts`, the shared web server in `playwright.config.ts`, `tools/pptx-fidelity`
  (`hubEnv`) and `apps/demo/scripts/seed.ts` set it, and so do the direct library and live process configurations
  and the `processes.test.ts` child. A test that gives its hub a volume of its own (`statfs`) or its own value
  (`minFreeBytes`, `hub.env.ORDO_MIN_FREE_GB`) keeps it: the floor's own tests (`diskfloor.test.ts`, the floor cases
  of `processes.test.ts`, `slidefiles.test.ts`, `prerenders.test.ts`) do. `apps/hub/test/floor-off.test.ts` and
  `e2e/floor-off.test.ts` pin it, the first also reading the test folder for a hub started without saying what its
  floor is. The soak tool starts no hub (it drives the one it is given, whose floor is the venue's own), and CI is
  left alone: its runners have the room.
- Windows are opened by URL with their output token (`openRoleWindow`), or launched from the operator
  (`window.open`) where the fallback bus needs an opener.

### Ports

Every port the suite opens is in one table, `e2e/ports.ts`: a row per spec (the shared web server is the row
`shared`), each an offset from one base and a count of ports, what the spec really opens (its hubs, TCP
proxies, the Pages demo's static server; the iPad specs one per project where the three tablet projects run
the test; a spec both phone projects run, one per phone project: 0 `webkit-iphone`, 1 `chromium-android`).
A spec takes its ports with `portOf(row, i)`; asking past the row's count throws. No spec writes a
literal port or reads a port variable of its own: `e2e/ports.test.ts` (vitest, part of `pnpm test`) reads
every file of the suite and fails on a literal port, a `process.env.ORDO_*PORT*` read outside the table or
arithmetic on a port, and checks that the rows' offsets are unique, their ranges disjoint and inside the span
(1000 ports), that each row is taken only by its own spec, and that every default base keeps the whole span
between 16000 and 32767.

- The base is `ORDO_E2E_PORT_BASE` when set; on CI (`CI` or `ORDO_CI`) it is fixed at 16000; otherwise it is
  16000 + 1000 x (an FNV-1a hash of the checkout's path, mod 15), so two worktrees on one machine run side by
  side without setting anything. Every default range ends below 32768, where Linux starts its ephemeral ports
  (`ip_local_port_range`), so an outgoing connection never takes a port a spec is about to listen on.
- `ORDO_E2E_PORT` still moves the shared web server alone (`helpers.ts` `PORT`). The per-spec variables of
  earlier versions (`ORDO_E2E_M4_PORT`, `ORDO_E2E_CHAOS_HUB_PORT`, `ORDO_CHAOS_OUTPUT_PORT`,
  `ORDO_CHAOS_OPERATOR_PORT`, `ORDO_E2E_LOCAL_PORT`, `ORDO_E2E_IMPORT_PORT`, `ORDO_E2E_PRO7_PORT`,
  `ORDO_E2E_PAGES_PORT`, `ORDO_E2E_IPAD_PORT`, `ORDO_E2E_TOUCH_PORT`, and wave r2a's `ORDO_E2E_LINEART_PORT`,
  `ORDO_E2E_DECOR_PORT`, `ORDO_E2E_DECOR_LO_PORT`, `ORDO_E2E_GUARD_PORT`, `ORDO_E2E_GUARD_NOLO_PORT`,
  `ORDO_E2E_PICTEXT_PORT`) are no longer read: those specs take the rows `pptx-lineart`, `pptx-decor`,
  `pptx-guard` and `pptx-text`.
- A new spec that starts a hub or a server of its own adds a row (the next free offsets) and takes its ports
  from it; rows for specs not written yet hold their ports reserved.
- Phones P0 (design/28) holds offsets 300-359: the code split's rows `split-full` (300), `ipad-split`
  (301-303: `webkit-ipad`, `webkit-ipad-portrait`, `chromium-tablet`) and `phone-split` (305-306), the
  compact shell's `phone-shell` (310-329: one hub per test and phone project, test k on 2k in `webkit-iphone`
  and 2k+1 in `chromium-android`, so its sign-ins, lockouts and services never meet; it may grow to 26 ports)
  and `phone-demo` (336-337: the Pages build's static server per phone project), the hub's 340-349 and the
  integration's 350-359. `ipad-group` and `ipad-touch-targets` have three ports (slot 2 is
  `chromium-tablet`). `e2e/layout-class.spec.ts` (the booth computer never compact) uses the shared server.
- M9 wave r2b holds offsets 400-659, in offset order: `effect-units` (400-401: effects past the budget, and the
  hostile lone line art through the upload route), `units-live` (405-406: a jump to a slide not prepared and a GO
  50 ms after its arm, and the plan warmed ahead); `editor-whole` (410: the desktop editor draws line art and shadows past the budget whole, not while a service is
  live, not with `?editor=light`) and `ipad-editor-whole` (412-414, one per tablet project: a tablet keeps the
  lighter drawing) are sub-wave 2's leaf-editor's; `editor-table` (420) and `ipad-table-targets` (421-423, one
  per tablet project) are the table editing's; `pptx-table-edit` (425, sub-wave 1's integration: the table deck
  imported on a hub without LibreOffice, a cell edited on the canvas, live); `pptx-tables` (430-432, tables-conv
  and tables-flip: the table deck on a hub without LibreOffice through the Import tab and through the upload
  route, and on a hub with LibreOffice, where both slides are table objects too, nothing waits for LibreOffice and
  a reading-plan cell is edited on the canvas); `editor-reimport-lo` (440, sub-wave 1b's tables-cells: 'Make
  editable' on LibreOffice's 64 KB page a native import stored, on a hub with LibreOffice; 445-449 are kept for
  sub-wave 1b's integration); `golive-prepare` (450-451: Go live again during a service on a hub with a slowed library, and
  the size ceiling); `live-frame` (470, sub-wave 2: the underlay frame on a hub without LibreOffice: a crowded slide drawn
  whole on both Audience screens, the late frame, the switches, effects past one frame of units, an ordinary slide
  unchanged); `many-pictures` (472, design/29 §1.14: a slide of 20 images made in Decks by paste, an effect on it refused, every
  image on an Audience screen without the slide's picture, the topmost first, and with the one Booth makes, in the slide
  list and in print);
  `live-by-ref` (480: a 6 MB service kept by reference, the hub killed and started again on the same data, raw
  screens that hold the copy sent the state without it, a storm of 20 screens beside GOs, a takeover beside a GO); `pptx-dense` (510-511, sub-wave 2's xml-compact: dense decks on a hub without LibreOffice,
  through the upload route and through the Import tab; the decks are written at run time, `pptxdecks.ts` `denseDeck`); `sw2-seams` (630-631, sub-wave 2's integration: the seams between its tracks that no one track's spec sees, on hubs without LibreOffice: a crowded service held by a screen, the hub killed and started again, the screen sent its state by name and still drawing the topmost square, and a hub whose free-space floor is above any real disk, `ORDO_MIN_FREE_GB=10000`, that pauses uploads and imports while a GO moves the Audience, another saved plan goes live and a presentation and a plan are still saved; the file starts its browser with `CPU_ONLY_ARGS` (no GPU switches, no GPU: every window in it is `renderer=2d`), because the config's SwiftShader process takes about 170% of a CPU for an idle 1920 x 1080 window and starves a machine of two CPUs, which is what a runner has: there the file took 8 to 12 minutes when it completed and failed in 2 of the 7 recorded runs of its earlier form, including 2 of 3 of one reviewer's (`taskset -c 0-1`, retries 0), and with the list it takes 21.5 to 26.8 seconds there and 20.8 to 21.5 on four CPUs; its GO lead is the product's 33 ms and it keeps its three captures per window, the trace and the zero-late-flip equality as written). `bake` (520, sub-wave 3's bake-worker: the operator page makes the pictures of heavy slides with its real worker on a hub started with `ORDO_PRERENDER=on` and seeded through its own routes: two uploads in the order 1920, 640 to the key the hub listed (the 3840 picture is made, not sent: owner, 4K uploads a) (the slide's key was worked out by the keys worker: `keysByWorker` is 1, so a worker that never starts cannot hide behind the fallback), a reload makes nothing again, an edit makes a new key once, nothing during a service (the hub refuses a picture too) and the picture after End service, Go live stops a running picture within a few tens of milliseconds, a phone, an iPad with a mouse and `?bake=off` never make one, a slide kept in a slide file is made from its full copy under the hub's own key, and the same hub restarted with `ORDO_PRERENDER=off` is never asked; the page is opened with `?test=1&bakeTimings=...` and read through `window.__ordo.bake`; `e2e/bakefixtures.ts` builds the slides, the one-color PNGs and the slide file). The integrations of sub-waves 3 and 4 hold 632-659. Own hubs without LibreOffice (B1): `liteHub(port, 'on' | 'off')` in `e2e/pptxlive.ts` starts them and requires the picture plan; 3 specs pin it off with the Q120 comment because they are about the import plan of before B1 (`pptx-guard`, `pptx-dense`, `pptx-decor`), and 11 run on, the shipped default (`editor-whole`, `effect-units`, `live-frame`, `units-live`, `pptx-lineart`, `pptx-tables`, `pptx-table-edit`, `pptx-text`, `pptx-native`, `pptx-preview`, `sw2-seams`); `e2e/envleak.test.ts` holds that no spec writes `ORDO_*` into `process.env` and that every such hub names its plan. An explicit `ORDO_E2E_PORT_BASE` may sit below
  16000 (design/29 §4; `e2e/ports.ts` says what it must avoid).
  `e2e/table-deck.test.ts` checks the deck still tests what the spec is about (the bulletin past M6's cell cap,
  the reading plan's M6 group past 64 KB, measured with the kill switch, and both table objects through the import
  core on both kinds of hub), as `e2e/lineart-deck.test.ts` does for the line-art deck.
  A measure of how closely the desktop editor agrees with the Audience screen captures the editor's Konva stage
  with `toDataURL` at the device pixel ratio, never the page element `.konvajs-content`: the stage's 1 px box-shadow
  ring sits in that element, so the slide lies 2 device pixels inside the picture and 0.25% smaller than the page,
  and every slide reads 0.04 to 0.09 less than it agrees (sub-wave 2's leaf-editor-2 measured both).

### Projects

`playwright.config.ts` runs one Chromium project for the booth computer (`chromium`, Desktop Chrome at 1280x720:
every spec but `e2e/ipad/` and `e2e/phone/`) and, beside it, the tablet and phone projects, each spec on a
hub of its own in path mode (`http://localhost:<port>/`):

| Project                | Device                                           | Specs                 |
| ---------------------- | ------------------------------------------------ | --------------------- |
| `webkit-ipad`          | WebKit, iPad Pro 11 landscape, 1194x834          | `e2e/ipad/*.spec`     |
| `webkit-ipad-portrait` | WebKit, iPad Pro 11, 834x1194                    | `e2e/ipad/*.spec`     |
| `chromium-tablet`      | Chromium, Galaxy Tab S4, 800x1280                | `e2e/ipad/*.spec`     |
| `webkit-iphone`        | WebKit, iPhone 13, viewport and screen 390x844   | `e2e/phone/*.spec`    |
| `chromium-android`     | Chromium, Pixel 5, viewport and screen 360x800   | `e2e/phone/*.spec`    |
| `electron-shell`       | The Electron shell (apps/shell), its own windows | `e2e/electron/*.spec` |

`electron-shell` uses no browser of the suite: `e2e/electron/shell.spec.ts` starts the built shell with Playwright's
Electron driver (`_electron.launch`), each test on a profile of its own, against one hub on the domain `venue.test`
over plain HTTP, which only the shell resolves (its row `electron-shell`: 700 the hub, 701 a port nothing listens on).
It needs the Electron binary (`pnpm --filter @ordo/shell electron:install`; `pnpm install` does not fetch it), `pnpm
build` and, on Linux, a display (`xvfb-run -a pnpm e2e --project=electron-shell`); without them its tests skip, except
with `ORDO_CI`, where they run or fail. One display is all Xvfb has, so placement on a second display is checked only
on a machine with two (the test notes it as not checked otherwise).

The three Chromium projects launch with the suite's switches in the top-level `use.launchOptions` (WebGPU on
SwiftShader, sRGB, `--font-render-hinting=none`, autoplay, no background throttling): a project's `use`
replaces only the keys it names, and none of them names `launchOptions`. The list is `e2e/chromiumargs.ts`
(`CHROMIUM_ARGS`: the GPU switches, then the common ones). A spec that needs another names its own with
`test.use({ launchOptions: { args } })`, which replaces the config's `args` whole (Playwright does not merge the two
lists; the headless shell's defaults are all that stays): `sw2-seams` takes `CPU_ONLY_ARGS`, the common switches and
`--disable-gpu`. The WebKit projects set `launchOptions: {}`, as the switches are Chromium's; no tablet or phone spec
compares text against another renderer.

The Chromium tablet and phone model Android Chrome with `e2e/touchdevice.ts` `touchDevice(page)`, which the
sign-in helpers call before a context's first navigation: an init script deletes `Navigator.prototype.hid`
and `getScreenDetails` (an own property of `window`, Window being a [Global] interface; also from
`Window.prototype`), which desktop Chromium has and Android Chrome lacks, so `lib/capabilities.ts` detects
the edit profile and a forced `?profile=full` meets the forced-profile guard (`e2e/ipad/edit.spec.ts` asserts
`hid` and `windowManagement` false in all three tablet projects). `screen` reaches a context only through
`contextOptions` (the test runner does not pass a device descriptor's `screen`); the phone class reads it.
WebKit projects exist only where WebKit is installed. The iPad touch and group specs dispatch WebKit
TouchLists and skip outside WebKit.

The phone specs check layout with `layoutChecks` (`e2e/phone/phonehelpers.ts`, design/28 §8 "Layout": no
sideways scroll of the document, `.page` or any pane, also after each field is focused; every visible control
inside the viewport and at least 44x44 by the shared touch audit `e2e/touchaudit.ts`, with no exceptions; the
Live now strip, the header and the tab bar inside the visual viewport) on every compact route and sheet, at
390x844 and 390x664 (WebKit), 360x800 (Chromium), 844x390, 320x568 and 200% text. With `insets` (set by
`simulateInsets`, the `--safe-*` hooks of `ipad.css`, as iOS reports them to an installed app) every control,
heading, paragraph and banner under the checked root keeps inside the side insets and under the top one: the
frame, the sheets and the sign-in over an ended session at 844x390 with 47 px on both sides. They run against the real
hub: a phone signs in on its keypad (`signInPhone`), `pinBodies` records what it sent and `expectCappedSession`
checks the capped session (no `ordo_device`, `ordo_session` within an hour, `/auth/me` role `edit` and cap
`light`). `watchRefusals(page or context)` lists every `/api/` answer that is 403 `cap`, `x_ordo_required` or
`origin`, or 429; `e2e/phone/shell.spec.ts` and `split.spec.ts` fail in `afterEach` on any (the P0 screens call
no route above `light` and write nothing; the lockout test allows its own 429s), and
`e2e/phone/live-boundary.spec.ts` checks that it lists the eight refusals it provokes.

## Timing assertions

Every output exposes `window.__ordo.telemetry()` (health counters, frame times) and `__ordo.state()`
(what it holds). With `?test=1` the render worker writes the slide cue it shows into the top-left pixel of
the frame (a blue marker with the cue in red and green), so a screenshot of one pixel says which cue is on screen
(`testPixelCue`). Telemetry also carries `slideFlip: { cue, at }`: the cue the renderer draws and the hub
time of the frame that first drew it, taken in the render worker's frame loop.

`e2e/outputs.spec.ts` waits until both outputs have the next cue armed, sends GO, and for each of three
GOs asserts that the two outputs' `slideFlip.at` are within 100 ms of each other and at most 100 ms after
the GO's scheduled `at` (and not before it, less one frame). Those are the SwiftShader bounds: software
rendering on a shared machine gives irregular frames (measured here: skew 0.3 to 13.6 ms, rarely 55 ms).
With `ORDO_E2E_REAL_GPU=1`, for a run on a real GPU without the SwiftShader flag, the bounds are one frame
(17 ms) between outputs and 50 ms after the scheduled time. Lateness against the key press itself is not
asserted end to end; the soak test reports late flips per output from the outputs' own counters.

Wall-clock bounds in unit tests (a parser, a layout or an import "within 5 s" on hostile input) show that the
work stays linear and never runs away; they are not performance budgets. A bound is written as the budget
on a developer machine through `budgetMs` (`packages/domain/src/timing.test-util.ts`): three times that on
CI (`CI` set), whose 2-core runner is about three times slower for CPU-bound work, or the factor in
`ORDO_TEST_TIME_SCALE` on a machine shared with other jobs. The reader's linear-time proofs on hostile input
(`xml.packed.test.ts`, `opc.test.ts`'s `within`, the 1.2-million-point read, the 50,001-shape cap) read the CPU
time the process used (`cpuMs`, beside `budgetMs`) with the same `budgetMs` number: the wall clock
grows with a loaded or niced machine (every run here is at niceness 19 on four shared cores), the work does not,
and a test of the work must not fail for waiting for a core. Bounds that test the product's own timeouts (a
library that did not answer within its wait, a socket closed within its grace) are not scaled. Frame and
task budgets (design/27 §13: a 50 ms asset-worker task) are gated by the benches, on a known machine, not
by vitest: `bench:slides --check` for slide rasters and `bench:tables` for the table object's prepare
slices and draw (median of five runs under 50 ms); the vitest side of those (`table.browser.test.ts`)
bounds only a runaway at ten times the task. The raster bench (`bench --check`) makes each case's geometry
units before its jobs, as the asset worker's prepare step does, each slice a task of its own, and prints a
`units <width>` row under the case (units made, MB, the time to make them all, the longest slice): every slice
is held to the 50 ms task, and the line-art case (`line art past the slide budget (units)`, `bench/cases/units.ts`)
to 16 ms at 3840; its slide's draw is reported, not checked (what it draws live is the drawing budget's, whose
estimate rates hole-dense line art at about half its time: design/27 §13 "Geometry units"). On the bench machine
its unit (17.4 MB at 3840) is made in 73 to 78 ms over 6 slices, the longest 15.3 to 15.4 ms, and the slide
draws in 65 to 66 ms (p95) at 3840. Effect units (design/14 "Effect units": shadows, soft edges and translucent
shapes past the effect budget, a decoration at its caps) print the same `units` row and are held to the same
50 ms slice. Three kinds of decoration row gate the draws themselves (`bench/cases/decor.ts`, r2b): a
`(warm task` row (a slide drawn warm, one raster a job) by its p95 and by its slowest draw, both within 50 ms at
1920 and 3840; the `(alternation` row (the four-large-decorations slide and the capped decoration's drawn in
turn for 20 rounds, the asset worker's two lanes showing two slides of one look) by its worst draw from round 3
on (50 ms) and by each slide's mean (28 ms); the `(second draw` row (the draw after the one that marked a
slide's decorations, which makes their sprites, at most one a raster) by its slowest draw (50 ms, target 35).
The fidelity harness writes each slide's slowest warm draw (`rasterMaxMs`, at 1920 and 3840) beside its median
(`rasterMs`), and its report shows the slowest. The cold arm of a slide with units, the wait of a jump to it until effect
units, is the fidelity harness's `coldMs` (its pictures, its geometry units and the first draw,
`tools/pptx-fidelity/README.md`): the leaf template's first slide is held to 500 ms at 3840 (245 ms, the median
of five runs under the bench lock).

`e2e/slide-media.spec.ts` covers video and sound playing in place in a slide (design/27 §14.12) on two
outputs: Audience 1 on WebGPU (`?renderer=webgpu`) and the audio master, Audience 2 on Canvas 2D. It probes
the pixels of a turned, rounded clip box under a title band (clip inside the mask, backdrop outside it, the
title over the clip, the clip moving), asserts the slide flip and the clip's start skew between the outputs
with the bounds above, checks that the next slide's clip is preloaded paused on both, that after Clear
media a clip loaded into the cleared slot never shows in the live slide (its poster does), click start with
F8 and Shift+F8 pressed in the operator, onEnd 'advance', a slide sound over 3 shown slides of a 4-slide
loop, music that does not restart when its loop wraps, a clip still transcoding at Go live and a clip
whose processing failed (degraded notes, posters).
On a machine without a GPU both windows stand still together for up to 3 s now and then (SwiftShader), and a look at a page waits for
that. So the spec samples the live state from the GO and asks the windows beside it, takes an answer about a slide only while that
slide is still live, and looks at the 6 s clip again at other places when its looks fell a round apart.

`e2e/pptx-native.spec.ts` and `e2e/pptx-media.spec.ts` cover PowerPoint decks imported as editable
slides (design/27 §14.12), each on a hub of its own with the bundled fonts (`ORDO_FONTS_DIR`). The decks
are synthetic probes written by `e2e/pptxdecks.ts` (pptxgenjs, and crafted OOXML with `p:timing` and
ffmpeg test clips), sent through `POST /import/document`. `pptx-native` draws the deck with the fidelity
harness's native page (`tools/pptx-fidelity` `convertDeck` and `NativeRenderer`), given the outputs' own
font files (`outputFaces`: their config's library fonts, so both sides draw with the same files whatever
the machine's fontconfig would pick), and asks three slides captured from Audience 1 at 1920x1080 (WebGPU)
and Audience 2 at 3840x2160 (Canvas 2D) for SSIM ≥ 0.99 against it, without the outputs' "Enter full
screen" prompt (`capture` hides `.fs-prompt`; a test window is never full screen). The verse slide is held to
the same 0.99: its text lines must be as wide on the outputs as on the page (the spec logs each line's width
on both sides), and the hub must store the verse object the harness converts (size, runs, fit, box,
spacing). Both sides keep the fonts' glyph advances on every machine: the suite's browser runs with
`--font-render-hinting=none` (`e2e/chromiumargs.ts`, used by playwright.config.ts; Playwright's headless shell defaults to full hinting,
which rounds every advance to a whole pixel and made the CI runner's outputs draw the verse 0.25% to 0.6%
narrower than the page, SSIM 0.971, reproduced here byte for byte with the shell started without the switch),
and the page's browser draws with glyph hinting off whatever the machine's fontconfig says
(`unhintedFontconfig`: the full browser takes medium or full hinting from fontconfig); it checks the stage
text, the Lobby and Stream bands against the same text typed in ordo (set as the deck sets it, its verse
numbers raised, so both bands go through the rich engine; and against the text without its verse numbers,
which must differ), cue labels, library search, and the
hidden slide (Next and Prev skip it, a double-click in the grid shows it). `pptx-media` plays the M5 exit
with PowerPoint decks: a boxed autoplay clip turned, cropped and rounded under a title (playing: while no
capture differs from the first it captures on, a little later each time, since a capture on a loaded machine
can take one whole loop of its 6 s sweep), a click-start clip
(F8, Shift+F8, onEnd 'advance' set in ordo, the stage's remaining time), a muted motion background (moving
from each capture to the next: its 12 s clip shows no frame twice in a loop, so captures 2 to 6 s apart
never meet the same frame, as those of a 4 s clip once did on the CI runner), a `numSld=3` sound across a
hidden slide, a clip that is not a video (`[warn]`, poster), a clip whose
processing fails (degraded note, poster, and the operator's banner giving that reason rather than an
empty slide), a looping clip trimmed by `p14:trim`, and a looping
announcement deck whose music does not restart on the wrap. `e2e/pptx-import-tab.spec.ts` runs the path
operators take (design/27 §2 "Where the deck is parsed"): a deck with a table, a picture and a clip dropped on
the Import tab in Editable mode is parsed in the import worker and built by the hub from its scene, equal to
the hub's own parse of the same deck; while a plan is live the browser does not parse. The Pages demo's
spec imports a public golden deck the same way, without LibreOffice. `e2e/pptx-text.spec.ts` covers PowerPoint text a volunteer
would see drawn wrong (design/27 §4): a 200 pt 'HIH' filled with a picture (`a:blipFill` in its run
properties, written as raw XML by `pptxdecks.ts` `pictureTextDeck`, which pptxgenjs cannot), outlined and
bevelled, imported both through the Import tab and through the hub's route on a hub of its own without
LibreOffice (the `pptx-text` row of `e2e/ports.ts`); both store the letters in the text color with their
outline, and Audience 1 at 1920x1080 (WebGPU) draws the I's stem within 40/255 of black (it was hollow).

## Chaos tests

The design/25 faults are injected into the real apps by Playwright specs (`e2e/chaos-*.spec.ts`, the
`link-*` specs and `degraded.spec.ts`). Windows expose test hooks with `?test=1`
(`__ordo.chaos.killWorker`, `inject`, `badState`); hub processes are killed by pid. Where the audience
could see a fault, the spec samples the screen about every 100 ms from the fault until recovery plus
500 ms (the test pixel, a pixel of the picture, the cue the window says it holds) and compares each sample
with the value before the fault: a check only after recovery would miss a black frame in between.

| Spec                          | Kills or breaks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Asserts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chaos-output.spec.ts`        | The output's link, render and asset workers (one at a time, and the render worker right after a GO); a cached OPFS file corrupted (wrong size, and same size so it fails to decode); malformed deltas; the link worker while a clip ends; the file route for 14 s on a fresh output; no storage for the output's workers (one load of the page, the picture and the video from the hub); a 1 KB storage quota on the output's origin before its first fill (CDP `Storage.overrideQuotaForOrigin`); the GPU process crashed under a WebGPU window (CDP `Browser.crashGpuProcess`, a browser of its own); the asset worker killed while a cold jump's stand-in is the live content (the stand-in turned on by the test-mode `?jump=standin`, as `JUMP_STANDIN_ON` ships off in 0.16.0; its full copy held back by the test-mode `?standinHoldMs=`) | The screen holds its cue and picture through every restart (sampled), the next GO flips; corrupt files are removed, fetched again and re-armed; a malformed delta resyncs; a clip that ends while the link worker is dead still advances the service; a transient file outage quarantines nothing and `armedOk` is never true for a cue not held; with a full quota the window says storage full, is never black and GOs still flip; after the GPU crash the held cue stays on screen (sampled 2 s), the loss is counted, the device is rebuilt on a fresh canvas and the next GO flips; the jump's stand-in (its words) stays on screen through the asset worker's restart and the restarted worker draws the full slide in |
| `chaos-operator.spec.ts`      | The operator's core worker mid-service, while the operator is the fallback authority, and while it hands the service back to the hub, and right after it did; the whole hub frozen right after a hand-back (supervisor and both children, past the 9 s liveness and the 5 s grace); the main thread blocked; the hub; the session; the IndexedDB of the page and of the running core worker slowed (1.5 s an open) or failing (every open throws), the core's database deleted so it opens again mid-service                                                                                                                                                                                                                                                                                                                                     | The outputs' screens hold (sampled); GO works again within about 3 s and no command is lost; a main-thread block delays neither a Stream Deck GO nor the fallback heartbeat; ports are offered once in hub mode and GO reaches the outputs port to port with the hub dead; the hub ends up with the operator's state; an expired session is not a hub loss; after a hand-back and a silent hub the operator's own view (sampled every 20 ms) never shows an older cue or sequence, one GO lands once and no conflict is asked; with IndexedDB slow or failing GO still reaches the hub and the screen and nothing waits in the outbox                                                                                        |
| `chaos-hub.spec.ts`           | The two-process hub: library process killed, live process killed, live process frozen (SIGSTOP, the stall watchdog), the newest live snapshot corrupted with the journal removed, an oversize and a flooding WebSocket, the library crashed past its restart budget; the library process frozen (SIGSTOP) under a short stall limit (`ORDO_STALL_LIBRARY_MS`, test env only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | The output holds its cue and picture through every outage (sampled); the live API keeps answering while the library is down and it is back within 5 s; the live process resumes from its snapshot (or the previous valid one); the bad sockets are closed and the others carry on; a library past its budget stays down, is reported as `failed`, and live keeps working; a frozen library is restarted by its watchdog while the screen holds and GO works                                                                                                                                                                                                                                                                  |
| `chaos-stage.spec.ts`         | The stage's link worker (on the hub and on the operator's fallback bus); a malformed delta; a state that breaks the live-state invariants; the hub                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | The lyrics stay on screen while the worker restarts and the next GO reaches the stage; the malformed delta and the bad state are not drawn and resync; on the fallback bus the stage follows the operator across the restart                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `link-blip.spec.ts`           | The operator's socket for under the 5 s fallback grace (TCP proxy)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | A command sent just before the blip is re-sent with its id and applied once; the view does not snap back                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `link-silent-hub.spec.ts`     | The hub's TCP connections frozen, no close (TCP proxy)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The silent hub is noticed within about 12 s while live and the operator is the authority a 5 s grace later                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `link-fallback-leave.spec.ts` | The operator tab that put the outputs on the fallback bus                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | The outputs return to the hub when it is back; a new operator tab's Relaunch takes the windows over                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `degraded.spec.ts`            | The hub, during a service                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | The operator runs the service from the PC, the outputs follow over the fallback bus, and the hub adopts the operator's state when it returns; one GO pressed as soon as the hub has the service back moves the hub and both outputs exactly one cue (pressed once, never retried; a lost or doubled GO fails)                                                                                                                                                                                                                                                                                                                                                                                                                |

A window that is not in front is not drawn on time in headless Chromium: its screencast frames in a trace
show what it drew before it went to the background (CI run 76's operator frames showed cue 0 for seconds while
its DOM already held cue 1). Specs therefore assert on what a page reports (`__ordo.live()`, `ScreenWatch`'s
samples), and a trace frame of a background page is no evidence of what the operator saw.

Not covered end to end (verified by unit tests or by hand): the core worker's IndexedDB slow or failing from its
very first open (an init script reaches the page only; the spec installs the fault in the running worker and makes it
open again), and a GPU lost on real hardware (the crash is SwiftShader's GPU process; WebKit and real GPUs are not run
here).

## Fuzzing

Every parser of untrusted input has a fast-check property suite next to its unit tests (`*.fuzz.test.ts`,
part of `pnpm test`). The acceptance criterion is the one in design/25: never throws (or, for archives and
documents, rejects with an `Error`), finishes in linear time, and returns output within bounds; round trips
where they exist. Each defect a fuzzer found has a named regression test in the same file.

| Parser                                                                                   | File                                             | Inputs                                                                                                                                                                                                                                                                                                                        | Properties                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parseLyrics`, `parseSectionLabel`, `songFromParsed`                                     | `packages/domain/src/lyrics.fuzz.test.ts`        | Structured lines (labels, repeat markers, ChordPro directives, chords, CCLI footers), arbitrary UTF-16 incl. lone surrogates, control chars, CRLF/CR, BOM                                                                                                                                                                     | Sections non-empty with trimmed bounded lines; labels unique and ≤ 40 chars; order references existing sections; metadata ≤ 300 chars; tempo finite; label → normal form round-trips; the built presentation expands to dense cues                                    |
| ChordPro directives                                                                      | (same file)                                      | `{name}` / `{name: value}` for every known and unknown directive                                                                                                                                                                                                                                                              | As above; long whitespace runs stay linear                                                                                                                                                                                                                            |
| `expandCues`, `arrangedSections`, `sectionsOfItem`                                       | `packages/domain/src/cues.fuzz.test.ts`          | Random plans referencing missing presentations, sections, arrangements and media; NaN/negative loop durations                                                                                                                                                                                                                 | Cue indices dense and ordered; every slide cue resolves to its slide; labels ≤ 80 chars and well-formed UTF-16; loop delays in [0.5 s, 1 h]                                                                                                                           |
| `hexToRgba`, `rgbaHex`, `rgbaCss`, `nearColor`                                           | (same file)                                      | Any string, NaN/infinite channels                                                                                                                                                                                                                                                                                             | Channels integers 0..255, alpha 0..1, `#rrggbb` round trip, valid CSS                                                                                                                                                                                                 |
| `parseSongFile`                                                                          | `packages/importers/src/songselect.fuzz.test.ts` | Arbitrary text, BOM + CRLF, UTF-16 decoded as Latin-1                                                                                                                                                                                                                                                                         | Passes the `Presentation` schema; arrangements reference existing sections                                                                                                                                                                                            |
| `parseRtf`, `splitFontName`                                                              | `packages/importers/src/rtf.fuzz.test.ts`        | Random bytes, RTF token soup, mutations of real ProPresenter (Cocoa) RTF                                                                                                                                                                                                                                                      | Size in (0, 1000] pt, colors 0..255, stroke bounded, font name ≤ 200, no lone surrogates, linear on whitespace; `\binN` data skipped; text bounded while reading (100 MB of `\par` in a 200 MB heap, `rtf.limits.test.ts`)                                            |
| `importPro7`                                                                             | `packages/importers/src/pro7.fuzz.test.ts`       | Random bytes; protobuf messages built with the vendored schema from randomized fields (NaN/∞ doubles, huge strings, dangling UUIDs); bit flips; truncation; 2,000-deep nesting                                                                                                                                                | Every presentation and plan passes the domain schema; boxes, sizes, opacity, colors finite and clamped (`sanitize.ts`); plan items reference imported presentations and media                                                                                         |
| `extractPptxText`                                                                        | `packages/importers/src/pptx.fuzz.test.ts`       | Random bytes, random slide XML, mutated real slide XML, archives missing parts, zero/negative slide sizes, entity expansion, 20,000-deep groups; a 205 KB file with a 200 MB text node, a header that understates its size, more than 64 MB of XML, 5,001 shapes, a run flood (`pptx.limits.test.ts`, in a 96 to 128 MB heap) | Random bytes are rejected (asserted); otherwise resolves with finite boxes within ±2× the canvas and bounded font sizes, or rejects with an `Error` (never a `RangeError`); ≤ 2,000 slides; parts over 8 MB refused before or while inflating, in well under a second |
| `extractZip` (streaming zip reader)                                                      | `packages/importers/src/zip-stream.fuzz.test.ts` | Random bytes, hand-built archives with traversal names, truncation, bit flips, zip64 records and extra fields with sizes up to 2^64                                                                                                                                                                                           | Random bytes are rejected (asserted); otherwise extracts or rejects with an `Error` naming the problem (never a bare abort); paths never escape; no single allocation larger than the file (or the 64 KB tail); deflate bombs rejected                                |
| `BoundedZip`, `parsePptxScene` (the browser's reader and parse)                          | `packages/importers/src/zip-bounded.test.ts`     | Mutated archives, hand-built zips that understate a part's size (a 64 MB bomb declared 1 KB), overlapping entries, traversal names, encrypted entries, a directory claiming 65,534 entries, 9 parts of 7.5 MB; mutated bytes of a public deck                                                                                 | Never throws anything but an `Error`; a bomb stops after its first inflated chunk, with bounded memory; overlapping entries and XML past 64 MB refused; a parse ends with a scene or an `Error`                                                                       |
| `checkClientScene` (the hub's check of a browser's scene)                                | `apps/hub/test/pptx-client-scene.test.ts`        | A real scene with up to four fields replaced by hostile values (null, `__proto__`, 700-character strings, NaN, 1e308, nested junk); part names past 512 characters; a listing out of order; duplicate slides; forged shape files                                                                                              | Never throws; a scene or a refusal; part names past the bound refused before any payload; a forged shape file dropped                                                                                                                                                 |
| `fillCache`                                                                              | `packages/cache/src/fill.fuzz.test.ts`           | Flaky fetcher (failures, delays, non-Blob results), store throwing on `has`/`put`, NaN sizes, zero/NaN concurrency                                                                                                                                                                                                            | Always settles; every unique file ends in `ready` or `failed` exactly once; concurrency respected; attempts ≤ retries + 1; progress monotonic                                                                                                                         |
| `parseMidi`, `matchMidi`, `learnFrom`                                                    | `packages/surfaces/src/surfaces.fuzz.test.ts`    | Random byte strings, loose stored mappings                                                                                                                                                                                                                                                                                    | Channel 1..16, numbers ≤ 127, only mapped actions; a CC fires exactly once per upward threshold crossing                                                                                                                                                              |
| `normalizeCombo`, `isModifierOnly`                                                       | (same file)                                      | Random `code`/`key` (missing, empty, `+`, binary)                                                                                                                                                                                                                                                                             | Non-empty, bounded, deterministic combo whose last part is non-empty                                                                                                                                                                                                  |
| Stream Deck pages from stored JSON (`sanitizeDeckPages`, `keyFace`, `resolvePageTarget`) | (same file)                                      | Arbitrary JSON                                                                                                                                                                                                                                                                                                                | Well-formed pages; faces and page navigation never throw; page index in range                                                                                                                                                                                         |
| Audio math (`sourceGain`, `masterGain`, `planRoute`, `meterBallistics`)                  | `packages/audio/src/math.fuzz.test.ts`           | NaN/∞ dB, LUFS, channel pairs, samples, timings                                                                                                                                                                                                                                                                               | Gains finite and ≥ 0, routes inside the device, meters in 0..1                                                                                                                                                                                                        |

Defects found and fixed by these suites (each with a regression test): a `Chorus x99999999` label pushing
99,999,999 entries into the arrangement (hang); quadratic regex backtracking on long whitespace runs in the
lyric parser (`/\s+$/`, the directive regex), the RTF reader and the PPTX text join; unbounded titles,
lines and section numbers; NaN/∞ tempo; negative or huge `\uc` and sign-only `\fs-` in RTF (text taken
from the wrong place, NaN sizes); RTF colors out of range and lone surrogates; NaN/∞ geometry, opacity,
sizes and durations from ProPresenter doubles; unbounded media path suffix search; uncaught plan
errors; zero slide size and runaway group scale in PPTX; a zip64 extra field shorter than the fields it
replaces (`RangeError`); `fillCache` rejecting when the store throws on lookup and doing nothing with zero
concurrency; color helpers producing `NaN` / `#NaNNaNNaN`; split surrogate pairs in cue labels; loop
slides with NaN or zero durations; `normalizeCombo` throwing without `code`/`key` and producing `Ctrl++`;
stored Stream Deck pages without `keys` (crash) and stale page indices; meters stuck at `NaN`. From the
2026-11-04 review: a 205 KB PowerPoint inflating a 200 MB text node (84 s to an out-of-memory), 300,000
shapes on a slide, 100 MB of RTF `\par` costing 618 MB, and the zip reader reporting its own errors as
"The operation was aborted".

## Soak test

`pnpm soak --plan <id> --minutes 60 --hub https://hub.<venue>.synology.me` logs in
with the operate PIN, goes live, launches outputs on the machine it runs on, drives GO
every 10 s through the HTTP bridge, collects health each second, and writes
`soak-<date>.json` plus a Markdown summary: per output, frames presented, missed, long
tasks, late flips, GPU losses, video dropped frames; pass or fail. The rehearsal gate in
[milestones.md](../milestones.md) requires a passing report from the booth computer.

**With phones** (design/28 §5.3, §9): `--phones N` signs in N phones as the P0 compact client does (a capped
session, `cap: 'light'`, where the hub grants caps; `GET /library/snapshot` once; one socket with `hello edit`,
which receives the stripped library delta; `GET /live/summary` every 8 s, staggered). `--upload-video MB` has
the first phone upload a generated Matroska rawvideo of that size by the resumable API during the service,
`--upload-photo` a photo by `POST /media`. The report adds a Phones section: requests and `refused` (phone
requests the hub answered with an error), `outputConfigFetches` (config requests the outputs made during the
phones phase) and, for the video, `waited` (it stayed `uploaded` for as long as the service ran). A pass also
needs no refetch, no refusal and a video that waited. Every output is sampled once before the phones sign in,
and the uploads run beside the GO loop, which goes on until they are done, so what the outputs miss while the
phones sign in and while the files go up is counted; the uploads' window is reported on its own ("While the
phones uploaded": missed and late frames and long tasks per output), and a missed or late frame inside it fails
the run. The smoke run (headless, any machine, under the bench
lock): `pnpm soak --hub http://localhost:<port> --pin <operate PIN> --plan Sunday --phones 3
--upload-video 50 --upload-photo --headless --minutes 2`; headless outputs on SwiftShader miss frames, so
only its Phones section is read there. **The P0 gate** is a rehearsal service on the booth computer with Phones on
(Settings → PINs and phones) and real phones in the room: `pnpm soak --phones 20 --upload-video 500 --upload-photo
--minutes 60` beside them, passing with zero missed frames on every output, the video waiting for End service
and no output config refetch; the hub's health shows no late supervisor heartbeat.

## Golden images

`pnpm --filter @ordo/renderer golden` bundles `packages/renderer/golden/page.ts` with
esbuild, runs it in headless Chromium through Playwright, renders known slides (authored
main slide, lyric slides on every look, lower third, stream key, props, image fits, and the
rich text cases of design/27 §14 item 4 in `golden/rich-cases.ts`) through the output
rasterizer on an `OffscreenCanvas`, and compares each to `golden/expected/<case>.png`: a
pixel differs when any channel is more than 40 apart, and a case fails when more than 0.4%
of its pixels differ. The legacy cases are drawn a second time with the font resolver
installed (design/27 §10) against the same images, and the line-break invariance check
draws every rich case at 320, 960, 1920 and 3840 px wide and fails unless the drawn strings,
logical positions and fonts are identical. A case can be compared with another case's PNG (`SAME_AS` in `golden/page.ts`):
the same slide drawn by another drawer must look the same. `image-shape` (pictures masked and mirrored)
and `edited-slide` (a slide as the M4 editor leaves an imported church slide, rich text and pictures) are
drawn as the thumbnail worker draws them, as the outputs do with prepared pictures (`-prepared`,
`-output`) and as the editor's canvas does (`-editor`: Konva node transforms and the cached text rasters).

Text uses faces injected from the system so the result does not depend on installed fonts:
DejaVu Sans ('Golden': Latin, Hebrew, Arabic), FreeSerif ('Golden Serif': Tamil) and
IPAGothic ('Golden CJK'). `expected/meta.json` lists the files (path and SHA-256) the
expected images were made with, and a comparison loads exactly those, so another font on
the machine cannot change the faces (the rasterizer's hinting still can). When one is missing the
run is skipped; in CI (`CI` set, or `--strict`) a skip, or a case without an expected image, fails
the run. `--update` rewrites the expected images; a failing case writes `<case>.actual.png` next to
the expected one (git ignores it).

The expected images belong to one pinned image, `mcr.microsoft.com/playwright:v1.63.0-noble` with the
repository's font packages: CI's "Goldens (pinned container)" job draws and compares them there (with
`late-font` and `golden:compositor`), and no other run is authoritative. Text drawn elsewhere differs in
hinting and anti-aliasing with an identical layout (a local run of main fails 28 cases by up to 8% of
their pixels), so expected images are never made on a developer machine. Every failing case, and every
case without an expected image, is also written to `test-results/golden/`: `<case>.actual.png`,
`<case>.expected.png` and `<case>.diff.png` (red where a pixel is past the tolerance); a case compared
with another case's image writes `<case>.against-<other>.png`, a legacy case drawn with the font resolver
`<case>.resolver.png`. CI uploads that directory as the artifact `golden-images` when the job fails. An
intended change, or a new case, is adopted from it:

```
gh run download <run-id> --name golden-images --dir /tmp/golden-images
tools/golden-from-artifact.sh /tmp/golden-images [case ...]   # <case>.actual.png -> expected/<case>.png
```

The same run on a developer machine, in the same container (Docker; the working tree is copied in, so
uncommitted changes count; the pictures land in `./test-results/golden`):

```
tools/golden-docker.sh                      # golden --strict, late-font, golden:compositor
tools/golden-docker.sh golden               # one step
tools/golden-from-artifact.sh test-results  # adopt what it drew
```

It runs, in `mcr.microsoft.com/playwright:v1.63.0-noble` with `CI=true`, `apt-get install` of the font
list of `ci.yml`'s goldens job, `pnpm install --frozen-lockfile`, then `pnpm --filter @ordo/renderer
golden --strict` and the other two steps.

`pnpm --filter @ordo/renderer golden:compositor` is the compositor golden (design/27 §14.5). It has
no expected images: in a worker in headless Chromium (WebGPU on SwiftShader, the flags above), two
real render engines draw the same layer stacks, one with the WebGPU compositor and one with Canvas
2D, and a CPU reference composes them with `planeSample` (`packages/renderer/src/scene.ts`). Cases
cover scene stacks (a video in its box with masks, crops, rotation, flips and an over), crossfade
midpoints of every source pair, a stale slot generation and a slot without a frame (both must show
the poster, never black), the legacy bitmap and video paths, and since M7 tight sprites at their
offsets, crossfades between a full-frame and a tight layer, scenes with a tight base and over,
opaque layers (the replace pipeline, a layer that hides everything under it), and strip uploads:
with a budget of 24 rows a frame, every frame while new content uploads must be the previous
picture whole and the flip must wait for the last strip. WebGPU must match Canvas 2D within
40 per channel on all but 0.4% of the pixels and the reference within 8 on all but 0.05%.
Failing cases write their three images to `test-results/compositor-golden/` (`--images` writes
every case), which the `golden-images` artifact carries too. `sprite.browser.test.ts` (vitest, headless Chromium) draws bands, rich and legacy
text, shapes, the lower third, props and scene parts as tight sprites and full-frame and requires
each sprite placed at its offset to be the full-frame picture.

## ProPresenter 7 visual fidelity

`tools/pro7-fidelity` (`@ordo/pro7-fidelity`) evaluates visual import fidelity between ProPresenter 7
and ordo. A headless Chromium harness bundles `@ordo/renderer` via esbuild and scores imported `.pro`
slides against reference PNGs using dual-plate RGBA SSIM (a white plate and a black plate to isolate RGB
color differences from alpha transparency; slides with opaque backgrounds score against a single plate).
With `--export-compat`, each cue's background is isolated to match ProPresenter's slide-for-slide bundle
exports without altering live background continuation.

The harness produces:
- Diagnostic artifacts under `--out <dir>`: a Markdown summary (`report.md`) with deck breakdowns and
  overall mean SSIM, a machine-readable summary (`summary.json`), and 4-panel diagnostic comparison
  strips (reference PNG, ordo render, SSIM heatmap, and diff mask) for the lowest-scoring slides under
  `worst/`.
- Feature-loss clustering grouping slides by root causes (e.g. background fill, strap line masks,
  custom shape geometry, crop, or text styling).
- Monotonic non-regression ratcheting against `tools/pro7-fidelity/pro7-baseline.json` via `--baseline`
  and `--ratchet` (failing the run if any deck drops by more than 0.2% or any slide drops by more
  than 0.5%, and, since PR #23, if a baseline deck or slide the run was meant to score is missing from it:
  a deck that stops importing or rendering used to pass silently; a run is meant to score the baseline's
  decks of the kinds it ran, `--corpus` synthetic and `--sample-dir` sample, within its `--decks` and
  `--slides` filters). A 19-slide synthetic probe suite (`--corpus`) across 5 decks covers core fills and
  gradients, preset and custom cubic bezier shapes, 315° gradients, media crops and ellipse image masks
  (`pro7-synth-core`, `pro7-synth-shapes`, `pro7-synth-masks-and-crops`), text boxes with a fill and with a
  border and full-width line masks in a color and a gradient (`pro7-synth-text-and-masks`), and rounded
  pictures, picture shadows, feathers and the three together, and a feathered full-frame photo under a
  shadowed, feathered one, both kept within the slide's effect budget (`pro7-synth-picture-effects`,
  `corpus-effects.ts`; 0.9987, and 0.9198 with a prepared picture's soft edge weighed as a shape's): 12 of the
  22 feature tags. It is enforced in CI on every run. The suite is
  font-free: text is drawn in the color of the box or strap behind it (or is one dot), and a line mask is
  made far taller than its box, which cuts it, so only box and strap geometry count whatever face fontconfig picks. Its
  references are computed from ordo's own drawing conventions (a stroke centered on the outline, a strap
  the box width plus its offsets, LibreOffice's shadow σ = blur/√6 and eroded, blurred soft edge), so it
  is a regression check of the importer and the renderer, not a measure of agreement with ProPresenter;
  that is the sample run's job. Local evaluation can also run against real exported
  `.proPlaylist` bundles via `--sample-dir <dir>`.

### The reference corpus

`--reference` scores the importer against ProPresenter itself: `reference/propresenter`, 104 public and hand-made
decks (1,980 slides) with the PNG and the JPEG ProPresenter 22 exported for each slide. The tool's `README.md` has the
protocol, the options and how to write the baseline; what matters for reading a result:

- **Two scores.** Whole-slide SSIM, as above, and the ink score (`ink.ts`). Most of a lyric slide is empty, so a slide
  with no text at all still has an SSIM above 0.9; the ink score looks only at what is drawn (block SSIM, coverage IoU,
  color per 32 px cell, ink box; a weighted geometric mean) and gives it 0. `ink.test.ts` holds the defects the first
  import of the corpus had (white bands, solid for hollow text, wrong rotation) well below a 2 px shift.
- **PNG for the content, JPEG for the backdrop.** The PNG export leaves out the slide's own color, so ordo's backdrop
  object (`origin.role` `bg`) is taken off before the comparison, and its color is compared with the JPEG where nothing
  covers it.
- **What cannot be compared is masked or excluded for a named reason**, and the report counts every slide of the corpus:
  the corpus has no media files, so missing pictures are given ProPresenter's own placeholder on both sides, or masked;
  timers show arbitrary values; the export outlines every element with a data link in olive.
- **Faces as on an output.** A family is registered only as itself, and only if the reference Mac had it. Everything else is left to the style's `fallbackFonts`, which the importer writes, in the order the
  renderer goes through them; the harness does not put a face in their place. A family with no usable fallback, one
  drawn past its metric-compatible face, or one the tool does not know, is the importer's error: the report lists it and the ratchet fails. macOS faces with no equal on
  Linux (Futura, Avenir) are reported, since their widths differ for no fault of the importer.
- **Accepted differences** (`accepted.ts`) are where ordo departs from ProPresenter on purpose: the base direction of Arabic
  and Hebrew without `\rtlpar`, text ProPresenter cuts at its box, chords. They are found from the document (a cut also
  from the pictures: the reference stops at the box's edge and ordo goes on), not from slide numbers. They are in none of
  the means and lists, are counted and scored by themselves, and are ratcheted against their own scores: a slide does not
  escape the ratchet by turning into one.
- **One baseline**, `pro7-reference-baseline.json`, one line a deck, for the whole corpus. CI runs `--subset` against it on
  every run: named slides for each class of defect the corpus showed (`SUBSET` in `reference.ts`, each with what it covers),
  85 slides of 28 decks, under two minutes. A new class adds a slide. The subset has no Arabic, Hebrew or Korean, whose
  fonts depend on the machine; the importer's tests hold those. The whole corpus is run by hand before the baseline is
  rewritten.
- **Other fonts do not make it toothless.** A deck drawn with other glyphs (a hash of the outlines and widths, not of the
  file) or another major version of Chromium than the baseline's gets three times the limits and is named in the log, but
  the mean of all decks keeps its own limit, and a run without the essential faces (Liberation Sans and Serif, Inter) stops.

## The golden-pptx census ratchet

`pnpm --filter @ordo/pptx-fidelity census:ratchet` (`tools/pptx-fidelity/src/census-ratchet.ts`) runs the
census (`census.ts`) over the committed public corpus `golden-pptx/` (113 decks, 1,072 shown slides; about
15 s here, under a minute on CI) and compares each shown slide's class, its class in the hub and its reasons
with `tools/pptx-fidelity/golden-census-baseline.json`. A slide whose class gets worse (native < hybrid <
picture), natively or in the hub, a shown slide that is gone, and a deck that is missing or no longer reads
fail the run; better classes, other reasons on the same class and new decks or slides are reported, and a PR
that improves a class records it (`-- --write`) so it cannot slip back. It needs no LibreOffice and no
browser.

Since M9 leaf-legacy the census also counts, per slide, what its legacy shapes draw (design/27 §3.2 legacy
values): `budgetLegacy`, the objects the renderer's slide budget (`geombudget.ts` `slideBudget`, every
drawer's) draws as their legacy shapes, which the outputs draw whole from geometry units; and `legacyFills`, a
filled legacy rect or ellipse over a built custom geometry (not a table's grid) whose even-odd ink is under
half its box or cannot be worked out (the converter's own measure, `geom.ts` `inkOf`): the box of its fill
an older build or a drawer past the budget would draw over line art. A `legacyFills` above 0 fails the run on
any slide, in the baseline or not (the leaf template's black boxes; the generated guard deck
`line-art-holes.pptx` had 3 before the fix). The baseline is version 2: each slide's entry gains its
`budgetLegacy` (0 when none), whose changes are reported; a version 1 baseline (four entries a slide) still
reads, without that comparison, and `--write` records version 2. Since the r2a repair it also counts
`unitsLeft`, the objects past the budget that the outputs draw as legacy shapes for want of a geometry unit
(`units.ts` `slideUnitsLeft`: a plain shape past it for its paint, a masked picture, past the slide's unit area),
reported, and `unitsAlone`, those past `GEOM_COST.slide` alone (no single task could draw one; thin line art's
legacy line draws nothing), which fails the run on any slide (never drop for being slow to draw): 0 in E,
golden-pptx and the sermons today.

## CI

GitHub Actions, `.github/workflows/ci.yml`. How much runs depends on what started it (owner decision 2026-12-27; before,
every push to a pull request ran everything, 51 minutes at the median and 31 more in the queue for one job in ten):

- **A pull request** runs lint, types, unit tests and builds; the **core set** of browser tests for any change of code,
  iPad first; and the browser tests of the **areas** its files touch.
- **A merge to main** runs everything. Each merge has its own concurrency group, so a later merge does not cancel it.
- **Every night** everything runs on main again, unless that commit already passed a full run.
- **By hand** (`gh workflow run ci.yml --ref <branch>`) everything runs on any branch: do so before a release.

The job "Choose the tests" asks `tools/ci-select.mjs`, which maps changed files to areas and prints its choice in the
run's summary. A change of `ci.yml`, `playwright.config.ts` or the tool itself, or a file no rule of it knows, runs
everything. Shared code (`packages/domain`, the operator's `lib`, the hub's routes) asks for the core set alone: it
changes in most pull requests, so running everything for it would run everything nearly always. A new spec needs no
entry: its name gives its area, and `live` takes the rest.

**The core set** (`CORE`, `CORE_PHONE` and all of `e2e/ipad/`) is what would hurt most if it broke on a Sunday: the live
service, the output screens, sign-in, the iPad and the phone's main screens, kept to about 11 minutes. When a run on
main or the nightly one catches something the core set missed, the owner decides whether that test joins it.

**What this lets through.** Replayed on the failed browser tests of 2026-12-19 to 27 (74 spec failures), the choice held
65; the other 9, of 5 specs, would have shown on main after the merge instead. The iPad test that pull request 132 broke
is in the core set.

| Job                                   | When                  | Runs                                                                                                                                                                                                                                                                                                                                                                                 | Limit  |
| ------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| Lint, types, unit tests, build        | always                | `pnpm lint`, `pnpm typecheck` (tests, specs and tools included), Playwright Chromium, `pnpm test` (`CI` set: timing bounds ×3, golden runs strict, browser tests run or fail), `pnpm build`, `pnpm build:pages`, `pnpm audit` (advisory)                                                                                                                                             | 45 min |
| End-to-end, core set                  | any change of code    | `pnpm build`, Playwright Chromium and WebKit, then three runs with `ORDO_CI=1` (retries 1, SwiftShader, so the 100 ms timing bounds above), each reported even when the one before failed: all of `e2e/ipad/` on `webkit-ipad` and `webkit-ipad-portrait`; `CORE` on `chromium`; `CORE_PHONE` on `webkit-iphone` and `chromium-android`; uploads `playwright-report-core` on failure | 75 min |
| End-to-end, by area (1 to 4 shards)   | the areas touched     | `pnpm build`, `build:pages` when a demo spec is chosen (with the VM hub only for `pages-demo-vm`), `pnpm e2e --project=chromium <specs>` with `ORDO_CI=1` and `ORDO_E2E_NO_PICTURE_ARMS=1`, in two shards over 20 spec files; fails a `*prerender*` test that passed only on its retry (`tools/arms-ran.mjs --no-flaky`); uploads `playwright-report-<n>` on failure                 | 90 min |
| End-to-end, phones and Android tablet | phone or editor areas | `pnpm build`, `build:pages`, Playwright Chromium and WebKit, the phone specs outside the core set on `webkit-iphone` and `chromium-android`, and the iPad specs on `chromium-tablet`, with `ORDO_CI=1`; uploads `playwright-report-phones` on failure ("Projects" above)                                                                                                             | 60 min |
| End-to-end, picture arms              | the picture chain     | `pnpm build`, Playwright Chromium, the arms of `e2e/prerender.spec.ts` and `e2e/prerender-lo.spec.ts` that are not `@nightly` (the hub without LibreOffice: H, I, P1, Q, S7a-c, stall, stand-in, Q125 jump), `--retries=0 --forbid-only`, `ORDO_CI` unset; `tools/arms-ran.mjs` fails unless every listed arm ran once and passed (a skipped arm is not a passed one)                | 60 min |
| End-to-end, Electron shell            | any change of code    | `pnpm build`, Chromium's system libraries and Xvfb, the Electron binary (cached), `xvfb-run -a pnpm e2e --project=electron-shell` with `ORDO_CI=1`; uploads `playwright-report-shell` on failure ("Projects" above)                                                                                                                                                                  | 30 min |
| Goldens (pinned container)            | any change of code    | in `mcr.microsoft.com/playwright:v1.63.0-noble` with the font list: `golden --strict`, `late-font`, `golden:compositor`; uploads `golden-images` on failure ("Golden images" above)                                                                                                                                                                                                  | 20 min |
| Fidelity ratchets                     | any change of code    | the ProPresenter 7 synthetic ratchet, the reference corpus ratchet (`--subset`) and the golden-pptx census ratchet; uploads their results on failure, and the reference scores always                                                                                                                                                                                                | 30 min |
| CI result                             | always                | fails when a job of the run failed or was cancelled; a job that was not needed counts as fine                                                                                                                                                                                                                                                                                        | 5 min  |

On a full run every row runs. The limits count a runner's setup (the system packages and the Playwright browsers): about
3 minutes as a rule, 26 to 34 on a runner with a slow mirror. The unit tests took 19 minutes on a runner (2026-12-27),
the four area shards of a full run share about 135 minutes of tests (2027-01-01).

**Memory of a shard.** A shard runs nearly all its Chromium specs in one browser, which only a failed test or a spec
with launch options of its own replaces. A context a spec opens with `browser.newContext()` is not closed by Playwright:
its renderers stay to the end of the shard. The accounts and Decks specs left up to 186 of them, so a runner of 16 GB
ran the editor specs with under 1 GB available and its 3 GB of swap full, and was lost without a report in `editor-iw`'s
timing test, whose frames pile up in SwiftShader's GPU process (measured on runners 2026-12-26: one of the runs with the
contexts left was lost at 0.1 GB; with them closed 11 GB stayed available and swap was not used). A failed test hid it,
because the restart freed them. Such a spec calls `closeContextsAfterEach(test)` (`e2e/contexts.ts`) or closes its
contexts itself; `e2e/contexts.test.ts` checks it. The shards run under `tools/ci-resources.mjs`, which writes the memory available, the
renderer count and the largest processes into the job's log every 5 s, so a lost runner leaves its last figures there.

**Nightly** (`.github/workflows/nightly.yml`). Tests tagged `@nightly` run here, without retries: the picture arms of
B1 (design/29 §1.6) that are long (E, E4k, J, K, L, M, N on the hub without LibreOffice) and EVERY arm on the
2-CPU hub with LibreOffice (owner decision Q124.a; the arms are one set, `e2e/prerender-arms.ts`, registered per hub,
the LibreOffice registration all `@nightly`; a unit check, `e2e/prerender-nightly.test.ts`, reads the tags from
Playwright's list). Arm I's failure of exactly the Q118 form on the LibreOffice hub, within `Q118_WAIT_LIMIT_MS`, is a
stated outcome that keeps the run green (owner decision Q130.a): the arm prints `I-Q118` lines and the workflow
shows them as a warning. Under `ORDO_CI` a failing test is retried once, so a real 1-in-10 failure would pass
about nine times in ten there; here it fails the run. One job per hub (`e2e/prerender-lo.spec.ts` pinned to two CPUs
with `taskset -c 0,1`, as the release gate runs it, and `e2e/prerender.spec.ts`), 120 minutes as a backstop (arm N
judges under `gatedWith` and fails on its own deadline, `e2e/reportonly.ts`; every other arm on Playwright's test
timeout), a list step that fails when the spec has no
`@nightly` test, `--forbid-only`, a check that every listed arm ran once and passed, and the traces and the JSON and
HTML reports uploaded on every run. It runs every night on main, by
hand (`workflow_dispatch`) on any branch, and on a pull request that changes the picture chain or the arms (its
`paths`: the chain itself, not the shared hub files and helpers most pull requests touch), so the release's own PR gets a run before merge. The release gate also reads the shards' JSON report: a
prerender test that passed only on its retry counts as a failure.

The arms judge from pure helpers that have unit tests of their own on synthetic data (`e2e/*.test.ts`, run by
`pnpm test`): `flipring.ts` (no dropped ring records, real stalled frames, the hold verdict of Q112.a/Q116.a, the
strict lost-GO classes of Q109.a and the S1 residue), `causalcheck.ts` (arm I's causal rule, Q115.a, Q113.a, Q117),
`memsample.ts` (arm N's memory samples with a deadline), `reportonly.ts` (report-only exactly per O32 and
Q109.b: the timing of arms J, K, L and N at 3840 on every CPU count and hub, printed with main's counts, O32 replacing
Q108/Q114's and O27's rules; arm N's memory check at 3840 blocks at 800 MB through its own gate, O33; a blocking arm
that hangs fails; arm L on WebGPU over SwiftShader is not run here, no GPU) and `ranktest.ts` (arm E's one-sided Mann-Whitney test with its A/A and
power checks, Q102.a, Q103.a; arm E prints it and does not gate, Q105.b). Each rule has a committed mutation under
`tools/mutations/` that turns its unit test red. `pnpm mutate <id> --run` applies one, runs its `Run:` lines and
reverts; it is red only when every `Expect:` line matches a failed test of the JSON report (any other non-zero exit
is a runner error, exit 2), with a baseline run on the clean tree first and a lock (`tools/mutations/.applied`) while
a mutation is applied; `pnpm mutate --all --unit` sweeps them (`tools/mutate.mjs`, its own tests in a throwaway
repository).

Since B1 (0.13.0) `PRERENDER_ON` is true, so the shared web-server hub and every own hub that does not pin
`ORDO_PRERENDER` have pictures on (ADR 0017). CI installs LibreOffice, so the shared hub's imports keep their plan
there; on a machine without LibreOffice the shared hub keeps heavy slides whole, so a local pptx result can differ from
CI's. `apps/output/src/bounds.test.ts` ties `picture-contract.ts` to design/29's `b1:chain` block and ADR 0017: a
pinned number (150, 183.3, 160, 400, 50, 1920) changes in code and docs together or the test is red. The release
gate of B1 runs at the final head with retries 0: the unit suite alone under one lock, the Chromium end-to-end suite
whole, phones, the shell under xvfb, the fidelity ratchets and the picture arms
on each hub; the goldens, WebKit and the VM demo are CI's evidence. `pnpm mutate --list` lists every
mutation with its rule.

**B1's mutation table** (the release gate's item 2, moved here from the rebuild plan). Each row is a fault the
picture chain must not be able to hide; the gate applies each committed patch, requires its named test red with
every `Expect:` line matched, and reverts (`pnpm mutate <id> --run`, or `pnpm mutate <id> -- <test command>` for a
row run by hand). A row marked unit is red by its unit test alone; e2e rows need the built site and a hub of their
own. The plan's row names are kept so the PR and the notes can cite them; `pnpm mutate --list` is the whole
catalog (334 patches at 0.13.0, each naming its red test).

| plan row   | the fault                                                               | committed mutation(s)        | red by |
| ---------- | ----------------------------------------------------------------------- | ---------------------------- | ------ |
| m2         | the stacks protect no flip target (one layer of a multi-layer cue: m2b) | m2, m2b                      | unit   |
| m4         | the fallback is not canceled when the picture lands first               | c1aa                         | unit   |
| m6         | no cancel of the older cue at a newer GO                                | c1ab; m18b (e2e, with S7b)   | both   |
| m7         | the lateness check never fires                                          | c1j                          | unit   |
| m8         | the picture decode pool merged with the photo pool                      | m8                           | unit   |
| m9         | the flip ring holds 256 records                                         | m9                           | unit   |
| m10        | a 'missing' ack waits for the give-up instead of the fallback           | c1ad                         | unit   |
| m11        | the watchdog never judges (the Supervisor restarts after about 5-6 s)   | m11                          | e2e    |
| m12        | rank ignored in the picture queue                                       | b1, b2, ab20, ab30           | unit   |
| m1         | the next cue armed before the live flip's ack (D4)                      | m1                           | unit   |
| m3         | the give-up clock anchored at the arm                                   | m3                           | unit   |
| m5         | a later picture replaces a non-live cue                                 | m5                           | unit   |
| m13        | a plain GO in a pictured service runs the race                          | m13                          | unit   |
| m22        | the link ignores the picture gate                                       | c1ai, m22                    | unit   |
| m14        | picture work holds the one asset thread                                 | m14e                         | e2e    |
| m15        | pictureBlockedMs miscounted                                             | e8o                          | unit   |
| m16        | a missing or corrupt picture with the fallback disabled                 | m16                          | e2e    |
| m17        | the 1920 picture not scaled up on a 3840 window                         | m17                          | e2e    |
| m18        | S7a fallback late, S7b no cancel, S7c a stale picture after an edit     | m18a, m18b, m18c, m18e, m18f | e2e    |
| m19        | a cue live before its first send gives up at once                       | m19 (e2e), c1f (unit)        | both   |
| m20        | a fallback error unhandled (S7d: the link's failed-fallback count)      | m20                          | e2e    |
| m21        | an owner-pinned number changed in code or docs alone                    | m21, m21b, m21c, m21e        | unit   |
| ef17-ef23  | Q144, Q145, O4 and F13 forms of the watchdog and the link               | ef17 ... ef23                | unit   |
| Q125, Q131 | the stand-in flips over a held picture, a flip dropped, a stale flip    | m23, m24, m25                | e2e    |
| arm N      | released bitmaps never closed                                           | m26                          | e2e    |
| VM demo    | the go-live check writes no W33 line (QD2.a)                            | i1                           | e2e    |
| Q152       | a stale picture row (its words fixed live) still taken by the link      | fx1                          | e2e    |
| stall S4   | the watchdog judges with nothing live (O4 removed)                      | fx2                          | e2e    |
| J, K, L    | the race's flips scheduled 200 ms late (hub now + 200)                  | fx3                          | e2e    |
| Q148       | the next cue's live-drawn slide not armed until its picture is held     | q148a, q148b                 | unit   |
| Q151       | a canceled picture decode keeps its slot; its late bitmap not closed    | q151a, q151b                 | unit   |
| Q151       | a canceled decode keeps its lane and permit; a jump starts the old arm  | q151c, q151d                 | unit   |
| O21        | a generation that never beats is never judged SILENT                    | o21                          | unit   |
| O22        | a stand-in-only GO never replaced while its cue is live (arm L)         | fx4                          | e2e    |
| O28        | a picture or stand-in not scaled to the window on receipt (per frame)   | o28 (L2), o28u, m17          | both   |
| O32        | 3840 timing arms blocking off the LO hub; any arm report-only at 3840   | o32, e12                     | unit   |
| O33        | arm N's 3840 memory ceiling left at the 1080 figure (680 MB)            | o33                          | both   |
| Q2 (3840)  | the live cue's late picture evicted by the next cue's arm               | q2l                          | unit   |
| perf-1     | a picture decoded one row off a narrower window (1680x944): refused     | rvp1w (L2), rvp1             | unit   |
| corr-2     | a newer GO's expectFlip or base flip keeps an older cue's pending flip  | rvc2a, rvc2b                 | unit   |
| ord-1      | a GO BACK leaves the older cue's live fallback queued ahead of the GO's | rvo1                         | unit   |
| ord-3      | an unscheduled flip sent at the link's hub now (an offset step delays)  | rvo3                         | unit   |
| ord-4      | a fast-path 'missing' answer re-anchors the give-up at its receipt      | rvo4                         | unit   |

Arms J, K and L are red under fx3 only, a timing fault (m23 against arm L, m24 and a 200 ms debounce of the
link's sync against J, K and L stayed green): what J's rank check and K's revisit check would catch alone is
not shown (review test-honesty-3). By O26 that is accepted: J, K and L may be shown red by the timing
mutation only, and their rank and revisit rules stay held by unit mutations (O26). Since O28 a picture
reaches the compositor already at the window's size, so m17 breaks the render worker's scale-once step (a 1920
picture drawn 1:1 into the 3840 bitmap) instead of Canvas 2D's opaque copy. m18f
(the fallback posted 1 s late while the link's own records say at the GO) turns S7a and P1 error red on the ring's
flip time (review test-honesty-1). Since the switch
m22 and ef13 are red by unit only: with `ORDO_PRERENDER=off` a hub lists no rows, so the pre-flip e2e arm (now the
rollback) cannot see the gate. `apps/output/src/bounds.test.ts` ties `picture-contract.ts` to design/29's `b1:chain`
block and ADR 0017.

The end-to-end, goldens and fidelity jobs install the image's bundled font packages (Carlito, Caladea,
Liberation 2, Noto core, Inter) next to ffmpeg, poppler and LibreOffice Impress where they need them, not its CJK
package, which only LibreOffice and the hub's measuring use (design/27 §10); the goldens and fidelity jobs add the
golden faces (DejaVu, FreeSerif, IPAGothic). The image's own fonts are checked by `docker-pr.yml`'s smoke step and
`apps/hub/test/fonts-licences.test.ts` (every font package the `Dockerfile` installs has its license recorded,
and no dpkg rule the `Dockerfile` writes stays in the image).
Docker images are built by `docker-pr.yml` and published by `docker-publish.yml`; tags build and push the image.
Not run in CI: the benches (`bench:*`, whose 50 ms and frame gates need a known machine) and the PowerPoint
fidelity harness against LibreOffice (design/27 §14 item 2).

Browser unit tests (the `*.browser.test.ts` files, the harness's `NativeRenderer`) find their browser with one helper, `tools/find-chromium.ts`: Playwright's
Chromium (the build the end-to-end suite runs), else `ORDO_TEST_CHROMIUM`. On a developer's machine without
either they skip; with `CI` or `ORDO_CI` set the helper throws instead, so a browser test can no longer pass CI
by skipping (before the check job installed Playwright's Chromium, CI run 164 skipped 12 of them). The CLI tools
(the fidelity harness, the preset golden) take `ORDO_CHROMIUM` first and the system's Chromium or Chrome last. The warp probe golden (`golden:warps`, the geometry leg of the WordArt warps) takes no browser: it needs only LibreOffice, pdftoppm and ffmpeg.

## Test content

Fixtures are synthetic: generated lyrics, a 10 s test pattern video in each format, a
PPTX and a PDF with known text boxes, a minimal ProPresenter 7 file built from the proto
schema. No venue content in the repo, with one deliberate exception: `golden-pptx/`, a corpus of 112
public decks (church sermons, worship lyrics, announcements and file-format test decks) downloaded from
the web with their sources and a takedown notice in its README, used by the census ratchet, beside one
synthetic guard deck written by a generator in the repository (`line-art-holes.pptx`,
`tools/pptx-fidelity/src/gen/line-art-holes.ts`: line art past the slide's drawing budget, regenerated
byte for byte by its test; its manifest entry names the generator instead of a source URL, and
`tools/download_golden_pptx.py` keeps such entries when it rewrites the manifest and README). Private
decks a venue shares for testing never enter the repository.
