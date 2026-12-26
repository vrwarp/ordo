# ADR 0020: 0.16.0, the planned roadmap in one release

## Context

Status: accepted (owner decisions of 2026-12-17 to 2026-12-23, recorded below). Date: 2026-12-23. Builds on ADR 0018
(Addendum H and "As built: 0.15.0"). Numbered 0020: main's 0.16.0 (#73) and 0.16.1 (#74, ADR 0019) shipped
first, so this roadmap ships after them.

- After 0.15.0 the owner asked for the whole planned roadmap (0.16 steady service, 0.17 bent text and effects, 0.18
  editor, 0.19 robustness, 0.20 service order, 0.22 heavy decks without the 4K items) to be built in parallel and
  shipped as ONE release, 0.16.0, in one pull request with the APP_VERSION bump as its last commit (owner 2026-12-19
  evening). At the close the owner kept the bump commit and had the last fixes, a merge of main and corrections to this
  ADR follow it (2026-12-23T15:55Z "Keep bump, fix after"; "Technical: commit order" below). Hardware-only items
  (venue soak and rehearsals, real phones and iPads, PowerPoint reference pictures, Safari/WebKit, the audio interface)
  were skipped by the owner, as were phones (0.21, waits for the owner's go) and the 4K items of 0.22 (wait until the
  screens are 4K).
- During the release a comparison with PowerPoint for the web (owner 2026-12-20) added the PowerPoint fidelity fixes N1
  to N8, and two judge-pilot bugs and the judge-40 themes B and D on bent text were fixed on the owner's word.
- The rule of 0.15.0 holds: every behaviour has its own compile-time switch, read as an injected default and tested both
  ways (a test never edits one); with every new switch off the app is 0.15.0. Stored data stays compatible (every new
  field optional; 0.15.0 strips or skips what it does not know).

## Decision

Ship 0.16.0 with the switches at the values in "Switches" below. Two switches were deleted rather than shipped off
(owner 2026-12-21 "delete both"). The edit layer was rebuilt in a track of its own during the close and ships on,
because the rebuild met the owner's rule (below).

## For church volunteers: what is new in 0.16.0

**Running a service**

- When a screen has to show a slide it has not got ready, it now waits for the whole slide, as before (owner choice);
  the screens hold up better under load: the "getting ready" picture and the held copy are drawn on the computer's
  processor (the held copy survives a graphics crash), and frames keep coming even when the browser is slow to ask for
  them.
- If a screen's graphics card crashes, the screen rebuilds on a fresh canvas instead of going black (in the tests the
  picture is back about 2 seconds after the crash).
- The top bar tells you when a screen is dropping frames.
- The iPad's "Live now" chip says "last seen" when it cannot reach the hub, and stops asking so often while the hub is
  away.
- Many screens joining at once hold up the hub less.
- Settings, Diagnostics has "Measure this computer": it opens a page that measures the venue computer and gives you a
  file to send to whoever looks after ordo.

**Playlists and songs**

- Playlists can have headers ("Welcome", "Worship", "Sermon") that divide the order without being items.
- A playlist item can show its own media behind a lower third.
- ProPresenter imports keep slide labels, hot keys and group colours (the hot keys do not act yet).
- The stage display shows right-to-left lines (Hebrew, Arabic) right to left.
- Look previews show the clock, countdown, message and logo the look would show.

**PowerPoint**

- Imported slides look more like PowerPoint: text that PowerPoint shrank to fit is shown at PowerPoint's own size until
  someone edits it; placeholder text, backgrounds behind shapes, symbol fonts, SVG-only pictures and charts (bar order,
  axis, line widths) are drawn as PowerPoint draws them.
- Table cells with sideways text are drawn sideways.
- Very long decks (2,001 to 10,000 slides) import as several presentations ("part 1 of 3") instead of losing the slides
  past 2,000.
- The old pptx-preview import is retired: every PowerPoint import uses ordo's own converter.

**Bent text (WordArt) and effects**

- Letter spacing and the Boxed look now work on bent text; thick outlines on bent text are even and no longer cut off;
  a glow goes around the outline instead of hiding under it; glows draw faster.
- A picture's shadow is no longer drawn under the picture itself (faster, same look).

**The editor**

- Drag a box on empty space to select several objects; Ctrl/Cmd+A selects everything.
- Group (Ctrl/Cmd+G) and Ungroup (Ctrl/Cmd+Shift+G); click again to pick one object inside a group, Escape to go back
  out; resizing a group from a corner scales its text too.
- Tables: row and column handles you can drag (also with a finger), Insert and Delete menus, Tab in the last cell adds a
  row, Merge and Distribute only when they apply.
- Chart data sits in a panel above the speaker notes. "Progress" in Insert is now the progress chart, with a "$40,000 of
  $100,000" label, an outlined track and a shadow over photos.
- The options panel is reorganised (Content, Look, Arrange, Advanced; each setting in one place; "Reset to theme" per
  group); sliders have number fields; the shadow direction is a dial; a multi-selection gets its own panel; one Effects
  menu on the text bar (WordArt moved there from Insert).
