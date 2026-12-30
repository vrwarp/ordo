import type { FaceMetrics } from '../metrics.ts';
import type { Emu } from '../ir.ts';
import { EMU_PER_MM100 } from './units.ts';

/*
 * LibreOffice's line heights and font sizes in a cell.
 */

/**
 * How LibreOffice 24.2 spaces a cell's lines when it sizes a table's rows (`Cell::getMinimumHeight`, the
 * draw outliner's `GetTextHeight`; measured with the table probe deck,
 * `tools/pptx-fidelity/src/table-probe.ts`):
 * - 'independent': font-independent line spacing, 1.2 × the font height in 1/100 mm, rounded
 *   (`ImplCalculateFontIndependentLineSpacing`; the probe's 9 and 14 pt rows, 1, 3 and 7 lines, are 382 and
 *   593 a line, where truncating gives 381 and 592). The draw outliner is left in this mode by a text shape
 *   that grew to its text (its own `a:spAutoFit`, with text) earlier on the same slide, and the table's
 *   rows are measured in it: any face, any size.
 * - 'font': the face's ascent and descent at the reference device (600 dpi: the font's pixel height
 *   rounded, then each of ascent and descent rounded), back in 1/100 mm as the larger of the two
 *   conversions VCL makes: each converted and added, or their sum converted (its font metric's line
 *   height). The table probe's rows need both: 9 pt Carlito is 71 + 20 px, 301 + 85 = 386 (the sum
 *   converted, 385); 10 pt is 79 + 22 px, 101 px = 428 (converted apart, 334 + 93 = 427: the 1000 Years
 *   chart's eleven row rules need 428), 18 pt 775 (not 774), 8 pt Liberation Sans 318 (not 317), 6 pt 238
 *   (not 237). Carlito 1.215-1.229 × the size, Liberation Sans 1.11-1.13. Otherwise.
 * Either way the cell's text is drawn with the face's own line height (the second), so text in a row
 * measured 'independent' runs into the cell's margins.
 */
export type LoLines = 'independent' | 'font';

/** 1/100 mm per point. */
const MM100_PER_PT = 2540 / 72;

/** LibreOffice's reference device for text layout, in dots per inch (sd `RefDevMode::Dpi600`). */
const LO_REF_DPI = 600;

/** A size or length in points as LibreOffice stores it: 1/100 mm, rounded. */
export const mm100 = (pt: number) => Math.round(pt * MM100_PER_PT);

/**
 * The size LibreOffice lays text out at: the font's height at its 600 dpi reference device, in whole pixels
 * (1/100 mm, then pixels, rounded). Its line widths are the kerned advances at this size: 14 pt is 117 px,
 * 0.27 % wider than 14 pt, and 9.5 pt is 79 px, 0.17 % narrower (measured: a 14 pt header of 901.2 pt of
 * advances, 899.2 kerned, is 901.5 pt wide in LibreOffice and wraps in a 916 pt cell where ordo's would not).
 */
export function loSizePt(pt: number): number {
  if (!(pt > 0) || !Number.isFinite(pt)) return pt;
  return (Math.round((mm100(pt) * LO_REF_DPI) / 2540) * 72) / LO_REF_DPI;
}

/**
 * A line's ascent (its baseline below its top) of a face at a size, LibreOffice's way (1/100 mm): the ascent in
 * whole pixels at 600 dpi, back to 1/100 mm once (`loLineHeight` converts the ascent and descent together).
 */
export function loAscent(pt: number, face: FaceMetrics | undefined, lines: LoLines): number {
  const h = mm100(pt);
  if (lines === 'independent' || face?.ascent === undefined || face.descent === undefined) return h;
  const px = Math.round((h * LO_REF_DPI) / 2540);
  return Math.round((Math.round(px * face.ascent) * 2540) / LO_REF_DPI);
}

/**
 * Where LibreOffice 24.2 starts a cell's drawn text block below the cell's inner top, in 1/100 mm (its logic
 * unit; `inner` and `drawn` whole 1/100 mm), as the cell probe measured it (`tools/pptx-fidelity/src/
 * cell-probe.ts`: 272 baselines of 80 centred cells, full, overflowing and with room, to the 1/100 mm):
 * centred text half the room down, truncated, and a block taller than the inner height (the font-independent
 * rows) 1/100 mm above the inner top, never centred above it (Moral Character's 690 drawn in 678, the
 * Depression deck: dense-c C2). Bottom-anchored text sits on the inner bottom, never above the top; top-anchored
 * text at the top (neither probed further).
 */
export function loBlockTop(inner: number, drawn: number, anchor: 'top' | 'middle' | 'bottom'): number {
  const room = inner - drawn;
  if (anchor === 'top') return 0;
  if (anchor === 'bottom') return Math.max(0, room);
  return room < 0 ? -1 : Math.trunc(room / 2);
}

/** A length LibreOffice imports from the deck (EMU), in its whole 1/100 mm: truncated (the probes' rows and columns). */
export const loImported = (v: Emu): Emu => Math.trunc(v / EMU_PER_MM100) * EMU_PER_MM100;

/** A line of a face at a size, LibreOffice's way (1/100 mm). */
export function loLineHeight(pt: number, face: FaceMetrics | undefined, lines: LoLines): number {
  const h = mm100(pt);
  if (lines === 'independent' || face?.ascent === undefined || face.descent === undefined)
    return Math.round((h * 120) / 100);
  const px = Math.round((h * LO_REF_DPI) / 2540);
  const back = (v: number) => Math.round((v * 2540) / LO_REF_DPI);
  const a = Math.round(px * face.ascent);
  const d = Math.round(px * face.descent);
  // The larger of the two conversions (see `LoLines`): apart and added, or summed and converted.
  return Math.max(back(a) + back(d), back(a + d));
}
