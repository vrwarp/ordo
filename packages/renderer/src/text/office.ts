import type { TextStyle } from '@ordo/domain';

import { fitSwitches } from './fitSwitches.ts';
import type { FontEnv, ParaStyle } from './types.ts';

/*
 * The LibreOffice line model and autofit (design/27 §6 steps 7 and 10), ported from
 * packages/pptx-render/src/page.ts (`layoutPara` and `fitBox`), whose numbers were measured against
 * LibreOffice 24.2 with probe decks (docs/design/20-importers.md, the pptx-render commits). Owner:
 * lines-office (B).
 *
 * Line model (`officeLine`):
 * - single spacing is 1.2 × F whatever the font, with the baseline F below the line's top;
 * - proportional spacing p ≠ 1 is 1.2·F·p·k high (k: the autofit spacing scale); above 100 % the extra
 *   goes above the line (baseline F + (h - 1.2F)), below it the ascent is capped at 80 % of the line;
 * - exact spacing P is P·k high and adds or removes space above the line;
 * - unset spacing and an explicit 100 % are single spacing, which k leaves alone (measured: a shrunk box
 *   draws them alike).
 * PowerPoint's stored scale (`fitScale` while it holds, `FitScale.stored`) is drawn as PowerPoint draws it
 * instead: its spacing is 1 − lnSpcReduction, and OOXML subtracts the reduction from every paragraph's
 * proportional spacing, single spacing included (`reduce`: 100 % with a 20 % reduction is 80 %, 90 % is
 * 70 %, not LibreOffice's 72 %); exact spacing and space before and after are scaled by k as above.
 * ordo's k (the search's, never PowerPoint's stored reduction) keeps a line at or above the smaller of single spacing
 * and its own (0.16.0 fit floor, `FIT_LINE_FLOOR_ON`; LibreOffice multiplies every proportional spacing by k).
 * Space before and after (k-scaled), the main size F, raised runs and the single-spaced line of a trailing
 * a:br are applied by lines.ts.
 *
 * Autofit (`autofit`): an imported box nobody has edited (`fitHold`, 0.16.0 N4) is drawn at the stored scale even
 * when its text overflows, as PowerPoint draws a file it opens. Otherwise ordo keeps the stored `fitScale` while the
 * text fits at it, so an edit never makes
 * text jump in size (§11). The stored scale is PowerPoint's, computed with the box family's own widths: it
 * reaches `autofit` only while the box is drawn with that face or a metric-compatible one (rich.ts
 * `storedFitHolds`); an unmarked box drawn with another face (Aptos with Inter) comes without it and is fitted
 * from full size, as LibreOffice fits every box; so does a `fitHold` box, mark left out, while
 * `FIT_HOLD_SUBSTITUTES_ON` is off (0.16.0's default, owner answer "Turn it off"; on, owner answer "Keep stored
 * scale", it keeps the stored scale on any face). When it does not fit, LibreOffice's search (`searchFit`,
 * SdrTextObj::autoFitTextForCompatibility) runs from full size: ten bisection steps on the font %,
 * quantised to tenths of the 18 pt object size, moved by whether the text fits at full spacing, trying
 * 100, 90 and 80 % spacing at each step and keeping the tightest fit, with 0.5 mm of slack. Run sizes are
 * rounded as editeng does (`officeFontPx`). The result is never larger than the stored font scale.
 * During the search widths scale linearly from the layout at the stored scale (lines.ts); only the final
 * scale is laid out with measured widths.
 */

/** Single spacing of the office model: 1.2 × F whatever the font. */
export const OFFICE_SINGLE = 1.2;
/** Raised and lowered runs are drawn at this share of their size (LibreOffice's 58 %). */
export const SCRIPT_SCALE = 0.58;
/**
 * Logical px per point. A PowerPoint deck of either standard size (13.333 × 7.5 in at 16:9, 10 × 7.5 in at
 * 4:3) maps one point to 2 px of the 1920x1080 slide (pptx-scene frame.ts); the rarer 10 × 5.625 in decks
 * map it to 2.67 px, where rounding to whole points and the slack are slightly off.
 */
