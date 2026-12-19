import type { Rgba } from '@ordo/domain';
import type { InsertBackground } from './ops/insert.ts';

/*
 * The deck colour rule of new objects (design-editor-tools §3 "Deck colour rule", P9): a new shape, line or
 * text takes a colour of the deck that stands out on the slide, so it looks like it belongs ("new text box
 * reverts to default" is a volunteer complaint [C §2]). Pure; bounded on untrusted swatches.
 */

export interface DeckSwatch {
  readonly color: Rgba;
  /** How often the deck uses it (`deckColorCounts`); missing counts as 0. */
  readonly uses?: number;
}

export interface PickedColour {
  readonly color: Rgba;
  /** Draw it with the preset's dark shadow (white over a picture or video, or nothing else stood out). */
  readonly shadow: boolean;
  readonly from: 'deck' | 'fallback' | 'white';
}

/** At most this many swatches are considered. */
const MAX_SWATCHES = 64;
/** Only clearly coloured swatches (HSL saturation), not greys, are picked from the deck. */
const MIN_SATURATION = 0.25;
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

const ok = (c: unknown): c is Rgba =>
  !!c &&
  typeof c === 'object' &&
  [(c as Rgba).r, (c as Rgba).g, (c as Rgba).b, (c as Rgba).a].every(
    (v) => typeof v === 'number' && Number.isFinite(v),
  );

const lin = (v: number) => {
  const s = Math.min(255, Math.max(0, v)) / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (c: Rgba) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);

/** WCAG 2 contrast ratio of two opaque colours (1 to 21). */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function saturation(c: Rgba): number {
  const v = [c.r, c.g, c.b].map((x) => Math.min(255, Math.max(0, x)) / 255);
  const max = Math.max(...v);
  const min = Math.min(...v);
  const l = (max + min) / 2;
  if (max === min) return 0;
  return l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
}

const hex = (c: Rgba) =>
  [c.r, c.g, c.b]
    .map((x) =>
      Math.round(Math.min(255, Math.max(0, x)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

/** The worst contrast of `c` over the background (a gradient: its worst stop); media: none can be known. */
function worst(c: Rgba, bg: InsertBackground): number {
  if (bg.kind === 'solid') return ok(bg.color) ? contrastRatio(c, bg.color) : 0;
  if (bg.kind === 'gradient') {
    const stops = (Array.isArray(bg.stops) ? bg.stops : []).slice(0, 16).filter(ok);
    return stops.length ? Math.min(...stops.map((s) => contrastRatio(c, s))) : 0;
  }
  return 0;
}

/**
 * The colour of a new object: the deck's most used saturated colour (ties: hex ascending) with contrast of at
 * least `minRatio` over the slide background; else `fallback` if it has that contrast; else (or over a picture or
 * video) white with the preset's dark shadow.
 */
export function pickDeckColour(
  swatches: readonly DeckSwatch[],
  background: InsertBackground,
  minRatio: number,
  fallback: Rgba,
): PickedColour {
  if (background.kind === 'media') return { color: WHITE, shadow: true, from: 'white' };
  const usable = (Array.isArray(swatches) ? swatches : [])
    .slice(0, MAX_SWATCHES)
    .filter((s) => !!s && ok(s.color) && s.color.a >= 0.9 && saturation(s.color) >= MIN_SATURATION)
    .map((s) => ({
      color: s.color,
      uses: Number.isFinite(s.uses) ? (s.uses as number) : 0,
      hex: hex(s.color),
    }))
    .sort((a, b) => b.uses - a.uses || (a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0));
  for (const s of usable)
    if (worst(s.color, background) >= minRatio) return { color: s.color, shadow: false, from: 'deck' };
  if (ok(fallback) && worst(fallback, background) >= minRatio)
    return { color: fallback, shadow: false, from: 'fallback' };
  return { color: WHITE, shadow: true, from: 'white' };
}
