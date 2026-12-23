# Fonts in the reference renderings, and the closest Google Fonts

For agents working on ProPresenter import fidelity. It answers one question: **which font did the Mac
actually draw in `../renderings/`, and which freely licensed font comes closest to it?**

- `font-matches.csv`: one row per font, bold/italic and script found in the 104 files. The rows cover all
  2,397 text boxes that contain text.
- `comparison.png`: the rendering, the match and today's stand-in side by side (14 of the pairs).
- `files/<family>/`: the matched fonts, unmodified from
  [google/fonts](https://github.com/google/fonts) (downloaded 2026-12-23), each with its `OFL.txt`.

## Read this first

1. **The font a file names is often not the font in the picture.** The Mac lacked 15 of the named fonts
   (TeX Gyre Adventor, Yu Gothic UI, Bebas Neue, BRONSON, Futura BT, the VMC fonts and others) and
   ProPresenter drew them in **Helvetica**. About 1,180 boxes are like this (`font_was_on_mac` = `no`).
   Compare them with Liberation Sans, not with the named font.
2. **A substituted font is bold only when the RTF says `\b`**, whatever its name says:
   `VMC-Builder-BoldRegular` without `\b` is drawn in regular Helvetica.
3. **These matches reproduce the renderings. They are not advice for a church's screens.** A church that
   owns TeX Gyre Adventor sees TeX Gyre Adventor. An import must keep the file's own font name and use
   a stand-in only when that font is missing.
4. **The product uses some of these matches, chosen again by drawing** ("What the product uses" below). Its table is
   `FONT_MATCHES` in `packages/domain/src/standins.ts`. The hub downloads the files from Google Fonts, or has them itself
   where Google Fonts lacks the font (`apps/hub/assets/match-fonts`). Nothing in the product reads this folder.

## Closest by width and shape

Width error is the mean line-width error at the same font size. Overlap is how much of each word's ink
coincides with the rendering; even a font with identical widths only reaches about 0.75 to 0.85 here.

| Drawn by the Mac | Closest Google font | Width error (today's stand-in) | Overlap (today's) | Confidence |
|---|---|---|---|---|
| Comic Sans MS Bold | Comic Relief 700 | 0.2 % (2.6 %) | .85 (.54) | high |
| Georgia | Gelasio 400 | 0.2 % (1.0 %) | .81 (.39) | medium-high, 1 line |
| Avenir Book | Geom **300** | 0.9 % (3.3 %) | .66 (.49) | high, but capitals only |
| Avenir Black | Kumbh Sans 800 | 0.8 % (1.2 %) | .83 (.65) | low-medium, 1 slide |
| Futura Medium | Jost **600** | 2.0 % (3.7 %) | .68 (.45) | medium |
| Futura Bold | Poppins 800 | 5.0 % (6.6 %) | .63 (.46) | medium |
| Century Gothic Bold | Momo Trust Sans **600** | 1.5 % (2.1 %) | .69 (.63) | medium |
| Apple SD Gothic Neo Bold (Korean) | Asta Sans 700 | 1.4 % (6.2 %) | .80 (.58) | high |
| Arial Bold, Hebrew letters | Secular One 400, or Rubik 500 | 1.6 % / 1.0 % (9.9 %) | .73 / .66 (.43) | medium-high |
| Arial, Arabic letters | Mirza 400 | 2.6 % (8.7 %) | .35 (.32) | widths only |
| Helvetica Neue, regular and bold | none better: keep Liberation Sans (= Arimo) | 0.9 %, 0.7 % | .74, .67 | high, medium |
| Helvetica, and every font the Mac lacked | Liberation Sans (= Arimo) | 0.2 % (bold) | | high |
| Arial, Latin letters | Liberation Sans (= Arimo) | 0.1 % | .79 | high |
| Times New Roman | Liberation Serif (= Tinos) | 0.1 % bold, 0.3 % regular | .79, .70 | high |

Helvetica Neue Light, Light Italic, Thin and UltraLight are in the CSV. They rest on one to three lines each,
and UltraLight has no good match.

## What the product uses

The picks above compare single lines of text. On 2026-12-23 the candidates were also drawn by ordo itself, with whole slides
compared with ProPresenter's (the ink score of `tools/pro7-fidelity`, 100 = identical, over the slides that use the face).
That is what a church sees, wrapping, size and stroke included, so it decided:

| Missing font | Before | The product's match | Others tried | Slides |
|---|---|---|---|---|
| Avenir Book | 88.6 | **Geom 300: 92.7** | Lato 400 90.4 | 162 |
| Avenir Black | 65.1 | **Nunito Sans 800: 74.6** | Kumbh Sans 800 80.9, 700 76.7; Geom 700 77.0, 800 66.4 | 1 |
| Avenir Heavy | 69.6 | **Nunito Sans 800: 67.4** | Kumbh Sans 800 59.4, 700 59.5; Geom 700 57.4, 800 57.8 | 3 |
| Futura Medium | 43.1 | **Jost 500: 65.0** | Jost 600 58.9, 400 44.3 | 15 |
| Futura Bold | 41.9 | **Poppins 800: 52.2** | Poppins 700 48.1, 600 42.9; Jost 800 44.1, 700 41.9 | 5 |
| Comic Sans MS Bold | 62.6 | **Comic Relief 700: 89.7** | | 26 |
| Apple SD Gothic Neo Bold | 46.2 | **Asta Sans 700: 65.5** | | 18 |
| Georgia | 75.1 | **Gelasio 400: 86.7** | | 1 |
| Century Gothic Bold | 65.1 | **TeX Gyre Adventor Bold: 83.4**, comes with ordo | Momo Trust Sans 700 66.2, 600 65.5; four others lower | 4 |

The product's column was measured again with all its matches in one run. The 11 slides with both Futura faces, left out
above, went from 77.5 to 81.0.

Where it differs from the first table:

- **Futura Medium is Jost 500, not 600.** 600 has the nearer widths, 500 the truer stroke, and on whole
  slides the stroke counts more.
- **Avenir's heavy weights are Nunito Sans 800, not Kumbh Sans 800.** One face serves Heavy and Black. Kumbh Sans is best for
  Black (1 slide) and much worse than Liberation Sans for Heavy (3 slides). Nunito Sans gains on Black and loses little on
  Heavy. Without a heavy face the browser would thicken Geom 300.
- **Century Gothic is TeX Gyre Adventor,** which Google Fonts lacks, so its files come with ordo. Each of the four slides
  gained; Google Fonts' best gained one point in the mean.
- **Not measured, taken because the family's other weight was:** Comic Relief 400, Asta Sans 400, Gelasio 700 and
  TeX Gyre Adventor Regular for Century Gothic.
- **Not used:** the Hebrew, Arabic and Helvetica Neue Light rows.

Four of the nine rows rest on one to four slides.

### Matches without a score

Three more families have a match whose files come with ordo. **None of them has a score, and none can get one here: the Mac
that drew the reference pictures lacked all three fonts and drew Helvetica** ("Read this first", 1). Against these pictures
the right font would score *lower* than Liberation Sans. A lower score of a deck with such a match switched on is therefore
no fault, and `tools/pro7-fidelity --extra-faces` cannot judge them.

| Missing font | The product's match | Why |
|---|---|---|
| TeX Gyre Adventor | TeX Gyre Adventor Regular and Bold | it is the font itself |
| Bebas Neue Book | Bebas Neue Book, for bold text too | it is the font itself, for text whose family really is Bebas Neue Book; no deck here asks for it (below). It has no bold, and its one face under both weights keeps a browser from thickening it |
| Yu Gothic UI | Selawik Regular; Selawik Semibold for bold | judged by eye from pictures of the font: its Latin letters are Segoe UI's, its bold Segoe UI Semibold's, and Selawik is the free font with Segoe UI's widths. Its Japanese is not covered |

**The three decks with `BebasNeueBook` in `font-matches.csv` do not use the Bebas Neue Book match.** The name stands only in
the font table of their RTF. The text's own attributes say `BebasNeueBold`, family `Bebas Neue`, bold, so the import makes
them Bebas Neue 700. That family is on Google Fonts, and the import card offers its download. Google's one weight says 400
but is the old Bold (the same stems, widths within 0.5 %), so the hub stores it as 700 and a browser does not thicken it.

The matches change nothing for a church that never had the font and is used to Helvetica: like every match, they are added only
when asked for.

## Traps when using them

- **Use one static file per weight.** The variable files here (`Geom[wght].ttf`) are for looking at. Registered as one face,
  such a file is drawn at the weight it is labelled with: Geom registered as Avenir 400 comes out as Geom 400, not the 300 that
  matches. Google's CSS sets the same trap: asked for two weights (`family=Geom:wght@300;800`) it returns one variable
  file for both; asked for one (`family=Geom:wght@300`), a static file. So ask for each weight by itself.
  `tools/pro7-fidelity --extra-faces` refuses a variable font.
- **Map weights explicitly.** The matching weight is often not the one the name suggests: Avenir Book is
  Geom 300; by width, Futura Medium is Jost 600 and Century Gothic Bold is Momo Trust Sans 600.
- **Hebrew order.** Liberation Sans has its own Hebrew letters, about 10 % too wide. A better Hebrew font
  only works if it comes before Liberation Sans in the fallback list.
- **Secular One has one weight, labelled 400, that already looks bold.** Asking for bold may add fake bold.
  Rubik avoids that.
- **Avenir Book was only ever drawn in capitals.** Its lowercase is untested. Lato 400 (`files/lato`) is the
  runner-up: same overlap, 1.5 % narrow, 7 changed line breaks against Geom's 4 in 158 boxes (Liberation
  Sans: 13).
