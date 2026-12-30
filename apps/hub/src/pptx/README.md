# apps/hub/src/pptx: native PowerPoint import (M3)

The hub's native import of [design/27](../../../../docs/design/27-pptx-native-renderer.md) (§2, §5, §11, §12,
§15 M3): an untrusted .pptx becomes an ordo presentation whose slides are **editable** ordo objects, with a
per-slide LibreOffice fallback only for what ordo cannot model (charts, SmartArt without a drawing, OLE, 3D,
WordArt warps, vertical text, tables until M6, metafiles ordo does not draw until converted). The parser and converter are
`@ordo/pptx-scene` ([README](../../../../packages/pptx-scene/README.md)); this folder is the hub side: jobs,
pool tasks, pictures, LibreOffice and repair.

Every deck is untrusted input (design/27 §12): it is parsed only on the CPU pool, never on the event loop;
nothing in a deck is fetched, executed or used as a path; deck strings reach logs only through `logSafe`.
Every read of a stored deck goes through `deckParts.ts` (XML in memory within the caps, only referenced
pictures spilled, overlapping zip entries refused), and LibreOffice sees only the worker-built render copy:
when the copy cannot be built (no pool, a deck past the caps) the job fails, it never converts the upload.

## Flow (design/27 §2)

```
POST /import/document  (423 while live, ≤ 1 GiB, zip + .pptx sniff, stored by SHA-256; renderer=native default) [H]
 └─ imports.pptx.queueNative ─► light job 'pptx-native' (nativeJob.ts)                                         [B]
     1 readDeckXml (deckParts.ts) 'deferred': the structure (every XML part but the slides, ≤ 256 MiB) and each slide's first 64 KiB in memory (≤ 32 MiB a part, ≤ 1 GiB of XML declared in all, a deck declaring more refused first with W17: "1 GB"), other parts placeholders; each call's slide parts are read from the stored file just before the call (`readSlideParts`); after
       the scan spillDeckParts writes only the referenced pictures under generated names (≤ 1 GiB, ≤ 2,000);
       embeddings, vbaProject, customXml skipped; no nested zips; overlapping entries refused; no pool: fail [B]
     2 pool 'pptx-scene' (sceneTask.ts → convertDeck), batches ≤ 150 slides and ≤ 64 MiB of slide XML (`batchEnds`; slide parts transferred, shared
       parts copied), 2 min per batch, ≤ 15 min of pool time per import                                        [B, A]
       clip parts (SceneScan.clips, ≤ 50) spilled after the pictures, sniffed: the batches get their kinds      [w2 A]
       the library's font files listed (faces.ts, ≤ 2,000): a batch reads one when a table row is measured    [M6]
     2a pool 'pptx-metafile' (metafileTask.ts, ≤ 20 s a file, ≤ 1 min a deck), before the batches: each EMF or WMF ordo
       knows whole becomes an SVG or its one bitmap; the rest stay LibreOffice's (design/27 "Metafiles drawn by ordo")
     2b geometry files (geoms.ts): each batch's pptxgeom placeholders named by the file's SHA-256           [M6 r2]
     2d pool 'pptx-layouts' (≤ 30 s): the masters' themes and layouts for new slides (`meta.themes`, `meta.layouts`,
       `Slide.theme`, design/31 §4.7); pictures only they show ≤ 200, ≤ 64 MiB; whatever fails: the import without them
     3 classification and size budgets (@ordo/domain planImportSizes): over budget → picture class (logged)    [B]
       a slide whose new geometry files pass PPTX_LIMITS.geomFileBytes (32 MB an import) is compact too       [M6 r2]
     3b geometry files the kept slides name ─► store.putBytes (application/json), once each                [M6 r2]
     3c clips ─► clipForFile (hash + trim, trims baked), media job not queued yet; placeholders replaced     [w2 A]
     4 any hybrid/picture/metafile slide: enqueue heavy 'pptx-lo' now, before any clip job                     [B]
     5 pictures ─► preparePicture ─► addReadyPicture; dedup through the media hash index; resume pairs        [C]
     6 remap placeholders, Slide.pptx/hidden/transition/notes, sections, sanitize, save ── version 1;
       in the same transaction pptx-lo, then the clips' media jobs (MediaService.queue, after it)              [B, w2 A]
 heavy job 'pptx-lo' (fallback.ts; deferred while live-locked)                                                 [D]
     readDeckXml ─► pool 'pptx-render-copy' plan (the pictures the copy keeps) ─► spillDeckParts
     ─► pool 'pptx-render-copy' ─► soffice once ─► pdftoppm -r 288 -f k -l k ─► pool 'pptx-art'
     ─► addReadyPicture ─► patch slides (per object on an edited one) ── version 2; a failed run is tried
     again twice (deferred), then the slides are marked pptx.failed (card and goLive report them)
 PUT /presentations/:id or a restored revision with slides pending again ─► queueFollowUp (fallback.ts)
 heavy job 'pptx-reference' ('Show PowerPoint picture': every slide, hidden ones too, into Slide.pptx.refMediaId)          [D]
 light job 'pptx-text-repair' (legacy imported.textBoxes, once)                                                [G]
 light job 'pptx-reimport' ('Re-import from PowerPoint', reimport.ts): steps 1-5 again (buildNative), merged
     into the stored presentation, one revision, then 'pptx-lo' as above; 'Make editable' on a legacy page  [M4 F]
     or a native import's LibreOffice page (`pageBoxes`: a page again gets its text boxes)                    [1b]
 goLive ─► resolvePlaylist: bundled and script-fallback fonts, CJK faces by text scan [E]; > 12 MiB warning [F];
           the geometry files the slides draw in the manifest and `geoms` (the bundle's `files`)             [M6 r2]
 operator: ImportTab and import card [H]; previewSlice and the adopt check [F]; MediaTab and gated text [G]
```

Version 1 has native objects for every slide and is saved before any soffice process starts (≤ 5 s for a
17-slide sermon deck in the container). Hybrid slides show their non-residual elements natively and carry
`pptx.pending` until version 2 adds the art; residuals and unconverted metafiles are left out until then.
Picture-class slides (parse failure, budgets) are saved with no objects, `pptx.pending` and their text in
`pptx.artText` (search and labels); version 2 gives them `imported` (page picture, text boxes keyed by shown
index with the uniform contain mapping, `textAligned`). Nothing writes a live-locked presentation (ADR 0007).

## Module map

| File                | What                                                                                       | Owner  |
| ------------------- | ------------------------------------------------------------------------------------------ | ------ |
| `shared.ts`         | Job kinds, payloads, results, classes; pool task types; `PPTX_LIMITS`; `PptxDeps`; version | shared |
| `deckParts.ts`      | `readDeckXml`, `spillDeckParts`: every bounded read of a stored deck                       | review |
| `index.ts`          | `PptxImports`: registers the jobs, `queueNative`, `queueReference` (`imports.pptx`)        | shared |
| `nativeJob.ts`      | The light `pptx-native` job: run, resume, fail; `buildNative` (steps 1-5 without the save) | B      |
| `nativeImport.ts`   | `NativeImport`: one run conducted, the order of steps 1-6, and the save of version 1       | B      |
| `importRun.ts`      | What the parts of a run share: context, limits, import core, job log, pool time            | B      |
| `importSlides.ts`   | Slides through the pool: structure read, batches, retry, text rescue, layouts              | B      |
| `importFiles.ts`    | Media files of the deck: pictures, clips and metafiles spilled; clips stored               | B      |
| `importPictures.ts` | Pictures and baked pictures the slides and layouts use, stored                             | B      |
| `importRasters.ts`  | Pictures of many-point shapes: who draws them, their recipes, the picture step             | B      |
| `importFaces.ts`    | The deck's embedded faces, decoded before the slides are parsed                            | B      |
| `importPart.ts`     | Which slides a run imports: all, those asked for, or a part of a deck over 2,000           | B      |
| `sceneTask.ts`      | Worker side of `pptx-scene`: one batch through `convertDeck` (working pass-through)        | B      |
| `faces.ts`          | The library's faces for `pptx-scene`: table cells measured and spaced, scripts' faces      | M6     |
| `report.ts`         | `PptxNativeResult` for the import card, `source.log`, `logSafe`                            | B      |
| `mediaParts.ts`     | `mediaForFile`: the generalised `mediaFor`, through the media hash index; `clipForFile`    | C      |
| `clips.ts`          | `spillClips` (spill and sniff), `ClipImport` (store clips, replace their placeholders)     | w2 A   |
| `pictures.ts`       | `pictureHeader`, `displayNeeds`, `preparePicture`, `addReadyPicture`, `PICTURE_LIMITS`     | C      |
| `fallback.ts`       | `pptx-lo` and `pptx-reference` jobs, `sofficeToPdf` (hardened)                             | D      |
| `renderCopyTask.ts` | Worker side of `pptx-render-copy`: `buildRenderCopy` + spilled media → .pptx               | D      |
| `art.ts`            | Worker side of `pptx-art`: white/black alpha and bounding-box crop                         | D      |
| `bakes.ts`          | `storeBakes`: recoloured pictures and tiled fills baked into new ready pictures (M6)       | M6b D  |
| `geoms.ts`          | Geometry files: `geomFileOf` (named by SHA-256), `nameGeoms`, `storeGeomFiles` (M6 r2)     | M6b r2 |
| `bakeTask.ts`       | Worker side of `pptx-bake`: `@ordo/pptx-scene` `applyBake`, PNG encoding (M6)              | M6b D  |
| `textRepair.ts`     | `pptx-text-repair` job, `pagesOf`, `readDeckText`, `slideBoxes`, `queueTextRepair`         | G      |
| `reimport.ts`       | 'Re-import from PowerPoint': plan, merge and the `pptx-reimport` job (M4; editor/M4.md)    | M4 F   |
| `digest.ts`         | `importDigest`, `digestMatches`: "unedited" over the objects with an origin, everywhere    | M4     |
| `clientScene.ts`    | Pool task `pptx-client-scene`: a browser's scene parsed and checked off the event loop     | core   |
| `systemFaces.ts`    | This computer's script faces (rule H): resolved once at start, awaited by every import     | 1c     |

The import core (`@ordo/importers`: `pptx-scan.ts`, `pptx-geoms.ts`, `pptx-pictures.ts`, `pptx-ladder.ts`,
`pptx-core.ts`, `pptx-report.ts`, `pptx-faces.ts`) holds the pure steps the browser's parse shares;
`ladder.ts`, `digest.ts` and parts of `geoms.ts`, `pictures.ts`, `report.ts`, `faces.ts` and `sceneTask.ts`
re-export from it (design/27 m9:import-core).

Contracts already in place (the scaffold):
- `@ordo/domain`: `Slide.pptx` (`SlidePptx`: fileId, index, shown, class, version, digest, pending, notes,
  artText, refMediaId, show; `failed` since the review round), `Slide.hidden` (a flagged cue that navigation
  skips, since wave 2), `Slide.transition` (cues use it since the review round), `Slide.imported.textAligned`,
  `Presentation.source.native` (`PptxNativeSource`), `Font.unicodeRange`;
  bounded by `sanitizePresentation` (`@ordo/importers`) and kept by `clampSlide` (`@ordo/renderer`:
  `clampPptx` keeps what drawers read, `clampTransition`). `size.ts`: `SIZE_BUDGETS`, `jsonBytes`,
  `slideBytes`, `presentationBytes`, `resolvedBytes`, `planImportSizes`. `PptxRenderer` is not widened:
  "native" exists only as a route field and in the payload; native imports set `source.native`.
  `Font.scope`/`embed` are M8 (they need `resolvePlaylist` and the resolver to honour the scope in the same
  change).