- Dragging sliders and typing in the chart grid are smoother: while you change one object, the editor no longer redraws
  all the others.

## Technical: switches

Each row is a compile-time constant (where named) read as an injected default and tested both ways. "On" rows that
change pixels carry a picture-key bit (domain `drawnPart`, hub `sigMarks`), so a picture drawn with a switch on is
never served by a build with it off, 0.15.0 included.

| area                       | switches (value)                                                                                                                                                                                                                                                                                | why                                                                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| steady service (design/15) | `STANDIN_CPU_CANVAS_ON`, `FLIP_TIMER_ON`, `CHARTS_AHEAD_ON`, `FRAMES_OVER_NOTICE_ON` on; `JUMP_STANDIN_ON` **off**                                                                                                                                                                              | measured against 0.15.0, no regression; `JUMP_STANDIN_ON` off by owner choice (2026-12-20 "wait"), code kept                                                    |
| robustness (design/15)     | `VENUE_POLL_BACKOFF_ON`, `LIVE_STALE_MARK_ON`, `CUES_IN_WORKER_ON`, `HELLO_PACING_ON`, `GPU_LOSS_FRESH_CANVAS_ON`, `HOLD_CPU_CANVAS_ON`, `BENCH_PAGE_ON` on                                                                                                                                     | chaos e2e and benches; `BENCH_PAGE_ON` on by owner (2026-12-21T08:24Z)                                                                                          |
| output memory (design/15)  | `GPU_FENCE_ON`, `GPU_UPLOAD_ON` on                                                                                                                                                                                                                                                              | owner 2026-12-22T02:09Z "the leak still needs to be fixed"; GO frames drawn at once (2026-12-23T02:38Z); evidence below                                         |
| editor 0.18 (design/15)    | `MARQUEE_ON`, `SELECT_ALL_ON`, `GROUP_CMD_ON`, `GROUP_INSIDE_ON`, `GROUP_SCALE_ON`, `TABLE_MENUS_ON`, `TABLE_HANDLES_ON`, `TABLE_TAB_ROW_ON`, `TABLE_PANEL_ON`, `CHART_DOCK_ON`, `PROGRESS_CHART_ONLY_ON`, `PROGRESS_LOOK_ON` on                                                                | owner roadmap answers 2026-12-19                                                                                                                                |
| editor options (design/15) | `SLIDER_FIELDS_ON`, `OPTIONS_PANEL_ON`, `SHADOW_ANGLE_ON`, `THEME_RESET_ON`, `MULTI_PANEL_ON`, `KIND_RULES_ON`, `EDITOR_FIXES_ON`, `TEXT_EFFECTS_MENU_ON`, `PAINT_TABS_ON` on                                                                                                                   | owner 2026-12-21 (the six Look cuts, then the panel; the rest as the track recommended)                                                                         |
| editor speed (design/15)   | `EDIT_LAYER_ON` on, `RELEASE_CANVASES_ON` on; `GRID_BATCH_ON` **off**                                                                                                                                                                                                                           | edit layer: the rebuild met the owner's rule (below); `GRID_BATCH_ON`: at one keystroke a frame there is nothing to batch, and it raised grid frames over 16 ms |
| bent text and effects      | `WARP_SPACING_ON`, `WARP_BOX_ON`, `SHADOW_SKIP_OPAQUE_ON`, `GLOW_AROUND_OUTLINE_ON`, `EVEN_BENT_OUTLINE_ON`, `GLOW_REDUCED_BLUR_ON` on; `WARP_OUTLINE_ON` (0.15.0) stays **off**                                                                                                                | owner "fix" (2026-12-20) and the 19 close flips (2026-12-21T08:40Z); outline warp: Known limits                                                                 |
| PowerPoint fidelity        | `OWN_STYLE_FIRST_ON`, `PLACEHOLDER_NO_DEFAULT_TEXT_ON`, `BG_FILL_WINDOW_ON`, `SYMBOL_RUNS_ON`, `SVG_BLIP_ON`, `STORED_FIT_HOLD_ON`, `REFIT_HELD_ON`, `INSET_ANCHOR_ON`, `FIT_LINE_FLOOR_ON`, `CHART_LOOK_ON`, `CHART_LINE_STYLE_ON`, `CHART_AXIS_READ_ON` on; `FIT_HOLD_SUBSTITUTES_ON` **off** | owner 2026-12-20T21:44Z (N1-N8, "Match PowerPoint fully"); substitutes off by owner 2026-12-21T06:16Z                                                           |
| service order and decks    | `PLAYLIST_HEADERS_ON`, `ITEM_MEDIA_ON`, `PRO7_KEEP_ON`, `STAGE_RTL_ON`, `LOOK_PROPS_ON`, `TABLE_VERT_ON`, `PPTX_SPLIT_ON`, `PPTX_PREVIEW_RETIRED` on; `HOTKEYS_ON`, `FINISH_LATER_ON`, `SCRIPTURE_PROVIDERS_ON`, `PPTX_SHEETS` **off**                                                          | close flips 2026-12-21T08:40Z; the four off: no keyboard or venue check (hot keys), review open (finish later), no provider ships, no qualifying slide (sheets) |