- **Futura.** Jost 500 has the truer stroke but runs 3.6 % narrow; drawn on whole slides it wins. For Futura Bold in
  capitals Jost 800 is closer than Poppins; in lowercase its letters are too small.
- **Century Gothic:** URW Gothic Demi is far closer (0.4 %, overlap .80) than anything on Google Fonts. TeX Gyre Adventor,
  which the product uses, is based on it; its files are in `apps/hub/assets/match-fonts`, not here.
- **Arabic:** no Google font has the right letter shapes. Mirza gives the right widths, and 8 of 40 verses
  break differently against 33 with Noto Naskh Arabic. The full stop on the other side is not a font matter:
  it is an accepted difference (`docs/design/20-importers.md`).
- **Never drawn here:** regular Century Gothic and regular Comic Sans. Comic Relief 400 is stored as the
  natural choice for the latter, unmeasured; the product uses it.
- **Tinos is not stored**, because Google publishes no licence file beside it. Use Liberation Serif, the
  same design (Debian/Ubuntu `fonts-liberation2`).

## How it was measured

1. Each text box was read from the `.pro` file (RTF font, size, tracking, capitals) and its lines cut out of the
   PNG by colour.
2. The same words were shaped with HarfBuzz in every candidate at the same size, with no scaling.
3. The Google catalogue was screened by line width (about 5,750 upright family and weight combinations), and the
   best were compared with the pixels by whole-word overlap, height and stroke. Hebrew, Arabic and Korean
   candidates were the families tagged with that script.
