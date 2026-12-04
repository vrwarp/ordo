# 17 Shell and demo: 1080 default, the one switch, the VM's 768 MiB, what cannot be tested here

Read-only audit of origin/claude/gallant-cray-w126y8 at 38ee080 (00:40Z-00:45Z). Nothing was built or run.
The output-side picture code (C1: link, capability reading) is not on this branch, so findings about it are
conditions for C1/Integrate to check, not observed bugs. Paths are on that branch.

## Short answers

- **1080 default, shell and demo:** right by construction. Neither has resolution code; both run
  apps/output/src/main.ts:28 -> switches.ts:78 `outputResolution`. Nobody puts `?res` on an output URL.
- **Shell-started hub follows PRERENDER_ON:** yes. The shell starts no hub (apps/shell/src/main.ts only connects).
  The e2e hub (e2e/electron/shell.spec.ts:45, `HubProcess.fresh`) sets no ORDO_PRERENDER, so it is `auto`.
  No shell test asserts it (finding 6).
- **VM demo hub:** follows the switch with no code change (apps/demo/src/vm-config.ts:10-24 has no
  ORDO_PRERENDER). The service-worker hub stays off (apps/demo/src/hub.ts:654), as QD1 says.
- **Do screens fetch pictures from the VM hub without a bake?** No rows can exist: `canBake` returns off on
  `demo` first (apps/operator/src/lib/capabilities.ts:272), DEMO is a build flag true in both demo modes
  (apps/operator/src/services/bakeGate.ts:19), and no other device reaches the VM hub. So no picture file is
  stored or served, and the 768 MiB guest sees no picture load. This holds only while C1's output asks for
  nothing when a cue has no row (finding 3).

## Findings, ranked

### 1. The VM demo with the flip has never run; the only evidence is a failed build (blocking for the flip PR)

- notes/D.md:187-196: the snapshot step failed, "the hub in the VM did not become healthy in 600 s", no node
  process in the guest. e2e/pages-demo-vm.spec.ts was not run with the flip. No no-flip control build was made.
- My reading: probably not the flip. Under `auto` the store is already open before the flip
  (`prerenderConfig` gives `store: true` either way), so hub start-up does not change. build-vm.ts:372-379 does
  print the tail of hub.log on failure, and D saw none, so node likely never started in the guest (container
  cause: proxy CA, ORDO_VM_NODE). Unproven.
- Scenario -> wrong outcome: the flip merges, pages.yml builds the VM on main, the snapshot step fails or the
  hub crashes on resume -> the public demo is not deployed or is broken, found after merge.
- Do: treat the ci.yml e2e job that builds the VM (ci.yml:105-107) on the flip PR as the gate. Read the log for
  "snapshot: hub healthy after N s" and "N MiB machine, N MiB free" (build-vm.ts:352,368) and compare both with
  the last main run. That free figure is the only measurement of the 768 MiB headroom there is.
- Check the spec RAN: it skips silently when site/vm/manifest.json is missing (pages-demo-vm.spec.ts:38-41),
  and the other two CI jobs build with ORDO_VM=off (ci.yml:56,164). CI retries is 1 (playwright.config.ts:39):
  a "flaky" pass of this spec on the flip PR should count as a fail.

### 2. Demo texts promise a picture that QD2 says is never made (user-visible, VM demo only, after the flip)

- Import: `keepsSlidesWhole` (apps/operator/src/lib/pptxImport.ts:99-106) is true on the VM hub (on, no
  LibreOffice), so a heavy deck is kept whole. `wholeLine` (pptxImport.ts:110-118) then says "...kept whole; the
  screens show a picture of each, made on this computer" unless `deviceCanBake === false`. The hub's own log line
  `keptWholeLine(kept)` (packages/importers/src/pptx-core.ts:1038) has no demo case at all.
- Go live: W33 (packages/domain/src/goLive.ts:541-544, critical) says "no picture yet. Until a picture is ready,
  the screens draw the slide themselves". In the demo it is never ready, so the critical line stays for the
  whole service.
- Scenario -> wrong outcome: a visitor imports a detailed deck into the VM demo -> told pictures are made on
  this computer; none ever is; a critical checklist line that cannot be cleared.
- I could not find where `deviceCanBake` is set (only the prop pass-through at PptxImportCard.tsx:115). Check
  that the demo passes false or a demo wording. This is wording, so it is an owner question if it needs new
  text.
- Before the flip a heavy slide in the demo was cut to the picture limit; after it, it is kept whole and drawn
  live by the screen on every GO (photo-heavy fallback p95 0.7-1.3 s per plan line 220). With the +150 ms rule
  the demo shows the stand-in first on every such slide, every time. QD2 accepts this; no demo test covers it.

### 3. Conditions on C1 that the demo and shell depend on (not on this branch)

- **Capability from the hub's answer, unknown = off.** In `?hub=legacy` the hub connection never opens a socket
  (docs/design/26-pages-demo.md:133-134) and the output follows the fallback bus. If the output reads the
  bundled constant, or infers "on" from rows in the resolved service, the legacy demo output runs the picture
  path while its hub says off (QD1 broken).
- **A cue with no row makes no picture request.** Otherwise each heavy GO in the VM demo sends a request
  through the relay into the one-CPU emulated guest (apps/demo/src/vm-host.ts:930-975). The guest also pauses
  0.5-0.8 s at each save (26-pages-demo.md:89), so such a request can stall across the 150 ms bound.
- Ask for one test each in C1's link suite: capability unknown (no socket) -> base path; on + no row -> zero
  picture fetches.

