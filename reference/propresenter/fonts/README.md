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
4. **Nothing in the product reads this folder.** Whether to adopt a match in the importer
   (`standInsOf` in `packages/importers/src/fontname.ts`) or in `tools/pro7-fidelity` is a separate decision.

## Matches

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

## Traps when using them

- **Map weights explicitly.** The matching weight is often not the one the name suggests: Avenir Book is
  Geom 300, Futura Medium is Jost 600, Century Gothic Bold is Momo Trust Sans 600.
- **Hebrew order.** Liberation Sans has its own Hebrew letters, about 10 % too wide. A better Hebrew font
  only works if it comes before Liberation Sans in the fallback list.
- **Secular One has one weight, labelled 400, that already looks bold.** Asking for bold may add fake bold.
  Rubik avoids that.
- **Avenir Book was only ever drawn in capitals.** Its lowercase is untested. Lato 400 (`files/lato`) is the
  runner-up: same overlap, 1.5 % narrow, 7 changed line breaks against Geom's 4 in 158 boxes (Liberation
  Sans: 13).
- **Futura.** Jost 500 has the truer stroke but runs 3.6 % narrow. For Futura Bold in capitals Jost 800 is
  closer than Poppins; in lowercase its letters are too small.
- **Century Gothic:** URW Gothic Demi is far closer (0.4 %, overlap .80) but is not on Google Fonts, so it is
  not stored here.
- **Arabic:** no Google font has the right letter shapes. Mirza gives the right widths, and 8 of 40 verses
  break differently against 33 with Noto Naskh Arabic. The full stop on the other side is not a font matter:
  it is an accepted difference (`docs/design/20-importers.md`).
- **Never drawn here:** regular Century Gothic and regular Comic Sans. Comic Relief 400 is stored as the
  natural choice for the latter, unmeasured.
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

An empty number means it was not measured.