- `@ordo/pptx-scene`: `convertDeck(src, { range, pictureSize, newId, mediaId, extendBackgrounds, crop })`
  → `ConvertResult` (`EmitResult` + `frame`, `sections` by `SlideRef.index`, `listed`: every slide of the deck);
  `ParseOptions.range`; `ElementRef` and `ArtInfo` (`ir.ts`); `EmittedSlide.art?: ArtInfo`;
  `rendercopy.ts` (`RenderCopyPage`, `RenderCopyResult`, `buildRenderCopy`).
- Hub: the pool tasks `pptx-scene`, `pptx-render-copy`, `pptx-art` (`pool.ts` `CpuTasks`, timeouts
  2 min / 2 min / 60 s; `cpu.worker.ts`), and since M6 `pptx-bake` (60 s, `bakes.ts`); the job kinds `pptx-native` (light), `pptx-lo` (heavy),
  `pptx-reference` (heavy), `pptx-text-repair` (light), registered by `PptxImports`, which `ImportService`
  owns as `imports.pptx` with the live-lock check (`locked(presentationId)`) from `hub.ts` / `libproc.ts`;
  `@ordo/pptx-scene` is a hub dependency. `apps/hub/test/pptx-scaffold.test.ts` checks the wiring; every
  stub is implemented (m3/integrate), and `pptx-integrate.test.ts` runs the items together.

## Rules for the parallel items

- **Own your files** (the tables here). Add exports freely; keep the signatures in `shared.ts` and the stubs.
  A different contract is a new function or an optional field next to the old one.
- **Shared files** (`shared.ts`, `index.ts`, `@ordo/pptx-scene` `ir.ts`/`index.ts`/`emit.ts`,
  `packages/domain/src/schemas.ts`, `cues.ts`, `resolve.ts`, `goLive.ts`, `packages/renderer/src/clamp.ts`,
  `packages/importers/src/sanitize.ts`, `apps/hub/src/routes*.ts`, `imports.ts`, `db.ts`, `jobs.ts`): small
  additive changes only, at the end of their block, so the merges of M3's items with M2 (merged) and M5
  (in flight: `ImageObject.play`, `Slide.audio`, the reducer slide branch, `media/service.ts`,
  `pptx-scene` `media.ts`/`timing.ts`) stay mechanical.
- **Migrations** (`db.ts`): version 8 is reserved for C (`media-hashes`), 9 for D (job delays, if a table is
  needed), 10 for G (if needed). Integration merges them in number order.
- **Untrusted decks.** Tests build decks with `@ordo/pptx-scene/test-util.ts` (`buildDeck`, `sp`, `pic` …) or
  generators like `tools/pptx-fidelity` `corpus.ts`. No deck files, zips or text of real decks in the
  repository. Real decks (the local validation suite, the sermon decks) are read only through the code under
  test, or with `python3 -I` zipfile scripts kept outside their folders; never executed, copied or named in
  committed files. Rendered pictures are deleted when no longer needed; check `df -h /tmp` before big runs.
- **Checks** before each commit: `npx biome check --write <paths>`; `npx tsc --noEmit -p` every package you
  touched (domain, renderer, importers, pptx-scene, apps/hub, apps/operator, apps/stage); `npx vitest run`
  on those packages (from the repository root). No model identifiers anywhere in the repository.
- Docs move with the code (design/24): design/12 (jobs, lock deferral), design/20 (native import, LibreOffice
  roles, picture preparation), design/21 (soffice sandbox, part caps, log sanitisation), design/11 (fields).

## Items

### A: harden (M1 re-review)

Files: `packages/pptx-scene/src/theme.ts`, `opc.ts` (+ tests), `index.ts` (the internals of `parseDeck` and
`convertDeck`; their signatures stay), `walk.ts` (decoration sharing), `deck.ts`, `emit.ts` (the background
rule only), `tools/pptx-fidelity/src/native.ts`, `native.test.ts`, design/27 §15 M1. Fix both majors; the
minors where cheap.

- **(major) `theme.ts`**: work per run, per paragraph or per inheriting shape still grows with the length of a
  shared deck string or the size of a shared node. `typefaceName` runs a regular-expression replace over the
  whole attribute on every call (cut first, then clean; memoise per string), and shared lookups (theme fonts,
  per-script fonts, style references) repeat per run: memoise per part/string, bounded.
- **(major) `opc.ts`**: a regression of the M1 repair. The parse cache charges each tree by element count, and
  `XML_CACHE_BYTES` (192 MB) is sized for two parts at the tag limit: typical decks thrash, and a hostile deck
  evicts the shared layout/master on every slide. Size it for the working set (slide + its layout + master +
  theme), pin the shared parts of the current batch so a slide never evicts them, and add a test with a deck
  whose layouts are near the limits (parse counts per part stay at one).
