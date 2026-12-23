import type { Glow, Gradient, Presentation, Rgba, Shadow, Slide, TextStyle } from '@ordo/domain';
import type { InsertBackground } from './ops/insert.ts';

/*
 * The one table of text looks (design-editor-tools §3.1, track W, P8): the WordArt insert gallery and the Object
 * panel's Style tiles are the same tiles over this table, so the same name always gives the same values. Its first
 * four looks are the 0.14.0 contrast cards (TextStyleEditor.tsx) with their exact values: with WORDART_EDIT_ON off
 * the cards render unchanged and read their values from here.
 *
 * A look owns five fields: `outline`, `shadow`, `glow`, `fill` (the box behind the text) and `paint` (gradient
 * text). Applying it sets those five (an absent one is removed) and keeps every other field; a gradient look also
 * sets `color` to one of its stops, so stage, lower thirds and older builds draw a sensible solid. A look is
 * active when the five fields equal its own (the colour is ignored, except that Halo's glow takes the opposite
 * shade of it).
 */

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

/** The 0.14.0 card "Soft Shadow"'s shadow. */
export const CARD_SHADOW: Shadow = { dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.7 } };
/** The 0.14.0 card "Outline (Church)"'s outline. */
export const CARD_OUTLINE: { width: number; color: Rgba } = { width: 4, color: { r: 0, g: 0, b: 0, a: 1 } };

/** The glow sizes of the Glow row (px on the 1920 canvas); one scale with shapes' glow (§3.3). */
export const GLOW_SIZES = { small: 10, medium: 18, large: 28 } as const;
const GLOW_ALPHA = 0.8;

export type TextLookId = 'clean' | 'shadow' | 'outline' | 'both' | 'halo' | 'boxed' | 'gold' | 'sky';

export interface TextLook {
  readonly id: TextLookId;
  readonly label: string;
  readonly outline?: { width: number; color: Rgba };
  readonly shadow?: Shadow;
  /** Halo: a glow of this radius in the opposite shade of the fill. */
  readonly glowRadius?: number;
  readonly fill?: { color: Rgba; radius: number };
  readonly paint?: Gradient;
  /** A gradient look's solid (one of its stops). */
  readonly color?: Rgba;
}

const rgb = (hex: string): Rgba => ({
  r: Number.parseInt(hex.slice(1, 3), 16),
  g: Number.parseInt(hex.slice(3, 5), 16),
  b: Number.parseInt(hex.slice(5, 7), 16),
  a: 1,
});

/** In table order: the four cards first (design §3.1). */
export const TEXT_LOOKS: readonly TextLook[] = [
  { id: 'clean', label: 'Clean' },
  { id: 'shadow', label: 'Soft shadow', shadow: CARD_SHADOW },
  { id: 'outline', label: 'Outline', outline: CARD_OUTLINE },
  { id: 'both', label: 'Outline + shadow', outline: CARD_OUTLINE, shadow: CARD_SHADOW },
  { id: 'halo', label: 'Halo', glowRadius: GLOW_SIZES.medium },
  { id: 'boxed', label: 'Boxed', fill: { color: { r: 0, g: 0, b: 0, a: 0.55 }, radius: 12 } },
  {
    id: 'gold',
    label: 'Gold',
    paint: {
      kind: 'linear',
      angle: 90,
      stops: [
        { at: 0, color: rgb('#FFF3B0') },
        { at: 0.5, color: rgb('#E0A526') },
        { at: 1, color: rgb('#B8741A') },
      ],
    },
    color: rgb('#E0A526'),
    outline: { width: 3, color: rgb('#5A3A00') },
    shadow: CARD_SHADOW,
  },
  {
    id: 'sky',
    label: 'Sky',
    paint: {
      kind: 'linear',
      angle: 90,
      stops: [
        { at: 0, color: rgb('#E6F4FF') },
        { at: 1, color: rgb('#5AB0FF') },
      ],
    },
    color: rgb('#5AB0FF'),
    outline: { width: 3, color: rgb('#0A2A4A') },
    shadow: CARD_SHADOW,
  },
];

/** The gallery's and the Style row's order: the WordArt insert default ("Outline + shadow") first. */
export const INSERT_LOOK_ORDER: readonly TextLookId[] = [
  'both',
  'outline',
  'shadow',
  'halo',
  'clean',
  'boxed',
  'gold',
  'sky',
];
/** The look a WordArt insert takes when none is named (or an unknown one is). */
export const DEFAULT_LOOK: TextLookId = 'both';