export const PX_PER_PT = 2;
/** LibreOffice measures the text 0.5 mm short when it fits it to its box. */
export const FIT_SLACK_PX = (0.5 / 25.4) * 72 * PX_PER_PT;
/** Spacing scales LibreOffice tries at each step of the search, in %: the first must be 100. */
export const FIT_SPACINGS: readonly number[] = [100, 90, 80];
/** Steps of the bisection. */
const FIT_STEPS = 10;
/** The font scale is rounded to a tenth of a point of the shape's default size, 18 pt for PowerPoint. */
const FIT_OBJECT_PT = 18;
/** The smallest font scale the schema stores (`fitScale.font`). */
export const MIN_FONT_SCALE = 0.01;

/**
 * Shrink-to-fit scales. `stored`: PowerPoint's stored scale (`TextStyle.fitScale`), whose spacing is drawn
 * the PowerPoint way (`officeLine`'s `reduce`); without it, `spacing` is LibreOffice's spacing scale k.
 * `ptPx`: px of a point of the file, with `stored` (`fitScale.ptPx`): sizes are rounded to its points and gaps stay.
 */
export type FitScale = { font: number; spacing: number; stored?: boolean; ptPx?: number };

/** No shrinking. */
export const NO_FIT: FitScale = { font: 1, spacing: 1 };

/**
 * A paragraph's proportional line spacing as a multiple of single spacing (1.2 × F): its own
 * `lineSpacing`, else the box's `lineHeight` (a multiple of F) / 1.2. Zero, and anything within 1e-9 of 1,
 * is single spacing.
 */
export function lineProportion(para: ParaStyle, lineHeight: number): number {
  const p = para.lineSpacing ?? lineHeight / OFFICE_SINGLE;
  return p > 0 && Math.abs(p - 1) > 1e-9 ? p : 1;
}

/**
 * The least share of a tight line (under 100 %) PowerPoint keeps above the baseline: taken off the top, the cut stops
 * there (measured at 70 to 80 %, most of them with a stored lnSpcReduction).
 */
const TOP_SHARE = 0.75;

/**
 * Height of one line and where its baseline sits below the line's top, in the office model. `F` is the
 * line's main size after autofit, `k` the autofit spacing scale, `lineHeight` the box's (`TextStyle`), used
 * when the paragraph sets no spacing of its own. `reduce` (> 0 only at PowerPoint's stored scale): the
 * lnSpcReduction subtracted from the proportional spacing, single spacing included, in place of k. `ascent`: PowerPoint's
 * baseline as a share of F (`TextStyle.pptText`, `officeAscent`); a line under 100 % then loses its height above the
 * text, as PowerPoint draws it. Absent: LibreOffice's, F, and at most 80 % of a line under 100 %.
 */
export function officeLine(
  F: number,
  para: ParaStyle,
  k: number,
  lineHeight = OFFICE_SINGLE,
  reduce = 0,
  ascent?: number,
): { height: number; ascent: number } {
  const natural = OFFICE_SINGLE * F;
  const base = (ascent ?? 1) * F;
  if (para.lineSpacingPx !== null) {
    const h = para.lineSpacingPx * k;
    return { height: h, ascent: base + (h - natural) };
  }
  let p = lineProportion(para, lineHeight);
  let scale = k;
  let floor = 0;
  if (reduce > 0) {
    // PowerPoint's stored lnSpcReduction (ECMA-376 normAutofit): subtracted, single spacing included.
    p = Math.max(0, p - reduce);
    scale = 1;
  } else if (p === 1)
    return { height: natural, ascent: base }; // single spacing: k leaves it alone
  // 0.16.0 fit floor: ordo's k never takes a line below the smaller of single spacing and its own spacing (an 80 %
  // paragraph under k 0.8 stayed 64 % high and its lines ran into each other: church#14/6).
  else if (scale < 1 && fitSwitches().fitFloor) floor = natural * Math.min(1, p);
  const h = Math.max(floor, natural * p * scale);
  const cut = base + (h - natural);
  if (p < 1)
    return { height: h, ascent: ascent === undefined ? Math.min(F, 0.8 * h) : Math.max(cut, TOP_SHARE * h) };
  return { height: h, ascent: cut };
}

/**
 * The first line of an imported text box (`TextStyle.pptText`): of the space a proportional spacing over 100 % adds
 * above a line, PowerPoint keeps half over the box's first one, so 120 % text starts 0.12 × its size below the box's
 * top inset, not 0.24. The lines after it keep the whole. Measured over the goldens' boxes at 105 to 140 %.
 */
