# @ordo/pptx-fidelity

How faithfully ordo draws PowerPoint decks (design/27 §14). LibreOffice 24.2 is the reference: each deck is
drawn by LibreOffice (as the hub draws it: outline repair, PDF export, 144 dpi pages), by pptx-preview and
natively (`@ordo/pptx-scene` drawn by `@ordo/renderer` in headless Chromium), and every slide is scored
against LibreOffice's page with SSIM of grayscale pictures at 960x540 (1 = identical, ffmpeg). The native
page's browser draws text with glyph hinting off, whatever the machine's fontconfig asks for
(`unhintedFontconfig` in `native.ts`), so lines keep the fonts' own advances as an output draws them.

Real decks stay outside the repository: pass their paths. Decks are untrusted input; the harness reads them
only through the converter and the hub's zip reader.

## Fidelity runs

```
cd tools/pptx-fidelity
npx tsx src/main.ts --engine native --lo-compat --out <dir> --chromium <chrome> <deck | folder>...
```

Folders are searched with their subfolders for every PresentationML file (`src/decks.ts` `DECK_RE`:
`.pptx`, `.pptm`, `.ppsx`, `.ppsm`, `.potx`, `.potm`). A link whose deck is gone is skipped with a line in
the log, not counted as a failure. LibreOffice's pages are kept in `<dir>/<deck>/libreoffice/` and reused
by the next run with the same `--out` (they are the slow part); `--fresh-lo` draws them again.

