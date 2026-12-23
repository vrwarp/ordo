/*
 * A rough width of a text without its font: Helvetica's advances, scaled to what other faces come to. Good to a few
 * per cent for Latin text, which is enough to guess how many lines a box wraps it into.
 */

/** Helvetica's advances of U+0020 to U+007E, in 1/1000 em (Adobe's metrics). */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278,
  500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469,
  556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** Average width against Helvetica's, by what the family's name holds. The first that matches counts. */
const FACES: readonly [RegExp, number][] = [
  [/condensed|narrow|bebas|impact/i, 0.78],
  [/times|garamond|minion/i, 0.89],
  [/century gothic|adventor|comic|verdana|montserrat/i, 1.1],
  [/avenir|georgia|futura/i, 1.02],
];
/** A bold face against its regular. */
const BOLD = 1.06;

/** The width of `text` in ems. */
export function textWidthEm(text: string, family: string, weight: number): number {
  let sum = 0;
  for (const ch of text.normalize('NFD')) sum += advance(ch.codePointAt(0)!);
  const face = FACES.find(([re]) => re.test(family))?.[1] ?? 1;
  return (sum / 1000) * face * (weight >= 600 ? BOLD : 1);
}

function advance(c: number): number {
  if (c >= 0x20 && c <= 0x7e) return HELVETICA[c - 0x20]!;
  // Combining marks (NFD, and the points of Hebrew and Arabic), joiners.
  if ((c >= 0x300 && c <= 0x36f) || (c >= 0x591 && c <= 0x5c7) || (c >= 0x64b && c <= 0x65f)) return 0;
  if (c >= 0x200b && c <= 0x200f) return 0;
  // A Hangul syllable is two or three letters once decomposed: its first carries the width.
  if (c >= 0x1160 && c <= 0x11ff) return 0;
  if (
    (c >= 0x1100 && c <= 0x115f) ||
    (c >= 0x2e80 && c <= 0x9fff) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0x20000 && c <= 0x3ffff)
  )
    return 950;
  if (c >= 0x5d0 && c <= 0x6ff) return 480;
  return c < 0x20 ? 0 : 556;
}
