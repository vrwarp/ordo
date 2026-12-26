# Research notes: how this corpus was sourced

Every file in `../files/` is logged in `../manifest.csv` / `../manifest.json`
with its exact download URL (`source_url`), the landing page it came from
(`source_page`, when applicable), retrieval date, size, SHA-256, slide count,
and features detected by inspecting the PPTX package contents.

## Sources used (all direct downloads, no sign-ins)

| Source | How obtained | Files |
|---|---|---|
| soundteaching.org (West Side church of Christ sermon archive) | WordPress REST API (`/wp-json/wp/v2/posts`); extracted `/ppt/*.pptx` links from post content; full harvested link list in `soundteaching-links.json` (46 links) | 45 sermon decks (including "Our God") |
| chaseteam.org (St Andrew's) | Direct links from the church's templates page | 2 service templates (8 + 27 slides) |
| lifelongfaith.com (Virtual VBS) | Direct links from the Virtual VBS hub page | 4 VBS closing-prayer decks |
| scanny/python-pptx (GitHub, commit 278b47b1) | `git clone --depth 1`, selected fixtures from `features/steps/test_files/` etc. | 32 fixtures (charts, OLE, movie, freeform, groups, tables, masters…) |
| apache/poi (GitHub, branch `trunk`, HEAD c59c219f at retrieval) | Raw downloads from `test-data/slideshow/` (95 `.pptx` files exist there; 17 selected) | 17 (EmbeddedVideo, EmbeddedAudio, SmartArt ×3, charts ×4, comments, custom geometry, Japanese text, 2 real-world decks…) |
| LibreOffice/core (GitHub, branch `master`) | Raw downloads from `sd/qa/unit/data/pptx/` (418 `.pptx` files exist there; 15 selected) | 15 (SmartArt layouts ×5, animated SmartArt ×2, video loop/mute, modern comments, OLE, WordArt 3D…) |
| example-file.com | Direct CDN sample | 1 generic deck |

**Attempted but excluded (sample-files.com):** its PPTX page advertises
multimedia, animations, charts, and basic decks, but a full browser investigation
confirmed the Download buttons are dead placeholder links (`href="#"`) and the
`.pptx` files are not hosted anywhere on the site (its PDF and DOCX downloads do
work; the PPTX page was never wired up). Nothing was taken from this site.

## Known gaps and backfill options

- **SlideShare / Scribd / SlideServe church decks (100 researched candidates):**
  sermon, worship-lyrics, Sunday school, youth, missions, Christmas/Advent/Easter,
  sacraments, and VBS decks. These are hosted as "Download as PPTX" pages, but downloads
  are account-gated (SlideShare and Scribd) or button-flow downloads (SlideServe), so
  they were **not** included; no file in this corpus lacks a direct provenance URL.
  If more church variety is needed, SlideServe is the least-gated next step.
- **soundteaching.org failures:** `Hammock7.pptx` and `Anger.pptx` returned 404 and
  were excluded. The 46-link harvest is saved for future expansion; the site adds
  new sermon decks regularly (posts API pages beyond 5 were not harvested).
- **Expansion reservoirs (verified to exist, not fully tapped):**
  Apache POI `test-data/slideshow` (78 more `.pptx` files, including clusterfuzz-minimized
  malformed files that were excluded as poor goldens), LibreOffice
  `sd/qa/unit/data/pptx` (403 more), jgm/pandoc `test/pptx/`, Apache Tika
  test-documents, Aspose.Slides example repos, and Showeet's 130-layout SmartArt
  collection (single large PPTX behind a download page).
- **Traps avoided:** many church "PPTX" search results are actually PDFs
  (URLs ending `.pptx.pdf` on Squarespace and church sites) and legacy `.ppt`
  files (for example, the bibletruths.net sermon index). All were excluded; every corpus file
  was verified as a real OOXML package (`[Content_Types].xml` present).
- **Feature rarity:** genuine embedded-video decks are scarce in the wild;
  this corpus has 3 (POI EmbeddedVideo, LibreOffice video-loop-mute, and
  the python-pptx movie fixture).
  No public direct-download deck with a 3D `.glb` model or ink annotations
  was found; LibreOffice's folder and the `ibis-office` benchmark repo are
  the most promising leads for those two features.
