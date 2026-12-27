/** A sheet of small stills in one picture, `perRow` in a row. */
export type Sheet = { url: string; perRow: number; width: number; height: number; count: number };

/** What is left out at each edge of a still: the compressed sheet mixes a little of the neighbours in there. */
const EDGE = 3;

/** The style of a box that shows still `at` of a sheet. */
export function cell(sheet: Sheet, at: number) {
  const w = sheet.width - 2 * EDGE;
  const h = (w * sheet.height) / sheet.width;
  const all = { w: sheet.perRow * sheet.width, h: Math.ceil(sheet.count / sheet.perRow) * sheet.height };
  const x = (at % sheet.perRow) * sheet.width + EDGE;
  const y = Math.floor(at / sheet.perRow) * sheet.height + (sheet.height - h) / 2;
  return {
    backgroundImage: `url(${sheet.url})`,
    backgroundSize: `${(all.w / w) * 100}% ${(all.h / h) * 100}%`,
    backgroundPosition: `${(x / (all.w - w)) * 100}% ${(y / (all.h - h)) * 100}%`,
  };
}
