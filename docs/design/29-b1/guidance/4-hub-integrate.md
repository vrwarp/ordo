# Guidance 4: hub / demo / output defaults / Integrate (advisor, read-only)

Read at origin/claude/gallant-cray-w126y8 = 38ee080, 2026-12-04 00:38-00:42Z. Nothing was run (no vitest, build or e2e);
every item is from reading the code and notes. Items marked LIKELY are a reading that Integrate must confirm with one run.

## A. What the flip breaks that nothing covers (ranked)

### A1. Fourteen existing e2e specs change their import plan at the flip; none was run with the flip (HIGHEST)

- Track D ran full `vitest` both ways (notes/D.md "D6"), but NO Playwright spec with the constant true. D's note says only
  "expect W33 lines and keys".
- The larger effect: `e2e/hubproc.ts:66-80` starts every own hub with `...process.env` and no ORDO_PRERENDER, so it is
  `auto` and becomes ON. `wholeSlidesFor` (`packages/importers/src/pptx-core.ts:135`) is `prerender && !lo`.
  So every spec that starts a hub with `ORDO_LIBREOFFICE=off` and does not pin ORDO_PRERENDER now imports heavy slides
  WHOLE with a `Slide.prerender` record, instead of the guard's cut of before.
- Unpinned specs with LibreOffice off (grep, 0 mentions of ORDO_PRERENDER in each): units-live, pptx-tables, pptx-lineart,
  pptx-text, pptx-native, effect-units, pptx-preview, pptx-dense, live-frame, pptx-table-edit, sw2-seams, pptx-decor,
  editor-whole, pptx-guard. Pinned already: bake, pptx-raster, pptx-prerender-import.