export function halveTopLead(line: { height: number; ascent: number }, F: number, para: ParaStyle): void {
  const lead = line.height - OFFICE_SINGLE * F;
  if (para.lineSpacingPx !== null || !(lead > 0)) return;
  line.height -= lead / 2;
  line.ascent -= lead / 2;
}

/** The lnSpcReduction `officeLine` subtracts at `fit`: PowerPoint's, at its stored scale only. */
export function spacingReduction(fit: FitScale): number {
  return fit.stored ? Math.max(0, 1 - fit.spacing) : 0;
}

/**
 * A run size under the font scale as LibreOffice's editeng sizes it: rounded to whole points before and
 * after scaling, at least 1 pt (`max(1, round(round(pt) × scale))`). Unscaled sizes are left alone.
 *
 * With `ptPx` (px of a point of the file, `fitScale.ptPx`), as PowerPoint draws a box it shrank: the scaled size to
 * whole points of the file (24 pt × 85 % is drawn at 20 pt: church#31/2).
 */
export function officeFontPx(px: number, fontScale: number, ptPx?: number): number {
  if (ptPx !== undefined && fontScale !== 1)
    return Math.max(1, Math.round((px / ptPx) * fontScale + 1e-6)) * ptPx;
  if (fontScale === 1) return px;
  return Math.max(1, Math.round(Math.round(px / PX_PER_PT) * fontScale)) * PX_PER_PT;
}

/**
 * How well text `height` tall fits an inner height: ≥ 1 fits. LibreOffice's measure, with its 0.5 mm of
 * slack (`fitBox` in page.ts).
 */
export function fitFactor(height: number, innerH: number): number {
  const content = height - FIT_SLACK_PX;
  return content > 0 ? innerH / content : Number.POSITIVE_INFINITY;
}

/**
 * LibreOffice's search for the font and spacing scales (page.ts `fitBox`, after its full-size check),
 * literally: `factorAt(font%, spacing%)` is `fitFactor` of the text laid out at those scales, `first` the
 * factor at full size. Returns the tightest fit found, or the best overflow when nothing fits.
 */
export function searchFit(
  factorAt: (fontPct: number, spacingPct: number) => number,
  first: number,
  spacings: readonly number[] = FIT_SPACINGS,
): FitScale {
  let lo = 0;
  let hi = 100;
  let best = { font: 0, spacing: 100, factor: first };
  for (let i = 0; i < FIT_STEPS; i++) {
    const mid = lo + (hi - lo) * 0.5;
    const font = (Math.floor(FIT_OBJECT_PT * (mid / 100) * 10) / 10 / FIT_OBJECT_PT) * 100;
    let factor = 0;
    for (const spacing of spacings) {
      if (factor >= 1) continue;
      factor = factorAt(font, spacing);
      if (spacing === 100) {
        if (factor > 1) lo = font;
        else hi = font;
      }
      if ((best.factor < 1 && factor > best.factor) || (factor >= 1 && factor < best.factor))
        best = { font, spacing, factor };
    }
  }
  return { font: best.font / 100, spacing: best.spacing / 100 };
}

/**
 * Whether an imported text nobody has edited is drawn in a font match (`FontEnv.matched`) and not in its own font's
 * widths. A match is about as wide as the font it stands for, so PowerPoint's stored scale is taken as long as the text
 * runs over its box by less than half a line (`autofit`'s `overPx`): PowerPoint's own text does so too. A line more, a
 * title broken in two say, and the text is made smaller until it fits (`FIT_HOLD_SUBSTITUTES_ON` stays off).
 */
export function nearHold(style: TextStyle, env: FontEnv): boolean {
  return (
    style.pptText === true &&
    style.fitHold === true &&
    fitSwitches().fitHold &&
    !fitSwitches().fitHoldSubstitutes &&
    env.metricMatch?.(style.fontFamily, style.fallbackFonts ?? []) === false &&
    env.matched?.(style.fontFamily) === true
  );
}

/** The steps an imported text in a font match is made smaller by, from PowerPoint's size, until it fits. */
const NEAR_STEP = 0.02;

/** How far text may run over its box at the stored scale in a font match: half a line of the box's own size. */
export function nearHoldOver(style: TextStyle): number {
  return 0.5 * OFFICE_SINGLE * style.fontSizePx * (style.fitScale?.font ?? 1);
}