export function textLook(id: string): TextLook | undefined {
  return TEXT_LOOKS.find((l) => l.id === id);
}

const lin = (v: number) => {
  const s = Math.min(255, Math.max(0, Number.isFinite(v) ? v : 0)) / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
/** WCAG relative luminance. */
export const luminance = (c: Rgba): number => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);

/** Black for a light colour, white for a dark one (a halo's and a glow's default colour, P9). */
export function oppositeShade(c: Rgba): Rgba {
  return luminance(c) > 0.18 ? { ...BLACK } : { ...WHITE };
}

/** The glow of the Glow row at `radius`: the opposite shade of the text's fill, at .8. */
export function glowFor(s: TextStyle, radius: number): Glow {
  return { radius, color: { ...oppositeShade(s.color), a: GLOW_ALPHA } };
}

/** The five fields a look owns, as it would set them on `s`. */
function lookFields(s: TextStyle, look: TextLook) {
  const color = look.color ?? s.color;
  return {
    outline: look.outline,
    shadow: look.shadow,
    glow: look.glowRadius ? glowFor({ ...s, color }, look.glowRadius) : undefined,
    fill: look.fill,
    paint: look.paint,
  };
}

/** `s` with `k` set, or without `k` when `v` is undefined (TextStyleEditor's `withField`, kept here acyclic). */
function withField<K extends keyof TextStyle>(s: TextStyle, k: K, v: TextStyle[K] | undefined): TextStyle {
  if (v !== undefined) return { ...s, [k]: v };
  if (!(k in s)) return s;
  const { [k]: _, ...rest } = s;
  return rest as TextStyle;
}

/** `s` with look `id` applied (an unknown id changes nothing). */
export function applyLook(s: TextStyle, id: string): TextStyle {
  const look = textLook(id);
  if (!look) return s;
  const f = lookFields(s, look);
  let out = look.color ? { ...s, color: look.color } : s;
  out = withField(out, 'outline', f.outline);
  out = withField(out, 'shadow', f.shadow);
  out = withField(out, 'glow', f.glow);
  out = withField(out, 'fill', f.fill);
  out = withField(out, 'paint', f.paint);
  // An imported gradient's span is not the look's: its gradients cover the box.
  out = withField(out, 'paintSpan', undefined);
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Whether `s` shows look `id`: its five fields equal the look's. */
export function lookActive(s: TextStyle, id: string): boolean {
  const look = textLook(id);
  if (!look) return false;
  const f = lookFields(s, look);
  return (
    same(s.outline, f.outline) &&
    same(s.shadow, f.shadow) &&
    same(s.glow, f.glow) &&
    same(s.fill, f.fill) &&
    same(s.paint, f.paint)
  );
}

/** The Text look's continuous controls (sliders and colour pills), each with its own undo key. */
export const LOOK_CONTROLS = [
  'fill',
  'glowColour',
  'glowSize',
  'outline',
  'outlineColour',
  'shadowBlur',
  'shadowDistance',
  'boxColour',
  'boxCorners',
  'bendAdjust',
] as const;
export type LookControl = (typeof LOOK_CONTROLS)[number];

/**
 * A control's undo key on object `id` (design §3 "Coalescing keys"): changes of one control within 800 ms, or
 * within one drag (`gestureKey`), are one undo step; two controls never merge. The bend adjust keeps the
 * design's `warp:${id}:adj`.
 */
export function lookUndoKey(id: string, c: LookControl): string {
  return c === 'bendAdjust' ? `warp:${id}:adj` : `style:${id}:${c}`;
}

/** The fields a look choice sets (a themed lyric box marks each as its own). */
export const LOOK_FIELDS: readonly (keyof TextStyle)[] = [
  'outline',
  'shadow',
  'glow',
  'fill',
  'paint',
  'color',
];

/**
 * The slide's background as the insert defaults and the contrast hint see it: a picture or a video (the slide's,
 * else the presentation's), else black (a slide without a background is drawn on black).
 */
export function insertBackgroundOf(
  slide: Pick<Slide, 'backgroundMediaId'> | undefined,
  p: Pick<Presentation, 'backgroundMediaId'> | undefined,
): InsertBackground {
  if (slide?.backgroundMediaId || p?.backgroundMediaId) return { kind: 'media' };
  return { kind: 'solid', color: { ...BLACK } };
}
