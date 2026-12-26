# PPTX goldens corpus

115 real-world and test-fixture PowerPoint (`.pptx`) files (717 slides, ~131 MB) collected to generate goldens for a PPTX renderer. Most come from church settings, paired with 46 edge-case fixtures that test harder renderer features.

## Provenance

`manifest.csv` and `manifest.json` are the source of truth, with one row per file:

| Column | Meaning |
|---|---|
| `filename`, `category` | File under `files/<category>/` |
| `topic` | Sermon title or fixture purpose |
| `source_name`, `source_url` | Exact URL the file was downloaded from |
| `source_page` | Landing or archive page where the file was found (when applicable) |
| `retrieved` | Download date |
| `size_bytes`, `sha256` | Integrity (all verified against disk after download) |
| `valid_pptx` | Package contains `[Content_Types].xml` (all 115 = True) |
| `slides` | Slide count from package contents |
| `features` | Detected by inspecting package parts (media, diagrams, charts, embeddings, and more) |

## Layout

```
files/church/       51 decks
files/edge-cases/   46 decks
files/general/      18 decks
manifest.csv / manifest.json
corpus.py           validator + feature detector + manifest writer
sources/            research notes, harvested link lists, python-pptx clone
```

## Contents at a glance

**Church (51):** 45 sermon decks from soundteaching.org (West Side church of Christ; series by several preachers, including two with embedded fonts, one with SmartArt, and one with a table), 2 St Andrew's service templates (chaseteam.org, 8 and 27 slides), and 4 Vacation Bible School prayer decks (lifelongfaith.com).

**Edge cases (46):** From Apache POI `test-data/slideshow`, LibreOffice `sd/qa/unit/data/pptx`, and python-pptx fixtures:

- Embedded video ×3 (including loop and mute properties), embedded audio ×2
- SmartArt ×15 (org chart, cycle matrix, image strip, chevron, process, rotated text, and two animated-SmartArt decks)
- Charts ×11 (bar, line, pie, radar, scatter, and chart fixtures)
- OLE embeddings ×16 (including chart data workbooks and standalone OLE objects)
- Tables ×11, comments ×2 (including modern comments), embedded fonts ×6
- A `.pptx` containing a VBA project, Japanese text, custom geometry (48-slide deck), WordArt 3D, freeform shapes, grouped shapes, connectors, an embedded presentation, a zero-slide deck, and a missing-relationships deck

**General (18):** Text, shape, and image fixtures, slide masters and layouts, speaker notes, backgrounds, a university geometry lecture (14 slides), a security conference talk (23 slides), and sample decks.

**Feature totals across the corpus:** animation timing ×58, transitions ×41, speaker notes ×25, images ×71, plus the edge features above.

## Known gaps

- No deck with a 3D model (`.glb`) or ink annotations; no public direct-download source was found. See `sources/RESEARCH-NOTES.md` for leads.
- Church decks from SlideShare and Scribd were researched (100 candidates) but are account-gated, so they were excluded rather than scraped. Details and expansion reservoirs (POI has 78 more files, LibreOffice 403 more) are in `sources/RESEARCH-NOTES.md`.
- sample-files.com's advertised PPTX samples turned out to be dead placeholder links; nothing was taken from that site.

## PowerPoint web renderings (goldens)

Every deck was also opened in PowerPoint on the web (free Microsoft account) and exported via File → Export → "Export to images", producing one JPEG per slide (1280×720 for 16:9 decks, 960×720 for 4:3; PowerPoint web offers no PNG option and no resolution choice). Images live in `renderings/<category>/<deck>/slide-NN.jpg`. `renderings-manifest.csv` pairs each deck with its image count and status:

- `rendered` (107 decks): exported normally.
- `repaired_view` (3): PowerPoint web repaired the file on open and exported from the repaired read-only view; images show the repaired interpretation.
- `zero_slides` (5): decks with no slides; PowerPoint web opens them empty with export disabled, so there is nothing to render.

Totals: 717 images for 717 slides (the whole corpus is rendered). Every rendered deck's image count was verified against `manifest.csv`. Animations, transitions, audio, and video are not captured; stills only, as expected.

Excluded after collection: `poi-keyframes.pptx` (Apache POI fixture with an embedded VBA macro project) was removed from the corpus entirely on 2026-11-10 at the owner's decision, because PowerPoint web refuses to open macro-carrying files, leaving it with no official rendering.
