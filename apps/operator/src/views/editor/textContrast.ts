import type { Rgba, TextStyle } from '@ordo/domain';
import type { InsertBackground } from './ops/insert.ts';
import { contrastRatio } from './pickDeckColour.ts';

/*
 * The contrast hint of the Text look section (design-editor-tools §3.1, Q6; one line, never blocking). WCAG 1.4.3:
 * 3:1 for large text (>= 48 px on the 1920 canvas, or bold >= 37 px), 4.5:1 below. What the text is read against:
 * - an outline of at least 3 px, a box (`fill`), a glow of at least 8 px at alpha .6 or more, or a soft shadow
 *   close behind the glyphs (blur >= 8 px, alpha >= .6, offset <= 6 px) is the text's background (WCAG treats a
 *   halo as background);
 * - else the slide's: a solid colour, a gradient's worst stop, or for a picture or video, samples of it under the
 *   text box (16 x 8), judged at the 10th percentile. Without samples nothing is said.
 * The text's colour is its solid, or a gradient's worst stop.
 */

const MAX_SAMPLES = 512;

const ok = (c: unknown): c is Rgba =>
  !!c &&
  typeof c === 'object' &&
  [(c as Rgba).r, (c as Rgba).g, (c as Rgba).b].every((v) => typeof v === 'number' && Number.isFinite(v));

/** The ratio the text needs. */
export function contrastNeeded(s: Pick<TextStyle, 'fontSizePx' | 'fontWeight'>): 3 | 4.5 {
  const size = Number.isFinite(s.fontSizePx) ? s.fontSizePx : 0;
  const bold = (s.fontWeight ?? 400) >= 700;
  return size >= 48 || (bold && size >= 37) ? 3 : 4.5;
}

/** The colour that backs the glyphs (outline, box, glow or a close soft shadow), or undefined. */
function backing(s: TextStyle): Rgba | undefined {
  if (s.outline && s.outline.width >= 3 && ok(s.outline.color)) return s.outline.color;
  if (s.fill && ok(s.fill.color) && s.fill.color.a >= 0.5) return s.fill.color;
  if (s.glow && s.glow.radius >= 8 && ok(s.glow.color) && s.glow.color.a >= 0.6) return s.glow.color;
  const sh = s.shadow;
  if (sh && sh.blur >= 8 && ok(sh.color) && sh.color.a >= 0.6 && Math.hypot(sh.dx, sh.dy) <= 6)
    return sh.color;
  return undefined;
}

/** The text's colours: a gradient's stops, else its solid. */
function inks(s: TextStyle): Rgba[] {
  const stops = Array.isArray(s.paint?.stops) ? s.paint!.stops.slice(0, 16).map((x) => x?.color) : [];
  const good = stops.filter(ok);
  return good.length ? good : ok(s.color) ? [s.color] : [];
}

const worstOver = (fg: Rgba[], bg: Rgba[]): number =>
  Math.min(...fg.flatMap((a) => bg.map((b) => contrastRatio(a, b))));

export interface ContrastVerdict {
  /** The worst contrast found; undefined when it cannot be known (a picture without samples). */
  readonly ratio?: number;
  readonly needed: 3 | 4.5;
  /** False: show the hint. */
  readonly ok: boolean;
}

/**
 * How readable text in style `s` is over the slide background `bg` (`samples`: the picture or video under the
 * box, for a media background). Bounded on hostile input; never throws.
 */
export function textContrast(
  s: TextStyle,
  bg: InsertBackground,
  samples?: readonly (Rgba | null | undefined)[],
): ContrastVerdict {
  const needed = contrastNeeded(s);
  const fg = inks(s);
  if (!fg.length) return { needed, ok: true };
  const back = backing(s);
  let ratio: number | undefined;
  if (back) ratio = worstOver(fg, [back]);
  else if (bg.kind === 'solid') ratio = ok(bg.color) ? worstOver(fg, [bg.color]) : undefined;
  else if (bg.kind === 'gradient') {
    const stops = (Array.isArray(bg.stops) ? bg.stops : []).slice(0, 16).filter(ok);
    ratio = stops.length ? worstOver(fg, stops) : undefined;
  } else {
    const good = (Array.isArray(samples) ? samples : []).slice(0, MAX_SAMPLES).filter(ok);
    if (good.length) {
      const each = good.map((b) => worstOver(fg, [b])).sort((a, b) => a - b);
      ratio = each[Math.floor(each.length * 0.1)];
    }
  }
  return ratio === undefined ? { needed, ok: true } : { ratio, needed, ok: ratio >= needed };
}
