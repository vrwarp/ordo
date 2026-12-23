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
| `--subset`                                    | Only `SUBSET_DECKS` (`src/reference.ts`), at most 6 slides each unless `--max-slides` says otherwise.  |
| `--decks`, `--slides`                         | Filters. One that names no deck is an error.                                                           |
| `--worst <n>`                                 | How many of the lowest slides get a folder under `worst/` (default 12).                                |
| `--baseline <file>`, `--ratchet`              | Compare; with `--ratchet`, fail on a regression.                                                       |
| `--write-baseline <file>`                     | Write this run's scores. A partial run changes only what it scored.                                    |
| `--max-slide-drop`, `--max-deck-drop`         | SSIM a slide (0.005) and a deck's mean (0.002) may lose.                                               |
| `--max-slide-ink-drop`, `--max-deck-ink-drop` | The same for the ink score (0.03, 0.01).                                                               |
| `--require-gain`                              | Fail unless one of the two means rose.                                                                 |

The run fails (exit 1) when a deck cannot be read, imported or drawn, with or without `--ratchet`.

## Output

- `report.md`: scores, a count of every slide, backdrop colours, fonts, features ranked by ink lost, lowest slides, decks.
- `summary.json`: the same per slide, with the parts of the ink score and the ink box offsets.
- `renders/<deck>/<n>.png`: ordo's drawing. Folder names keep the deck's Unicode name and end in a hash of it.
- `worst/<rank>-…/`: reference, ordo, error and alpha difference in one strip, with the ProPresenter and ordo slides as JSON.
- `baseline.json`: the run in the baseline's format. `ratchet.txt`: the comparison.

## How a slide is compared

1. **The corpus is checked.** The manifest is read as CSV, the `.pro` must have its SHA-256, and the slides imported, decoded
   and exported must be equally many, or the deck fails.
2. **Missing media get ProPresenter's placeholder.** No media came with the corpus. ProPresenter drew a grey placeholder
   for each file it could not find; that picture is taken from a cue that shows nothing else, and given to ordo for every
   missing file. A placeholder that fills the slide then looks the same on both sides and the text over it counts. One that
   is cropped, turned or small is masked (`missing-media`), and the slide is excluded when that is more than half of it, or
   when the document names no file. A slide over a live camera input is excluded (`live-input`).
3. **Masks** clear the same pixels in both pictures: `live-text` (a timer's or clock's box; its text is also left out of
   ordo's drawing), `link-frame` (the olive outline the export draws on every element with a data link, only where that
   colour is on that element's edge) and `effect-hatch` (an element with a background blur, which the export hatches in olive). Olive lines left over are reported.
4. **The backdrop comes off.** PNG exports have no slide colour, so ordo's `bg` object is not drawn. Its colour is compared with
   the JPEG in the 16 px squares where the PNG is empty (`match`, `mismatch`, or `covered` when there are too few).
5. **Scores.** Whole-slide SSIM on a black and a white plate, the lower one; and the ink score below.
6. **Slides with nothing to compare are excluded**: `blank`, `placeholder-only`, `live-text-only`. That needs both sides to be
   empty; if ordo draws something on a slide ProPresenter left blank, the slide is scored, and its ink score is 0.

### Ink score

`src/ink.ts`. Most of a slide is empty, and SSIM averages over all of it. The ink score is a weighted geometric mean of
four measures of what is drawn in either picture:

| Part   | Weight |                                                                                        |
| ------ | ------ | -------------------------------------------------------------------------------------- |
| `tone` | 0.45   | mean colour and alpha per 32 px cell: colour, weight, amount of ink; forgives a few px |
| `iou`  | 0.35   | overlap of the ink, by coverage: bands, solid or hollow, rotation                      |
| `ssim` | 0.15   | 8×8 blocks with structure or a difference: glyph shapes                                |
| `box`  | 0.05   | overlap of the ink's bounding boxes                                                    |

As a guide, from this corpus: above 0.85 the two are hard to tell apart; about 0.6 to 0.8, the right slide a few px off or in a
near face; 0.3 to 0.5, readable but plainly different (a sans for a serif, solid for hollow text); below 0.3, wrong wrapping,
size, or something missing. On an opaque slide, ink is what differs from the slide drawn without its text.

### Fonts

`src/fonts.ts` registers, for every family, weight and slope a run asks for, the file fontconfig has for it, metric-compatible
families included. Families the reference Mac did not have are drawn in Liberation Sans, because ProPresenter drew them in
Helvetica; an output with ordo's own fallback would show Inter. macOS faces with no equal here (Futura, Avenir) are drawn in Inter
and listed in the report: part of their loss is the font's. The other two modes keep registering one regular face per family.

## Baseline

`pro7-reference-baseline.json` has one line of scores per deck, for all slides. Write it from a whole run:

```sh
pnpm --filter @ordo/pro7-fidelity start -- --reference --out /tmp/pro7 --write-baseline tools/pro7-fidelity/pro7-reference-baseline.json
```

After a change that only touches some decks, the same with `--decks` updates only those. Look at the diff: a rewritten baseline
accepts every drop in it.

Each entry carries a fingerprint of the font files that drew the deck. Where they differ from the baseline's (another
distribution's build of Liberation), the deck gets three times the limits and a note. If CI drifts further than that, take
`pro7-reference/baseline.json` from the job's `fidelity-results` artifact for the subset decks.

`pro7-baseline.json` is the synthetic corpus's: `--corpus --write-baseline tools/pro7-fidelity/pro7-baseline.json`.