- Scenario -> wrong outcome:
  - pptx-guard.spec.ts (no-LO hub, header line 31 "as before, the guard leaves the topmost pictures out"): the deck is
    kept whole with a record, so the guard assertion describes the OFF hub. pptx-prerender-import.spec.ts:288 is the proof
    that the two plans differ.
  - live-frame (line 365 "(A) a crowded slide is drawn whole on both Audience screens"), units-live (line 290 "units of
    the next three cues are made before they are armed"), pptx-lineart, effect-units, pptx-dense: they go live
    (`liveEvent goLive`) with slides that now carry a record and NO picture row. The output must take the exact base path
    for "record, capability on, no row" (plan 1.7 invariant C11). If C1's race arms the +150 ms stand-in for such a cue,
    the pixel and `units` assertions read a stand-in. pptx-lineart, pptx-native, effect-units and live-frame also open a
    3840 window.
  - editor-whole: slides with a record on an ON hub show the Drawing card and start the operator's bake (see A3).
- Action: run these 14 with the flip at retries 0 BEFORE the flip commit is pushed. Decide per spec and say so in the PR:
  pin `ORDO_PRERENDER: 'off'` where the subject is the plan of before (pptx-guard's no-LO half at least; same `withEnv`
  shape as ORDO_LIBREOFFICE at pptx-guard.spec.ts:162-169), or keep it on and update the assertion where the subject is
  what the screens draw. Pinning all 14 off would leave the shipped default (on, no LO, no picture) tested only by the new
  arms, so keep at least live-frame and units-live on.
- The shared web-server hub (`playwright.config.ts:110-120`) is also auto. CI installs libreoffice-impress
  (`ci.yml:40,92,159`), so its imports keep today's plan (Q27.b). On a dev machine without LibreOffice the shared hub
  imports whole: local and CI results will differ for the roughly 20 pptx specs on the shared hub. Suggest pinning nothing
  there, but record it in docs/design/23.

### A2. W33 is judged by ANY size row, but a screen reads only the 1920 copy (LIKELY defect)

- `packages/domain/src/goLive.ts:626-634`: `pictured = true` for the first listed row of any size; the W33 count at
  `:666` uses it.
- D2's `screenFiles(resolved, 1920)` (`goLive.ts:273`) drops files only a 3840 row names, and the plan says the link
  skips 3840 rows.
- Scenario: the operator's bake has stored the 3840 picture and not yet (or never: 503, 409, tab closed) the 1920 one;
  Go live. The hub lists one 3840 row, no W33 line, the checklist is clean. The screen has no usable picture and shows
  the stand-in at +150 ms or draws live, with no warning to the operator.
- ON2/ON3 (`apps/hub/test/prerender-on.test.ts`) seed both sizes or none, so this is untested.
- Fix belongs to D: count as pictured only rows with size <= PICTURE_MAX_WIDTH. Add a goLive test: 3840 row only -> one
  W33 line.
- Related: `screenFiles` is not called anywhere yet (grep: only its definition). Until C1 wires it in
  `apps/output/src/link-core.ts` (the `state.resolved?.files` loop, about 1958-1988), every screen downloads the 3840
  copies: 220 MB against 44 MB in D8. Integrate must check this landed; it is a plausible arm H contributor.

### A3. The operator's bake wakes up in every desktop e2e operator page and in the shell

- `canBake` (`apps/operator/src/lib/capabilities.ts:271-296`) is ok on a regular-layout Chromium with a session once the
  hub answers `on`. After the flip that is every operator page in every spec (shared hub included) and every shell user.
- Effects: a listing poll per presentation; a bake worker for any slide with a record (no-LO hubs after A1; any slide set
  to "Pre-rendered" in the Drawing card on an LO hub); PUTs of 3840 and 1920 PNGs. That is CPU on the 2-CPU runners
  during timing specs, and extra requests for any spec that counts requests or console lines.
- The editor's Drawing card becomes visible on every ON hub: editor specs that count or snapshot inspector cards
  (editor-*.spec.ts, the touch audit, a11y) can move. Not covered by D's vitest run.
- Shell: `e2e/electron/shell.spec.ts` has no heavy import. A shell hub is auto, so ON, and whole-slide if the PC has no
  LibreOffice (the usual shell case). The first real exercise of "import whole + bake on the same PC" in the shell is
  the user's. At least say so in apps/shell/README.md and the PR body.

### A4. Digests (design/24 has no digest text; the two guards are tests)

- `packages/protocol/src/version.test.ts:95-98` RECORDED is `0.12.5` + digest. Its SHARED list (lines 101-113) does not
  hold prerender.ts or goLive.ts, so the flip alone leaves the digest as it is. At head no SHARED source differs from
  main 4c712d2 (git diff --stat empty). C1 or Q105.d work that touches `packages/protocol/src/index.ts`, `schemas.ts`,
  `live.ts` or `renderer/src/plan.ts` will change it.
- The bump to 0.13.0 makes this test red by itself (it compares `{version, digest}`), so the LAST commit must edit
  RECORDED.version to 0.13.0, record the digest and add a "// 0.13.0 for B1 ..." comment line in the same commit.
  A bump commit without it is a red head.
- `packages/renderer/src/prerender-version.test.ts:84` RECORDED (picture version 1). Track A holds a canvas2d.ts change
  outside the branch because it turns this red (notes/A.md lines 103-124). cue-flip.ts, ring.ts, stacks.ts,
  picture-contract.ts are already listed as not drawing (lines 40-54), but gpu.ts changed (+44) and
  `apps/output/src/decode.ts`, `pictures.ts`, `prepare/frame.ts` are digested (lines 60-62), so Track B/C1 edits there
  go red too. Integrate re-records ONCE after the last merge.
- The decision the test forces is real here: the composite scale changes how a 1920 picture reaches a wider window,
  not what a picture holds, so "same pixels, re-record, PRERENDER_VERSION stays 1" is the expected answer. Write that
  reason in the RECORDED comment. A bump to 2 would orphan every stored picture (all become stand-bys or W33).
- `FALLBACK_FACES_DIGEST` (`prerender.ts:86`) and the two digests in `prerender.easy.test.ts:161,170` are unaffected.

### A5. Operator banner and bundle budget

- D4 (`apps/operator/src/lib/degraded.ts:23-24`) puts 'picture' and 'slideFile' lines in the 'other' banner group.
  After the flip the live banner shows "went live with a warning: N slides ... have no picture yet" on every no-LO hub
  Go live before the bake finishes, and ALWAYS in the VM demo (A6).
- Only pptx-media.spec.ts:399 and live-safety.spec.ts read the banner today, and neither is on a no-LO own hub, so no
  spec asserts the W33 banner in a browser. Add one assertion to the picture arm that already goes live without a
  picture.
- Budget: operator initial is at +7.4 % of the 8 % budget (notes/C2.md section 4). D4, Q105.d and a checklist sentence
  all add operator bytes. Q99.a says the bundle "lands as is" and lazy loading is next release, so a baseline change may
  be needed: run `node tools/bundle-report.mjs --check` after the last operator change; if over, re-baseline
  `tools/bundle-baseline.json` in its own commit and state it in the PR. Output is +0.7 % before C1 wiring and has room.
- The flip itself moves no client bytes: no app outside the hub's config reads PRERENDER_ON (grep), only goLive.ts's
  default.

### A6. Demo gaps (Q120, QD1, QD2)

- VM hub: no ORDO_PRERENDER in `VM_GUEST.env`, LibreOffice off -> ON and whole-slide. The operator's own parse follows
  it (`apps/operator/src/lib/pptxImport.ts:103`). `canBake` returns off on `input.demo` first
  (`capabilities.ts:272`), with `list: false`.
- Scenario: a visitor imports a heavy deck in the VM demo and goes live. Every such slide is pictureless forever, so
  the W33 banner says "Until a picture is ready, the screens draw the slide themselves", and no picture will ever come.
  QD2 accepts the behaviour; the wording misleads. With the gate 'off' in the demo the editor hides the Drawing card, so
  the visitor cannot set the slide to Live to silence it. Raise with the owner or note it in docs/design/26; do not
  invent wording.
- `e2e/pages-demo-vm.spec.ts:129-132` asserts only /health `prerender`. It imports no pptx (grep empty) and its Go live
  (line 212) has no heavy slide. The required "VM demo e2e" should add: heavy synthetic deck -> the stored slide has a
  record -> Go live -> W33 line shown, the output canvas draws the slide (fallback), no picture PUT is made.
- D's VM build with the flip FAILED at the snapshot step ("did not become healthy in 600 s", notes/D.md "D5 continued").
  Flip or container is OPEN. Integrate must not report the VM spec as run unless it ran: use the CI e2e job that builds
  the VM (`ci.yml:107` ORDO_VM_NODE), or do a no-flip VM build first to split the cause. A whole-slide import stores
  more inline in a 768 MiB guest; watch memory.
- SW hub (`?hub=legacy`): `apps/demo/src/hub.ts:654` keeps `prerender: {state:'off'}` (QD1). Its /health (`hub.ts:641`)
  has no `prerender` field at all, which reads as off; fine, but pages-demo.spec.ts should keep one assertion that an
  imported heavy slide has NO record there. The comment at `hub.ts:606` ("the demo answers prerender off") is now true
  only of the SW hub: reword to name it.

### A7. Output defaults (C2) still open at head

- Q105.d is NOT built (notes/C2.md section 5). The cheapest reading with no protocol change: `outputIssues`
  (`apps/operator/src/lib/health.ts:63-80`) already has levels; TopBar shows only `level === 'warn'`
  (`views/live/TopBar.tsx:149-153`) and DiagnosticsPanel.tsx:145 lists all. Make 'raster' and 'upload' a 'note' when
  `h.size` is above 1920x1080 pixels (health carries `size`, renderer health.ts:72-73). No schema field means no
  APP_VERSION digest change. Needs a unit test both sides of the bound and a mutation. The output's own
  `alarmChanges` log line (`perf-health.ts:137-146`) can stay.
- `switches.picture` is parsed but nothing reads it (main.ts/host.ts grep empty). The 1.7 pre-flip test "?picture=off
  stream identical" cannot be true until C1 wires it. Integrate: check it exists before the flip.
- chaos-output.spec.ts:351 step (d) failed once in C2's run (WebGPU SwiftShader device loss, not rerun). It goes in the
  same-container per-assertion comparison; do not let the flip run be its first rerun.
- The hold image on a 4K or dpr-2 screen drops from 1920x1080 to 960x540 (notes/C2.md section 4). Owner-visible
  effect of Q105.a: one line in the PR body.

## B. Doc drift to fix in the Integrate commit

- docs/design/10-architecture.md:93 "being built behind `PRERENDER_ON`" -> on since B1 (0.13.0).
- docs/design/13-protocol.md:123 "nothing sends them while `PRERENDER_ON` is false" -> sent since B1.
- docs/design/27-pptx-native-renderer.md:1888-1889 "PRERENDER_ON stays false" is a history line of a past wave: add
  "(on since B1, 0.13.0)" rather than rewrite.
- packages/domain/src/goLive.ts:476 comment "nothing writes a pre-rendered slide before then, `PRERENDER_ON`" and
  prerender.ts:198 ("flips it with PRERENDER_ON", about PRERENDER_FILES, which stays false): re-read both after the flip.
- apps/hub/test/floor-off.test.ts:87-88 and helpers.ts:61 comments say "whatever PRERENDER_ON becomes at the release's
  switch commit": still true, no edit needed.
- docs/design/26-pages-demo.md: no line on pictures; add QD1/QD2 (VM hub on and never bakes; SW hub off).
- docs/design/23-testing.md: own hubs and the shared hub are ON by default; which specs pin off and why (A1).
- docs/design/22-deployment.md: check its ORDO_PRERENDER row or default, if any (grep found no "off/false" wording).
- docs/design/15: D left it untouched; line 1153 describes the gate correctly. Add Q105.d where Diagnostics is described.
- docs/design/29 §1.6 `<!-- b1:chain -->` block states decisions; correct it to what A/B/C1 built (Q128 no-progress
  watchdog, Q129 stand-in bitmap sent with the arm, Q125) since D wrote it before those answers.
- flip.patch was made at 93812da; later commits touched docs. Run `git apply --check` again at the final head.
- lib/checklist.ts (96 lines) has no picture sentence, and the owner's words (Q78.a) are lost. Do not guess: ask the
  owner or ship without it and list it as open in the PR.

## C. Ordered Integrate checklist

1. All tracks merged; confirm three wirings exist at head: `screenFiles(…, PICTURE_MAX_WIDTH)` in link-core with its
   link test; `switches.picture` reaching the link; Q105.d built with tests.
2. Fix or consciously defer A2 (W33 judged on rows <= 1920), with the 3840-only goLive test.
3. Constant FALSE: full `vitest`, bundle check, and the pre-flip link test (rows present, capability off -> base stream).
   Record counts.
4. Trial flip in a scratch worktree (not pushed): full `vitest` (expect 0 failures; D had 1, fixed in 93812da); then the
   14 specs of A1 plus bake, pptx-raster, pptx-prerender-import, editor-*, pages-demo at retries 0. Triage each failure
   as pin-off or update; commit those spec changes BEFORE the flip (they must be green both ways, like ba400cd).
5. Re-record `prerender-version.test.ts` RECORDED once (same pixels, version 1, with the reason), after Track A's held
   canvas2d.ts change lands.
6. The flip, ONE commit: `git apply docs/design/29-b1/flip.patch && git rm docs/design/29-b1/flip.patch`, plus design
   10, 13, 27 lines (B), the hub.ts:606 comment, design 23 and 26. No test change in it.
7. Constant TRUE: full `vitest`; bundle check (re-baseline in its own commit if the operator is over 8 %).
8. VM demo: build the VM with the flip and run pages-demo-vm with the heavy-deck case (A6). If the local build fails as
   D's did, the evidence is the CI job; say exactly that.
9. Gate (plan section 5) at the final head, retries 0, heavy lock; arms; same-container comparison including
   chaos-output (d) and pptx-media.
10. Last commit: APP_VERSION 0.13.0 in `packages/protocol/src/index.ts:7` AND RECORDED {version, digest, comment} in
    version.test.ts together. Run that one test.
11. PR body: the facts of plan section 8 PR-4 plus the spec pins of A1, the shell and demo effects (A3, A6), Q105.a's
    hold-image effect, the checklist sentence open, nightly evidence wording per Q122.

## Not checked

- No test or spec was run. The C11 "record, no row" path in C1's code was not read (C1 is not on the branch yet).
- A2 is from goLive.ts alone; I did not read how the link picks a row size.
- docs/design/22 and 24 were only grepped.