- **Removed (not shipped off), owner 2026-12-21T15:16Z "delete both":** `SOFT_EDGE_FAST_ON` (FX3, no measured gain; the
  bottleneck is the editor's React and compositing; +8 MB cache) and `EDITOR_CSS_LAZY_ON` with its build env
  `ORDO_EDITOR_CSS_LAZY` (EP-3, no measured gain: the editor chunk is prefetched at idle, so the same bytes load before
  the editor opens). The TEST-ONLY build override `ORDO_E2E_SWITCHES` is gone too; its two specs run on the plain build.
- **0.15.0 switches** are kept at their values until after the first live service (owner 2026-12-19).

### EDIT_LAYER_ON: on, and the evidence

- Owner rule (2026-12-21T08:40Z and 15:10Z): turn it on only if the slider's worst frame and its frames over 16 ms are
  no worse than off within noise, and nothing else regresses; else keep it off and report.
- The first edit layer moved the edited object and everything above it to other React layers, so entering and leaving
  a burst remounted those objects (40-107 ms at a burst's start, 16-38 ms at its settle on the 40-object test slide):
  it was kept off. The rebuild (`views/editor/editLayerDraw.ts`) never changes the React tree: the objects stay in one
  layer and only Konva's draw is split into runs, the objects below and above the edited ones copied from two snapshots
  drawn while idle; the hit graph is drawn whole as with the switch off.
- Measurement (every JS entry timed per frame interval, off `?edopts=-editLayer` and on interleaved on one build, fresh
  context per run, 20 pairs; on minus off with 95 % ranges): slider worst frame -19.7 ms [-28.0, -0.5], slider frames
  over 16 ms -0.51 points [-2.11, +1.30]; grid typing frames over 16 ms -2.61 points [-5.13, -0.21]; entering a burst,
  settling, selection change and a first edit no worse.
- An independent re-run that also timed `requestIdleCallback` (where the snapshots are drawn), 8 runs per side: slider
  frames over 16 ms +1.47 points [-0.56, +3.63], slider single worst frame +16.2 ms [-2.0, +22.4] (one 51 ms React
  commit mid-burst, not the split), median worst frame per run -1.2 ms [-8.4, +13.8]; grid typing worst frame -13.8 ms
  [-19.2, -3.3]; selection change p95 +0.2 ms [+0.1, +0.5] (the idle snapshot, now counted). Every slider range holds
  0, so the rule is met; the single worst frame is a fragile number and its direction did not repeat.
- No remount: an e2e test (editor-options) checks over one object, two objects far apart in z order, a group, Undo and
  Redo inside a burst, and z-order changes between bursts that no Konva node id changes and every settled stage equals
  the whole draw exactly; it fails (255 levels) when the canvas's redraw on a changed object is disabled.
- Off path: `ALL_OPTIONS_OFF` or `?edopts=-editLayer` installs no split and the React tree is 0.15.0's; the editor's
  characterisation digests are unchanged.

### GPU_FENCE_ON and GPU_UPLOAD_ON: the arm N memory fix, and the evidence

- Owner (2026-12-22T02:09Z): the arm N memory growth must be fixed in the product in 0.16.0, although 0.15.0's code
  grows the same way on this machine; no ceiling, sampling, workload or launch flag changed.
- Cause: a Canvas 2D output whose canvas Chromium draws on the GPU (here SwiftShader's GPU process) queued GPU work
  faster than two CPUs ran it, and every queued draw kept its picture textures and staging buffers (GPU process
  `skia/gpu_resources` 28 to 1892 MB in 5 minutes of arm N 1080; the renderers stayed flat). The 2D context's image
  cache also kept each closed picture uploaded for about 30 s (20-25 pictures, 182 MB).
- `GPU_FENCE_ON` (`gpu-fence.ts`): after a drawn frame a 1x1 crop of the canvas goes into a WebGL2 texture with a
  `fenceSync` after it, polled and never waited on. While it is unsignalled the engine draws no new idle or fade frame
  (the layers still tick), never longer than the owner floor (O54, 250 ms) after the last drawn frame and never on a
  new compositor's first frame. A fence whose context is lost (a GPU process crash) holds nothing from then on; before
  that fix it held frames up to 1 s after the crash (840-960 ms in diagnostics). A second fence covers pictures scaled
  on arrival.
- **GO frames are drawn at once (owner 2026-12-23T02:38Z "Draw GO frames at once").** Under `GPU_FENCE_ON` a frame
  that flips a layer (a stand-in included) or the cue marker is drawn on its own frame and the fence is not asked, so
  the GO reaches the screen as in 0.15.0. A GO that arrives during that draw is taken back by the GO guard and redrawn,
  so what the window reports live is what its canvas was last drawn with. The fence still holds idle redraws and the
  crossfade frames after a flip: drawn on every frame, a 1080 crossfade queued 6.9-9.4 s behind the GPU (gpu-assist
  browser test) and GPU memory grows with that queue. Each fade frame is instead drawn at the weight for the time it
  reaches the screen: ahead by the measured GPU time of flip and fade frames (not idle ones: those took 17-56 ms, flip
  and fade frames 120-295 ms in diagnostics), at most 250 ms, and 250 ms until a fade frame has been measured. A flip
  frame replaces an older frame still on the fence, so at most one frame's work is queued ahead of the GPU. The unit
  tests engine.gpufence (first case) and go-guard (held-frame case) now require the immediate draw: no frame held, the
  fence not asked, one guard redraw, the crossfade frames still held (3 of 3).
- Why: with the flip frame held, the window reported a cue live while its frame was drawn up to about 250 ms later, and
  a fade from black then ran at 5-7 frames a second on SwiftShader, so the screen stayed near black for 250-900 ms after
  the cue was reported. The chaos-output "full storage quota" test failed at 9783f4a1 in the full run and in 1 of 3 A/B
  runs (0 of 3 at 0fd83f1a), and in 1 of 3 re-runs at 68d2796f. At 13c17596 (the last GO-frame commit) it passed 10 of
  10 whole-spec chaos-output runs (and 5 of 5 one commit earlier), then 1 of 1 in the full run one commit before the
  bump, 2 of 2 at the bump and 5 of 5 at 6242e178 (the uploader fix, below).
- `GPU_UPLOAD_ON` (`gpu-upload.ts`): each picture is copied once into a GPU image as it arrives (same bytes: 0 differ
  at 1920, 3840 and 37x23, translucent pixels included), so the 2D context draws it without its image cache. Holding
  the copy back while the GPU ran a frame or a layer faded was tried during the close and reverted: a picture drawn
  from memory stays in Chromium's image cache, and arm N 1080 without LibreOffice then failed at 800.7 and 809.7 MB
  (GPU process 362-420 MB). The memory bitmap is kept behind its copy and closed when the copy is let go: a GPU process
  crash takes the copies, and the window then puts the memory bitmaps back and copies no more.
- **The uploader's canvas is made once and never resized (6242e178, after the bump).** pptx-media "clips and sounds"
  failed at its line 465 in 3 of 3 runs at the bump and 2 of 2 at the main merge (it had passed once in the full run
  one commit before the bump): after the GO to a slide with a looping muted video behind its text, the Canvas 2D
  window never reported the cue within 20 s. Its render worker stopped answering for over 3 s and was restarted every
  3.3 s, each new worker stopping again while it made its WebGL contexts. Bisect (one run a commit): 0fd83f1a passes;
  3131fa4e, the commit that added the uploader, and every later commit fail; with `GPU_UPLOAD_ON` off it passes, with
  `GPU_FENCE_ON` off it still fails. Timed on the render worker: resizing the uploader's WebGL canvas for a picture of a
  new size (strips over the video, 922x115 and 813x127, alternate with full 1280x720 pictures) waited on the GPU process
  1126, 2139 and 1533 ms while the video played on SwiftShader; the upload, draw and transfer took 0-5 ms. Now the
  uploader's canvas is made once at the size the window's full pictures arrive at (the window's own size up to 1920
  wide, 1920 wide beyond it, the stand-ins' rule), and a picture of any other size (a strip, a sprite) is not copied and
  not queued for a later copy: it is held as it came, as in 0.15.0. Red first: gpu-upload.test.ts (the canvas was
  resized 6 times for three copies; now 0) and a gpu-fence.test.ts case (the strip was offered for a copy). Since the
  fix the spec passed 12 of 12 run alone (flip skew 0.7-51.1 ms, clip start skew 5-68 ms, both against 100; 0fd83f1a
  1.7 and 38 ms, and once 134.6 ms, a fail). The off path has no uploader and is unchanged; the digests did not move.
  The fix also lowered arm N 1080 (below).
- **GPU crash recovery, what the tests show.** chaos-output "a GPU process crash under a Canvas 2D window: the pictures
  come back, the next GOs flip" (3 s wait and > 30 threshold as written): with the copies alone and no memory bitmap
  kept, the window stayed black through two GOs. At 9783f4a1 it failed 2 of 3 whole-spec A/B runs (the same test against
  0fd83f1a passed 4 of 4). Two product causes were found and fixed: the lost fence that held frames after the crash, and
  the near-black first fade frame of the first GO (above). Since then it passed 9 of 9 in an interleaved A/B (3 runs
  each at an intermediate head, with both switches off, and at 0fd83f1a), 5 of 5 one commit before the release code, and
  10 of 10 at the release code; the WebGPU crash test passed in the same 10 runs. Crash to picture back in that A/B:
  1.7-2.1 s at the intermediate head, 2.1 s with the switches off, 1.8-2.2 s at 0fd83f1a. Most of it is Chromium's GPU
  process restart (the 2D context back about 0.6 s after the crash, then 1.2-1.9 s with no animation frame), and on a
  more loaded machine 0fd83f1a too took 2.9-3.8 s, past the test's 3 s, so the test can still fail on a loaded machine.
  **After the merge (2026-12-24, docs/handoff-canvas2d-gpu-crash.md section 0):** the cause on slow runners was found
  and fixed. A Canvas 2D window told nobody of its lost context, and the hold canvas loses its pixels in the same crash
  (`willReadFrequently` or not). Now the loss raises the hold (`CANVAS2D_LOSS_HOLD_ON`), the hold canvas is painted
  again from bytes kept on the CPU (`HOLD_BACKUP_ON`), and the restored context is drawn again 3 s after the browser
  restored it, or at once for a GO: the screen shows the last frame through the crash instead of black (screencast: no
  black frame; before, black from 0.13 s to 0.8-1.7 s). The "no animation frame" stretch above is the new GPU process's
  cold start on SwiftShader, not the window. The known-failure entry is removed.
- Measured on this machine (2 pinned CPUs, standard local e2e command), arm N 1080 against its 680 MB ceiling: before
  the fix 1075-1414 MB max and 73-152 MB/min; before the GO-frame change 536-583 MB.
  - From the GO-frame commits (13c17596) to the main merge (the same output code): without LibreOffice 595.7-685.3 MB
    max in 12 runs (1.6-12.3 MB/min), two of which FAILED at the bump, 683.8 and 685.3 MB, each on a single sample;
    with LibreOffice 608.9-664.1 MB in 5 runs (2.8-12.0 MB/min). The margin was -5.3 to 84.3 MB, not the 15-85 MB an
    earlier draft of this ADR gave. The GPU process peaked at 239-281 MB against 178-183 MB before the GO-frame change.
  - With the uploader fix (6242e178): without LibreOffice 592.5-613.0 MB max in 11 runs (1.1-11.2 MB/min), with
    LibreOffice 594.9-619.2 MB in the 9 runs that reached the memory check (3.5-11.6 MB/min; a tenth ended on the O11
    warm beat check at 162.4 ms, see Known limits), 0 of 222 GOs lost in each: margin 60.8-87.5 MB. GPU process peak
    203-229 MB.
  - A/B, one run without LibreOffice each, with a per-process sampler (arm max; GPU process median): 68d2796f, before
    the GO-frame change, 567.2 MB, 164 MB; the main merge 660.1 MB, 225 MB; the fix 609.9 MB, 192 MB; the fix without
    drawing GO frames at once (diagnostic build, not shipped) 590.3 MB, 181 MB. So most of the rise came with the
    uploader's resizes, and about 11 MB of the GPU process median is the owner's GO frames at once, kept (a frame drawn
    while the last one is still on the GPU needs another canvas buffer). Which picture sizes arm N's copies had was not
    logged, so the path inside the GPU process is not traced.
  - With both switches off the GPU process grew 134 to 2659 MB in one arm N 1080 run, as before.
- Off path: `EngineOptions.gpuFence` / `gpuUpload` false (or the switches) make no fence and no copy; Canvas 2D draws
  as in 0.15.0 (unit tests pin both ways), and the GO-frame, fade-lead and lost-fence changes all sit behind the
  fence, so the off path is unchanged; the digests did not move. WebGPU outputs are not affected.

## Technical: versions, keys and digests

- **Converter version.** `CONVERTER_VERSION` = 3 plus one bit per converter switch. 0.15.0 was 34 (WordArt 1, song
  tools 2, picture effects 4, picture shadow 8, charts 16). 0.16.0 adds `TABLE_VERT_ON` 32, `OWN_STYLE_FIRST_ON` 128,
  `PLACEHOLDER_NO_DEFAULT_TEXT_ON` 256, `BG_FILL_WINDOW_ON` 512, `SYMBOL_RUNS_ON` 1024, `SVG_BLIP_ON` 2048,
  `CHART_LINE_STYLE_ON` 4096, `CHART_AXIS_READ_ON` 8192 and `STORED_FIT_HOLD_ON` 16384 (64 is `PPTX_SHEETS`, off): 32706.
  A slide stored by an earlier converter keeps its drawing until a Re-import or Reset slide rebuilds it (K-Q2 rule).
- **PRERENDER_VERSION is raised to 2** (owner 2026-12-24, "Raise it to 2"). The even-outline fix (judge-40 D on a
  hinting machine, e0b618ea, merged in b8c4b7ea) draws an envelope run's graphemes unhinted, which moves them by up to
  about 1 px on a Linux machine whose fontconfig hints; no drawn-part bit marks it, so the version is raised and every
  stored slide picture is stale once after the update: it stands by (its stand-by id holds no version, W39) until it is
  drawn again. The hub's key rows carry the version in their `sig` past 1 (`apps/hub/src/prerenderkeys.ts`): without
  it a save copied the version-1 row and the start-up fill kept it, so the old picture stayed the slide's own and the
  new bake's key was refused (`apps/hub/test/prerender-keys-version.test.ts`). The digest is recorded at version 2
  with the same sources. Before that, the digest was re-recorded at version 1 with a note each time 0.16.0 changed a
  digested source: where the slide pixels are the
  same (`RELEASE_CANVASES_ON`, the FX3 removal, `SHADOW_SKIP_OPAQUE_ON`, which is byte-identical, the look-stream media
  fix, comment-only merges), and where a drawing changes only for objects that carry a new drawn-part bit:
  `warpSpacing`, `warpBox`, `warpStroke`, `glowOutline`, `glowBlur`, `tableVert`, `chartLook`, `chartShadow`, `fitHold`,
  `fitHoldFace`, `fitFloor`, `insetAnchor`. A stored picture without the bit is never served for such an object, so none
  of those changes made a stored picture stale in place. Final digest at version 1 `54622bad61f9...`; recorded with
  version 2 (after main's merges and the even-outline fix) `ffcb4bf9cfa2...`. The protocol's shared-source digest did
  not move.
- **Hub keys.** The key rows and the pool's key task treat the drawn-part switches shipped on (`WARP_SPACING_ON`,
  `WARP_BOX_ON`, `TABLE_VERT_ON`) in the default-on form, so the sig carries no `off` term at the shipped values and a
  hub built with one off keys its pictures without it.
- **Stored data.** Every new field is optional (design/11 "0.16.0 service order fields"; group membership reuses
  `origin.group` with `src: 'ordo'`; no schema version, no migration). After a rollback 0.15.0 strips the fields or
  skips the items; saving a playlist with headers from 0.15.0's operator gets a clean 400.

## Technical: new settings and test hooks

- **Hub environment.** `ORDO_BENCH_PAGE=on|off` overrides `BENCH_PAGE_ON` for one hub (design/12).
  `ORDO_PPTX_PREVIEW_RETIRED=on|off` overrides `PPTX_PREVIEW_RETIRED` for one hub (`off`: a request may still import
  with pptx-preview, as 0.15.0; design/12, design/27).
- **Per-window off paths (any build).** Output `?jump=whole`, `?standin=gpu`, `?flip=raf`, `?charts=inturn` (and 0.15.0's
  `?arm=wait`); operator `?edopts=` (a comma list of editor-option names, `all`, or `-name` for the off path of a switch
  shipped on, e.g. `?edopts=-editLayer`). No real window passes them.
- **Test-only.** Output `?jump=standin` turns the cold-jump stand-in on for one window, refused outside test mode (the
  asset-lanes browser test and the chaos-output spec use it); `?standinHoldMs` (test mode); `HubConfig.pptxPreviewRetired`
  (tests only); `ORDO_STALL_LIBRARY_MS` shortens the library stall watchdog for the chaos e2e hub.

## Technical: bundle

`node tools/bundle-report.mjs --check` at the release head, against the 0.15.0 baseline (within every +8 % budget):

| bundle                      | 0.15.0 baseline | 0.16.0                     | change |
| --------------------------- | --------------- | -------------------------- | ------ |
| operator initial            | 576.2 kB        | 583.1 kB                   | +1.2 % |
| operator regular total      | 2,597.7 kB      | 2,714.8 kB (gzip 905.3 kB) | +4.5 % |
| output initial              | 193.5 kB        | 195.8 kB                   | +1.2 % |
| stage initial               | 405.5 kB        | 407.3 kB                   | +0.5 % |
| operator compact first load | (cap 600,000 B) | 326,726 B gzip             | -      |

The baseline is re-recorded once (`--write`, owner-approved) at the close, before the APP_VERSION commit.

## Technical: commit order at the close, and the merge of main

- The APP_VERSION 0.16.0 commit (d80b53ca: protocol `index.ts` and `version.test.ts`, digests unchanged) is not the
  last commit (owner 2026-12-23T15:55Z "Keep bump, fix after"): after it come the merge of main (a5618c8a), the Canvas
  2D uploader fix (6242e178) and this ADR's corrections. There is one APP_VERSION change and one bundle `--write`
  (659d1e2a, before the bump); no history was rewritten.
- Main had moved after the integration branch last took it (merge base 99c8efb2). Merged: #70 (golden-pptx moved to
  `reference/golden-pptx`; `reference/` ignored by Biome and .dockerignore), #71 (ws ^8.23.0 for GHSA-37g9-w4hg-h9qr;
  the CI fidelity job's timeout and apt mirror), #72 (prerender Q125 "jump away" waits for cue 9's picture job instead
  of a fixed 300 ms; bake E8 judges its own slide's PUTs) and the owner's ProPresenter golden files under
  `reference/propresenter`. One conflict, e2e/pptx-media.spec.ts (the trimmed-loop screenshot sampling, where both sides
  fixed the same phase lock): kept the 0.16.0 side, which pins each screenshot's phase; the assertions are the same.

## Known limits

Measured on 2 pinned CPUs (`taskset -c 0,1`) with SwiftShader unless noted; none is a loosened test, bound, floor or
timeout.

- **`WARP_OUTLINE_ON` stays off.** The owner's rule (2026-12-19) was to turn it on only if all six presets meet their
  bounds unchanged. The product's rule still misses two: Inflate 12 against 11 and Stop 31 against 30. An experimental
  "inner" line-box rule met all six bounds but moved 47 of 105 ink boxes the wrong way, by up to 4 px, and was found by
  trial rather than derived, so it was rejected. Warped text keys and draws as in 0.15.0. Follow-up for 0.17.0 (owner
  2026-12-21T15:18Z): judge on against off with PowerPoint for the web's pictures; re-set the Inflate and Stop bounds
  from PowerPoint if on is closer, else derive a line-box rule from PowerPoint's behaviour.
- **`EDIT_LAYER_ON` ships on** (evidence above), with these limits: during a burst the split frame is not pixel-exact
  with see-through, shadowed or turned objects in a snapshot (up to 10 levels on 68 px, 1-2 levels on 99 % of the
  differing bytes, only on those objects' edges; the settled stage is exact; the e2e allows 16 levels during a burst, a
  stale snapshot shows as 255). Not measured: screens at 2x pixel density (the two snapshot copies move 4x the bytes),
  slides other than the 40-object test slide, and memory: two extra full-size canvases per editor, about 23 MB each at
  3200x1800.
- **`FIT_HOLD_SUBSTITUTES_ON` off** (owner "Turn it off"): with it on, 71 slides moved by more than 0.01 and 42 of them
  showed new overflow or collisions on substituted faces (kept native score 0.8835 to 0.8816). A box whose face the
  machine lacks is re-fitted as in 0.15.0; turning it on needs the real faces.
- **`JUMP_STANDIN_ON` off** by owner choice (2026-12-20 "wait"): a GO to a cold cue waits for the full slide, as 0.15.0.
- **`PPTX_SPLIT_ON`:** importing part 1 of a split deck peaks about 33 MB higher on the heap (part 1's time equals
  0.15.0's; a 4,100-slide deck imports in parts in 13.4 s). Follow-up.
- **`WARP_BOX_ON`:** the first draw of a bent Boxed text costs 3-30 ms more (Inflate and Wave Boxed at 2x about 30-40 ms),
  and the editor's raster of it is larger.
- **The PowerPoint-web score.** The kept native score against PowerPoint for the web went from 0.8769 to 0.8835 (blur
  metric). Owner target (2026-12-21): 0.90, then each 0.01 step a milestone.
- **Still over their bounds on this box (as in 0.15.0, no regression):** a GO of two charts over four effect pictures
  at 3840 (longest task p95 about 50.5 ms against the 50 ms step); the hello storm's 5 ms loop gate (6.1 ms median p99
  after pacing and the state-frame splice).
- **Arm N at 3840 fails its memory check (owner 2026-12-22T15:24Z "Ship 4K as a known limit").** The e2e prerender arm N
  3840 test, on both hubs, keeps its 950 MB ceiling, sampling, workload and launch flags unchanged and fails on this
  machine and in nightly. Cause: SwiftShader, a software GPU on two CPUs, cannot keep up with the 3840 workload (4K
  crossfades, a 4K scale of each picture on arrival, 4K compositing); what grew during the leak work was the GPU
  staging buffers of the canvas that scales pictures on arrival (287 to 1074 MB in one run), work the frame fence does
  not hold back. After the GO-frame commits: without LibreOffice 1197.4 and 1275.4 MB max (19.4 and 20.5 MB/min, 6 and
  18 of 222 GOs late), with it 1212.8 and 1280.9 MB (18.9 and 12.7 MB/min, 9 and 34 late); at the main merge 1221.0 MB
  without (78 lost: 75 late, 3 unseen); with the uploader fix 1206.3 MB without (15.9 MB/min, 52 lost: 51 late, 1
  unseen) and 1235.7 MB with (15.2 MB/min, 70 late), GPU process 1465-1493 MB. The spread in late GOs (6-78) is run to
  run (the main merge, before the fix, had 78). Earlier in the close 1277-1654 MB and 19-79 late; before the fix
  4435-4497 MB, 649-664 MB/min. Some runs during the leak work ended on the arm's flip-ring coverage check for GO 0
  instead of the memory verdict. Considered and rejected: decoding the pictures at window size (Q110.c / Q114.a, memory
  runaway before). Arm N 1080 must and does pass (above).
- **Crossfades on a slow GPU.** With `GPU_FENCE_ON` a Canvas 2D window whose GPU is slower than the display draws a
  crossfade at the GPU's pace (5-7 frames a second measured on SwiftShader at 1080), each frame at the weight of the
  time it reaches the screen, instead of queueing every frame; the flip frame itself is drawn at once.
- **The O11 warm asset beat gap check (limit 160 ms) is intermittent on this machine, at 0fd83f1a too.** Arm N 1080
  warm beat gap: during the leak work 54-177 ms, over the limit in 3 of 17 runs (175.9 and 176.6 ms with the fix,
  174 ms with both GPU switches off, 0.15.0's path); in the full r10 run at 9783f4a1 239.9 ms (fail), then 159.6 and
  153.6 ms run alone (pass, just under); after the GO-frame commits 51.7-121.3 ms in 10 runs (pass); with the uploader
  fix 52.9-118.0 ms in 20 runs and 162.4 ms in one with LibreOffice (fail, before its memory check; the gap ended on a
  picture decode slice), 1 of 21. The other arms with the
  same check in the full r10 run: S7c 198.3, arm I 181.4, arm L 177.5, S7f 275 and stand-in 163.4 ms (12 of 66 runs
  over 160 against 0 of 77 a day earlier). A/B of that group then, 3 rounds: 9783f4a1 0 of 15 runs over (max 133.8
  ms), 0fd83f1a 2 of 15 (174.2, 207.5 ms); at 13c17596 against 0fd83f1a, 3 rounds: 15 of 15 pass at each
  (47-88 ms and 46-83 ms). The check and its limit are unchanged.
  Later (26 Dec 2026): on GitHub's runners the long gaps are the asset thread waiting for the disk while it closes a
  shared memory file, because Playwright's `--disable-dev-shm-usage` keeps those files under /tmp. The arms now leave
  the switch out (`armIgnoredArgs`, e2e/chromiumargs.ts). Compared in turns on 12 runners: 95 windows with it, longest
  gap 251 ms, 6 of 90 ms or more; 96 without it, longest 46 ms. Whether it also explains the gaps above was not checked.
- **Other intermittent e2e failures on 2 pinned CPUs, all also failing at 0fd83f1a or 0.15.0 (A/B counts are fails):**
  - pptx-native "draws like the harness" @w3840 (owner 2026-12-23T02:38Z: "note it as known"; test unchanged): one 4K
    screenshot can take longer than the 15 s poll while SwiftShader takes about 1.6 CPUs. 0.15.0 failed it 4 of 4 here,
    and 0fd83f1a fails it too; the close passed it 3 of 6 (the full run one commit before the bump failed it); CI with
    4 vCPUs passes. The harness no longer decodes captures in node, which saves 0.3-0.55 s an attempt.
  - editor-effects-deep §4.10 picture soft edge p95 (103.4 ms against 100 in the full r10 run): head 1 of 3, 0fd83f1a 3
    of 3.
  - slide-media "boxed clips": the page.screenshot hang (0fd83f1a 2 of 2, both switches off 2 of 2, head 2 of 2 during
    the leak check); at 13c17596 one whole-spec run failed on flip skew (837.7 ms against 100), not reproduced in 7
    interleaved re-runs (head 0 of 7, skew 2-51 ms; 0fd83f1a 0 of 7, 14-34 ms); at 6242e178 2 of 2 passed (3.1-39.3 ms).
  - pptx-media "clips and sounds" (screenshot hang, or skew 133-135 ms against 100): 0fd83f1a 1 of 1 and 1 of 3,
    switches off 2 of 2, head 2 of 2 during the leak check; 0 of 12 at 6242e178. Its other failure, the Canvas 2D window
    never showing the video-background slide (line 465), was a product bug and is fixed (above).
  - prerender arm I causal check: head 2 of 3, 0fd83f1a 3 of 3 (r10 A/B); head 1 of 2, 0fd83f1a 1 of 1 (leak check).
  - chaos-output "a 14 s file-route outage" ("cue 4 did not arm"): 1 of 10 whole-spec runs at 13c17596, 0 of 8 since
    (bump and fix); the same
    failure at 0fd83f1a in a diagnostic run; about 1 in 95 runs of that test in the close's logs.
- **Unit runs.** apps/demo has no tests, so its `vitest` run exits 1 ("no test files"). The operator unit test
  textOps.fuzz "10,000 random sequences" times out at 5 s on this machine when loaded (5.2-6.5 s), also on main's
  0.15.0 code; to be confirmed in CI.
- **Left from the fix stages (minor, not fixed):** the editor's More menu still offers Ungroup on a group of one (an
  imported table is one), and a selected table's floating bar is pinned 6 px from the pane top, so a bar that wraps to
  two rows can cover a full-slide table's first row (the Take-out-of-group label that caused the wrap is fixed). The
  chart dock's edge drag costs 22-31 ms a frame. The progress chart's shadow cost needs a look before 4K screens.
  live-4 (a Re-import paused in place during a service) is designed, not built.
- **Not run.** iPad and iPhone (WebKit) specs: WebKit is not installed on the release box; iPad behaviour was checked in
  chromium-tablet emulation only. Hardware items (venue soak and rehearsals, real phones and iPads, PowerPoint
  reference pictures, Safari, the audio interface) were skipped by owner choice. The bench page's live runs need a
  display and were not exercised by the e2e.

## Named follow-ups

- 0.17.0: `WARP_OUTLINE_ON` judged against PowerPoint for the web (above).
- PowerPoint-web score target 0.90, then each 0.01.
- `PPTX_SPLIT_ON` part 1 heap; live-4 (pause in place, own switch); the hello storm's per-socket 3 MB sends (send the cue
  list by reference); `FIT_HOLD_SUBSTITUTES_ON` with the real faces; `HOTKEYS_ON` after a keyboard and venue check;
  `FINISH_LATER_ON` after its review; deleting pptx-preview's code (needs the owner's sign-off).
- The edit layer at 2x pixel density and on more slides; its memory.
- Envelope bent text on a machine whose fontconfig hints (CI's runners, Chromium 153): since the even-outline fix
  draws envelope slices unhinted (letters measured hinted), each letter sits within ±0.4 px of its old hinted place
  (no drift along the line; the outline edge moved in 12 px of the golden). The owner accepted the golden `wordart`
  as drawn (2026-12-24). To investigate later: snap each envelope slice's origin to where the hinted draw put it, so
  the unhinted fill lands on the same pixel grid.
