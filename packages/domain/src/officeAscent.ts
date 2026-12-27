/**
 * Where PowerPoint puts the baseline in a line of an imported text box (measured on the 709 slides of the PowerPoint
 * for the web goldens). A line is 1.2 × its size high whatever the font, and the font's own ascent and descent share
 * those 1.2: the baseline is 1.2 × ascent / (ascent + descent) × the size below the line's top. ordo's office line
 * model, LibreOffice's font-independent spacing, puts it a whole size below, 1 to 4 px too low at 1080p.
 *
 * The file's font decides, not the face drawn: an output often draws a stand-in, and the text must sit where the
 * author saw it. So the ratios of the fonts Office decks use are written here, as the fonts' own tables give them.
 */

/**
 * The switch (converter side): on, an imported text box is marked `TextStyle.pptText` and drawn this way. Off: no
 * mark, LibreOffice's baseline. A slide stored before keeps its drawing until a Re-import (`converterVersion`).
 */
export const PPT_TEXT_ON = true;

/**
 * The switch (converter side) of a percentage gap between paragraphs (`a:spcBef`/`a:spcAft` with `a:spcPct`): on, it
 * is a share of the paragraph's line, 1.2 × its largest size, as PowerPoint draws it. Off: of the size alone, as
 * LibreOffice does. Text boxes only: a table's row heights are fitted to LibreOffice's cells (`tables.ts`).
 */
export const GAP_OF_LINE_ON = true;

/** A line's height over its size. */
const LINE = 1.2;

/** [ascent, descent] in ems, of the families drawn with the same metrics. */
const METRICS: readonly (readonly [number, number, readonly string[]])[] = [
  [0.952, 0.269, ['Calibri', 'Calibri Light', 'Carlito', 'Candara', 'Constantia', 'Corbel']],
  [0.905, 0.212, ['Arial', 'Arimo', 'Helvetica', 'Liberation Sans']],
  [0.891, 0.216, ['Times New Roman', 'Tinos', 'Liberation Serif']],
  [0.95, 0.222, ['Cambria']],
  [0.9, 0.25, ['Caladea']],
  [0.833, 0.3, ['Courier New', 'Cousine', 'Liberation Mono']],
  [0.917, 0.219, ['Georgia']],
  [1.005, 0.21, ['Verdana']],
  [1, 0.207, ['Tahoma']],
  [0.939, 0.222, ['Trebuchet MS']],
  [1.079, 0.251, ['Segoe UI']],
  [1.006, 0.22, ['Century Gothic']],
  [1.097, 0.44, ['Lucida Sans Unicode']],
  // Read from copies embedded in decks.
  [0.923, 0.282, ['Book Antiqua']],
  [0.942, 0.232, ['Bookman Old Style']],
  [1.001, 0.111, ['Oh Now!']],
  [1.035, 0.332, ['Boucherie Block']],
  [0.886, 0.332, ['Fave Script Bold Pro']],
  [0.9, 0.3, ['Bebas Neue']],
  [0.789, 0.32, ['Cookie']],
  [1.05, 0.35, ['Poppins', 'Poppins Medium']],
];

/** The baselines, as a share of the size, of fonts whose tables were not at hand: measured on the goldens. */
const MEASURED: readonly (readonly [number, readonly string[]])[] = [
  [0.924, ['Aptos', 'Aptos Display', 'Aptos Narrow']],
  [0.924, ['Garamond']],
  [0.942, ['Gill Sans MT', 'Gill Sans']],
  [0.935, ['Sabon Next LT']],
  [0.938, ['Avenir Next LT Pro']],
  [0.974, ['Century']],
];

/** The baseline of a font not listed. */
const OTHER = 0.96;

const RATIO = new Map([
  ...METRICS.flatMap(([a, d, names]) => names.map((n) => [key(n), (LINE * a) / (a + d)] as const)),
  ...MEASURED.flatMap(([share, names]) => names.map((n) => [key(n), share] as const)),
]);

function key(family: string): string {
  return family.trim().toLowerCase();
}

/** The baseline below the top of a single-spaced line of `family`, as a share of the size. */
export function officeAscent(family: string): number {
  return RATIO.get(key(family)) ?? OTHER;
}