### 4. Going live without the hub ignores the hub's switch (legacy demo, and any offline go-live)

- apps/operator/src/core/engine.ts:855-877 `resolveLocal` calls `resolvePlaylist` with only `{digest, warn}`.
  goLive.ts:351 then defaults `prerenderOn` to PRERENDER_ON and `pictures` to true. The hub passes its own
  config (apps/hub/src/live.ts:800-802).
- The legacy demo always goes live this way (26-pages-demo.md:135-136).
- Scenario -> wrong outcome after the flip: (a) legacy demo, or (b) a real hub with ORDO_PRERENDER=off whose
  operator goes live offline: a library holding slides with a pre-render record (a restored backup, a deck
  imported while on) gets W33 lines, key sets and rows from the operator, while the hub answers off.
- Reach in the legacy demo is narrow: its own imports never keep slides whole (apps/demo/src/hub.ts:606-612
  `demoUsesScene` re-parses). Case (b) is a real venue path.
- Fix: pass `prerenderOn` and `pictures` from the last known capabilities (off when unknown or in the legacy
  demo). Test: resolveLocal with caps off and a recorded slide -> no W33, no rows.

### 5. "1080 whatever the pixel ratio" does not hold for page zoom below 100 % (shell with an IP hub, demo)

- switches.ts:85-88: `sw = round(screen.width * dpr)`. In Chromium page zoom changes devicePixelRatio but not
  screen.width (to verify in a browser; I did not run it). Zoom is kept per origin.
- The demo (/ordo/ and /ordo/output/) and a path-mode hub (`http://192.168.1.20:8765`, the shell's README
  example, apps/shell/src/policy.ts:8,67) serve operator and outputs from ONE origin.
- Scenario -> wrong outcome: the operator page is zoomed to 80 % on a 1080 display -> the output opens at
  1536x864, raster scale 0.8, every 1920 picture resampled; "pixel-identical when bitmap == window size" does
  not apply. Main behaved the same (dpr-based), so it is not a regression, but README.md:24-25 now states the
  opposite.
- Fractional Windows scaling is fine: 1080 at 125/150/175 % rounds back to 1920x1080 (1097 x 1.75 = 1919.75 ->
  1920). The shell's menu (main.ts:202-218) shows no zoom roles in my grep; not checked further.
- Do: one unit case (screen 1920x1080, dpr 0.8) that pins whichever outcome is intended, and one README
  sentence. Cheap; not a blocker.

### 6. Test gaps to close cheaply

- **Shell:** nothing ties the shell to the switch. Add one line to an existing case in
  e2e/electron/shell.spec.ts: from the operator page, `GET /capabilities` -> `prerender.state` equals
  `PRERENDER_ON ? 'on' : 'off'`.
- **Shell 1080 case (spec:236-272):** on xvfb's 1280x1024 the "own display" branch only checks "no larger than";
  the 1080 result comes from DevTools emulation of the page. That proves `outputResolution` in Electron's
  Chromium, not a real scaled display. State it as such in the PR.
- **VM spec:** only /health is asserted (pages-demo-vm.spec.ts:132). Cheap additions in the same test:
  - `/capabilities` -> `{state, setting: 'auto'}`;
  - on the output page, canvas width <= 1920 and 16:9;
  - collect the output page's requests and expect none to a picture route during the GO (guards finding 3);
  - `errors` is already asserted empty for the operator page only (spec:120,298): attach the same listener to
    the output page.
- **Sample service:** it has no heavy slide, so the VM spec never meets W33 or the fallback. Importing a
  synthetic heavy deck in the VM costs emulated minutes; cover that in the hub test instead
  (apps/hub/test/demo-vm-prerender.test.ts: go live with a recorded slide under the VM env -> W33 present, no
  rows) rather than in the browser.
- demo-vm-prerender.test.ts reads the constant, so it passes both ways. That is fine as a both-ways test, but
  after the flip pin "on" literally in one assertion, or a revert of the flip goes unnoticed there.

### 7. 768 MiB with pictures on: what changes and what does not

- Idle and go-live: no new process or store (store already open under auto). The go-live work is key and W33
  judgement, measured at about nothing on a real hub (notes/D.md:153-155). In the guest it is emulated on one
  CPU, unmeasured; the spec allows 180 s for mode 'live' (spec:213-218).
- No Chromium in the image, so many-point shape pictures stay off as today (26-pages-demo.md:207-208).
- Import is the one path that grows: slides kept whole keep all their pictures, bounded by WHOLE_SHARE_BYTES
  (packages/importers/src/pptx-core.ts:210), and each picture is probed by the emulated ffmpeg. The parse runs
  in the browser. Slower import, not unbounded memory. Not measured anywhere.
- A new build id discards a visitor's saved machine (vm-host.ts:596-599), so no pre-flip guest memory is
  resumed under the flipped hub.

## What cannot be tested in this container

- The VM image and snapshot build (failed here, D.md:187-196), so pages-demo-vm.spec.ts with the flip. CI only.
- A real display at 1080 or above, real pixel ratios, more than one display, a real GPU. Xvfb is 1280x1024 at
  dpr 1; the shell's "each output on its display" check cannot tell (spec:203).
- A packaged shell (ORDO_SHELL_APP, shell-build workflow), Windows and macOS scaling, fullscreen on a
  projector.
- Guest memory under a heavy import, and GO timing through the relay with a save pause: no harness exists.
- JSPI browsers other than Chromium (26-pages-demo.md:205-206 says only Chromium has been driven).
- Page zoom's effect on screen.width (finding 5) needs a headed browser check.
