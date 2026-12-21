# ADR 0018: B2 moving slides get pictures (0.14.0)

## Context

Status: accepted (owner decision Q24.a; the B2-B5 plan's applied defaults, recorded below as orchestrator defaults
pending owner review). Date: 2026-12-15. Builds on ADR 0017 (the B1 picture chain) and design/29 §1.5 (the live set).

- B1 pictures only heavy slides in which nothing moves: a slide with step text, a playing clip in the slide, a lyric
  box in a song or a moving own background was left out (`PRERENDER_ANCHORED` false), and an output refused any record
  with a live set (`link-core.ts` `pictureFor`).
- The record already had the field (`SlidePrerender.live`, at most 1,000 ids), the key already left the live set out
  (`drawnPart`), and the bake already drew the picture without it (`BakeOptions.live`). What was missing: who writes the
  live set, a check that a stored set still fits its slide, and a screen that draws the live set over the picture.

## Decision

1. **The live set.** Under the gate a heavy slide with anchors is eligible only when ONE live draw holds every anchor
   and everything above that overlaps it (`livePlan`): no tier demotion (a step would otherwise show from its first
   step), at most 200 live objects and 16 distinct live pictures (the screens' live counts), at most
   `LIVE_ANCHORS_MAX` anchors and `LIVE_PLAYING_MAX` playing pictures. The lyric box is an anchor only in a song (Q25.a),
   so a PowerPoint slide's lyric box stays in the picture and every B1 record and key stays as it was. A slide whose only
   anchor is its own moving background keeps `live: []` (the background is its own layer). No new stored field, no
   schema version, no migration: `planRecord` writes the existing `live`.
2. **No stale picture.** Every key site checks `liveSetHolds(full, live, { kind })` before it keys a live-set record:
   every anchor is live, no object that is not live lies above a live one and overlaps it, the counts hold and every id
   is a drawn object of the slide, once. Bounded: a list past 1,000 ids or a slide past `FILE_OBJECTS_MAX` objects is
   refused unread, and so is a list longer than one live draw holds (`PICTURE_COUNTS.objects`), so the walk costs at
   most `FILE_OBJECTS_MAX` x 200 rect tests. A slide kept in a slide file is checked too, on the whole slide its
   pages hold, in the hub's pool (its set is `liveSet`'s, which may leave an anchor out). The hub's keys job (in its
   pool) gives such a slide no key (`skipped`, never an error, and the fill
   counts it as done so the presentation is never left dirty for it); the operator's bake plan says "moving parts
   changed; save to plan again"; the bake job checks once more on the slide it is given and stops `stale`. The
   composite's key on a screen adds the plan's slide key, a digest of the stored live objects and the clip's slot.
3. **The composite.** A screen draws a live-set slide's picture as a slide job: the live set over the picture file as
   the slide's page picture (`picturedForm`, the media id `pic:<hash>`, made by the link only, never stored, never
   listed), clamped as any live slide. It is sent as the picture (`PictureJob.draw`, the frozen contract's one recorded
   change), takes the picture slot and rank, and runs every B1 rule unchanged: the race with the fallback, the stand-in
   at +150 ms, give-up, admission and the watchdog. A cancel frees the picture slot at once (Q151) and the draw stops at
   its next slice; a late result is dropped, never delivered. A failure goes to the picture's report only. An in-slide
   clip is composited only when it is in the live set and its media slot is held; until then the slide is drawn live
   with its poster. A slot that comes later (or a cue whose picture row comes after its GO) is composited again IN
   PLACE: the cue is already on screen by the base path, so it is a re-draw (no stand-in, no give-up; the slide stays
   until the composite is held, then flips with the refresh fade). The composite's live draw (fallback, stand-in)
   carries the clip's slot, and a held draw of the slide made for another slot or load generation is not counted as
   held: it is drawn again in place. A picture job of an older key of the cue not held yet (a composite for an older
   slot generation) is cancelled at the key change.
4. **Import.** With the switch on, a heavy PowerPoint slide with a clip or step text is kept whole at import (inside
   the 2 MiB share) instead of cut to the screens' counts (applied default), on the hub's parse and the browser's alike
   (`wholeParse(moving)`). The browser's scene says so (`wholeAnchored`) and a hub with the other answer refuses it
   (`ANCHORED_REFUSAL`, plan 4.2.2), so a cached operator tab or a hub restarted with the other value never stores
   slides cut or whole against the hub's answer.