4. A second pass measured the lines again with separate code. Where there were enough lines it chose on half of
   the decks and tested on the other half, and it replaced three of the first picks.
5. Ink scores: `tools/pro7-fidelity` drew the reference decks with a static file of each candidate under the missing font's
   name (its `--extra-faces` option; Century Gothic's with the very file the hub has). The candidates were chosen and scored on the same slides.

Limits: one Mac, ProPresenter 22.0.1. Which face macOS used for the Hebrew and Arabic letters is inferred from line
height and shape. Some Helvetica substitutions were judged by eye; the CSV notes say which.

## CSV columns

| Column | Meaning |
|---|---|
| `font_in_file`, `rtf_bold`, `rtf_italic`, `script` | what the RTF asks for |
| `boxes`, `decks` | how often, among boxes that contain text |
| `drawn_by_mac`, `font_was_on_mac` | what the rendering shows |
| `match_family`, `match_weight`, `match_file` | the closest font; empty when none is proven or stored |
| `width_error_pct`, `width_scatter_pct` | mean error, and spread left after removing the average ratio |
| `stand_in_*` | the same for the stand-in at the time (December 2026) |
| `overlap`, `stand_in_overlap` | whole-word ink overlap, 1 = identical |
| `confidence`, `note` | how far to trust the row, and why |
| `product_match` | what the product draws the font with, once a user adds the match; empty = not considered |
| `ink_stand_in`, `ink_product_match`, `ink_slides` | ink score of whole slides with the stand-in and with that match and how many slides; empty for a match without a score (above) |

An empty number means it was not measured.
