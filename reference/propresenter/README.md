# About this archive

This archive is the 104-file ProPresenter 7 export: 80 hunted v7 presentations (1,708 slides) plus 24 manually created v7 files (272 slides), totaling 104 presentations, 1,980 slides, and 3,960 images (PNG and JPEG per slide, 1920×1080, exported from ProPresenter 22.0.1 on macOS).

This is the v2 rebuild (2026-12-22) of the 104-file archive first delivered 2026-12-04. It supersedes that archive and differs only in the three fixed chord decks (`chord-chart-amazing-grace`, `chord-chart-jazz-standard`, and `chord-chart-dense-verse`), their 34 re-exported renders, and the manifests and README reflecting the fix.

- `files/`: the 104 `.pro` originals, organized by source (`files/manual/` for the manually created files).
- `renderings/`: 1,980 PNG slide images (transparent background).
- `renderings-jpeg/`: 1,980 JPEG slide images (background baked in).
- `renderings-manifest.csv`: one row per presentation (104 rows) linking each image folder back to its `.pro` file, source, and SHA-256.
- `fonts/`: which font macOS actually drew for each font a file names (often Helvetica), and the closest Google font, with the font files. Read `fonts/README.md` before comparing text with the renderings. Added 2026-12-23.
- `manifest-manual.csv`, `MANUAL-EXPORT-CHECKLIST.md`: the manual files' manifest and export checklist; `EXPORT-CHECKLIST.md` is the hunted-v7 checklist.

