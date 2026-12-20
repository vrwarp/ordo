import type { TextObject } from '@ordo/domain';
import { currentFontEnv, drawTextObject, glyphPaintersGeneration, isRichText } from '@ordo/renderer';

/*
 * How the editor's canvas rasterizes a text object into its cached offscreen canvas (design/27 §7.4): with
 * the outputs' own functions, so the editor is WYSIWYG with them.
 */

/** Logical px the cached text canvas extends past the box on every side (outlines, shadows, overflow). */
export const TEXT_MARGIN = 80;
/** Largest side of a cached text canvas, device px. */
export const MAX_TEXT_CANVAS = 8192;

/**
 * Device px per logical px a text object's cached canvas is drawn at. Legacy text: 1, exactly as before
 * the rich engine. Rich text: the screen's density (the stage scale × devicePixelRatio), so it is crisp on
 * HiDPI screens; its layout is in logical px, so the density never moves a line break. Bounded so the
 * canvas stays within MAX_TEXT_CANVAS on each side.
 */
export function textDensity(o: TextObject, screen: number): number {
  if (!isRichText(o)) return 1;
  const d = Number.isFinite(screen) && screen > 0 ? screen : 1;
  const side = (v: number) => (Number.isFinite(v) ? Math.abs(v) : 0) + 2 * TEXT_MARGIN;
  return Math.max(0.05, Math.min(d, 8, MAX_TEXT_CANVAS / Math.max(side(o.box.w), side(o.box.h))));
}

/**
 * The cache key of a text object's raster: its box size, the image and font tick, the density, the font
 * generation (a font that loads later gives the rich engine a new generation and so a new raster) and the glyph
 * painters' (B3 WordArt: the warp painter loaded after a first, flat raster gives a new one).
 */
export function textRasterKey(o: TextObject, tick: number, density: number): string {
  return `${o.box.w}x${o.box.h}:${tick}:${density}:${currentFontEnv().generation}:${glyphPaintersGeneration()}`;
}

/** Logical px the cached text canvas extends past the box on each side. */
export type TextMargins = { readonly l: number; readonly t: number; readonly r: number; readonly b: number };

/** The margins of every text raster: `TEXT_MARGIN` on each side. */
export const TEXT_MARGINS: TextMargins = { l: TEXT_MARGIN, t: TEXT_MARGIN, r: TEXT_MARGIN, b: TEXT_MARGIN };

/** A text object's cached raster: its density (device px per logical px), margins and canvas size (device px). */
export type TextRasterFrame = {
  readonly density: number;
  readonly margins: TextMargins;
  readonly width: number;
  readonly height: number;
};

/** The raster frame of `o` drawn at `screen` density (`textDensity`, `TEXT_MARGINS`). */
export function textRasterFrame(o: TextObject, screen: number): TextRasterFrame {
  const density = textDensity(o, screen);
  const m = TEXT_MARGINS;
  return {
    density,
    margins: m,
    width: Math.max(1, Math.ceil((o.box.w + m.l + m.r) * density)),
    height: Math.max(1, Math.ceil((o.box.h + m.t + m.b) * density)),
  };
}

/**
 * `o` drawn into its cached raster's context (a canvas of `f.width` x `f.height`, cleared): rich objects through the
 * rich engine at `f.density`, unrotated, as themselves under a translation (the engine memoises its clamp and layout by
 * object identity, so a new density only paints again); legacy ones through drawText at 1:1 exactly as before (design/27
 * §6, §7.4). The box's top-left corner lands at (`f.margins.l`, `f.margins.t`) logical px. `o` is the object as stored
 * or one unrotated copy kept per object (SlideCanvas `unrotatedFor`).
 */
export function paintTextRaster(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  o: TextObject,
  f: TextRasterFrame,
): void {
  const { density, margins: m } = f;
  if (isRichText(o)) {
    ctx.save();
    ctx.translate((m.l - o.box.x) * density, (m.t - o.box.y) * density);
    drawTextObject(ctx, o, density);
    ctx.restore();
  } else drawTextObject(ctx, { ...o, box: { x: m.l, y: m.t, w: o.box.w, h: o.box.h, rotation: 0 } }, density);
}

const flatCopies = new WeakMap<TextObject, TextObject>();

/**
 * What the canvas draws for a text object (B3 WordArt): while its words are edited, a warped text without its warp,
 * so the caret and the selection, which follow the flat layout, sit on the glyphs; bent again on leaving edit mode.
 * The flat copy is memoised per object, so the cached raster is reused across draws. Never changes `o`.
 */
export function flatWhileEditing(o: TextObject, editing: boolean): TextObject {
  if (!editing || o.warp === undefined) return o;
  let flat = flatCopies.get(o);
  if (!flat) {
    const { warp: _warp, ...rest } = o;
    flat = rest;
    flatCopies.set(o, flat);
  }
  return flat;
}