5. **Save.** `PUT /presentations/:id` re-plans (`replanOnSave`, plan 4.2.4) the inline record of every slide that
   carries one, and of a slide without one that has the same object ids in the same order as one that does (a reveal
   sibling: B4's Split reveal copies keep the ids), with the hub's answer. An edit that adds a step box or moves an
   object over the live set is saved with the live set it is due, never a stale one. A B1 record (an empty live set)
   is only ever re-planned into one with a live set (a moving part was added); otherwise it is saved as sent, so a B1
   slide's record and key are as 0.13.0 keeps them (found at the B2-B5 integration: e2e prerender.spec.ts S7c and Q2).
   Only while the switch is on; off, the body is saved as sent. The size is the JSON size (the importer measures the stored form): a slide within a few
   bytes of 64 KiB may gain or lose its `bytes` reason at a save, which only moves it between picture and live draw.
6. **Switch.** `ORDO_PRERENDER_MOVING` (`auto` | `on` | `off`, auto = `PRERENDER_ANCHORED`, now true), effective only
   under `ORDO_PRERENDER` (`movingOn`). The hub tells operators `prerender.moving` in `GET /capabilities`. Every writer
   and reader takes the hub's answer explicitly (`anchored`), never the domain constant: the import and re-import and
   the LibreOffice follow-up, the client parse, the keys job, a save's re-plan, goLive (`ResolveOptions.moving`) and the
   operator's baker. `PRERENDER_ANCHORED` and `WHOLE_ANCHORED` flip together (pinned equal).
7. **Off is today.** Off: no import keeps a moving slide whole, no save re-plans, goLive lists no picture row (stand-by
   rows included) and no W33 line for a slide whose inline record has a live set, so it is drawn live; the keys job
   keys every record as before B2 (no screen reads those rows), and a record with a live set is left as it is
   (`recordIsOurs`): nothing stored is lost. A rollback to 0.13.0 leaves such records alone and its outputs refuse
   them, as in this release with the switch off.

## Recorded defaults (orchestrator, pending owner review)

| Id    | Default                                                                                                              |
| ----- | -------------------------------------------------------------------------------------------------------------------- |
| OQ1   | Heavy PowerPoint slides with a clip or step text are kept whole at import when B2 is on (inside the 2 MiB share)     |
| OQ2   | An in-slide video is composited only when its media slot is held; a slot that comes later is composited in place     |
| OQ3   | The off switch is a separate hub env, `ORDO_PRERENDER_MOVING` (auto = on), under `ORDO_PRERENDER`                    |
| 4.2.4 | The hub re-plans at a save (records and reveal siblings by object ids), only with the switch on                      |
| OQ5   | B5 "Make shapes editable": yes to both (see "As built: B5" below)                                                    |
| OQ6   | Q51 for references LibreOffice draws differently: WordArt by named round B3a-c1, B5 B by `--lo-compat` `pictureFxLo` |

OQ5 and OQ6 were not asked; the owner (2026-12-15) said to apply the B2-B5 plan's recommended defaults and record them
here, in the release's ADR, as orchestrator defaults pending owner review. They cover B3 and B5, not B2.

## Consequences

- No `PRERENDER_VERSION` bump: no stored slide's picture changes (a live-set picture is new); the digest of the drawing
  sources is recorded at version 1. The protocol digest is recorded on the branch; `APP_VERSION` moves once at the
  release's close.
- A composite costs the picture's decode plus a one-turn draw of the live set (the Q142 class, at most 200 objects);
  a 3840 window holds a 3840 composite bitmap per pictured cue. Once drawn, the composite lets its picture go from the
  asset worker's decoded-picture cache (a composite made again decodes it again): kept there, arm N at 3840 with
  moving slides held eight 33 MB pictures and passed O34's 950 MB ceiling (late median 987 MB); let go, 863.5 MB
  (B1 on the same build: 797 MB). Arms J and K with moving slides (`ARMS_MOVING=1`, a test-only switch) lose no GO.
- `liveSetHolds` tests each object against the live set's bounding box first, then against each live object: a slide
  whose other objects lie away from its live set costs objects x 1 tests (20,000 objects: 2.3-2.6 ms), the worst case
  objects x live (12.9-18.2 ms, an eighth of the pool's key task). It runs in the hub's pool, the operator's bake
  planner (sliced, inline slides only) and its bake worker, never on a live path (`tools/b2/moving-bench.ts`).

## As built: the first-load split (B2 item 1, Q99.a)

- Q99.a asked to load the editor's Picture card and the readiness strip's picture slot lazily. Neither exists yet and
  the picture service already loads lazily, so the owner accepted a substitute (OQ2): the library's Media tab
  (`views/library/MediaTab.tsx`), the New song dialog (`views/library/NewSongDialog.tsx`) and the first-run hub setup
  (`views/auth/SetupView.tsx`) are page-registry chunks (`pages.ts` `media`, `newSong`, `hubSetup`; not React.lazy).
  Both regular profiles preload them at startup, so the venue PC's gate and an iPad open them with no "Loading…", as
  before; a phone on the regular layout fetches them when first opened. What the editor, Import, the playlist editor
  and the phone's Media view share with the tab moved, unchanged, to `views/library/mediaShared.tsx`.
- Guards: `apps/operator/test/entry.test.ts` forbids those three, `services/upload.ts` and the picture UI and bake
  store and services (`state/bake.ts`, `services/bake*.ts`, `PictureCard.tsx`, `PictureSlot.tsx`) from the entry's
  static reach; `compactImports.test.ts` forbids the Media tab from the phone's chunk. The service worker precaches
  the three chunks on every device that is not a phone, as every other built file (e2e split-full (e), (h)).
- **Off switch.** A code split has no runtime switch that could put bytes back into the first load, and behaviour is
  unchanged by construction, so there is none: the revert of commit b49102e is the off switch for the split (owner
  OQ2). No setting, stored field, schema, protocol or version changes.
- Operator initial 601,062 B (+7.6 % of its baseline) to 569,245 B (+1.9 %); regular total +5.3 kB (chunk overhead).
- Deepen 2: the operator build merges side-effect-free chunks under 2,000 B (`vite.config.ts`
  `experimentalMinChunkSize`), which folds the split's tiny shared chunks (keys, demo, time and more) into larger ones.
  Regular total 2,499,244 B to 2,495,874 B (74 to 62 files), initial +526 B, scripts the venue PC fetches before its
  Shell 56 to 45. Rollup may fold a small page chunk into the entry (at 8,000 B it took `SetupView.tsx`), so
  `tools/bundle-report.mjs --check` now also fails when the built first load holds a module of `pageSets.ts`
  `INITIAL_FORBIDDEN`; e2e split-full (j) fails on a script under 1,000 B before the Shell.

## As built: B5 editing and effects (0.14.0)

- **Part A, "Make shapes editable"** (Q62, Q91 all or nothing per run). Under a selected picture of shapes the editor
  shows the button (`views/editor/RasterPictureNote.tsx`); the hub's re-import route takes one slide and one object
  (`unpicture`), and its job (`unpictureJob.ts`) converts that one deck slide again natively, puts the run's shapes
  back (`spliceUnpicture`) into the newest copy of the slide and saves one revision. OQ5 (i): a picture that was only
  moved (same size, no turn) moves its shapes with it; after a resize or a turn the shapes return at their imported
  place and size, and the operator is told. OQ5 (ii): the run stays a picture when the spliced slide would pass 200
  objects (`PICTURE_COUNTS.objects`) or 65,536 stored points (`GEOM_COST.slidePoints`, geometry files counted as the
  screens draw them). Reset slide is unchanged. A slide stored as its picture file is refused.
- **Part B, picture reflection and inner shadow.** Two optional stored fields (`ImageObject.reflection`,
  `ImageObject.innerShadow`, owner OQ1, no migration). The renderer draws the reflection as a layer of its own and the
  inner shadow in bands (`INNER_SHADOW_STEP`, the slice cap held per band); the picture key carries them only while on.
  OQ6: `--lo-compat` judges them by the rule `pictureFxLo` (LibreOffice 24.2 draws neither; the plain difference is
  reported as `policy`). They are NOT compared against PowerPoint renders: none exist in this repository (golden-pptx
  holds only .pptx files).
- **Off switches.** `RASTER_EDIT_ON` (domain `rasterEdit.ts`: route 400 'off', the job answers 'gone', the button is
  hidden) and `PICTURE_FX_ON` (domain `pictureFx.ts`: the converter's held-back fields and version, the drawers and the
  picture key ignore the fields). Both compile-time constants, read as injected defaults and tested both ways. Off
  returns to 0.13.0's behaviour; nothing stored depends on either.
- **Named follow-ups.** Round B5-c1: a picture's outer shadow and soft edge from PowerPoint. A comparison of reflection
  and inner shadow against PowerPoint renders, once references exist. WordArt's drop against LibreOffice's art: round
  B3a-c1 "outline warp" (the five presets LibreOffice draws differently are named exceptions in
  `tools/pptx-fidelity/src/exceptions.ts`). The closing round's WordArt and composite follow-ups are in design/27 M9
  "WordArt warps". _Update (0.15.0, Addendum H):_ B5-c1 shipped (`PICTURE_SHADOW_ON`); B3a-c1 "outline warp" is built
  (`WARP_OUTLINE_ON`, domain `warpOutline.ts`) but ships OFF by owner decision, pending B3a-c2; the closing round's
  WordArt and composite follow-ups shipped (design/27 M9 "WordArt warps", 0.15.0 as-built note).
  _Update (0.16.0, ADR 0019):_ B3a-c2 was tried and `WARP_OUTLINE_ON` stays off (bounds not met); judged against
  PowerPoint for the web in 0.17.0.

## Addendum G (C1, after 0.14.0): the GO path holds its bound under CPU load

- **Context.** e2e units-live :192 ("GO 50 ms after the arm", flip within 17 ms of its time) failed in 3 of 12 clean
  runs on two CPUs at 0.14.0 (2dfdd8f), more under load. The flip waited on a stand-in the asset worker drew only
  once the GO's hurry reached it, behind a units slice; and pre-drawing it at the arm alone failed because the render
  stacks let it go while the previous GO's content waited for its flip (O84), and the link drew the GOed slide again
  inside its flip window.
- **Decision.** One switch, `GO_ARM_STANDIN` (packages/renderer `stacks.ts`, a NOT_PIXELS file; on), and a venue URL
  switch `?arm=wait` that turns all three parts off for one window: (G-a) a cold armed slide sends a stand-in at its
  arm, then its full copy; a GO or a rush after the stand-in draws nothing more (design/14 "Late units"); (G-b) the
  stacks queue that stand-in instead of letting it go (`LayerStack.armQueue`), O84's guarantees otherwise unchanged;
  (G-c) the link holds a re-draw of the GOed slide until its flip time plus `FLIP_QUIET_MS` (50 ms).
- **Consequences.** Nothing stored changes; neither PRERENDER_VERSION nor the protocol digest moves (stacks.ts and
  messages.ts are not digested; `DrawingSwitches.arm` and the render and link inits' `arm` are optional, worker-only).
  A cold arm costs one more legacy-copy draw (none when warm). Off (`?arm=wait` or the constant false), each part
  takes its 0.14.0 branch. Measurements: scratchpad track-G notes; the residual (flip message latency, frame cadence)
  is the follow-up "Deepen P1".
- **Deepen (round 1).** (C1) WebGPU: queued content a pending flip targets is uploaded into the layer's fade texture
  while it waits (only a layer that already has one; none while an in-place fade uses it), and its promotion keeps its
  version, so the stack takes it with one GPU copy instead of strips on the GO's due frame. (C2) A GO after the stand-in
  was sent: the asset worker sends `liveRole` for its key on the asset port (`AssetLiveRole`), and the render stacks give
  that armed or queued content the live role (`LayerStack.takeLive`), so the next cue's content cannot evict it before
  the link port's flip, whatever order the two ports deliver in (O84). Both are off with `?arm=wait`.

## Addendum H (0.15.0 release close): owner decisions and known limits

- **Context.** 0.15.0 ships C1 (H warp-once and prepare-away, G the GO under load), C2 (M bent text pictured in 3840
  composites), C3 (X picture shadow and soft edge; outline warp built, off), C4 (B embedded fonts decoded in the
  browser), the editor tools I, W, S, E and K (charts) in one PR, each behind its own switch (design/15 "0.15.0
  switches"; all off is 0.14.0).
- **Owner decisions recorded.**
  - 2026-12-18 (`WARP_OUTLINE_ON`): "note the 1px change for later". The outline warp stays OFF; no bound changed. Named
    follow-up B3a-c2: recover `textInflate` (12 vs 11) and `textStop` (31 vs 30) by a real line-box or rasterisation
    fix, or revisit the 1 px re-baseline then.
  - 2026-12-18 K-Q1: after a rollback to 0.14.0 an editor-made chart shows its legacy rect (no fill, nothing visible);
    its data is kept; no placeholder. The hub's key row sig marks a slide with a drawn chart or wide angle so 0.14.0
    never reuses a 0.15.0 picture of it (design/27 "k:charts", Rollback). K-Q2: slides from an earlier converter keep
    LibreOffice's chart picture until a Re-import; no automatic rebuild.
  - 2026-12-19 R3-Q1: keep the picture-effect warm turns (`EFFECTS_AHEAD_ON`, renderer `effect-warm.ts`) as separate
    steps for every job, live jumps included: they halve a GO's longest task; the picture is sent at about the same
    time (within about 5-7 ms).
  - 2026-12-19 R3-Q2: a Text look picked on a themed lyric box marks colour, fill, glow, paint, outline and shadow
    (`textLooks.ts` `LOOK_FIELDS`) as the box's own, so a later theme change keeps them (the 0.14.0 cards marked only
    outline and shadow). Kept as designed.
  - 2026-12-19 R3-Q3: the editor's chart text sizes are 64 px on the 1920 canvas (design-editor-tools P9), not 48 px.
  - 2026-12-19 R3-Q4: `tools/bundle-report.mjs --write` approved once at release close, before the APP_VERSION bump; the
    PR shows the old and new limits. Progress to goal keeps both Insert entries (the shape and the chart kind).
- **Known limits (measured on 2 CPUs, `taskset -c 0,1`; none is a loosened bound).**
  - Both caps at 3840 (two 1,024-unit charts over four effect pictures in one GO): the draw turn p95 is about 57-89 ms
    over the 50 ms step (58.1 ms p95 at release close). `EFFECTS_AHEAD_ON` halves the longest task, but the picture
    rows stay at 52-56 ms p95 on this box.
  - The chart data grid's typing: p95 27 ms per keystroke against the 16 ms budget (deepen 2 UX, left with evidence).
  - G's 120-GO gate: 117/120 at release close (0.14.0's code: 102/120 on the same box); all three misses on the jump
    bound, which 0.14.0 also misses.
  - A prepared full-frame picture shadow's cached draw at 3840 is about 3.9 ms slower at p50 than 0.14.0's (38.3 vs
    34.4 ms), within the 50 ms step; not profiled.
  - `packages/pptx-scene/src/smartart.test.ts` "one drawing named from 40 slides" (5,000 ms wall bound) has no margin
    on a loaded 2-CPU box: there 0.14.0's code failed it 2 of 3 runs and 0.15.0's 3 of 3 (mean +174 ms; three pairs
    cannot tell a 3 % slowdown from noise). Eight interleaved pairs on a quieter box (load 0.9, 2026-12-19) passed 16 of
    16: 0.15.0 mean 3,548 ms, 0.14.0 3,600 ms (test time, deck build included), so no 0.15.0 slowdown is seen. Bound
    unchanged; a deterministic form (counting the drawing reads) stays open for B.
  - WebKit projects were not run (WebKit is not installed on the release box); chromium and chromium-tablet ran.
  - Picture reflection, inner shadow and the new outer shadow and soft edge were not compared with PowerPoint: no
    PowerPoint reference pictures are available. They are checked against LibreOffice's pictures and ordo's own
    goldens only; the PowerPoint comparison stays a named follow-up.
  - `WARP_OUTLINE_ON` ships off (above): warped text keys and draws as in 0.14.0, so the six warps LibreOffice draws
    differently keep their fidelity exceptions until B3a-c2.
  - Local runs only (the release box's headless wrapper drops Chrome's GL switches, deepen 2 FLK): e2e windows opened
    with `?renderer=webgpu` (pptx-native :75, pptx-lineart :65, pptx-media :133, live-frame A/B/E, slide-media :262)
    lose the WebGPU device three times and fall back to Canvas 2D, at 0.14.0's code too; CI's headless shell keeps the
    switches. pptx-media :565 (no video frames in the clip's second second) also fails at 0.14.0 here; not diagnosed.
  - Not run for the release: the Pages VM spec (needs Node 24; `build:pages` was checked with `ORDO_VM=off`), the
    Electron shell specs, the nightly 4K stress arms beyond arm N, and WebKit (iPad, iPhone).

## As built: 0.15.0 (release close)

What the release adds, by track (each behind its switch in design/15 "0.15.0 switches"):

- **H (C1, `PREPARE_AWAY_ON`).** The WordArt warp code is built once (the editor, the bake worker and the thumbnail
  worker share one chunk; 0.14.0 built it three times), and a fresh 3840 picture target is prepared on a prepare
  worker, so the asset thread's longest gap while one is prepared is 0.4-0.6 ms p50 (18 ms in-thread in 0.14.0).
- **G (C1, `GO_ARM_STANDIN`).** Addendum G: a cold armed slide's stand-in is sent at the arm and kept, so a GO 50 ms
  after the arm flips on time under load (soon path 0 of 57 GOs over 17 ms at release close, 0.14.0 16 of 58).
- **M (C2, `LIVE_BENT_PICTURES_ON`).** A B2 composite pictures its heavy bent text in turns of its own at 3840 (the
  0.14.0 exception above is closed): per-job longest task p95 22.6-32.8 ms; arm N 3840 peaks at 891 MB (judged), 904 MB
  raw, under the 950 MB ceiling.
- **X (C3, `PICTURE_SHADOW_ON`).** pptx pictures keep their outer shadow and soft edge (B5-c1); the outline warp is
  built, off (`WARP_OUTLINE_ON`).
- **B (C4, `BROWSER_FONTS_ON`).** A deck's embedded faces (EOT, MTX, ODTTF) are decoded in the browser, so such a deck
  keeps the client-side parse.
- **Editor tools: I (`INSERT_SURFACE_ON`), W (`WORDART_EDIT_ON`), S (`SHAPE_TOOLS_ON`, `ADJ_WIDE_ON`), E
  (`EFFECTS_EDIT_ON`, `EFFECTS_AHEAD_ON`).** One Insert surface; WordArt add, preset, bend and remove; the preset shape
  library, lines, callouts, change shape, adjust handles, flips, crop to shape and the progress bar; picture and shape
  effects. The editor tools load on first selection or insert, off the first load.
- **K (`CHART_ON`).** Charts are drawn natively in every renderer host: pptx bar, column, line, pie and doughnut charts
  are read (`readChart`; 3-D and other kinds stay LibreOffice art) and written back, with an Insert gallery (bar,
  column, pie, progress to goal), a small data grid, a type switch that keeps the data and
  element checkboxes; a cut chart cache is approx ('chart:cut'); slides from an earlier converter keep LibreOffice's
  picture until a Re-import (K-Q2).
- **Size.** Operator regular total 2,597,666 B: +139,290 B against abeb024 (2,458,376), inside the owner's +200 kB
  editor-tools quota; first load 576,196 B (+0.7 % on 0.14.0). The bundle baseline was re-recorded once at release
  close (R3-Q4): operator initial 571,990 -> 576,196, css 103,418 -> 112,337, regular total 2,495,388 -> 2,597,666;
  output initial 191,893 -> 193,500; stage initial 405,416 -> 405,480 (bytes, raw). The budget (8 %) and the compact
  cap (600,000 B gzip) are unchanged.
- **Stored data.** New stored fields are optional; with every switch off the app behaves as 0.14.0, and the hub's key
  rows never serve a 0.15.0 picture to a 0.14.0 build after a rollback (Addendum H, K-Q1).
