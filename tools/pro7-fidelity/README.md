# ProPresenter 7 fidelity

Imports `.pro` files with `@ordo/importers`, draws the slides with `@ordo/renderer` in headless Chromium, and scores them
against pictures of what they should look like. There are three sources of pictures, one run each:

| Mode                 | Decks                               | Pictures                                   | Says                                    |
| -------------------- | ----------------------------------- | ------------------------------------------ | --------------------------------------- |
| `--corpus` (default) | 5 built in code                     | computed from ordo's own drawing rules     | nothing regressed                       |
| `--sample-dir <dir>` | an exported `.proPlaylist` bundle   | its PNGs                                   | how a library of yours fares            |
| `--reference [dir]`  | `reference/propresenter`, 104 decks | ProPresenter 22's own PNG and JPEG exports | how close the import is to ProPresenter |

```sh
# The whole reference corpus.
pnpm --filter @ordo/pro7-fidelity start -- --reference --out /tmp/pro7

# One deck, or a few slides of it. A token matches any part of a deck's name; it cannot hold a comma.
pnpm --filter @ordo/pro7-fidelity start -- --reference --decks "Nadie Como" --out /tmp/pro7
pnpm --filter @ordo/pro7-fidelity start -- --reference --slides "Nadie Como:1-4,9" --out /tmp/pro7

# A quick look at everything; what CI runs.
pnpm --filter @ordo/pro7-fidelity start -- --reference --max-slides 3
pnpm --filter @ordo/pro7-fidelity start -- --reference --subset --baseline tools/pro7-fidelity/pro7-reference-baseline.json --ratchet
```

Paths are relative to where `pnpm` was started. Needs fontconfig (`fc-match`), the fonts of CI's fidelity job
(`.github/workflows/ci.yml`) and Playwright's Chromium.

## Options of the reference mode

| Option                                        |                                                                                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `--jobs <n>`                                  | Worker processes, each with its own browser. Default: CPUs − 1, at most 8.                             |
| `--max-slides <n>`                            | At most n slides a deck, spread evenly, the same ones every time. The rest are counted as not sampled. |
| `--subset`                                    | Only the slides of `SUBSET` (`src/reference.ts`), one or more for each defect the corpus showed.       |
| `--decks`, `--slides`                         | Filters. One that names no deck is an error.                                                           |
| `--worst <n>`                                 | How many of the lowest slides get a folder under `worst/` (default 12).                                |
| `--baseline <file>`, `--ratchet`              | Compare; with `--ratchet`, fail on a regression.                                                       |
| `--write-baseline <file>`                     | Write this run's scores. A partial run changes only what it scored.                                    |
| `--max-slide-drop`, `--max-deck-drop`         | SSIM a slide (0.005) and a deck's mean (0.002) may lose.                                               |
| `--max-slide-ink-drop`, `--max-deck-ink-drop` | The same for the ink score (0.03, 0.01).                                                               |
| `--require-gain`                              | Fail unless one of the two means rose.                                                                 |
| `--extra-faces <json>`                        | Draw families with faces you name, to try a font (below). Refuses `--write-baseline`.                  |

The run fails (exit 1) when a deck cannot be read, imported or drawn, with or without `--ratchet`.

## Output

- `report.md`: scores, a count of every slide, backdrop colors, fonts, features ranked by ink lost, lowest slides, decks.
- `summary.json`: the same per slide, with the parts of the ink score and the ink box offsets.
- `renders/<deck>/<n>.png`: ordo's drawing. Folder names keep the deck's Unicode name and end in a hash of it.
- `worst/<rank>-…/`: reference, ordo, error and alpha difference in one strip, with the ProPresenter and ordo slides as JSON.
- `baseline.json`: the run in the baseline's format. `ratchet.txt`: the comparison.

## How a slide is compared

1. **The corpus is checked.** The manifest is read as CSV, the `.pro` must have its SHA-256, and the slides imported, decoded
   and exported must be equally many, or the deck fails.