**Four decks were rebuilt after the first export** with genuine BezierPoint shape geometry (the first build had cloned an ellipse's path for every shape, so they rendered as ellipses) and re-exported on macOS on 2026-12-04 with the fix visually verified: `shapes-showcase.pro`, `kids-creation-story.pro`, `kids-memory-verse.pro`, and `layered-overlap-stress.pro`. The last renders byte-identical to its first export, as expected, because its full-frame Background element covers the shapes. This archive contains the rebuilt `.pro` files and their fresh renderings.

Supersedes `propresenter-challenging-v7-full-export.zip` (80 hunted files only, 2026-12-01). The separate 50-file goldens corpus is a closed collection and is not part of this archive.

## ProPresenter Challenging Set: 200 presentations, 4,295 slides

A separate, harder companion to the closed 50-file goldens corpus (do not modify that corpus). This set exists to stress a ProPresenter renderer: layered elements, shapes, media, builds, timers, props, notes, non-Latin scripts, very long decks, and legacy formats. Nothing here is a plain single-textbox lyric deck.

- **200 files, 4,295 slides, 17.8 MB:** `files/` (organized by source slug) and `manifest.csv` (one row per file, sorted by challenge score, highest first).
- Every file was verified to decode as a real ProPresenter document (protoc typed decode for `.pro`, XML parse with root `RVPresentationDocument` for `.pro6`/`.pro5`), SHA-256 recorded, and deduplicated by SHA-256 against the 50-file corpus, the 449-file archive, and within the set. Final check: 200/200 files re-decode, 200/200 SHA-256 match.
- **Rendering coverage:** The 80 hunted v7 files and 24 manual v7 files in this archive are rendered (see above); the remaining files from the 200-file superset (legacy `.pro6`/`.pro5` and other versions) are not included in the rendered export.

Plus 24 manually created v7 files (272 slides) in `files/manual/` covering the gaps the hunt could not fill (chord charts, Hebrew, Korean, French, Portuguese, and kids ministry); see "Manually created files" below.

## How the set was built

Three workstreams, then one unified merge:

1. **Archive mining:** all 449 presentations from the original 449-file archive were scored for complexity. 65 qualified (1,282 slides). The 45 davbeck/pro-crud v22 feature-test fixtures were *not* the best material: only 2 qualified (`07 - Shape Effects` and `09 - Media Backgrounds`); most are hollow 1-slide metadata shells.
2. **GitHub hunt:** 6,599 files checked across 25 repos (full trees scanned via blobless git clones; raw downloads). 1,823 kept (16,674 slides).
3. **Web hunt:** archive.org, Sourcegraph, GitLab, Gitee, Bitbucket, Codeberg, npm tarballs, ~25 church/template/creator sites, generators, forums, Gumroad, SourceForge, and Hugging Face. **0 files kept:** the only `.pro*` found off GitHub was a 4 KB AppleDouble resource-fork file, not a presentation. See `sources/HUNT-NOTES-web.md`.

**Unified scoring (the merge).** The two scorers had different bars, so all 1,888 staged files were re-scored with one rubric: IDF-weighted feature families (rarity computed over the original 449-file archive population), top-6-family cap (so a house template's bundle of ten shallow features cannot outrank a file that does six things deeply), plus small soft signals for layout, long decks, old versions, and legacy XML. Three measurement traps were fixed along the way: default fill/stroke/shadow/rectangle-path blocks do not count (only non-default values and true shapes do); every cue carries an *empty* notes block (only real-text notes count); `.pro6` text lives as base64-encoded RTF, so script counting must decode it first (Malayalam was invisible until this was fixed: 139 files).

**Selection.** Top 200 by unified score, with a per-source cap of 25 (no source above 12.5% of the set), then diversity floors by swapping in the best file for each under-covered dimension: `.pro6` ≥ 20 (landed at 50), Malayalam ≥ 5, Devanagari ≥ 3, `.pro5` = 1 (the only non-trivial `.pro5` found anywhere). Two near-duplicate pairs were reduced to one each: the two v6 Feature Tests (kept LyricConverter's) and the three copies of the built-in "Welcome To ProPresenter 6" deck (kept one). Score distribution of the final 200: ≥50: 132 files; 40–49: 38; 35–39: 22; below 35: 8 (all 8 are the Malayalam/Devanagari script-floor files, best available for those scripts, scores 24–26).

## Composition

**By source** (25 max each): grace-bible 25 · verseVision 25 · LifeCAC 25 ·
j-omega 25 · erin-kenzie 25 · TochyJoe 19 · ezequielest 16 · Grace-Irvine 14 ·
bibintomj 8 · vifa 5 · LyricConverter 2 · pro-crud 2 · Micheleee16 2 ·
marchji 2 · alepherian 2 · Pinto 1 · SamuSandy 1 · Tiny-Waddle 1.

**By format:** 149 protobuf `.pro` (versions 5–22) · 50 `.pro6` XML ·
1 `.pro5` XML. **By version:** v7: 81 · v6: 50 · v19: 38 · v18: 19 · v17: 5 ·
v21: 4 · v5: 1 · blank: 2.

**By script** (files whose dominant non-Latin script is X): Arabic 24 ·
CJK 14 · Malayalam 6 · Cyrillic 2 · Devanagari 2 (48 files carry non-Latin
text in total).

**Challenge coverage** (files with the feature): media elements 115 ·
slide notes 97 (1,997 notes total) · arrangements 87 · multi-textbox
(≥3 on a slide) 83 · timers 6 · props 12 · builds 6 (232 builds total) ·
transitions 19 · true shapes 12 · 100+ slide decks 2 (202 and 206 slides) ·
50+ slide decks 11 · chord charts **0** (see Known gaps).

## The 10 most challenging finds

1. **pinto/SALMO 51.pro** (score 114, 26 slides): 144 builds, 384 true
   shapes, 170 transitions, 938 non-default shadows, 29 media elements.
   **Flagged:** this density is possibly pathological; verify it renders
   sanely before using it as a golden.
2. **grace-bible/_EXAMPLE Influence.pro** (94, 12 slides): 43 true shapes,
   48 gradients, 6 builds, 6 transitions, 89 filled text boxes.
3. **grace-bible/Montage (with slides).pro** (86, 37 slides): 98
   transitions, 58 builds, 32 media elements, 6 video refs, stage content.
4. **grace-bible/_EXAMPLE.pro** (82, 25 slides): 17 true shapes,
   18 gradients, 7 media scale modes, 4 media actions.
5. **verseVision/replace-200-slides/expected.pro** (79, 206 slides): the
   longest deck in the set; 163 slides with 2+ text boxes, 368 filled
   boxes, 106 cue groups.
6. **grace-bible/Host.pro** (79, 7 slides): 4 timer refs, a prop action,
   6 arrangements, stage display content.
7. **verseVision/append-200-slides/expected.pro** (77, 202 slides): 161
   slides with 2+ text boxes, 102 cue groups.
8. **grace-bible/_EXAMPLE Vivid Dark.pro** (77, 10 slides): 24 gradients,
   9 builds, 9 transitions, 3 alignment variants.
9. **lifecac/ProPresenter 7.11 Walkthrough - Still.pro** (76, 14 slides):
   19 true shapes, 14 media elements, 14 media actions, 53 filled boxes.
10. **lyricconverter/v6-Feature-Test.pro6** (76, 5 slides): the legacy-XML
    feature test: builds, shapes, media, transitions, media actions.

Also notable: Grace-Irvine liturgy files (props, timers, video, up to 12
text boxes/slide, and CJK), vifa `Pengumuman (2024)` (timers, 13 media actions,
and dense notes), and Micheleee16 `Canzone_ITA-ENG` (67 slides, notes on all
64, and video) and `Messaggio_Modena` (56 media actions/images, Italian sermon).

## What was rejected and why

- **~3,900 plain lyric decks** on GitHub (vifa 2,370; TochyJoe 776;
  ezequielest 313; erin-kenzie 162; bibintomj sample 147; others): single
  text box per slide, no media, no notes, and no shapes. Same for 384 of the
  449 archive files (psalms 0/145 qualified; hamburg 0/19; php-lib 0/16).
- **Duplicates:** SHA-256 matches against the 50-file corpus and the
  archive were dropped before staging; 23 TochyJoe batch re-runs and 2
  other in-run duplicates were dropped.
- **Decode failures:** 12 j-omega files with `;` in the filename
  (raw.githubusercontent returns an HTML 404 page for those paths).
  One GitLab file was an AppleDouble resource fork, not a presentation.
- **Near-duplicates kept once:** the second v6 Feature Test copy and two of
  the three "Welcome To ProPresenter 6" decks.
- **Not in the set by design:** the 8-file Sample Show set and the 50-file
  corpus are untouched; nothing was moved out of the corpus or archive, and
  every file here is a copy.

## Known gaps

- **Chord charts: 0.** The `chord_chart` block is present-but-empty in
  every `.pro` file examined (all 1,888 staged plus the 449 archive files).
  No real chord-chart content was found anywhere public.
- **`.pro5`: 1 file only** (`lyricconverter/v5-Be-Near.pro5`, score 35).
  The other six `.pro5` files found are empty or single-slide scaffolds
  (scores 0–20).
- **No Hebrew, Korean, French, or Portuguese** `.pro` library was found
  anywhere public. No kids-ministry files either.
- **bibintomj is only sampled:** 390 of 9,745 files (every 25th). Several
  hundred more qualifying Malayalam and Hindi files likely remain in the
  unchecked ~9,355 (needs ~1–2 hours to scan).
- **Life.Church Open Network (open.life.church)** has dozens of real
  ProPresenter items in the missing categories (kids, youth, and sermon
  messages), including `.pro4x` bundles. Download is a Rails POST with a
  CSRF token; requests from this VM bounced (403 or empty reply). A
  browser-capable agent may succeed, possibly with a free account. Note:
  `.pro4x` predates `.pro6`/`.pro5`, so the inner document format needs
  checking first.
- **j-omega's 12 `;`-filename files** are recoverable only via the git blob
  API (raw.githubusercontent 404s them).
- **maksimus12 and rubysworld** repos were unreachable (clone auth failure).
- **SALMO 51** (above) may be pathological; treat it as a stress case,
  not a representative golden, until it renders.

## Manually created files (24, added 2026-12-01)

The hunt's gaps (chord charts, Hebrew, Korean, French, Portuguese, and
kids ministry) could not be filled from the internet, so 24 ProPresenter 7
files (272 slides, 904 KB) were authored by hand in `files/manual/`, with
their own manifest at `manifest-manual.csv` (same columns; source
"Manually created"). They are **not** part of the 200-file hunted set above.
Mac export completed 2026-12-04 (24/24 decks, 272 slides × PNG + JPEG =
544 images, all counts verified). `shapes-showcase.pro` was rebuilt after
the export and its v2 re-export completed the same evening (fix visually
verified). Three more decks were rebuilt 2026-12-04 with the same fix (see
rows below) and were re-exported the same evening (fix visually verified
where visible; see rows below).
All are v7.9.2 protobuf `.pro` files, built by cloning real v7 donor slides
and replacing the RTF text (non-ASCII as `\uN` escapes), with one UUID-remap
pass so all internal cross-references stay consistent. Build scripts and
method notes live in `sources/manual-build/`.

| Files | What they cover |
|---|---|
| `chord-chart-amazing-grace.pro`, `chord-chart-amazing-grace-numbers.pro`, `chord-chart-jazz-standard.pro`, `chord-chart-dense-verse.pro` | **Chord charts (the 0-for-everywhere gap).** Real chord data as `custom_attributes` (range + chord string) on the lyric text: chord symbols, Nashville Numbers notation, jazz symbols (maj7/m7b5/13/9), chord-only spacer slides, dense 5-changes-per-slide charts, and a G→A key change. `chord_pro` blocks set; presentation and slide `chord_chart` URLs populated (`ChordPro/*.chordpro`); `music_key` set. |
| `hebrew-psalm-23.pro`, `hebrew-blessings.pro` | **Hebrew, RTL.** Psalm 23 and Shabbat blessings in unpointed Hebrew, right-to-left paragraphs, Arial. |
| `korean-worship.pro`, `korean-sermon-psalm-23.pro` | **Korean (Hangul).** Original worship lyrics and a Psalm 23 sermon with Korean notes, Apple SD Gothic Neo. |
| `french-worship-a-toi-la-gloire.pro`, `french-sermon-good-shepherd.pro` | **French.** The hymn À toi la gloire (public domain) and a John 10 sermon, accented characters. |
| `portuguese-worship.pro`, `portuguese-psalm-23.pro` | **Portuguese.** Original worship lyrics and Psalm 23 (Almeida, public domain), ã/õ/ç/á. |
| `mixed-scripts-liturgy.pro` | Hebrew (RTL), Korean, French, and Portuguese slides in one deck, each with its own font. |
| `kids-creation-story.pro`, `kids-action-song.pro`, `kids-memory-verse.pro`, `kids-countdown-game.pro` | **Kids ministry.** Creation story, action song, John 3:16 memory verse, and countdown game: large Comic Sans text, bright backgrounds, shapes, Flip builds, a live timer element and TIMER action, and a PROP action. **Rebuilt 2026-12-04 (v2):** `kids-creation-story.pro` (triangle/star/rhombus/rounded-rect decorations, 4 elements) and `kids-memory-verse.pro` (star, 6 elements, one per slide) had the same cloned-ellipse defect as `shapes-showcase.pro`; v2 carries genuine BezierPoint geometry. v1s backed up in `sources/manual-build/`. Mac re-export done 2026-12-04. |
| `shapes-showcase.pro` | 12 slides, one per shape type (rectangle, ellipse, triangles, rhombus, star, hexagon, arrows, and rounded rectangle), including gradient fill, stroke, shadow, and rotation. **Rebuilt 2026-12-04 (v2):** v1 cloned the donor ellipse's BezierPoint path for every shape and only changed the type field, so all 12 rendered as ellipses on the Mac export. v2 carries genuine BezierPoint geometry per type, copied from real files (SALMO 51, LifeCAC Walkthrough, and pro-crud 06/07 Shapes); see `sources/manual-build/shape_geometry.py`. The original v1 is backed up at `sources/manual-build/shapes-showcase-v1-ellipse-geometry.pro`. Mac re-export of v2 done 2026-12-04, fix visually verified (star, hexagon, arrows, and rounded-rect render as their true shapes). |
| `text-effects-showcase.pro` | Outline, text shadow, scale-down/up-down, vertical alignment, one-word-per-line and one-char-per-line transforms, all-caps, kerning, and mixed fonts. |
| `builds-transitions-showcase.pro` | 6 slide transitions (Dissolve/Wipe/Cube/Iris/Flip/Cut), build-ins with all 4 start modes and delays, build-outs, and a 6-element build slide. |
| `timers-props-media-actions.pro` | TIMER (reset-and-start, 35-min, linked to its `timer_text` element), PROP, MEDIA (video), MACRO, CLEAR, and a combined slide. |
| `layered-overlap-stress.pro` | Controlled stress: 12 slides, gradient background, 3 overlapping translucent shapes, and 2 overlapping text boxes each. Complex but sane (cf. SALMO 51). **Rebuilt 2026-12-04 (v2):** the Blue Rect and Star on every slide (24 elements) had the same cloned-ellipse defect; v2 carries genuine BezierPoint geometry. v1 backed up in `sources/manual-build/`. **Note:** the full-frame Background element still sits at index 0 and covers the shapes, so the re-export is expected to render the same 12 bare gradients as v1. Mac re-export done 2026-12-04. |
| `long-sermon-100-slides.pro` | 100 slides, 10 sections on Psalm 23, 10 cue groups, 2 arrangements, and notes on every slide. |
| `sermon-notes-dense.pro` | 10 slides, 3 text boxes each, and long multi-paragraph speaker notes (600–900 chars). |

**Validation (VM, 2026-12-01):** all 24 re-decode cleanly with protoc as
`rv.data.Presentation` (24/24, 272 slides); SHA-256 recorded, none duplicates
any hunted file; UUID uniqueness and cross-references verified (cue groups →
cues, arrangements → groups, build elementUUIDs, and build order → build UUIDs);
every chord range checked against the visible RTF text (168 chords, 0 out of
range; spot-checked anchors land on the intended words). **Not built:** a
`.pro5` file (different format: XML, not protobuf) and childBuilds
(bullet and word reveals; no real file carries them, so there was nothing to
copy).

**Mac verification (done 2026-12-04, including the four rebuilt decks' re-export):**
all 24 opened in ProPresenter 22.0.1 with matching slide counts and
exported PNG and JPEG (544 images, counts verified). Findings: Hebrew RTL
correct, Korean Hangul correct, Nashville numbers render, and countdown timer
renders as a static value. **Chord decks:** v1 renders showed no chord
symbols (`chord_pro` display was disabled in three of the four files);
the files were fixed 2026-12-05 (display enabled, notation kept) and
re-exported 2026-12-22. Chord symbols now render and were visually
verified (Amazing Grace G/G7/C/D/Em above the lyrics; jazz chord-only
slides show Cmaj7 Am7 Dm7 G7 etc. instead of black frames; dense verse
shows key-of-A chords after the modulation). **Shapes-showcase:** v1 rendered all 12 shapes
as ellipses (cloned donor geometry; see the row above); v2 rebuilt with
genuine geometry and re-exported 2026-12-04, fix visually verified. The
same defect was found in `kids-creation-story.pro`, `kids-memory-verse.pro`,
and `layered-overlap-stress.pro`; all three were rebuilt with genuine
geometry 2026-12-04 (v1s backed up) and re-exported the same evening.
`layered-overlap-stress`
is expected to render the same 12 bare gradients as v1, since its
full-frame Background element covers the shapes.

## Manifest columns

`filename` (relative to `files/`) · `category` · `format` · `slides` ·
`size_bytes` · `sha256` · `propresenter_version` · `platform` ·
`source_name` · `source_url` (exact download URL) · `source_page` ·
`retrieved` · `challenge` (unified score + what makes it hard).

## Method records

`sources/` holds the hunt notes, the full scored archive (all 449 files),
the full ranked pool (all 1,888 staged files with unified scores), and the
scoring and selection scripts, so the selection is reproducible and the
rejections are auditable.