- (minor) `index.ts` keeps every slide's IR until it returns and copies layout/master decorations per slide:
  emit each slide as it is parsed inside `convertDeck` (one slide's IR alive at a time) and share decoration
  elements per layout/master.
- (minor) `tools/pptx-fidelity/src/native.ts` `pictureSize` falls back to a caseless linear scan per picture
  (`findCaseless`): index the spilled names once.
- (minor) `native.test.ts`: the isolation test does not prove a timeout (`timeoutMs: 1` may fail otherwise):
  make the conversion provably hang or exceed the limit and assert the timeout note.
- (minor) `deck.ts` `slideParts` calls `relOfType` linearly per slide: index each part's relationships by type
  once.
- (minor) `emit.ts` promotes a 16:9 background picture with an alpha channel to `backgroundMediaId` (drawn
  cover-fit on black instead of on white): keep a picture with alpha as the bottom image on white.
- (minor) design/27 §15 M1 "Native beats an all-black frame" must say what `report.ts` `beatsBlack` measures:
  native SSIM higher than the black frame's, or a match at ≥ 0.999.

### B: pipeline

Files: `nativeJob.ts`, `nativeImport.ts` and its parts (`import*.ts`), `sceneTask.ts`, `report.ts`; `packages/importers/src/zip-stream.ts` (skip filter,
part caps, spill budget, `nested: false`), `packages/importers/src/remap.ts` (placeholder prefix generalised:
`pptxmedia:` next to `pro7media:`); new `packages/pptx-scene/src/notes.ts` (notesSlide body → `Slide.notes`)
and `transition.ts` (not `timing.ts`, which M5 owns). The route is H's: B reads the options from the
payload (`PptxImportOptions`).

- `extractZip` with the §12 caps (`PPTX_LIMITS`), skip filter (only referenced media and font parts spill;
  embeddings, `vbaProject.bin`, `customXml` skipped) and no nesting; entry names never become paths.
- `pptx-scene` batches of ≤ 150 slides (`range`), shared parts copied and slide parts transferred, within the
  15-minute import budget; a batch that fails or times out makes its slides picture class, never the deck;
  "the pool cannot start" fails the import cleanly (never inline parsing, never the upload to LibreOffice;
  it first fell back to the picture import, which the review round found needs the pool too).
- Two-phase save: version 1 as described above; `Slide.pptx` from `EmittedSlide` (index, shown, class,
  version, notes ≤ 16, `artText` from `EmittedSlide.art.text`, `pending`), `digest` = pptx-scene `digestOf`
  over the objects exactly as stored (after remap, sanitize and `Slide.parse`); `Slide.hidden`; the deck's
  `source.log` (`logSafe`) and `source.native` (counts, `slideRect`).
- Classification with the §3.4 budgets: 64 KB per slide, `planImportSizes` for the 8 MiB total (4 MiB until the owner's answer of 2026-11-20; the tail
  past the 6 MiB mark stored minimal, logged and counted in the result). A slide the converter classed picture for its own 64 KB
  text formatting budget (`EmittedSlide.overBudget`) is the same 'slide' case: one warning ("slide n is
  over 64 KB"), counted once in `compact`, the converter's budget note and picture-class line not logged
  besides.
- What the 8 MiB budget costs (design/27 §3.4 has the numbers): a save of an 8 MiB presentation takes 1.5 s at p50 and 2.2 s at p95 on the hub, the operator parses it in 0.2 s, and the revision list (every kept revision parsed) takes 5.4 s with 57 revisions and peaks at 2.2 GiB in the library process: that list is the cost to watch. W59 (6 MiB at go-live since the owner's answer of 2026-11-21, Q16.b: he wrote 6mb, read as 6 MiB; it was 3 MiB) no longer fires for the public Traffic Dark template, 3.13 MiB with all 101 slides kept.
- Placeholder remap (`EmitResult.media` per batch → parts → media ids from C); the `pptx-lo` payload
  (`PptxLoSlide` per slide that needs LibreOffice) enqueued before any clip job; resume pairs in
  `PptxNativeProgress` so a re-queued job never stores a picture twice or saves a second presentation.
- Notes, sections (`p14:sectionLst` → sections plus a Default arrangement in order), `lyricObjectId` (the
  emitted rule) and background promotion: a 16:9 picture background shared by every slide becomes
  `Presentation.backgroundMediaId`; the 'Extend plain backgrounds to 16:9' option (`extendBackgrounds`).
- Transitions → `Slide.transition` (fade/dissolve: crossfade, `p14:dur` else 700 ms; none: cut; others:
  crossfade, logged); `advTm` → `durationMs`; a looping show with every slide timed → kind `loop`.
- Tests: a synthetic deck through the job (createHub) with a hidden slide, notes, sections, a transition, a
  picture; resume after a crash between steps; a fuzz deck gives a clean failure or picture fallback.

Done (B), and what the other items rely on:
- **Scan, then batches.** The first `pptx-scene` call has `scan: true` and an empty range: deck facts, the
  picture parts the listed slides, layouts, masters and themes relate to (only those are spilled, in a
  second pass over the zip), metafiles per slide, speaker notes (read once: notes parts never go to a
  batch) and the loop flag (`SceneScan`). Each batch gets the shared parts (copied), its own slide and
  relationship parts (given their own buffers and transferred), and every other listed slide as a stub
  `<p:sld show>` root built from the scan's list, so `readDeck` in the batch lists the deck exactly as the
  scan did; a batch whose list differs is treated as failed. `SceneTaskOutput.extras` carries each slide's
  transition and timing (`transition.ts` `readSlideTransition`: only the part's tail after `p:cSld` is
  parsed, under the slide's own root tag, so a slide is not parsed twice).
- **Parts.** Non-XML parts and XML parts over 32 MiB are empty placeholders, so relationships resolve and a
  slide whose part was too large keeps its text (W9, `slide:detail`) instead of disappearing from the list. The XML a
  read would keep is summed from the central directory first (`declaredXml`): over 1 GiB (`PPTX_LIMITS.xmlTotalBytes`)
  the job fails with W17 (`XmlTotalError`, "1 GB at most") before any part is read, and so does a deck whose structure alone
  (everything but `ppt/slides/*.xml`) is over 256 MiB (`xmlWholeBytes`). The import reads slide by slide: the structure and each slide's head
  (`SLIDE_HEAD_BYTES`, 64 KiB: the slide list) in memory, each pool call's slides from the stored file just before the call,
  the text rescue reading its failed slides again. The callers of `readDeckXml` other than the import (`fallback.ts` the
  LibreOffice follow-up's render copy and the slide list of PowerPoint's own PDF, `textRepair.ts`) read the deck WHOLE, under
  256 MiB (`xmlWholeBytes`), and refuse a bigger one with one clear line (`XmlTotalError` 'whole'); an import of a deck over
  256 MiB therefore lists what ordo cannot draw instead of queueing a follow-up that cannot run.
- **Version 1 and `pptx-lo`.** The presentation id is chosen and recorded before the save. `pptx-lo` is
  queued right after `lib.savePresentation`, in the same synchronous step: it cannot start before version 1
  exists, and `PptxLoSlide.digest` is version 1's stored `Slide.pptx.digest`. M5 must queue the deck's clip
  jobs after this step to keep LibreOffice ahead of them. `PptxLoSlide.metafileObjects` is
  `EmittedSlide.metafiles` (the metafiles the slide draws, set aside by the converter, item D), and `art` is
  `EmittedSlide.art`.
- **Pictures** go through `displayNeeds` (with the spilled pictures' sizes) and `storePictures` (C): one
  decode budget per import, the media hash index, resume pairs in `PptxNativeProgress.media`. A picture
  that cannot be stored or downscaled is logged by its part and ordo's own reason ('BMP picture could not
  be converted', 'it could not be stored'); the tool's or the file system's message behind it, which can
  name a scratch path, goes to the hub's log only (`PictureError.detail`), as a clip's does. The converter
  already keeps a background picture with alpha as a bottom image on white (A); the job does the same for a
  stored picture with alpha whose header did not tell.
- **Fallback.** `WorkerStartError` on the scan queues the `document` job and returns `PptxNativeFallback`
  (`done.fallbackJobId` keeps a re-run from queueing it twice).
- **Budgets.** `planImportSizes` (F) gets each slide's stored size (with placeholder ids) and its own compact
  size with version 2's page picture and text boxes (`compactSlideBytes`); the tail it makes compact is
  logged from its first slide. A deck over the budget even when every slide is compact keeps 200 characters
  of each picture slide's text for search. Speaker notes are capped at 1 MB per presentation
  (`NOTES_TOTAL_BYTES`), the rest cut to 200 characters, logged.

### C: pictures

Files: `pictures.ts`, `mediaParts.ts`; `media/ffmpeg.ts` (prepare helpers), `media/service.ts`
(`addReadyPicture` may live here; M5 also edits this file: additive), `db.ts` migration 8 (`media-hashes`),
`imports.ts` (`mediaFor` of the ProPresenter import moves onto `mediaForFile`).

- `pictureHeader` (PNG, JPEG, GIF, WebP; BMP and TIFF recognised for conversion; animation detected),
  `displayNeeds` (widest box at 3840 ÷ visible crop fraction, ≤ 8,192), `preparePicture` (downscale above
  1.25× need: JPEG q90 opaque, PNG or lossless WebP with alpha; TIFF/BMP → PNG; animated → first frame,
  logged; ≤ 8,192 px a side, ≤ 40 MP), `addReadyPicture` (only checked headers; ready, no job; tag `pptx`).
- The SHA-256 media hash index (SQL table, not a scan of `lib.media.list()`): prepared bytes plus the source
  part's hash; resume pairs [part, media id] in the job payload. Clips go through `MediaService.ingest`
  (M5 extracts them; not this wave).
- Tests: a 48 MP synthetic photo is prepared to its need; dedup across two imports; a lying header is refused.

Done (`apps/hub/test/pptx-pictures.test.ts`):
- `pictures.ts`: `pictureHeader(head, { complete? })` and `readPictureHeader(path)` (bounded reads;
  `PictureHeader.format` adds `svg`, `emf`, `wmf`; optional `orientation`, `orientationAt`, `partial`,
  `convert`; pictures are drawn as stored, so an EXIF orientation is removed, never applied),
  `isMetafile`, `displayNeeds(slides, media, sizeOf?)` (backgrounds count as the cover-fit frame; with sizes
  the box height counts too), `targetSize`, `preparePicture` (throws `PictureError`; `route: 'metafile'`
  for SVG/EMF/WMF), `PictureBudget` (6,000 MP decoded per import), `addReadyPicture`, `findPrepared`,
  `pictureFor` (an item prepared earlier from the same source part that fits the need, else prepare and
  store) and `storePictures` (a whole import's pictures with resume pairs: `done`, `save`).
- `mediaParts.ts`: `MediaHashes` (the index), `findMedia`, `mediaForFile`, `wholeFile`.
- `db.ts` migration 8 `media-hashes`: `media_hashes (hash, role, media_id)`, backfilled from `media`, kept
  by triggers on `media` (`content` rows); `source` rows written by `addReadyPicture`.
- `media/ffmpeg.ts`: `pictureFile` (forced demuxer, `-max_pixels`, `-lowres`, `-noautorotate`, first frame,
  Lanczos, PNG RGB/RGBA or JPEG `-q:v 2`, metadata dropped).
- `imports.ts`: the ProPresenter import's media go through `mediaForFile`.

### D: LibreOffice

Files: `fallback.ts`, `renderCopyTask.ts`, `art.ts`; `packages/pptx-scene/src/rendercopy.ts` and a new
`hybrid.ts` (fills `EmittedSlide.art`: the art's `ElementRef`s, box, `at`, `replaces`, text; one hook line in
`emit.ts`); `media/ffmpeg.ts` (`pdftoppm` page ranges at 288 dpi); `jobs.ts` (a delayed start for the lock
deferral, migration 9 if it needs a table); the route for 'Show PowerPoint picture' (`queueReference`, 423
while locked).

- The heavy `pptx-lo` follow-up: render copy on the pool (white and black pages per art slide, picture-class
  slides once, External relationships, media payloads, `vbaProject.bin` and OLE binaries removed, the outline
  strip), soffice **once**, `pdftoppm -r 288 -f k -l k` per needed page, pool task `pptx-art`
  (alpha = 1 − max(white − black)/255, colour = black/alpha, bounding-box crop), metafiles → PNG,
  `addReadyPicture`, a digest-guarded patch (an edited slide gets the art on top plus a note), `pending`
  cleared, one revision. Deferred with backoff while the presentation is live-locked; never writes it then.
- The on-demand `pptx-reference` job.
- soffice hardening: `unshare -rn` where the container allows it, else proxy variables at a dead port;
  `prlimit --as`; `tools.run` timeouts with SIGKILL. The 'Pictures (LibreOffice)' import uses the same
  worker-built render copy instead of `pptxForRendering`.
- Tests: the alpha formula against synthetic white/black rasters (within 2/255); a chart slide over a photo
  background: only that slide hybrid, version 2 adds the transparent art, an edit made in between survives;
  page selection with a hidden slide; deferral while locked.
- Done (m3/libreoffice). Contracts for the integration with B:
  - `EmittedSlide.art` (`hybrid.ts`) carries `ArtInfo.before` (the object the art goes under, by id), so
    version 2 finds the art's place after the import added or dropped objects below it.
  - Metafile pictures are emitted aside as `EmittedSlide.metafiles` (`{ part, object, before }`, the object's
    `mediaId` is `METAFILE_MEDIA`): B passes them as `PptxLoSlide.metafileObjects` and marks the slide
    `pending`. `metafiles` pairs still work when their ids name objects on the slide.
  - A hybrid slide's `PptxLoSlide.art` is `EmittedSlide.art` as is; picture-class slides need only their
    index, shown index and digest (D reads their text boxes from the deck for `imported.textBoxes`).
  - Pages are `pdftoppm -f k -l k -scale-to-x/-y` at 2 px per logical px (3840 x 2160 at 16:9, which is
    288 dpi for the standard sizes, and bounded for any other size).
  - The second art page is printed over yellow, not black: LibreOffice turns text of automatic colour white
    on a background of luminance ≤ 156 (verified with a probe deck; `pptx-libreoffice.test.ts` checks it).
    Yellow keeps automatic colours as on white; alpha comes from the blue channel (255 levels apart). The
    art task takes any two background colours (`ArtTaskInput.colors`).
  - `jobs.ts` `JobDeferred` (no migration: the delay is in memory, a restart re-runs the job, which defers
    again); `POST /presentations/:id/pptx-reference` (423 while locked); the 'Pictures (LibreOffice)'
    import uses the worker-built copy (`renderCopyForDocument`) and the hardened `sofficeToPdf`.
  - `addReadyPicture` is item C's: D's tests stand it in with a ready image.

### E: fonts

Files: new `apps/hub/src/fonts/bundled.ts`, `fonts/google.ts`, `fonts/service.ts`; `Dockerfile`; licences
recorded (OFL/Apache texts with the bundled faces); `packages/domain/src/resolve.ts` (CJK families by text
scan, additive).

- Bundled metric-compatible substitutes and script fallbacks registered idempotently by hash as
  `Font{source:'bundled'}`: Carlito (Calibri, Calibri Light), Caladea (Cambria), Liberation Sans/Serif/Mono,
  Noto Sans (Latin, Greek, Cyrillic), Noto Sans Hebrew, Noto Naskh Arabic, Noto Sans Devanagari, Tamil,
  Thai, Myanmar, Inter. The Dockerfile adds `fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core`
  so LibreOffice's art uses the same metrics. (Since sub-wave 1c it also installs `fonts-noto-cjk`'s Sans
  collections, for LibreOffice and rule H's measuring only: never registered, see "Korean and other scripts' cells".)
- Inter and the script fallbacks go to every output through the output-config fonts (`outputConfig` in
  `hub.ts`/`libproc.ts`), whatever the playlist; CJK faces only when `textScripts` finds Han, Kana or Hangul.
- Google Fonts: `parseFontCss` keeps every `unicode-range` subset; each subset is a Font row with
  `unicodeRange` (one family, weight and style no longer collide). The drawers pass it to `FontFace`
  (M2's resolver: a one-line additive change where faces are registered).

Done (`apps/hub/test/fonts-bundled.test.ts`, `fonts-google.test.ts`, domain `resolve.fonts.test.ts`):
- `fonts/bundled.ts`: `BUNDLED_FACES` (40 faces; family names as `SCRIPT_FALLBACK_FONTS` and the converter's
  substitutes name them), `SCRIPT_RANGES`, `bundledSubstitute(family)` (for the import card's missing-font
  note), `outputFonts(fonts, looks)`, `registerBundledFonts`. `FontService.bundled` is the start-up
  registration (`HubConfig.fontsDir`, `ORDO_FONTS_DIR`); bundled rows answer 409 to DELETE. `FontService.settled(ms)`
  waits for it, at most `HubConfig.fontsWaitMs` (`ORDO_FONTS_WAIT_MS`, default 2,000 ms): `listen` of the
  single-process hub and of the library process call it first, so no reader sees a partial list.
- `@ordo/domain`: `SCRIPT_FALLBACK_FONTS` (identical to M2's, so the merge is clean), `fallbackFontScripts`,
  `scriptFontFamilies` (added to `referencedFontFamilies`), `ON_DEMAND_FONT_SCRIPTS`, `isOnDemandFontFamily`.
  After M2 merges, `fallbackFontScripts` can become `textScripts`.
- `library.fonts.upsertFont` keys faces by family, weight, style and `unicodeRange`; `FontLoad.unicodeRange`
  (renderer `messages.ts`) carries it to the asset worker. The operator's resolver and thumbnail worker
  still map `Font` without it (M2's files: one field each).
- Licences: `fonts/LICENSES.md`, `fonts/OFL-1.1.txt`; the image keeps the font packages' copyright files.

### F: budgets

Files: `packages/domain/src/size.ts` (refine; add `previewSlice`), `goLive.ts` (a `degraded` warning above
`SIZE_BUDGETS.resolvedWarn`, additive; since design/29 D13 the W58 refusal above 32 MiB and the W59 line), `apps/operator/src/core/engine.ts` (refuse `live.adopt` locally above `adoptMax`), the
library snapshot size in hub health.

- The importer's checks: B calls `planImportSizes` and `slideBytes`; F owns their definitions, any change
  to the compact-slide estimate, and the tests below.
- Tests: a 4,000-slide synthetic deck stays within 8 MiB (the tail minimal, logged); preview of the largest
  slide's section < 1 MiB; a 13 MiB resolved playlist gets the warning and the operator refuses adopt; a year
  of weekly 17-slide decks keeps the library snapshot under 6 MB.
- Built: `planImportSizes(sizes, compact, reserve = IMPORT_RESERVE_BYTES)` (256 KiB kept for the presentation's
  own fields and `source.log`; returns `reasons`, `tail`, `tailFrom`, `oversized`, `fits` besides `compact` and
  `total`); `compactSlide(slide, artText?)` (the version-1 compact form) and `compactSlideBytes(slide)` (plus
  version 2's page picture and text boxes): B can pass `slides.map(compactSlideBytes)` as the per-slide
  compact sizes. `previewSlice`, `resolvedSizeWarning`, `formatBytes`. Health: `librarySnapshotBytes`
  (`libstats.ts`, relayed by the supervisor as `stats`). The operator holds a service whose hand-back is over
  15 MiB to End service (`LiveCore.staleOnHub`).

### G: repair and media hygiene

Files: `textRepair.ts`; `packages/domain/src/cues.ts` (`firstText`'s fallback only), `apps/stage/src/model.ts`
(`slideText`), `apps/operator/src/lib/search.ts`,
`views/library/MediaTab.tsx`, `views/editor/SlideCanvas.tsx` and `ObjectPanel.tsx` (the M1 crop wiring),
`apps/hub/src/imports.ts` (the LibreOffice path's text boxes), media delete in `routes-media.ts`.

- The legacy repair job (`pagesOf` rule, uniform contain mapping, `textAligned`, one revision, locked ones
  retried after End service, decks gone skipped) and its one-shot trigger (`queueTextRepair` added to
  `index.ts`); native presentations (`source.native`) are never touched.
- The gated text fallback: `firstText`, stage `slideText` and the search haystack fall back to
  `imported.textBoxes` only with `textAligned`, and to `pptx.artText` on hybrid and picture slides.
- New picture-class text boxes (the 'Pictures (LibreOffice)' path) keyed by shown index, uniform mapping,
  `textAligned`; `previewMedia` includes the imported picture.
- MediaTab hides media tagged `pptx` or `document` unless 'Show presentation pictures' is ticked; deleting
  media that stored presentations reference asks for confirmation and names them.
- From §15 M3 "Wiring left from M1": the editor's image node passes `o.crop` to `drawImageFit`, and
  'Replace image' drops the old picture's crop.
- Tests: a legacy picture deck with a hidden slide: after the repair, stage text, labels and search match each
  slide.

Done (`apps/hub/test/pptx-repair.test.ts`, `cues.imported.test.ts`, `model.imported.test.ts`,
`apps/operator/test/mediaUse.test.ts`):
- `textRepair.ts`: `readDeckText` (XML parts in memory within the §12 caps, media spilled and dropped,
  `pptx-scene` batches of 150 on the pool, never inline) and `slideBoxes` (an `EmittedSlide`'s text objects
  plus `art.text` as `ExtractedText`, so D can build version 2's picture-class boxes with it); `pagesOf`
  (-1 for a page no listed slide is known for: a repeated listing, past the end); `repairCandidates` (SQL
  prefilter, deck still stored); the job, resumable through `done`, one revision per presentation by
  `pptx-text-repair`, written against the copy read just before the save.
- `textAligned` is a tri-state: absent = unchecked (a candidate), `true` = aligned, `false` = the repair
  could not read the deck (boxes kept for 'Make editable', ignored by readers, not retried at every start).
- Trigger: `PptxImports.queueTextRepair()` (one repair queued or running at a time; nothing once the
  library is repaired), called by `ImportService`'s constructor at every start. Presentations found
  live-locked are retried by `retryAfterService`: an unref'd 60 s check that queues the repair again once
  one of them is unlocked (End service), since `jobs.ts` has no delayed start yet (item D).
- `@ordo/domain` `importedText(slide)`: the one fallback rule (aligned boxes joined bottom first, else
  `artText` on hybrid/picture slides, ≤ 20,000 characters); `firstText` (cue labels, thumbnails, lyric-only
  bands), stage `slideText` and the operator's search use it only when the slide has no text of its own.
- 'Pictures (LibreOffice)': `documentJob` reads its text through `readDeckText` + `pagesOf`, so new picture
  imports are born aligned (`extractPptxText` is no longer used by the hub job).
- `DELETE /media/:id`: 409 `media_in_use` with `presentations` and a message naming them, unless `?force=1`
  (`presentationsUsingMedia`: any JSON string equal to the id); MediaTab confirms with the names from its
  library copy and retries with `force` after the user agrees.

### H: import UI and route

Files: `routes-imports.ts` (`POST /import/document`: `renderer=native` the default; `extendBackgrounds`;
'libreoffice' keeps the picture path; 'pptx-preview' accepted until M8 retires it),
`apps/operator/src/views/library/ImportTab.tsx`, `packages/client` if the API helper changes.

- ImportTab offers 'Editable (recommended)' and 'Pictures (LibreOffice)' (replacing the `ordo.pptxRenderer`
  select) and 'Extend plain backgrounds to 16:9'.
- The import card shows `PptxNativeResult`: per-class counts, compact slides, pending LibreOffice work, notes
  and the missing fonts ("Upload Century Gothic for exact line breaks").
- Done (m3/import-ui). Contracts for the integration with B and D:
  - The route parses its form with `documentImportForm` (`documentImport.ts`): `renderer` `native` (default) →
    `imports.pptx.queueNative(hash, name, options)`; `libreoffice` / `pptx-preview` → the `document` job; a PDF
    is always `document`. `extendBackgrounds` and `transitionSounds` take `1`/`0` (also `true`/`false`,
    `on`/`off`); anything else is a 400 and the upload is removed.
  - The import card reads the `pptx-native` result defensively (`apps/operator/src/lib/pptxImport.ts`):
    `PptxNativeResult`, or `PptxNativeFallback` (`fallback: 'libreoffice'`, `jobId`, `reason`); it follows
    `loJobId` while `pending > 0` and shows its last log line while it waits (the lock deferral's line).
  - The editor's 'Show original' is a view (the PowerPoint picture over the canvas), not `Slide.pptx.show`.
    With no pictures yet it posts `POST /presentations/:id/pptx-reference` with `{ showPicture: [] }`, then
    takes `refMediaId` of every slide over from the saved presentation. D's route has to read that body
    (strict, ≤ 5,000 ids) and pass it to `queueReference(id, hash, by, showPicture)`; D's job has to set
    `show: 'picture'` only on the slides `PptxReferencePayload.showPicture` names (every slide when absent).
    Wired in the integration: the route reads `{ showPicture? }` (strict, ≤ 5,000 ids) and the job gives
    every slide its `refMediaId` but switches only those.

## Integration (m3/integrate)

The items merged in the order A-H; what wires them together:
- B ↔ A: the spilled pictures' sizes carry the header's alpha (`PictureHeader` of `@ordo/pptx-scene`), so the
  converter promotes only an opaque background to `backgroundMediaId`.
- B ↔ C: `storePictures` replaces B's own prepare-and-store loop; the picture stand-ins are gone.
- B ↔ D: metafile objects travel as `PptxLoSlide.metafileObjects`; the scan's per-slide metafile list is no
  longer what the follow-up converts.
- B ↔ E: `missingFonts` first counted a family as covered when a bundled face substituted for it; the
  review round counts only library families until a drawer uses substitutes (below).
- B ↔ F: the refined `planImportSizes` (see B's budgets above).
- D ↔ H: `showPicture` (above). Tests that import pictures through `POST /import/document` now ask for
  `renderer=libreoffice`, since editable slides are the default.
- `apps/hub/test/pptx-integrate.test.ts`: a chart over a photo through the route (an edit made while the
  follow-up waits survives; version 2 adds the transparent art in its place), a metafile through both jobs,
  a 4:3 deck aligned with LibreOffice on native, hybrid and picture slides, a hidden slide's notes, pictures
  and text, 2,000-slide decks within 8 MiB with every preview under 1 MiB, and the previous release's
  schema (`@ordo/domain/schemas.prev.test-util.ts`) reading what was saved.
- The art's `locked` and `origin` are kept once M2's schema (`ObjectOrigin`, `locked`) is merged; until then
  `Slide.parse` strips them and the art is an ordinary picture, as in an older build.

### Review fixes (repair round)

- Fail closed: the 'Pictures (LibreOffice)' import fails when its render copy cannot be built (and with a
  `logSafe` message); the native import fails cleanly when the CPU pool cannot start, instead of queueing
  that picture import (which needs the pool for its copy too). `PptxNativeFallback` stays for old payloads.
- Bounded reads (`deckParts.ts`): the follow-up, reference pictures and the picture import spill only the
  pictures a plan call (`RenderCopyTaskInput.plan`) says the copy keeps, within 1 GiB and 2,000 pictures;
  `readDeckText` writes nothing; every pptx zip read sets `extractZip`'s `distinct` (overlapping entries
  refused). `transferables` never transfers an empty buffer (the shared placeholder).
- Pictures: a picture is kept as it is only within `plausibleBytes` (its pixels at 4 bytes plus 1 MiB, at
  most 64 MiB); a larger one is re-encoded (trailing data and metadata dropped); `storeReady` refuses one.
- `queueReference` joins a queued request for the same presentation (slides to switch merged) and returns a
  running one asking the same: at most one waits per presentation. Reference revisions are saved by
  `pptx-reference`, so editors recognise them.
- Follow-up: a whole-run failure is retried twice (`LO_RETRIES`, `JobDeferred` with backoff); after that, and
  for a page or art that fails alone, the slide keeps version 1 with `Slide.pptx.failed` (schema, additive),
  counted in the result (`failed`) and on the card (amber or red), and named by goLive. Version 1, the
  follow-up and the resume point are written in one transaction. `PptxLoSlide.replaced` (per-object
  digests) lets an edited hybrid slide lose only the objects still as version 1 wrote them, the art in its
  place; converted metafiles always go under their object. Waiting picture slides the plan does not name
  (duplicates) get their page.
- `queueFollowUp`: a save (PUT, restore) that brings back `pending` slides while no follow-up is queued or
  running queues one, planned as the last follow-ups planned and reusing what they stored, so a version-1
  draft saved over version 2 gets its art back without LibreOffice. The operator takes job revisions over
  (`adoptJobSaves`, `rebaseOnJobs`: per slide against its base) instead of announcing them as someone
  else's; `withReferences` keeps the draft's revision; a duplicated slide drops `digest` and, unless it is a
  picture slide, `pending`.
- Hidden slides give flagged cues (wave 2: `Cue.hidden`; Next, Prev, auto-advance and onEnd advance skip
  them, a click in the slide grid shows them, design/27 §9); the editor tags them and can unhide one; the
  card counts them.
  `expandCues` uses `item ?? slide ?? presentation` transitions.
- Converter notes say what happens ('drawn by LibreOffice as a picture', 'converted by LibreOffice'); the
  card no longer calls the art locked. `missingFonts` counts only families the library has (no drawer uses
  a substitute until M2's resolver). `outputFonts` keeps a CJK family a theme or stored presentation names
  (`Library.namesFontFamily`). The text repair takes a pptx-preview import's page count from its job when
  kept, else marks a page it cannot place for certain `textAligned: false` (`storedPagesOf`).
- `apps/hub/test/pptx-integrate-review.test.ts` covers each of these.
- Merging with M5 (which rewrote `expandCues`' slide loop): `cues.ts` conflicts in that loop only. Port the
  two changes into M5's form: `.filter((x) => !x.slide.hidden)` right after its `flatMap` (before
  `soundEnds`, so a slide's sound counts shown slides), and `slide.transition` in its `transition:` line.
  `imports.ts` conflicts as it did before the review round.

## Wave 2, item A: clips (m3b/clips)

Embedded video and sound play in place (design/27 §4 "Media", §8 "Hub" and "p:timing mapping"; §15 M5 hub
scope). The converter side is `@ordo/pptx-scene` `media.ts` and `timing.ts` (its README); the hub side is
`clips.ts`, `mediaParts.ts` `clipForFile` and the job's steps 2b, 3b and 6:
- **Scan, spill, sniff.** `SceneScan.clips` lists the video, sound and PowerPoint 2010 media parts of the
  listed slides (media and video relationships first, at most `PPTX_LIMITS.clips`; past it a `[warn]`).
  They are spilled after the pictures, within what the pictures left of the 1 GiB, and each is sniffed
  (`store.ts` `sniff`): `SceneTaskInput.mediaKinds` tells the batches what each part is (pptxgenjs writes
  sounds under `a:videoFile`).
- **Store** (`ClipImport`, before the pictures): one media item per part and trim (`clipKey`), through the
  media hash index (`clipForFile`: same content and same trim; a failed item is never reused), tagged
  `pptx`, named '<deck title> – slide N video' (or 'sound'), the extension never checked. `p14:trim` is
  baked (`IngestOpts.trim`); its `end` is how much PowerPoint cuts from the end, so a trimmed clip is
  probed for its duration first. Resume pairs: `PptxNativeProgress.clips`.
  - `PPTX_LIMITS.clips` counts keys (part and trim), not parts: one part trimmed differently on every slide
    stores at most 50 items and queues at most 50 media jobs; the keys past it, in slide order, get a
    `[warn]` and keep their posters (design/27 §12). A part is hashed and probed once whatever its trims,
    and a part used by several keys is ingested from hard links (copies where linking fails) until its
    last use. Keys keep their part beside them (a part name may hold '#').
  - The sniff decides only that a video element holds a sound (pptxgenjs); a sound element is never made a
    video by it (an audio-only MP4 of brand isom, or a WMA whose stream list follows long metadata, sniffs
    as video). `readHead` reads an ASF header object whole, up to 64 KB. Clips are spilled into a folder
    of their own (every spill names its files `entry-N<part extension>` from 1, so beside the pictures a
    clip could overwrite a picture's file, or its rename take away a part that is both), renamed
    `clip-N.<sniffed extension>` there, and ffprobe runs with `-protocol_whitelist file,pipe` like ffmpeg.
- **Queued after LibreOffice, never awaited.** `IngestOpts.queue: false` stores the item without its media
  job; the job queues every clip it uses (`MediaService.queue`: only an 'uploaded' item with no media job
  queued or running) in the transaction that saves version 1, right after `pptx-lo`, each created at least a
  millisecond after the job before it (`JobQueue.enqueue` `after`: jobs of a class start by creation time,
  and ids are random within a millisecond). An import that fails after storing clips queues them anyway,
  those of an earlier attempt (the resume pairs) included, whatever stops the attempt, before its run
  starts too (the uploaded deck gone, no scratch folder), and so does the kind's give-up when a job is
  abandoned after repeated crashes (`queueStoredClips`). `JobQueue.active` looks a job up by its payload
  field in SQLite (`jobs_kind_state` index, migration 9), with no row cap.
- **What a slide gets.** `ImageObject.play` on the first slide video's poster, `Slide.audio` for the first
  sound (a picture-class slide keeps only its sound), a motion background as `Slide.backgroundMediaId`,
  never promoted to `Presentation.backgroundMediaId`: goLive treats a PowerPoint slide's own background as
  optional like its clips (`@ordo/domain` `slideOnlyMedia`, role 'background'; `expandCues` then shows the
  item's or presentation's background), so a motion background still transcoding never refuses the service.
- **A clip that cannot be imported** (linked, missing from the deck, past the limits, not a video or sound,
  its length unreadable when trimmed, refused by the media service) gives `[warn] slide N: …` in the job
  log and `source.log`, a note on the slide, and its object stays a poster (`play` removed, the sound
  dropped, a motion background's poster put back at the bottom). A clip whose media job fails later stays in
  place: goLive leaves it out with a degraded note and the slide shows the poster.
- Transition sounds only with 'Import transition sounds' (`PptxImportOptions.transitionSounds`), when the
  slide has no sound of its own; animation sounds never (noted).
- Tests: `apps/hub/test/pptx-clips.test.ts` (generated MP4, WMV, MP3, WAV clips; a trimmed looping clip; a
  failed clip; a linked one; a motion background; dedup on hash plus trim; job order after `pptx-lo`;
  transition sounds; resume; a failing import; sounds in containers the sniff calls video, a WMA with a
  long header and an isom MP4; one part trimmed on more slides than the limit; a part name holding '#';
  a resumed run that fails, and a job given up after repeated crashes, queueing the clips they stored),
  `media-formats.test.ts` (`readHead` of a long ASF header), `pptx-scene` `media.test.ts`,
  `timing.test.ts`, domain `cues.media.test.ts`.

## Wave 2, item B: the one fallback rule (m3b/slide-content)

Every drawer reads a slide through `slideContent` (`@ordo/domain` `content.ts`, re-exported by
`@ordo/renderer`; design/27 §5 "One rule for every drawer"): a slide set to show its PowerPoint picture
(`pptx.show === 'picture'` with `refMediaId`) draws that picture and only the objects without `origin`;
any other slide draws its page picture (`imported`) when it has one, and every object. The native job
therefore marks every object it writes with `origin` (`imported()` in `@ordo/importers` `pptx-core.ts`: converted objects
and the metafile objects version 2 puts back get `{ src: 'pptx' }` unless the converter set one; the job's
own background on white gets `role: 'bg'`; `artObject` already had `role: 'art'`), before the size budgets
and the digest. goLive ships the pictures each slide draws (`referencedMediaIds`), the reference picture
optional with a `degraded` note.

## Wave 2, item C: hidden slides (m3b/hidden-nav)

Hidden slides give flagged cues (`Cue.hidden`): Next, Prev, auto-advance, onEnd advance, Next item and the
armed cue skip them; a GO with the cue's index (a double-click in the slide grid, goToSlide, a Stream Deck
slide key) shows them (design/27 §9 "As built"). A slide sound's `slides` still counts shown slides only.

## Wave 2: integration (m3b/integrate)

What wires items A-C together:
- A with B: a motion background that cannot be imported puts its poster back at the bottom of the slide
  marked `origin: { src: 'pptx', role: 'bg' }` (`clips.ts` `unplace`), like every object the job writes, so a
  slide set to show its PowerPoint picture leaves it out and the background pickers find it. Test:
  `pptx-clips.test.ts` "clips and the one fallback rule".
- A with C: a hidden slide inside a sound's `numSld` range keeps its cue; the sound spans the shown slides
  (`soundEnds`) and plays on through the hidden cue when a click shows it.
- B with C: the lyric-only next band and the look previews take the next slide Next goes to; an imported
  play object under a reference picture is not drawn, and its sound still plays.
- goLive: a PowerPoint slide's own background, its clips and its reference picture are optional
  (`slideOnlyMedia` roles 'background', 'video', 'poster', 'sound', 'picture').
- End to end (design/27 §14.12): `e2e/pptx-native.spec.ts` and `e2e/pptx-media.spec.ts` on synthetic
  probe decks (`e2e/pptxdecks.ts`), through the upload route on a hub with the bundled fonts.

## M6 wave 2, item D: SmartArt and baked pictures (m6b/smartart-pictures)

SmartArt with PowerPoint's drawing of it is converted natively by `@ordo/pptx-scene` (`smartart.ts`, its
README): a locked group with editable text, nothing for the hub to do but spill the drawing's pictures
(`sceneTask.ts` `scanDeck` follows each part's `diagramDrawing` relationships to their images). Recoloured
pictures and tiled picture fills come out of the converter as placeholders `pptxmedia:bake<n>` with a recipe
(`EmitResult.media` entries with `bake`), which step 4 turns into new prepared pictures (`bakes.ts`):
- **Keys.** A bake stands in the job's part maps under `bakeMapKey(part, bake)` (`BAKE_KEY_PREFIX`, a NUL no
  part name holds), so the drafts' maps, `saveVersion1`'s remap and the resume pairs (`PptxNativeProgress.media`)
  carry bakes and parts alike, unchanged.
- **Size.** A recoloured picture is made at the size the source is prepared at for the bake's own display need
  (`targetSize`, measured with the source's size); a tiled fill at its box's need (3840 px wide), its height by
  the box's aspect; both within `BAKE_LIMITS` (8,192 px a side, 16 MP).
- **Steps.** Header check (`checkSource`; an animated WebP is not baked), the import's decode budget (shared
  with the pictures), ffmpeg to raw RGBA at the size the bake reads (`pictureFile` `output: 'rgba'`: the
  demuxer forced, `-max_pixels` from the header), pool task `pptx-bake` (60 s; `bakeTask.ts` applies the
  recipe and encodes the PNG in the worker, RGB when every pixel is opaque), an opaque bake of a JPEG stored as
  a JPEG, `addReadyPicture` (tag `pptx`).
- **Dedup.** The baked item's `source` hash is SHA-256 of the source's hash and the recipe (`bakeHash`): a
  re-import finds it without decoding; content hashes dedup as for every prepared picture. One part with one
  recipe is one item, whatever boxes it fills.
- **Failure.** A bake that fails (refused header, decode, pool, budget) logs `[warn] <part>: …; it is drawn
  without its effects or tiles` and its placeholder gets the source part's plain picture (prepared then if
  nothing else used it).
- Tests: `apps/hub/test/pptx-bakes.test.ts` (the pool task on generated rasters; a deck with a duotone PNG,
  a tiled shape fill of a generated checker, a grayscale JPEG and a SmartArt node filled with it, through the
  real job: pixels, sizes, JPEG kept, one item per part and recipe, a re-import storing nothing new; an
  animated WebP that is not baked shows its first frame with the warning).

## M6 wave 2, round 2: geometry files (m6b/r2-path-text-slide-budget)

A traced decoration (worship templates made in Google Slides: one outline of 4,200-8,300 points, 100-150 KB of
path text, on several objects of a slide at different sizes and on every slide of a layout) made slides of
140 KB-1 MB that `planImportSizes` turned into compact LibreOffice pictures, while the converter, counting only
text toward 64 KB, called them native. The converter now writes such paths once as a geometry file
(`ShapeGeom.ref`, placeholder `pptxgeom:<n>`, `EmitResult.geoms`; `@ordo/pptx-scene` README) and measures the
slide as this job stores it. The job (`geoms.ts`):
- **Names** each batch's files by the SHA-256 of their JSON (`GeomFile`, its paths re-tokenised by
  `sanitizeGeom` and checked by the schema; an M9 decoration file, `DecorFile`, its parts by `sanitizeDecor`
  against the largest palette, at most 16,384 points: the import core's `decorFileOf`) right after the batch,
  before the budgets: a placeholder whose file is not usable loses its ref (the shape draws its legacy form, a
  decoration nothing). One outline or decoration in two batches, two decks or two imports is one name, and the
  browser's parse names it the same (`apps/hub/test/pptx-scene-task.test.ts`, `geoms.decor.test.ts`).
- **Budgets** them: a slide whose new files pass `PPTX_LIMITS.geomFileBytes` (32 MB an import; the largest
  worship deck needs 0.6 MB) is a compact picture like an oversized one ('over the import budget of shape
  outlines'), so a hostile deck cannot fill the store through files instead of slides.
- **Stores** the files the kept slides name (`storeGeomFiles`, step 3b): `store.putBytes`, `application/json`,
  skipped when the store has one; a failure warns once and leaves those shapes drawing their legacy form.
  The store keeps a file while a stored presentation names it (`fileReferenced` scans presentations' JSON),
  and backups list it with every file row.
- **goLive**: the library's bundle carries the files the presentations name (`libproc.ts` `geomRefsIn`,
  `GoLiveBundle.files`, `GoLiveInputs.file`); `resolvePlaylist` puts them in the manifest (outputs cache them
  with the pictures) and in `ResolvedPlaylist.geoms` (the live process serves them while the library is down,
  `liveFiles`), and notes a slide whose file the library lacks (`degraded`: drawn as plain shapes).
- Tests: `apps/hub/test/pptx-geoms.test.ts` (naming, renaming, storing once, a deck with three outlines on two
  slides through the real job: one file each, the slides native and under 16 KB, the manifest and the live
  process; the same deck again storing nothing new; the import budget).

<!-- m9:conv-seams -->
## M9 wave 1: converter version 2 and the M9 field gate (m9/conv-seams)

- `CONVERTER_VERSION` is 2 (`@ordo/pptx-scene` `version.ts`, re-exported by `shared.ts`): the converter that
  draws 3-D flat and writes the M9 fields.
- `M9_WRITES` (`version.ts`, re-exported by `shared.ts`, the client parse's too): the M9 stored fields the import writes, every one (M9 decision 1) but those whose
  drawer or reader is not on main yet (`M9_HELD_BACK`: empty since `decor-render` draws decorations and names
  their files on both paths; 'decor' and 'decorFile' were held back until then); `sceneTask.ts` passes it as
  `EmitOptions.m9Writes` with `sheets: PPTX_SHEETS` (false until `decor-sheets` stores composites and
  atlases), so the slide budgets plan no sheet (design/27 §15 M9 "rollout"). Taking a field out is the kill switch: the import then writes what an
  older build draws for it. In wave 1 no converter part writes an M9 field yet (the stubs of
  `@ordo/pptx-scene`), so nothing stored changes.
- `EmitOptions.libreoffice` (default true) is `lo-detect`'s to set: with false the converter plans no art and
  no metafile conversion and lists `EmittedSlide.missing` and `artText` instead.
<!-- /m9:conv-seams -->

<!-- import-whole:begin -->
## Q24.b (sub-wave 3, import-whole): heavy slides kept whole

- `CONVERTER_VERSION` is 3 since Q24.b (the line above is the version-2 generation's): the converter can keep a slide whole
  (`ParseOptions.wholeSlides`, the pool task's `SceneTaskInput.wholeSlides`), and the import writes its pre-render record.
- The job decides ONCE, right after its tools are known (`steps`), `wholeSlidesFor({ prerender: cfg.prerender.on, lo })`
  (`prerenderOn` in `shared.ts` reads store-2's `HubConfig.prerender`, never the domain constant) and uses it for the pool's batches
  (`wholeSlides: true`, only when on), the check of a browser scene (`ClientSceneTaskInput.wholeSlides`), the import core
  (`ImportCore.whole`) and the result (`PptxNativeResult.whole`, only when on).
- A browser scene records `wholeSlides: true` only when parsed for it; `checkClientScene` refuses one parsed for the other answer
  ('parsed with another whole-slide option', `WHOLE_REFUSAL`), both ways, after the LibreOffice check, and the hub parses the deck
  itself. The pool's `pptx-client-scene` input and `pptx-scene` batches carry the key only when it is on (the `libreoffice` pattern).
- Re-import (`mergeReimport`'s `rebuild`) and the LibreOffice follow-up (`patchSlide`'s `record`) plan the record of the slide
  they write (`planRecord`) when `FreshDeck.keepsWhole` / `prerenderOn(cfg)`; `recordOptions` and `mediaMotion` (`shared.ts`) give
  `isMotion` (clips of the import, else the media row's `kind === 'video'`; unknown is an anchor). `keptHeavyBytes` is the
  re-import's `heavyReserve`. A queued follow-up with a version-2 payload finishes (no version gate).
<!-- import-whole:end -->

## Not in this wave

Waiting for M2's second wave to merge: rich text emission (runs and paragraphs) from the converter; bundled
substitutes in drawers (M2's font resolver). Later in M3 wave 2: recoloured pictures (drawn without the
recolouring), noted on the slide; flipped pictures and ellipse and roundRect picture masks are written and
drawn since M4 item D. Hub budgets measured on a reference NAS. 'Re-import from PowerPoint' (M4). A copy of a hybrid
slide made before LibreOffice finished keeps no art.

<!-- m9:lo-detect -->
## M9 wave 1: LibreOffice optional at run time (m9/lo-detect)

The hub detects its server tools and keeps every PowerPoint path working without LibreOffice (design/27 M9;
lo-dependencies §4.2-4.4, §4.6-4.11).

- **Detection** (`../tools.ts`, one `HubTools` per library process, owned by `ImportService`, given to every job
  as `PptxDeps.tools`): `ORDO_LIBREOFFICE` = `auto` (default: `soffice`, else `libreoffice`, on the PATH; no
  process started to find it), `off` (`0`/`false`/`no`: no office code ever runs on a deck), or soffice's
  absolute path. In the background it asks `soffice --version` through the same hardened command as the
  conversions (`sofficeCommand(args, home, mb, exe)`, 30 s) and `pdftoppm -v` (with `pdfinfo` found on the
  PATH); `ready` settles once both answered and the jobs await it. One log line per tool. States: `checking`,
  `available` (with its version), `absent`, `off`, `broken` (installed, but its version command fails).
  `ToolError.missing` (spawn ENOENT/EACCES, a launcher's exit 126/127 'failed to execute') marks a tool absent
  from then on (`markMissing`), so a hub whose image lost LibreOffice says so without a restart. Only
  `absent` and `off` mean no LibreOffice: a `broken` one (its 30 s probe timed out on a slow cold start, or its
  version command failed once) is probed again by the jobs that need it (`HubTools.recheck`, one probe at a time,
  at most once a minute), and becomes `available` without a restart when it answers.
- **`GET /capabilities`** (edit role; `HubCapabilities` in `@ordo/protocol`; also in the diagnostics zip):
  LibreOffice's state and version, `pdf` (pdftoppm), the extensions `/import/document` accepts,
  `pptx.{pictures, reference, referencePdf, art}` and `prerender.{state, setting}` (the hub's switch for pictures of heavy
  slides, `ORDO_PRERENDER`: the hub's own answer, composed by the route from its config, not a tool). Not in the public
  `/health`, which carries only `prerender: 'on' | 'off'`.
- **The native import** (`nativeImport.ts`) awaits the tools (a broken LibreOffice probed again first; while it
  does not answer the art is still planned and waits for it), tells the converter (`SceneTaskInput.libreoffice:
  false` → `EmitOptions.libreoffice`) and, without LibreOffice, sets no slide `pending` and queues no
  `pptx-lo`: what the art or a metafile conversion would have drawn is listed in `Slide.pptx.missing`
  (the converter's `EmittedSlide.missing`, or, from a converter that still plans art, the kinds of the art's
  `art:<reason>` reasons, `artKinds`, read through the converter's decision table `residual.ts` so both
  lists agree); such a slide is hybrid with no art object (M9 decision 8), a picture-class slide lists
  `slide` and keeps its text for search. The result says `libreoffice` and how many slides have something
  `missing`. With LibreOffice each follow-up plan records those kinds (`PptxLoSlide.kinds`). The slide's
  notes are added with the converter's `addNote`, so they stay within 16 with 'and N more' last.
- **A follow-up on a hub without LibreOffice** (`fallback.ts` `withoutLibreOffice`: queued before it went
  away, a restored revision, or soffice found gone mid-run): one save (never while live-locked) clears
  `pending` on the deck's waiting slides and sets `missing` from the plan, and in the same transaction the
  re-import of those slides is queued, which redraws the unedited ones with this converter and keeps the
  edited ones. Never retried, LibreOffice never runs. A restored revision's follow-up goes on the light queue
  when LibreOffice is known to be missing. A slide whose plan recorded no kinds (its art only improved on what
  version 1 draws: real 3-D past the object budget, drawn flat) stops waiting with nothing missing and is
  native; the note is added with `addNote`. A follow-up that finds LibreOffice `broken` defers itself with
  backoff instead (`LO_PROBE_RETRIES`, about half an hour, `PptxLoPayload.probes`), probing it again each time,
  and past the last attempt marks the slides `failed` as after any LibreOffice failure, never `missing`.
- **Refusals in words, never a tool's output**: `renderer=libreoffice` without LibreOffice is 501
  `libreoffice_unavailable` (the upload removed first); a PDF without pdftoppm is 501 `pdf_unavailable`; a
  queued picture import, reference job or PDF import on a hub that lost the tool fails with the same words.
  While LibreOffice is still `checking` after the routes' 5 s wait, or `broken`, the routes that need it answer
  503 with `Retry-After` (`libreoffice_checking`, 30 s; `libreoffice_not_answering`, 120 s, and a probe again in
  the background) instead. An upload past a route's own limit is 413 in that limit's words (`tooLarge`: 'the
  256 MB upload limit' for the reference PDF).
- **'Show original' from PowerPoint's own PDF**: `POST /presentations/:id/pptx-reference` as multipart with
  one PDF (sniffed `%PDF`, ≤ 256 MB, optional field `showPicture` as a JSON array; 423 while live) queues the
  same job with `PptxReferencePayload.pdf`. `pdfinfo` gives the page count, which must be the shown slides
  (PowerPoint's default) or every listed one ('print hidden slides'), else the job fails with both counts;
  every page must be shaped like the slides (within 1 %); pdftoppm draws each page the presentation needs at
  the size LibreOffice's pages have. The PDF is released when the pictures are on the slides or the job
  fails for good, unless another queued or running reference job names it (two presentations from one deck
  given the same PDF: `releaseReferencePdf`); a job given up after repeated crashes releases it in its give-up.
  A job is aborted only by a shutdown (the queue has no cancel), after which it runs again with the PDF. A JSON request (LibreOffice draws them) without LibreOffice is 501
  `libreoffice_unavailable`: "This hub has no LibreOffice. Add a PDF exported from PowerPoint instead."
- **Formats** (`documentImport.ts` `documentKind`): .pptx, .ppsx, .potx and .pptm import natively (`vbaProject.bin`
  is never read: `deckParts.ts` `SKIPPED_PART`); .ppt/.pps/.pot (compound file), .odp (by name or its
  `mimetype`) and .key are refused with 415 `unsupported` and "Open it in PowerPoint, Keynote or LibreOffice
  Impress and save it as .pptx, then import that file."
- **Re-import** (`reimport.ts`): without LibreOffice it queues no follow-up and never waits for one.
- Tests: `apps/hub/test/tools.test.ts` (the six detection cases), `apps/hub/test/pptx-no-libreoffice.test.ts`
  (`ORDO_LIBREOFFICE=off` with a recording soffice first on the PATH that never runs), `apps/hub/test/pptx-lo-broken.test.ts`
  (a LibreOffice that does not answer: `recheck`, the deferred follow-up, the 503s). Test hubs see the tools
  as available (`helpers.ts` `TEST_TOOLS`) unless a test says otherwise, so the suites behave the same on any
  machine.
- Not in this track: the budget ladder that replaces picture slides (`ladder`), the image without
  LibreOffice and the CI leg (`lite-image`), the harness's `--no-libreoffice` and hub import (`harness`).
<!-- /m9:lo-detect -->

<!-- m9:ladder -->
## M9 wave 2: the budget ladder (m9/ladder)

Without LibreOffice no budget and no failure makes a picture slide (design/27 M9, plan decision 3); `toPicture`
is left for a slide the converter classes picture (since `decor-conv` only behind the harness's
`ParseOptions.budgetArt`: the slide budgets are drawn natively, and a slide past 150 objects reaches the ladder
instead) and, on a hub with LibreOffice, for a slide over 64 KB that the ladder would store plain or minimal
(below).

- **Step 3** (`ImportCore.budget` in `@ordo/importers` `pptx-core.ts`, pure parts in `ladder.ts`, which the harness's census also runs):
  - outline files are admitted one by one in slide order within `PPTX_LIMITS.geomFileBytes`; an object that
    names one past it (or one dropped as its batch arrived, or one its batch's bound left out, `geomOver`) is
    left out, a picture keeps its box without the mask (`withoutFiles`);
  - every slide is measured as stored (`storedBytes`: one-slide `sanitizePresentation`, `Slide.safeParse`,
    ULID ids and SHA-256 refs; `quickBytes` for slides well within 64 KB) and fitted with
    `fitSlideBudget` (grid, plain, minimal: a background's shape, origin role 'bg', stays; the tail's
    `minimalSlide` keeps it as a plain rect in its colour, about 200 bytes);
    `planImportSizes` then takes the fitted sizes and each slide's
    minimal form (`minimalSlide`) as its compact size, and the tail is stored minimal. A deck that does not fit
    with the pages is planned again with minimal forms without them (`planLadder`); one too large even then
    has its tail's text cut to 200 characters a box (as the compact slides' search text was);
  - each simplified slide gets one note ('simplified to fit the slide budget: …', 'the presentation reached
    its size budget: only its text and pictures are kept') and one warning; what it lost is `Slide.pptx.missing`
    ('decoration', 'chart') with or without LibreOffice, the slide is hybrid and never `pending`
    (`provenance`: a hybrid slide waits for LibreOffice only for its art). `PptxNativeResult.simplified`
    counts them; `compact` is 0;
  - **with LibreOffice** (the 2026-11-13 review, `ImportCore.pageForBudget`): a slide over 64 KB that the
    ladder would fit by leaving something out ('plain': formatting; 'minimal': decorations) keeps
    LibreOffice's page instead, as every such slide did before M9, unless it holds a table object (every table
    is the table object, below): picture class, `pending`, its whole text in
    `pptx.artText`, the note 'over 64 KB: LibreOffice draws its page' and one warning for the import. Only when
    the page form (`compactSlideBytes`) is within 64 KB and the presentation's plan still holds; the tail stays
    minimal. A hub with LibreOffice so never shows less of a slide than one without it, nor less than before
    M9 (22 worship slides of E stored plain or minimal scored 0.13-0.94 against LibreOffice; their page
    0.90-0.999). No table keeps the page: the owner decided question 3 of the LibreOffice inventory on
    2026-11-15 (every table is the table object on every kind of hub), and sub-wave 1b (tables-flip) removed
    sub-wave 1's interim rule, which kept LibreOffice's page for a slide whose tables as their M6 group passed
    64 KB (E's 8 dense table slides). `clientScene.ts` drops the `tableGroupBytes` an older operator's scene
    still carries (the schema keeps known fields only); a re-import or Reset slide makes the table object of a
    slide an older import stored as LibreOffice's page (`reimport.ts`: the fresh conversion is native).
- **Step 5 text**: a table object's cells are the slide's text bodies as the M6 group's text objects were
  (`bodyTexts`, `bodyBoxes`, `toPicture`'s search text, the rescue's text boxes).
- **Step 3b**: an object naming a file the store could not take is left out the same way (was: the slide a
  compact picture).
- **Step 5**: a slide the schema refuses is stored minimal, else with its text objects rebuilt from their text
  and box (`rescuedTexts`), with a note and a warning (was: a compact picture).
- **Step 2c, failures** (`importSlides.ts`: `convert`, `batch`, `oneByOne`, `rescue`): a batch's slide parts are sent as copies,
  so a failed batch is converted again slide by slide (`RETRY_SLIDE_MS`, 30 s each, within the pool-time
  budget); a slide that still fails, one the converter read as `unreadable`, and the slides past
  `PPTX_LIMITS.importPoolMs` go to the text rescue: pool task `pptx-scene` with `SceneTaskInput.rescue`
  (`sceneTask.ts` → `@ordo/pptx-scene` `rescueDeck`: own text bodies and table text, no geometry; runs of
  consecutive slides per call at `RESCUE_SLIDE_MS` 2 s a slide, a failed run slide by slide, all within
  `RESCUE_TOTAL_MS` 2 minutes, each call stopped by an abort timer). A rescued slide is hybrid with
  `missing: ['slide']` and the rescue's note; one nothing could read is an empty slide that says so.
- **A scene parsed on the client** (`stepsFromClientScene`, the operator's default path since main's #11,
  checked in the pool first, `clientScene.ts`) follows the same rules, with the same core (`ImportCore`). A
  slide past the client's bound on outline files (`PPTX_CLIENT_LIMITS.batchGeomBytes`,
  `PptxClientScene.geomOver`) keeps the placeholders of the files it was not given, so the hub leaves out the
  objects that name them (`withoutFiles`, `leftOut`) instead of keeping legacy shapes where traced outlines
  were. A slide the client read as `unreadable`, or one the scene lacks, gets the text rescue from its own
  parts, read from the stored deck here (`rescueClientSlides`); nothing else of the deck runs on the pool.
- Tests: `pptx-no-libreoffice.test.ts` ('the budget ladder without LibreOffice': over 64 KB, the 8 MiB tail,
  the outline-file budget, a schema refusal, the rescue, the retry), `pptx-native.test.ts` (the same with
  LibreOffice: no follow-up for a budget but a page for a slide stored plain), `pptx-geoms.test.ts`, `pptx-integrate.test.ts` (2,000-slide decks; a crowded 4:3 slide that keeps LibreOffice's page),
  `pptx-import-route.test.ts` (a client scene past its outline bound, and with slides it could not read).
<!-- /m9:ladder -->

<!-- m9:lo-forms -->
## M9 wave 2: the slide budgets' guard per kind of hub (m9/lo-forms)

The owner's decision of 2026-11-13 (design/27 §15 M9 "The guard per kind of hub"): on a hub with LibreOffice,
what the converter's guard leaves out past the render clamp (200 objects, 16 distinct pictures without
sheets) gets LibreOffice's art again, for those objects only; without LibreOffice it is listed, as before.

- **The converter decides it as it parses** (`SceneTaskInput.libreoffice` → `ParseOptions.libreoffice` and
  `EmitOptions.libreoffice`, the one flag `sceneTask.ts` already passes to `convertDeck`): with LibreOffice
  the left-outs are residual (`budget:shapes`, `budget:pictures`), version 1 draws the rest (one object and,
  without an art before, one picture short of the clamp, so the art is drawn too), and `EmittedSlide.art`
  names them; the slide is hybrid and `pending` like any slide with art, `PptxLoSlide.kinds` 'decoration'
  (what it lacks if LibreOffice fails), and its left-out text is in `pptx.artText`. The follow-up's render
  copy prints only those objects (and a kept one between them that one of them covers), and version 2 puts
  the art where the topmost kept object ends. Nothing is listed missing for them: `ImportCore.budgetLeft` has
  nothing to list from this converter (it still lists what a scene names in `EmittedSlide.missing`).
- **A client scene** carries the same plan: the operator's parse takes the flag from the hub's capabilities
  (`PptxClientOptions.libreoffice`) and records it (`PptxClientScene.libreoffice`), and `clientScene.ts`
  takes a scene only when it agrees with this hub (`checkClientScene`), so the hub's own parse and a browser's
  store the same (`pptx-import-route.test.ts`, `pptx-client-scene.test.ts`). No line of `clientScene.ts` or
  `pptx-client.ts` changed.
- **Without LibreOffice** (`ORDO_LIBREOFFICE=off`, or none found): the guard culls them and the slide lists
  `missing: ['decoration']` (or 'element' for text, tables and charts), never `pending`, no `pptx-lo`.
- A deck imported on a hub with LibreOffice and moved to one without keeps its art; one whose follow-up runs
  after LibreOffice went away gets its slides re-imported (`fallback.ts` `withoutLibreOffice`), which culls
  and lists them as this hub would.
- Tests: `pptx-native.test.ts` (208 text boxes: the ten topmost the art's, nothing missing, the follow-up
  queued with them), `pptx-no-libreoffice.test.ts` (the same deck: nine listed, nothing waits),
  `pptx-client-scene.test.ts` (a 20-picture slide: hub and client plan the same art, a scene parsed for the
  other kind of hub refused), `pptx-import-route.test.ts` (the same deck stored alike from both paths), the
  import core's `pptx-core.test.ts` and `pptx-client.test.ts`; end to end `e2e/pptx-guard.spec.ts` (both kinds
  of hub, the Audience screen's colour).
<!-- /m9:lo-forms -->

## Wave r2b sub-wave 1b: 'Make editable' on a stored page (tables-cells)

<!-- r2b:tables-cells -->
Every hub stores a PowerPoint table as the table object since sub-wave 1b (tables-flip), but churches' libraries
hold table slides an older import kept as LibreOffice's page (main's "over 64 KB: LibreOffice draws its page", r2b's
interim note): version-2 slides, class 'picture', the page and its extracted text in `imported`. 'Make editable'
laid text boxes over such a page (`makeEditableNative` refused any slide with `pptx`). Now:
- **`reimport.ts` `rebuildsFromDeck`** decides which pages 'Make editable' rebuilds from the stored deck: a legacy
  page of the deck, or a version-2 page of it (`pptx.class` 'picture' and `pptx.fileId` the deck), whatever its
  note; the one helper hub-writers' other 64 KB pages build on. `imports.ts` `makeEditableNative` queues the
  per-slide re-import for them (`PptxImports.queueReimport(..., pageBoxes)`: a request of its own, joined only by
  the same request), so the route keeps answering 202 and the job.
- **The job** (`pageBoxes` on `PptxReimportPayload`, `madeEditable`): pages whose deck slide converts to anything
  but LibreOffice's page are merged as a re-import merges them (a table page becomes the table object; counted
  `replaced`, as a legacy page, so the editor says the slide was rebuilt); a page the conversion makes
  LibreOffice's page again (`pagesAgain`: a slide still past 64 KB as anything else) gets its text boxes over the
  page (`boxesOverPage`, the transform `makeEditable` uses), logged, in the same revision, nothing queued for
  LibreOffice. A request with no slide to convert (a page whose digest no longer matches) still lays its boxes.
- Tests: `apps/hub/test/pptx-reimport.test.ts` (through the route: a table page kept by main's rule and one kept
  by the interim rule become the table object, a 64 KB page with no table gets its text boxes, each 202 and the
  job; `rebuildsFromDeck` by class and deck); end to end `e2e/editor-reimport-lo.spec.ts` (row 'editor-reimport-lo',
  a hub with LibreOffice: a 64 KB page drawn by the follow-up, 'Make editable', 202, its text boxes over it).
<!-- /r2b:tables-cells -->

## Wave r2b sub-wave 1c: Korean and other scripts' cells (ko-cells)

<!-- r2b:ko-cells -->
A hub measures a table's cells with its font library's faces (`faces.ts`); for Han, Kana and Hangul the library
has a face only when Noto Sans SC/TC/JP/KR was downloaded, so a Korean cell was measured by estimate and spaced by
ordo's default face, its rows about 4 % shorter than LibreOffice draws them with the computer's Korean face (the
Korean bulletin's slides 18-20: 0.593 / 0.538 / 0.439 on both kinds of hub). Rule H:
- **`systemFaces.ts`**: at the hub's start (`ImportService`) one `fc-match -f '%{file}\t%{index}' :charset=<letter>`
  per script (`SYSTEM_FACE_SCRIPTS`: 一 あ ア 가), in parallel, fc-match run by absolute path (`FC_MATCH_PATHS`: never
  through PATH, which on a hub without LibreOffice may hold only the lite tools); a face is kept for a script only
  when its file fits `FACE_LIMITS.fileBytes` and it maps the script's common letters (`SYSTEM_FACE_LETTERS`, a
  dozen each, `mapsScript`: fontconfig names the face that best covers the ONE letter asked, which on a computer
  without a CJK face can be a face with that letter only, such as fonts-noto-core's Nushu face for 一). Each
  distinct face (file and index) is read and parsed once, with `@ordo/pptx-scene`'s `sfntMetrics(bytes, index)`,
  which reads a TrueType collection at its index (WenQuanYi Zen Hei is one, 16.8 MB, named for all four scripts
  here; the hub's own `metricTables` refuses collections). The check reads and parses the face on the process that
  starts the imports (`ImportService`: the library process in production, never the live process): one read and
  one parse per distinct face on its event loop at start (the collection's parse took 2.6-13 ms in review). `SystemFaces.ready` settles within 10 s whatever happens
  (then: none, logged); the start log says what was found (`system faces: Hangul wqy-zenhei.ttc, ...`, or none).
- **Awaited by every job that measures a table** (`importSlides.ts` `batchCall`: imports, re-imports, Reset slide):
  the faces ride in the `pptx-scene` input (`systemScriptFaces`), so a deck imported during the hub's start is
  stored as one imported later. In the worker `faces.ts` answers `script(code)` with the library's face, else the
  system face (read once per worker, counted in the task's `FACE_LIMITS`, used only when it maps the script's
  common letters, as at start); the
  converter asks only for the glyph scripts (`tables.ts` `GLYPH_SCRIPTS`), only for table cells. The job's log
  names a face it used: `table cells in Hangul measured with this computer's face wqy-zenhei.ttc (the font library
  has none for it)`.
- **An explicit dependency** (`HubConfig.systemFaces`): production asks fontconfig (`fontconfigLookup`); the test
  helpers give none (`noSystemFaces`), so a hub test means the same on every computer; a test injects a lookup.
- **Measuring only**: nothing is stored or drawn with the system face; the outputs draw with their own faces. The
  project's hub image installs `fonts-noto-cjk`'s Sans collections for this (owner answer to Q1c-2, 2026-11-17;
  `Dockerfile`, licence in `fonts/LICENSES.md`): there fc-match gives `NotoSansCJK-Regular.ttc` face 0 for Han,
  Kana and Hangul (the image sets no language), which the check keeps (it maps each script's common letters) and
  whose advances and line height equal the Korean face's, and its LibreOffice draws the letters. The collection is
  never a library font, so the screens receive nothing new. `docker-pr.yml` checks the built image's face and start
  log. On a Debian computer with fonts-noto-core and no CJK face (the font set the image had before it installed
  Noto Sans CJK), fc-match names fonts-noto-core's Nushu face (NotoTraditionalNushu: U+4E00 is its only ideograph)
  for Han and faces without Kana or Hangul for the others, the check keeps none, and those cells are measured by
  estimate as before; that image's LibreOffice drew Korean as empty boxes. Until integrate-1c repair 1 the check
  asked for the one letter and kept the Nushu face for Han, so Chinese and Japanese cells there were measured with it.
- **The browser's scene** (`clientScene.ts`): a browser cannot ask the hub's computer for its fonts, so where the
  hub measures a script with a face only its computer has (`systemOnlyScripts`: the faces resolved at start, less
  the scripts whose fallback family the library has; computed on the main thread from those lists, no deck read),
  the `pptx-client-scene` pool task refuses a scene whose TABLE cells hold a character of such a script, after it
  parsed (`tablesNeedScripts`; groups included, text boxes never): `the scene parsed in the browser was not used
  (its tables need a script face only this computer has): parsed here`. The decision awaits the faces as the
  import does, so it is the same during start-up. Exact: a deck with CJK only in boxes keeps the browser's scene,
  and a hub without such a face uses every scene as before. The project's hub image has one (Noto Sans CJK), so there
  the browser's scene of such a deck is refused unless the library has the script's family. The fidelity harness's
  `hub-import --equivalence` applies the same rule (`tools/pptx-fidelity` `sceneNeedsScripts`, the hub's start
  log for its faces) and lists such a deck as 'parsed on the hub (script face)'.
- Tests: `apps/hub/test/pptx-system-faces.test.ts` (the task with an injected face, none, a face without the
  letter, the library's face winning, a collection read at index 1; `SystemFaces` checks and its 10 s bound; a
  face with 一 only (the Nushu face) or a few Hangul letters is kept for no script, a CJK face for all four;
  `pptx-system-faces-once.test.ts`: a face named for four scripts is read once;
  fc-match found by absolute path with a PATH of the lite tools; an import started before the resolution settles
  stores the system-face rows, the same as a later one); `apps/hub/test/pptx-client-scene.test.ts` (the pool
  task refuses a Korean-table scene with `systemOnlyScripts` ['Hang'], uses it with none, with another script's
  face, and with Hangul in a box only; the same decision when the import starts before the faces settle; the
  deck is away while the scene is checked).
<!-- /r2b:ko-cells -->

## Wave r2b sub-wave 1c: East Asian vertical cells (vert-cells)

<!-- r2b:vert-cells -->
A table whose vertical cells are all East Asian vertical (`eaVert`) is the table object on every kind of hub since
1c (`@ordo/pptx-scene` rule V: LibreOffice 24.2 draws such cells horizontally, probe deck A; the cell keeps its
`vert`). Nothing in this folder changed for it; what a hub does differently:
- **With LibreOffice**: such a slide is native, so no `pptx-lo` follow-up is queued for it and no art is stored (the
  Korean bulletin's slide 2 was LibreOffice's picture, class 'hybrid'). Tables with `vert`, `vert270`, `wordArtVert`,
  `wordArtVertRtl` or `mongolianVert` cells are still LibreOffice's art (owner question Q1c-5).
- **Without LibreOffice**: the table is stored, where it was listed `missing: ['element']` before.
- **Re-import and Reset slide** (`reimport.ts`) of such a slide stored before 1c (hybrid, LibreOffice's art and its
  note) give the table object, its cells' vert kept, nothing pending.
- **The table's outer shadow** is read by the converter but not stored or drawn: the slide's notes say "a table's
  shadow is not drawn" (a follow-up draws it).
- **Rule H applies**: the cells are Hangul, so on a computer with a Hangul face (this one: WenQuanYi Zen Hei) the hub
  measures them with it and refuses the browser's scene of such a deck (ko-cells, above).
- Tests: `apps/hub/test/pptx-reimport.test.ts` (a 1b-era hybrid slide: re-import and Reset slide give the table
  object); end to end `e2e/pptx-tables.spec.ts` ('a table with East Asian vertical cells is the table object on both
  kinds of hub, whoever parsed it': the upload route on a hub with LibreOffice, no `pptx-lo` job; the upload route and
  the Import tab on a hub without it; where the hub names a Hangul face, the browser's scene refused) and
  `e2e/ipad/table-targets.spec.ts` (a tap and typing in the narrow vertical cell, its vert kept).
<!-- /r2b:vert-cells -->

<!-- raster-maker:readme -->
## The picture maker (raster-maker, sub-wave 3)

The hub's own headless Chromium draws the pictures of many-point shapes at import (design/29 decision 4, design/20
'Pictures of many-point shapes'). Four new files and one tool, none of them on a live path:

- `raster-recipe.ts`: the written wire format of one picture (a run of shapes in z order: each shape's stored fields
  without its geometry, its geometry built at its box as command bytes and little-endian float32 points, a text
  member's text object and font families) and its validator `checkRecipe`: pure, refuses a hostile recipe (every cap,
  every unknown key, a NaN, a wrong length) before anything is drawn, runs in node before the browser and again in the page.
  The golden vector `test/data/raster-recipe-v1.json` and its hash `.sha256` tie it to the planner's TypeScript type.
- `raster-page.ts`: the page, built by `build.mjs` as a fourth esbuild entry to `dist/raster-page.js` (a hub file, not
  one of the apps' bundles). It draws each member with the renderer's `drawShapeWide` (packages/renderer/src/geom/
  wide.ts) and the words with `drawObject`, over a canvas at 2 device px per logical px, and returns a PNG. Fonts are
  the library's and the bundled faces only, as file URLs; a character no face covers, or text in a font no registered
  face provides, fails the whole run with the reason 'font'.
- `rasterPage.ts`: the driver, a hardened copy of the old preview driver (design 27 M8 deletes that package): Chromium
  started over the DevTools pipe (never a port), `nice -n 19` in its own process group killed whole on close, abort and
  live start, a memory flag, hinting off, no network, one browser at a time hub-wide, one picture at a time, 60 s a
  picture, the profile folder removed on every path.
- `rasters.ts`: `rastersFor` (the ladder), `renderRecipe` (one picture), `drawRasters` (the loop: no picture starts
  while ANY service is live, a watcher of at most 250 ms (armed before the browser starts, so a start is cut too)
  kills the browser's group if one goes live in the middle of a picture, a crash is relaunched once, each finished picture goes to the planner's `accept`).
- `tools.ts`: the 'chromium' entry of the tool list (`has`, `chromium()`, `markMissing`, one start-up line).

`ORDO_CHROMIUM` names the browser (also used by pptx-preview) and `ORDO_CHROMIUM_SANDBOX=1` keeps its sandbox. A hub
with no Chromium that answers plans no pictures of shapes. Nothing here stores anything: the planner's store step does.
<!-- /raster-maker:readme -->

<!-- shape-raster:readme -->
### The pictures of many-point shapes (shape-raster, the job's side)

`rasterStore.ts` stores each recipe the converter returns (`storeRasters`): resume pairs under the key prefix `\u0000raster:` +
the recipe hash, dedupe by that hash (the item's `source`), at most `RASTER_LIMITS_HUB.perImport` pictures, `importBytes`
of PNG, the import's megapixel budget and, before each picture, `deps.disk.assertRoom` (a 507 fails the import); the maker's
loop (`drawRasters`) draws one picture at a time and this file supplies its `accept`. `importRasters.ts` decides the maker once
(`rastersFor`), defers the whole job while any service is live (`deferForService`, `PptxNativePayload.deferrals`), asks the pool
for `rasters: 'plan'` (the recipes come back in the task output, at most 32 MiB a call and 128 MiB an import) and runs
`rasterStep` right after the conversion: a slide any of whose pictures was not made is converted again with the picture step
off (`reconvertWithoutPictures`), so it is today's slide. `PptxNativeResult.rasters` carries the counts. 'Reset slide' sets
`NativeJobEnv.rasters = 'off'`. A browser-parsed scene with many-point shapes (`rasterCandidates`) is refused by a hub that
draws their pictures (`RASTER_REFUSAL`), taken by one that cannot. Never imported by a live path.
<!-- /shape-raster:readme -->