| option                       |                                                                                                                                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--engine native\|ppv\|both` | which renderers to score (default pptx-preview)                                                                                                                 |
| `--no-ppv`                   | leave pptx-preview out whatever `--engine` says                                                                                                                 |
| `--lo-compat`                | draw native slides with LibreOffice's policies where ordo's differ (`src/compat/`); each slide a rule changes is drawn both ways                                |
| `--before hub\|paste`        | also score what a hub with LibreOffice shows (`beforeHubSsim`, below): its real version 2, or (`paste`) the pixel paste alone                                   |
| `--ask-hub [DECK:]LIST`      | with `--before hub`, also ask the hub for these slides (the `--slides` syntax), whatever it stores: measured on the real hub, not inferred; repeatable          |
| `--ask-hub-nolo [DECK:]LIST` | also ask a real hub **without** LibreOffice for these slides (the `--slides` syntax; `all-tables`: every table slide): `noLoHubSsim` below; repeatable          |
| `--hub dist\|source`         | the hub `--before hub` and `--ask-hub-nolo` import through: this checkout's sources (default, even where a bundle is built) or its built bundle                 |
| `--no-libreoffice`           | also score what a hub without LibreOffice shows (`noLoSsim`, `missing`, below)                                                                                  |
| `--hub-budget`               | draw every slide as the hub stores it once its budgets ran (a slide it makes a picture loses its objects)                                                       |
| `--slides [DECK:]LIST`       | score only these slides (1-based shown numbers, `3,5-7`), for every deck or the decks whose run name contains `DECK`; repeatable                                |
| `--manifest FILE`            | a suite manifest: per-feature means, worship decks first                                                                                                        |
| `--baseline FILE`            | compare with an earlier `summary.json` or `native-baseline.json`; a worship deck whose native SSIM drops by more than `--max-drop` (default 0.02) fails the run |
| `--table-vert`               | convert and draw with `TABLE_VERT_ON` on for this run only (0.16.0 HD-2; the product constant is untouched)                                                     |
| `--sheets`                   | convert with picture sheets (`PPTX_SHEETS` on for this run only, 0.16.0 HD-3) and make each sheet as the hub would                                              |
| `--corpus`                   | add the synthetic decks of `src/corpus.ts`                                                                                                                      |
| `--raw`                      | also draw with pptx-preview unmodified                                                                                                                          |
| `--script-stand-ins`         | serve a missing script fallback family with fontconfig's face for the script                                                                                    |
| `--chromium PATH`            | the Chromium to drive (else `ORDO_CHROMIUM`, Playwright's, `ORDO_TEST_CHROMIUM`, or the system's)                                                               |

The run writes `<dir>/summary.json`, `<dir>/native-baseline.json` and `<dir>/report.html`, and prints the
means. Native pictures are `<dir>/<deck>/native/slide-NNNN.png`; delete them after measuring when disk is
tight (the summaries keep every number).

### What `summary.json` holds per slide

- `nativeSsim`: the native drawing against LibreOffice (with `--lo-compat`, drawn as LibreOffice would;
  `policySsim` as ordo draws it; 0 when nothing could be drawn). Residual elements draw nothing, so on a
  hybrid slide the art box is blank: run on a build, this is the harness's "before" of that build (M9's
  zero-tolerance gate). A picture slide is drawn with the objects the converter emitted for it, although
  the hub stores it as a compact picture slide; a hub without LibreOffice showed nothing there
  (`blackSsim`).
- `blackSsim`: an all-black frame scored the same way, the floor to beat.
- `tier`, `class`, `reasons` (the converter's), `hub` (the class in the hub when its §3.4 budgets make it
  differ: `src/census.ts` `hubClasses`).
- `beforeHubSsim` (`--before hub`, `src/beforehub.ts`): what a hub **with** LibreOffice shows. Every deck
  with a slide in F (below) is imported once through this checkout's hub with LibreOffice
  (`src/hub-import.ts`: the upload route, the native import, the LibreOffice follow-up); the hub's version 2
  of those slides (LibreOffice's art over a hybrid slide's box, its page for a picture slide, its conversion
  of the metafiles), with its pictures and geometry files, is drawn by the native column's renderer and
  scored (`beforeHubFrom: 'hub'`). A slide LibreOffice could not draw in the hub (its bounded follow-up gave
  up: on one deck of E, LibreOffice crashes under the hub's resource limits on every attempt) is scored as
  the hub shows it, without its art (`beforeHubFailed`).
  `--ask-hub` adds slides the hub is asked for whatever it stores (a table slide, to measure the stored form
  on a real hub). Any other slide scores what the native column drew of it as stored: `nativeSsim`, but for a
  slide holding a table object (`table: true`), which every hub stores as the converter writes it, never in
  LibreOffice's form (the owner, 2026-11-15: every table is the table object): its stored form, `policySsim`
  where `--lo-compat` drew it both ways, else `nativeSsim` (the two drawings are equal). Decks have the mean as
  `beforeHubSsim`, the summary as `beforeHubMean` (and `before`).
- `beforeHubPaste` (`--before`, F only): the labeled fallback. LibreOffice's pixels inside the art box and
  the metafiles' boxes (grown by 2 px before and 3 px after) pasted over the native page, scored as the
  native page is; a picture slide (or a slide the converter did not emit) scores 1. It stands in as
  `beforeHubSsim` where the hub gave no score (its import failed, or the slide is still pending there:
  `beforeHubFrom: 'paste'`; `--before paste` uses it alone).
  It is no bound of the real picture: it takes LibreOffice's background inside the box, misses art that
  spills past it (a 3D extrusion), and resamples a page of another size twice. Measured over E's F (the
  186 slides the hub drew with their art), it is within ±0.012 of the hub on 114, up to 0.19 above it where
  a large box covers a textured background, at least 0.02 above it on 23 of the 37 picture slides (the hub
  shows its stored page, not LibreOffice's), and up to 0.04 below it on extruded 3D.
- `noLoSsim` (`--no-libreoffice`): what a hub **without** LibreOffice shows: the deck emitted with
  `EmitOptions.libreoffice: false` (M9: the art and the metafile conversions left out and listed), each slide
  as the hub stores it (`hubStoredSlide`: a picture slide loses its objects; the budget ladder will fill that
  hook). It is `nativeSsim` where the two draw alike, and `nativeNoLo` names its picture where they do not;
  a slide holding a table object (`table: true`) is drawn as stored here too (with `--lo-compat`, emitted
  once more without the policies), so where it draws alike it is its stored form (`policySsim`, or
  `nativeSsim` when the two are equal), never the policies' drawing. `missing` lists the kinds nothing draws
  (`EmittedSlide.missing`). Summary: `noLoMean`.
- `noLoHubSsim` (`--ask-hub-nolo`, sub-wave 1c): what a REAL hub **without** LibreOffice stores and draws. Each
  deck with a slide asked is imported through this checkout's hub started with a PATH of the lite tools only
  (`src/hub-import.ts` `toolsOnlyPath`: no soffice) and `ORDO_LIBREOFFICE=off` (its capabilities must say off
  or absent), no follow-up waited for; the hub's version 1 of those slides is drawn and scored
  (`noLoHubFrom: 'hub'`), or `noLoHubFrom` says why not ('import failed', 'pending', 'not drawn', 'no hub').
  `all-tables` requests every slide whose `reasons` contain `table`, `deco:table`, or `art:table`.
  For a table slide this is the hub's column: `noLoSsim` measures table cells with this computer's fontconfig
  faces (`src/faces.ts` `hostFace`) where a real hub measures with its font library's (and, for a glyph
  script the library lacks, the computer's face it resolved at start), so it is reported beside, never
  instead. `summary.json`'s `askedHubs` records each hub asked: with or without LibreOffice, its entry
  (`source` unless `--hub dist`) and LibreOffice's state there.
- `table` (M9): the slide holds a table object; its two hub columns score it as stored (above). `nativeSsim`
  stays the converter's drawing under the LibreOffice policies (with `--lo-compat`: LibreOffice's rows,
  columns and sizes), reported beside it. An older run without the mark is read this way by the measuring
  scripts' `--stored-tables` (`reasons` holding 'table' or 'deco:table', not 'art:table').
- `metafiles`: metafile pictures left to LibreOffice on the slide (pending; such a slide is in F even when
  native). `exception`: the reason of a named exception (`src/exceptions.ts`) for the slide, which lifts
  gate 2 (before-hub) only, unless `exceptionGate: 'all'` says it lifts gate 1 (before-harness) too; decks
  carry their file's `sha256`, by which exceptions name them.
- **F** (the M9 exit's set): every slide whose hub class is not native, every slide with `metafiles`, and
  every shown slide the converter did not emit. `native.all.causes` and the report table it by cause, with
  `exit_ssim.py`'s groups (first match: 3d, warp, table, decorations, pictures, vertical, metafile/ole,
  chart, smartart; then ladder for a picture slide, other): before-harness, before-hub (and how many from the
  hub), the paste, without LibreOffice, black, `missing`, exceptions and the largest object.
- `rasterMs`: the median `drawSlide2D` time (draw and flush) at 1920 and 3840 px wide, pictures prepared and
  geometry and effect units made (an object past the slide's drawing budget copied from its unit).
- `rasterMaxMs`: the slowest of those same warm draws at each width (a draw that makes a decoration's sprite, or
  one a cache let go, shows here and not in the median; design/27 §13's 50 ms task). The report shows it.
- `coldMs`: preparing the pictures the deck's cache lacks and making the slide's geometry and effect units
  (design/27 §13 "Geometry units", as an output's prepare step makes them), plus the first draw, at each width.
- `maxObjectMs` and `maxObjectId`: the largest single object's draw and flush at 1920 and 3840 px, cold
  (design/27 §13's 50 ms task). After every slide's own timings, each slide is drawn again on a canvas of its
  own, object by object as `drawSlide2D` draws them (the authored objects within the slide's drawing budget),
  from a copy of the slide with the effect sprites cleared and the deck's geometry files read again (their
  paths, Path2D and union tracing are built inside the times, as on an output that has just read them), so
  nothing cached for its objects applies; its pictures are prepared first, outside the times, as an
  output's lanes prepare them (`src/objecttime.ts`, `src/native-page.ts`). The run prints the p95 and the
  largest over all slides.

## Against PowerPoint for the web (`--reference pptweb`)

```
npx tsx src/main.ts --reference pptweb --corpus ../../reference/3p-pptx-goldens-corpus --out <dir> \
    [--engine native,hub,ppv,lo|all] [--category church]... [--deck church#7]... [--chromium PATH] [--fresh-lo] [--resume] \
    [--faces host|hub|offers] [--try-faces FILE] [--font-cache DIR]
npx tsx src/main.ts --reference pptweb --out <dir> --merge <run dir>...   # one summary of several runs
```

The reference is PowerPoint for the web's "Export to images" of each slide (`renderings/<category>/<deck>/slide-NN.jpg`
in the goldens corpus), not LibreOffice; the LibreOffice mode above is unchanged. Every deck of the corpus's
`manifest.json` is drawn natively (ordo's own policies: PowerPoint's, no `--lo-compat`), by pptx-preview and by
LibreOffice (its pages reused from `<dir>/<category>-<id>/libreoffice/` unless `--fresh-lo`), and each picture is
scaled to its golden's own size (the slide at 96 dpi, `round(EMU / 9525)`, which is not always 1280x720 or 960x720)
and scored in grayscale three ways (`src/pptweb-score.ts`): `ssim` (as the LibreOffice mode scores), `jpeg` (the picture
saved as the goldens are, IJG quality 90 with 4:2:0 chroma, so JPEG noise is on both sides) and `blur` (both blurred,
sigma 1.5 px: JPEG noise, antialiasing and hinting differences hidden). An all-black frame is scored the same way
(`black`).

`native` is what ordo draws itself. `hub` is what an import shows: the same page with LibreOffice's pixels where a hub
has LibreOffice draw (the art of a hybrid slide, EMF and WMF pictures; its page for a picture slide), pasted as
`--before paste` does. Without it a slide whose chart LibreOffice draws scores as if the chart were missing.

Per slide (`<dir>/results.json`, and `result.json` per deck): the three scores of each renderer, the golden's size and
whether it is the slide's (`sizeOk`), the harness's features (`src/features/`) with the checklist's (`pptwebFeatures`:
`3d`, `glow`, `reflection`, `softEdge`, `warp`, `artEffect`, `metafile`, `ole`, `media`, `pattFill`, `svg`, `gif`,
`math`, `ink`, `model3d`, `linked`) and what it is made of (`slideStructure`: `table`, `chart`, `smartart`, `picture`,
`group`, …), the converter's class and reasons, and the fonts its visible text uses (a run's East Asian and complex-script
faces only for such text; a run naming no face lists the theme's, marked `theme`, which the tier does not judge by): each
embedded in the deck or not, a Microsoft cloud font or not (`src/pptweb-cloud-fonts.ts`), and how this machine draws it
(`installed`, a `metric`-compatible face, or a `substitute`). Each slide has a tier (`reliability`): `exclude` for a deck
PowerPoint for the web repaired on open (`repaired_view`) or text in a face that is neither a cloud font nor embedded
(PowerPoint for the web draws a plain sans there); `down-weight` for a checklist feature or a Helvetica-like Mac name;
else `use`. Decks without slides (`zero_slides`) have no golden and no slides. `<dir>/summary.json` (`summarize`) gives
the means over every slide but `exclude` (`overall`), over `use`, per tier, per category, per feature, per manifest deck
feature, by whether this machine has every face the text uses (`byHostFonts`; each over the slides every renderer
of the run scored) and the 40 lowest native slides (`--worst`) by `blur`.
Decks are named `<category>#<manifest id>` in output, never by file name. The harness's page does not load a deck's
embedded fonts (PowerPoint for the web does): a slide whose fonts are embedded scores that difference too.

### Which faces draw

A score depends on the faces ordo has, so say which when quoting one (`--faces`, `src/hub-faces.ts`; ordo's column only):

- `host` (default): what fontconfig has on this machine, its nearest face included for a family it lacks. An ordo hub
  never draws that nearest face.
- `hub`: a fresh hub, with its bundled faces and nothing accepted.
- `offers`: that hub once somebody took what the import card offers: the family itself when Google Fonts has it, else
  ordo's match (`FONT_MATCHES`). This mode downloads from Google Fonts, into `--font-cache`.

`hub` and `offers` have the faces a deck embeds too, as a hub's import decodes them.

`--try-faces FILE` (with `offers`) is a JSON table shaped as `FONT_MATCHES`' faces, `{"Family": [{"weight": 400,
"family": "Lato", "faceWeight": 400, "style": "italic", "scale": 0.97}]}`, that wins over it: how a candidate is measured.

## Census

```
npx tsx src/census.ts --out census.jsonl <deck | folder>...
```

The tier, class and reasons of every shown slide of every deck as this checkout's converter writes them,
and the slide's class in the hub once its budgets ran, one JSON line per deck (`src/census.ts` documents the
columns: `n`, `i`, `tier`, `class`, `reasons`, `objects`, `geom`, `refs`, `bytes`, `metafiles`, the slide
budgets' `decors`, `sheets`, `culled`, `plate`, what the legacy shapes draw (M9 leaf-legacy: `budgetLegacy`,
objects the slide budget draws as their legacy shapes; `legacyFills`, a filled legacy rect or ellipse over
custom geometry filling under half its box; `unitsLeft` and `unitsAlone`, objects past the budget no geometry
unit draws on outputs, and those of them past `GEOM_COST.slide` alone), `stored`, `hub`, `hubWhy`; per deck
`geomFiles`, `geomBytes`,
`error`). It reads the same files as a fidelity run
(`DECK_RE`); a link whose deck is gone is listed as `unreadable: "missing target"` without slides, never as
an error. Each deck is converted in the harness's worker, with the pool's heap limit and timeout.

The census and every fidelity run convert with what an import stores: the M9 fields of `M9_WRITES` and
`PPTX_SHEETS` (`@ordo/pptx-scene` `version.ts`, the hub's and the client parse's one switch). Decorations and
their files are written since `decor-render` (`M9_HELD_BACK` is empty): the native page draws them (the
decoration drawer is registered at once) and reads the deck's decoration files beside its geometry files
(`NativeDeck.geoms`, `pptxdecor:<n>` placeholders; from a hub, by their SHA-256 names). Picture sheets stay off
until `decor-sheets` (`PPTX_SHEETS` false): a slide past the render clamp's 16 pictures lists the topmost
missing. A field held back until its drawer is on main is not measured as if it shipped; to measure one, add it
to `M9_WRITES` in a scratch checkout.

A census line names its deck. Tables made from a census of private decks print counts only.

<!-- import-whole:begin -->
`--whole` (Q24.b; `--whole-anchors own|motion`, default motion, Q25.c.b) reads every deck with `ParseOptions.wholeSlides` and adds per
slide `wholeKept` (the converter keeps it whole), `planned` (its planned objects), `anchorKinds`, `bgOwn`, `pictures`, `heavy`,
`wouldCut` and `wouldCutPictures`, per deck `heavyBytes`; the hub columns (`stored`, `hub`, `level`, `missing`, `hubWhy`) then model
the ladder that keeps heavy slides whole, through the import core's own `selectWhole` (the 2 MB share, the cut past it), and
`hubWhole` says which slides it keeps whole. The fidelity harness takes `--whole` (it implies `--hub-budget`) and
`--whole-anchors` too.
<!-- import-whole:end -->

<!-- shape-raster:begin -->
`--rasters` (Q53) reads every deck with the pictures of many-point shapes planned (`ParseOptions.rasters` 'plan', the recipes counted and
never drawn) and adds per slide that has a many-point shape `rasterCandidates`, `rasterRuns`, `rasterPictures`, `rasterShapes` (the shapes
drawn into pictures), `rasterPoints` (path commands in the recipes), `rasterSkipped` (+ `rasterSkippedWhy`: text, effects, fill, anchored,
other), `rasterBytes` (canonical recipe bytes), `rasterWords`, and `rasterFailed` / `rasterReasons` when there are any
(`src/raster-census.ts`). `--raster-points N` (implies `--rasters`) is the threshold of the sweep (64, 128, 256, 512; default 128, the
product's `RASTER_POINTS`; measure only, `ParseOptions.rasterPoints`). `tsx src/raster-census.ts sweep <today.jsonl> 64=<a.jsonl> 128=<b.jsonl>
...` prints the sweep as a table. The fidelity harness takes both flags too; its own page draws none of the pictures (a hub that makes them is
`--before hub` / `--ask-hub-nolo` with `ORDO_PRERENDER=on` and `ORDO_CHROMIUM`).
<!-- shape-raster:end -->

### The golden-pptx census ratchet (CI)

```
pnpm --filter @ordo/pptx-fidelity census:ratchet            # compare; exit 1 on a regression
pnpm --filter @ordo/pptx-fidelity census:ratchet -- --write # record golden-census-baseline.json
```

`src/census-ratchet.ts` runs the census over the committed public corpus (`reference/golden-pptx/`, 113 decks, 1,072
shown slides, about 15 s here) and compares it with `golden-census-baseline.json`: per deck, each shown
slide's number, class, class in the hub, reasons and (baseline version 2) `budgetLegacy`. A slide whose class or
hub class got worse (native < hybrid < picture), a shown slide that is gone, a deck of the baseline that is
missing or that the converter can no longer read, or any slide with `legacyFills` or `unitsAlone` above 0
fails the run; another `budgetLegacy`, and a slide with `unitsLeft`, is reported. A version 1 baseline still reads (no `budgetLegacy` comparison). A better class, other reasons on the same class and decks or slides the
baseline lacks pass and are reported; record an improvement with `--write` in the same PR, so it cannot slip
back. The census goes to `test-results/census-golden.jsonl` and the comparison to
`test-results/census-ratchet.json`. CI's fidelity job runs it on every pull request.

### The guard deck (generated)

```
pnpm --filter @ordo/pptx-fidelity gen:line-art-holes             # write reference/golden-pptx/.../line-art-holes.pptx
pnpm --filter @ordo/pptx-fidelity gen:line-art-holes -- --check  # exit 1 when the committed deck differs
```

`reference/golden-pptx/challenging-features/custom-geometry/line-art-holes.pptx` is written by `src/gen/line-art-holes.ts`
(raw XML from `@ordo/pptx-scene` `test-util.ts`, `lineArtPath`), never downloaded: three line-art paths like the
leaf template's (320 holes, 9,605 points, even-odd ink about 0.23 of their boxes; one turned in an unevenly
scaled group) that pass the slide's drawing budget together, so the census ratchet sees what a drawer without a
geometry unit draws for line art: its legacy shape, a line, never a box of its fill. The zip is stored, its
entries dated 1980-01-01, so the bytes are the same everywhere; `src/gen/line-art-holes.test.ts` regenerates and
compares them.

<!-- m9:harness -->
## Hub import (M9)

```
npx tsx src/hub-import.ts [--dry-run] [--libreoffice] [--client-scene | --equivalence] [--out DIR] [--hub dist|source] [--sermons DIR]... <deck | folder>...
```

The M9 exit's import of the whole worship set through a real hub (plan §6.3). It starts this checkout's hub
(one process, `jobs.light` 1, data under `<DIR>/hub-data`) with a PATH of links to `node`, `ffmpeg`,
`ffprobe`, `pdftoppm`, `pdfinfo` and `prlimit` only and `ORDO_LIBREOFFICE=auto`, checks that
`GET /capabilities` reports LibreOffice absent, posts every deck through `POST /import/document`, and writes
`hub-import.json` and `hub-import.md`: per deck the job state, the time to version 1, the classes,
`pending`, the `missing` kinds, `simplified`, the presentation's bytes and its largest slide's, and whether
a goLive of it resolves every file it names (`resolvePlaylist`, then each file fetched); then the gates
(every job done, nothing pending, no picture slide, no slide over 64 KB, no presentation over the 8 MB budget (`SIZE_BUDGETS.presentationMax`), every
reference resolved, no LibreOffice command in the hub log, sermon decks at version 1 within 5 s, RSS within
`--mem-limit-mb`). `--libreoffice` runs with LibreOffice on the PATH and counts the slides left to it.
`--dry-run` lists the decks and the dangling links (unreadable) without a hub. Decks under `--sermons` are
reported as `sermon-<k>`. `--hub` picks the hub's sources (the default, even where `apps/hub/dist` is
built: a bundle built before the last edit would be a stale hub) or its built bundle (`dist`).

`--client-scene` measures the path operators take (design/27 m9:import-core): each deck is parsed first as
the operator's import worker parses it (`parsePptxScene` in Node, with the hub's library faces fetched from
the hub, for the LibreOffice the hub reports) and posted with its scene; each record says whether the hub
used it (`scene`: used, refused, none) and the parse's time (`clientMs`). The first parse waits until the hub
has registered its bundled fonts (`waitForBundledFonts`, its log's 'bundled fonts' line, at most 60 s): before
that its library lists only some of its faces, and a deck parsed then (the first of the run) measured its text
with fewer faces than the hub's own parse a moment later (sub-wave 1c's integration). `--equivalence` (implies it)
imports each deck twice, with its scene and parsed by the hub itself, and lists every difference between the
two stored presentations modulo ids, media ids (by file), times, the import log and digests
(`src/equivalence.ts`) in `equivalence.json`. Sub-wave 1c (rule H): a hub measures table cells in a script its
library has no face for with its computer's face, which a browser cannot know, so it refuses the scene of a deck
whose table cells hold such a script and parses it itself. The run applies the same rule (`systemOnlyScriptsOf`:
the hub's start log names its system faces, less the scripts its library serves; `sceneNeedsScripts`: the
scene's table cells) and lists such a deck as 'parsed on the hub (script face)' (`equivalenceOf`), not 'equal';
a refusal the rule does not explain, or a scene it says the hub should have refused, counts as 'differs'. The
markdown's line: `equivalence: E of N deck(s) equal; P parsed on the hub (script face): <names>; D differ`.

## Registries (M9)

- `src/compat/`: one LibreOffice policy rule per file (`compatRule`: key, text, `hits(element, slide)`),
  listed once in `COMPAT_REGISTRY` (`index.ts`), in report order. An M9 track adds its rule (`flat3d`,
  `warpRuns`, `vertLo`, `mirrorTurn`, `chartLo`) as a file and one line there. The rules: `runShadow`,
  `textOutline` (it counts picture-filled text as filled: the converter draws it in the text color, and the
  render copy LibreOffice draws has its outline removed), `refit`, `inheritedFit`, `cellRows`, `textPlace`
  (every text box: LibreOffice's baselines and percentage gaps, `PPT_TEXT_ON` and `GAP_OF_LINE_ON`) and `escZero`
  (a run's `baseline="0"` under a non-zero inherited baseline, which LibreOffice reads as unset: drawn shifted
  by that one at 58%, as `src/esczero-probe.ts` measured). `cellRows` (LibreOffice's columns, rows, sizes,
  spill and lift) is harness-only for the M6 group alone (the kill switch, `m9Writes` without 'table'): since
  sub-wave 1b (`tables-form`) the table object stores that form on every hub, so a slide whose tables are table
  objects draws alike with and without `--lo-compat` there and keeps no `cellRows` (`drawingKey`;
  `compat.test.ts`) unless another rule makes its drawings differ (the slide then keeps every rule it hits,
  `cellRows` too, which changes nothing on it). What stays harness-only on a table object is the cells'
  run-text policies, as a text box's: `runShadow`, `textOutline`, `escZero`, which read a table's cells' runs
  as well as a shape's (`rule.ts` `drawnRuns`), so a slide whose cells they change names them (Moral Character
  p1: `textOutline`, its cells' outlines on filled text, the only difference between its stored form and its
  compat drawing).
- `src/features/`: one family of XML features per file (`featureFamily`: key, features in report order,
  optional targets, `detect(source)` with the slide's XML and the parts it names, `related('/chart')`),
  listed once in `FEATURE_FAMILIES`. The text family is `textFeatures` (as since M2); every other family's
  features are `xmlFeatures`, tabled the same way.
- `src/exceptions.ts`: the named exceptions of the M9 gates, each a deck's SHA-256 prefix, a slide and a
  reason (no deck names), and the gates it lifts (`gate`: 'hub', the default, or 'all'). A run writes
  `exception` (and `exceptionGate`) on each slide one names; `exit_ssim.py` honors them.
- `src/libreoffice.ts`: LibreOffice's reference pictures (`pptxToPdf`, moved here from the hub, which keeps
  its own sandboxed LibreOffice path).
<!-- /m9:harness -->

<!-- m9:ladder -->
## The hub's budget ladder in the harness (M9)

`native.ts` `hubLadder` models the hub's step 3 (`apps/hub/src/pptx/ladder.ts`, the same functions): outline
files within the import's budget (objects naming one past it left out), each slide fitted to 64 KB as the hub
stores it (`fitSlideBudget`: grid, plain, minimal) and the presentation's tail stored minimal; no slide is a
picture for its size. `--hub-budget` draws every slide, its LibreOffice-policy form and its LibreOffice-less
form as the hub stores them (`withHubBudget`), and `--no-libreoffice` scores the stored form
(`hubStoredSlide`). The census's hub columns (`hubClasses`) come from it: `hub` (hybrid when the ladder left
something out), `hubWhy` (`slide`, `presentation`, `geoms`), `level` (when not `full`) and `missing`;
`census.ts --no-libreoffice` reads each slide as a hub without LibreOffice emits it, with the converter's
`missing` kinds too, and `--hub-budget` is accepted (the hub columns always model the ladder).
<!-- /m9:ladder -->

## Other tools

- `src/placement.ts`: the M1 placement check on the synthetic 4:3 deck (boxes within 2 px of LibreOffice's).
- `src/table-probe.ts`: the probe deck that measured LibreOffice's table row rule; `table-probe.test.ts` checks
  the converter's rows (`TableElement.lo`) against its 324 rows and the layouter slides' columns and merged rows
  to the 1/100 mm (LibreOffice's logic unit: the PDF's points over the page's 0.998969 drawing scale, rounded;
  sub-wave 1b, tables-cells; within 0.05 pt + 0.15% before, which hid the 1/100 mm of a 10 or 18 pt line).
- `src/cell-probe.ts`: the cell probe deck (1b, tables-cells): centered cells full, overflowing (font-independent
  rows after an autogrow text box) and with room, with and without top and bottom margins, 107%, 2 pt spacer
  paragraphs, mixed sizes, Carlito 10 and 12 pt. `LO_CELL_PROBE` holds LibreOffice 24.2.7's 80 rows and 272
  baselines (read from its PDF with `pdftocairo -svg`: the borders' strokes, each glyph's position, `pdfRowEdges`,
  `pdfBaselines`); `cell-probe.test.ts` checks the converter's rows and the model's line rule and anchoring
  (`tables.ts` `loLineHeight`, `loAscent`, `loBlockTop`) against them to the 1/100 mm.
- `src/esczero-probe.ts`: the probe decks that measured LibreOffice's reading of `baseline="0"` (`LO_ESC_ZERO`,
  checked against the converter's `--lo-compat` emission in `esczero-probe.test.ts`).

## Tests

`npx vitest run tools/pptx-fidelity` from the repository root. The Chromium tests run when
`ORDO_TEST_CHROMIUM` names a Chromium or Playwright's is installed; the ffmpeg ones when ffmpeg is on the
PATH.
