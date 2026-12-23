import { LOGICAL_WIDTH, type Rgba, type TextStyle } from '@ordo/domain';
import type { Ctx2D } from '../ctx.ts';

/*
 * How a text outline is stroked and what casts a text shadow, shared by `drawText` and the rich engine
 * (paint.ts) and by the bounds that follow them (sprite.ts, scene.ts). `TextStyle.outline.join` and `cast`
 * are ProPresenter's (CoreGraphics' miter joins; a shadow cast by glyph and outline together); without them
 * every call is the one of before they existed.
 */

type Outline = { width: number; join?: 'round' | 'miter'; cast?: boolean };

/** The miter limit of `join: 'miter'` (CoreGraphics' default): a corner's tip reaches at most this × the width. */
export const TEXT_MITER_LIMIT = 10;

/** Set the joins an outline is stroked with: round (the default), or mitred. */
export function setOutlineJoin(ctx: Ctx2D, outline: { join?: 'round' | 'miter' }): void {
  const miter = outline.join === 'miter';
  ctx.lineJoin = miter ? 'miter' : 'round';
  ctx.miterLimit = miter ? TEXT_MITER_LIMIT : 2;
}

/** How far an outline can reach past the glyphs' edge (logical px). */
export function outlineReach(width: number, outline: { join?: unknown }): number {
  return width * (outline.join === 'miter' ? TEXT_MITER_LIMIT : 1);
}

/**
 * How many times an outline's width a shadow's blur may be before the hole in the stroke's shadow shows outside
 * the glyph. Up to here the stroke alone is nearer to the shadow of glyph and outline drawn as one; past it, stroke
 * and fill together, a little too dark where the two overlap (measured in Chromium, 1 to 5 px outlines).
 */
const CAST_BLUR = 5;

/**
 * What draws the shadow when the outline casts it (`cast`), or undefined: the glyphs' fill alone, as always.
 * The stroke's shadow has a hole where the glyph's inside is. It lies under the painted glyph until the offset
 * passes the stroke's whole width (2 × `width`), or the blur spreads it past the outline (`CAST_BLUR`): then the
 * fill casts too. Hollow text (`filled` false) never fills: the fill would show inside the outline.
 */
export function castOf(
  outline: Outline | null | undefined,
  shadow: { dx: number; dy: number; blur: number },
  filled: boolean,
): 'outline' | 'both' | undefined {
  if (!outline?.cast || !(outline.width > 0)) return undefined;
  const holeShows =
    Math.hypot(shadow.dx, shadow.dy) > 2 * outline.width || shadow.blur >= CAST_BLUR * outline.width;
  return filled && holeShows ? 'both' : 'outline';
}

/**
 * Whether what casts the shadow (`castOf`) would be seen through the text painted over it, in an outline or (with
 * 'both') a fill that is not opaque. The outline would then be painted twice, and come out too dense.
 */
export function castShows(
  by: 'outline' | 'both',
  outline: Rgba,
  fill: Rgba,
  paint?: TextStyle['paint'] | null,
): boolean {
  if (outline.a < 1) return true;
  return by === 'both' && (paint ? paint.stops.some((s) => s.color.a < 1) : fill.a < 1);
}

/**
 * Leave only the shadow of what `ctx` draws next, for an outline that would show twice (`castShows`): the source
 * goes off the canvas and the shadow's offset, which no transform touches, brings the shadow back. Whole device
 * px, so nothing moves by a part of one. A context that only takes bounds (pictures.ts) is told instead.
 */
export function shadowAlone(ctx: Ctx2D, scale: number): void {
  if ('shadowOnly' in ctx) {
    ctx.shadowOnly = true;
    return;
  }
  const m = ctx.getTransform?.();
  if (!m) return;
  // Text may start two canvas widths off either side (CLAMP.boxFactor).
  const away = Math.ceil(4 * LOGICAL_WIDTH * scale);
  ctx.setTransform(m.a, m.b, m.c, m.d, m.e + away, m.f);
  ctx.shadowOffsetX -= away;
}

/** Whether a style's glyphs are painted at all: its gradient's or its colour's alpha. */
export function paintShows(color: Rgba, paint?: TextStyle['paint'] | null): boolean {
  return paint ? paint.stops.some((s) => s.color.a > 0) : color.a > 0;
}