2. **Missing media get ProPresenter's placeholder.** No media came with the corpus. ProPresenter drew a gray placeholder
   for each file it could not find; that picture is taken from a cue that shows nothing else, and given to ordo for every
   missing file. A placeholder that fills the slide then looks the same on both sides and the text over it counts. One that
   is cropped, turned or small is masked (`missing-media`), and the slide is excluded when that is more than half of it, or
   when the document names no file. A slide over a live camera input is excluded (`live-input`).
3. **Masks** clear the same pixels in both pictures: `live-text` (a timer's or clock's box; its text is also left out of
   ordo's drawing), `link-frame` (the olive outline the export draws on every element with a data link, only where that
   color is on that element's edge) and `effect-hatch` (an element with a background blur, which the export hatches in olive). Olive lines left over are reported.
4. **The backdrop comes off.** PNG exports have no slide color, so ordo's `bg` object is not drawn. Its color is compared with
   the JPEG in the 16 px squares where the PNG is empty (`match`, `mismatch`, or `covered` when there are too few).
5. **Scores.** Whole-slide SSIM on a black and a white plate, the lower one; and the ink score below.
6. **Slides with nothing to compare are excluded**: `blank`, `placeholder-only`, `live-text-only`. That needs both sides to be
   empty; if ordo draws something on a slide ProPresenter left blank, the slide is scored, and its ink score is 0.

### Ink score

`src/ink.ts`. Most of a slide is empty, and SSIM averages over all of it. The ink score is a weighted geometric mean of
four measures of what is drawn in either picture:

| Part   | Weight |                                                                                      |
| ------ | ------ | ------------------------------------------------------------------------------------ |
| `tone` | 0.45   | mean color and alpha per 32 px cell: color, weight, amount of ink; forgives a few px |
| `iou`  | 0.35   | overlap of the ink, by coverage: bands, solid or hollow, rotation                    |
| `ssim` | 0.15   | 8×8 blocks with structure or a difference: glyph shapes                              |
| `box`  | 0.05   | overlap of the ink's bounding boxes                                                  |

As a guide, from this corpus: above 0.85 the two are hard to tell apart; about 0.6 to 0.8, the right slide a few px off or in a
near face; 0.3 to 0.5, readable but plainly different (a sans for a serif, solid for hollow text); below 0.3, wrong wrapping,
size, or something missing. On an opaque slide, ink is what differs from the slide drawn without its text: by 24 of 255, or,
where nothing on the slide differs by more than a little (dark blue text on the dark placeholder), by a quarter of the most
there is. A placeholder's own edges, a fraction of a pixel to the side, are not ink.

### Accepted differences

`src/accepted.ts` lists where ordo departs from ProPresenter on purpose, with the reason. A slide with one is still drawn and
scored, but counted apart: it is in none of the means, feature costs and lists of lowest slides, and has its own table.

| Reason         | What                                                                             | Found by                                                   |
| -------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `rtl-base`     | Arabic or Hebrew without `\rtlpar`; ProPresenter puts its full stop on the right | the text: only where the direction moves something         |
| `overflow-cut` | text that does not fit, which ProPresenter cuts at its box and ordo shows whole  | the box, and both pictures: only the reference stops there |
| `chords`       | a chord chart; ordo draws no chords                                              | `chordPro` and chords in the text                          |

A backdrop has one of its own, which leaves the slide's scores where they are: `seeThrough`, a slide color stored without an
alpha, which ordo leaves see-through although the JPEG has it solid (design/20 "Missing values" says why). It is told from the
document and the JPEG (`acceptSeeThrough`): ordo draws no backdrop, and the JPEG is exactly the stored color.

Do not add one for a defect. A box whose text ordo draws too large is not `overflow-cut`, since the reference does not end
at its edge.

### Fonts

`src/fonts.ts` gives the page the faces an output would have. A family is registered only as itself, and only if the
reference Mac had it. For any other, Helvetica included, the renderer goes through the style's `fallbackFonts`, which the
importer writes, as on an output; the tool never puts a face in the place of a wrong or missing fallback. What it finds wrong is under "Fonts the import got wrong", and fails the ratchet:

- a family without a registered face, own or fallback;
- a family drawn in other widths than its own, though this machine has a metric-compatible face for it;
- a family that is in neither `MAC_FAMILIES` nor `MISSING_ON_MAC`: a new deck, or a name the importer read wrong. Look at
  the reference before adding it to one of them.

Bold is drawn only where the importer says so. macOS faces with no equal here (Futura, Avenir) are listed in the report:
part of their loss is the font's. The other two modes keep registering one regular face per family.

### Trying a font

`--extra-faces` measures what a font match would do (`FONT_MATCHES` in `packages/domain/src/standins.ts`). The file is a list
of faces, each registered under the name of the family it would draw; `file` is absolute or relative to the list:

```json
[{ "family": "Avenir", "weight": 400, "style": "normal", "file": "fonts/Geom-300.ttf" }]
```

`unicodeRange` (CSS) is optional and keeps a face to some characters. A deck gets the faces of the families its text asks
for, beside those the machine has, marked as another family's (`substitute`), as the product marks a match. Compare the
`summary.json` of two runs, one without the option. The families stay in the report's list of substituted ones, the decks'
fingerprints change, and `--write-baseline` is refused: a baseline says what the import draws by itself.

It can judge a face only where the reference Mac had the font. It lacked TeX Gyre Adventor and Yu Gothic UI and drew
Helvetica, so the product's matches for these two would score lower than the import draws by itself: leave them out of such
a run. The match of Bebas Neue Book would change nothing: the decks with that name in their RTF ask for Bebas Neue
(`reference/propresenter/fonts/README.md`, "Matches without a score"). The files of the matches that come with ordo,
Century Gothic's among them, are in `apps/hub/assets/match-fonts`.

Use one static file per weight. A variable font is refused: it is drawn at the weight it is registered with, so Geom as
Avenir 400 would be Geom 400 and not 300.

## Baseline

`pro7-reference-baseline.json` has one line of scores per deck, for all slides. Write it from a whole run:

```sh
pnpm --filter @ordo/pro7-fidelity start -- --reference --out /tmp/pro7 --write-baseline tools/pro7-fidelity/pro7-reference-baseline.json
```

After a change that only touches some decks, the same with `--decks` updates only those. Look at the diff: a rewritten baseline
accepts every drop in it.

An entry is `<slide>:<SSIM>/<ink>` in ten-thousandths, with `~<reason>` for an accepted difference. Those are compared with
the same limits, in their own group. A slide stays in the group the baseline has it in, so a defect that comes to look like an
accepted difference still counts as a drop; the log notes the change.

### Other fonts

Each deck carries a fingerprint of what drew it: a hash of the glyph outlines and widths, so that a rebuilt package with the
same glyphs is no change, and the browser's major version. Where it differs from the baseline's, the deck gets three times the
limits and a note with both. That alone would let a real regression through on a machine where every deck differs, so the mean
over all decks has the plain limits whatever the fonts, more than half of the decks differing is noted, and a run without
Liberation Sans, Liberation Serif or Inter stops.

CI installs its fonts from Ubuntu 24.04. A machine with the same packages gives the same fingerprints for the subset; without
`fonts-noto-core` it differs for Arabic and Hebrew only, which the subset leaves out. So write the baseline on Ubuntu 24.04
with the fonts of `ci.yml` and the Chromium that the repository's Playwright pins (`browserVersion` in its `browsers.json`):
another one put in its place spaces letters differently, which moved three decks past the limits. If CI still differs, its scores are in the job's
`pro7-reference-scores` artifact, from passing runs too: take the subset decks' lines from its `baseline.json`
(those hold the subset's slides alone; the decks' other slides are then without a baseline). Do that for a
change of fonts or browser only, never to pass a drop that the log does not put down to one.

`pro7-baseline.json` is the synthetic corpus's: `--corpus --write-baseline tools/pro7-fidelity/pro7-baseline.json`.