/**
 * The autofit scales of a box (design/27 §6 step 10). `exactHeight(fit)` is the text's height laid out at
 * `fit` with measured widths; `linearHeight(fit, ref)` the same with widths scaled linearly from the layout
 * at `ref`. `spacings` are the spacing scales the search tries (the 'ordo' model has no spacing scale: 100
 * only).
 * - Not 'shrink': no scaling.
 * - An imported box nobody has edited (`style.fitHold`, 0.16.0 N4): the stored scale (else full size) whether or not
 *   the text fits at it, as PowerPoint draws the file.
 * - With `overPx` (`nearHold`: an imported text drawn in a font match): the stored scale while the text runs over its
 *   box by no more than that, else the largest scale under it that does.
 * - The stored `fitScale` (else full size) while the text fits at it, its spacing drawn the PowerPoint way
 *   (`FitScale.stored`). The caller leaves out a stored scale that does not hold for the faces drawing the
 *   box (rich.ts `storedFitHolds`).
 * - Else LibreOffice's search from full size, never larger than the stored font scale: a larger result is
 *   brought down to the stored scale with the widest spacing that fits there.
 * - Never below `minFont` (look bands pass drawText's 0.5, so they shrink alike whatever the script).
 * Each scale the search asks for is laid out once (the quantised font scale repeats in its last steps), and
 * with `spacingFree` (no proportional or exact spacing, no space between paragraphs: LibreOffice's k changes
 * nothing) every spacing is laid out as 100 %, so a single-spaced body costs at most 11 layouts, not 31.
 * Both give exactly the values the literal search would.
 */
export function autofit(
  style: TextStyle,
  innerH: number,
  exactHeight: (fit: FitScale) => number,
  linearHeight: (fit: FitScale, ref: FitScale) => number,
  spacings: readonly number[] = FIT_SPACINGS,
  minFont = MIN_FONT_SCALE,
  spacingFree = false,
  overPx?: number,
): FitScale {
  if (style.autofit !== 'shrink') return NO_FIT;
  const stored: FitScale = style.fitScale
    ? {
        font: style.fitScale.font,
        spacing: style.fitScale.spacing,
        stored: true,
        ...(style.fitScale.ptPx !== undefined ? { ptPx: style.fitScale.ptPx } : {}),
      }
    : { font: 1, spacing: 1 };
  // 0.16.0 N4: an imported box nobody has edited is drawn at the file's scale, overflowing or not, as PowerPoint draws it.
  if (style.fitHold === true && fitSwitches().fitHold && overPx === undefined) return stored;
  const at = exactHeight(stored);
  if (overPx !== undefined) {
    if (at <= innerH + overPx) return stored;
    // Down from PowerPoint's size to the first that fits: a match is only slightly wide, and a fit from full size
    // (LibreOffice's search) lands well under it.
    const floor = Math.max(MIN_FONT_SCALE, minFont);
    for (let n = 1; ; n++) {
      const font = Math.max(floor, stored.font - n * NEAR_STEP);
      const fit = { ...stored, font };
      if (font === floor || linearHeight(fit, stored) <= innerH + overPx) return fit;
    }
  }
  const atStored = fitFactor(at, innerH);
  if (atStored >= 1) return stored;
  const memo = new Map<string, number>();
  const factorAt = (fontPct: number, spacingPct: number) => {
    const s = spacingFree ? 100 : spacingPct;
    const key = `${fontPct} ${s}`;
    let f = memo.get(key);
    if (f === undefined) {
      f = fitFactor(linearHeight({ font: fontPct / 100, spacing: s / 100 }, stored), innerH);
      memo.set(key, f);
    }
    return f;
  };
  const first = stored.font === 1 && stored.spacing === 1 ? atStored : factorAt(100, 100);
  let found = searchFit(factorAt, first, spacings);
  if (found.font > stored.font) {
    let spacing = found.spacing;
    for (const s of spacings)
      if (factorAt(stored.font * 100, s) >= 1) {
        spacing = s / 100;
        break;
      }
    found = { font: stored.font, spacing };
  }
  return { font: Math.max(MIN_FONT_SCALE, minFont, found.font), spacing: found.spacing };
}
