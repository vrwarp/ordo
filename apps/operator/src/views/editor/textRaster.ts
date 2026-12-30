import type { TextObject } from '@ordo/domain';
import { WARP_BOX_ON } from '@ordo/domain/fx016.ts';
import {
  currentFontEnv,
  drawTextObject,
  glyphPaintersGeneration,
  isRichText,
  legacyTextReach,
  type Reach,
  richTextReach,
} from '@ordo/renderer';

/*
 * How the editor's canvas rasterizes a text object into its cached offscreen canvas (design/27 §7.4): with
 * the outputs' own functions, so the editor is WYSIWYG with them.
 */

/** Logical px the cached text canvas extends past the box on every side, at least (`textMargins` grows it). */
export const TEXT_MARGIN = 80;
/** Largest side of a cached text canvas, device px. */
export const MAX_TEXT_CANVAS = 8192;
/**
 * Largest logical px a text's raster extends past its box on a side (`textMargins`): a slide's width, past which
 * nothing of a slide is in view.
 */
export const MAX_TEXT_MARGIN = 1920;

/**
 * Device px per logical px a text object's cached canvas is drawn at. Legacy text: 1, exactly as before
 * the rich engine. Rich text: the screen's density (the stage scale × devicePixelRatio), so it is crisp on
 * HiDPI screens; its layout is in logical px, so the density never moves a line break. Bounded so the
 * canvas stays within MAX_TEXT_CANVAS on each side.
 */
export function textDensity(o: TextObject, screen: number, m: TextMargins = TEXT_MARGINS): number {
  if (!isRichText(o)) return 1;
  const d = Number.isFinite(screen) && screen > 0 ? screen : 1;
  const side = (v: number, a: number, b: number) => (Number.isFinite(v) ? Math.abs(v) : 0) + a + b;
  return Math.max(
    0.05,
    Math.min(d, 8, MAX_TEXT_CANVAS / Math.max(side(o.box.w, m.l, m.r), side(o.box.h, m.t, m.b))),
  );
}

/**
 * The cache key of a text object's raster: its box size, the image and font tick, the density, the font
 * generation (a font that loads later gives the rich engine a new generation and so a new raster) and the glyph
 * painters' (B3 WordArt: the warp painter loaded after a first, flat raster gives a new one), and the font environment's
 * settled outline reads (judge-40 check gochk-1: a slant text's outline drawn before its glyph outlines were read is
 * drawn again, even, once they are; affine text has no picture whose key would say so). A clipped box is drawn whole
 * while `editing`.
 */
export function textRasterKey(
  o: TextObject,
  tick: number,
  density: number,
  m: TextMargins = TEXT_MARGINS,
  editing = false,
): string {
  const at = `${m.l},${m.t},${m.r},${m.b}`;
  const env = currentFontEnv();
  const whole = editing && o.style.overflow === 'clip' ? ':whole' : '';
  return `${o.box.w}x${o.box.h}:${tick}:${density}:${env.generation}:${glyphPaintersGeneration()}:${at}:${env.outlineReads ?? 0}${whole}`;
}

/** Logical px the cached text canvas extends past the box on each side. */
export type TextMargins = { readonly l: number; readonly t: number; readonly r: number; readonly b: number };

/** The least margins of a text raster: `TEXT_MARGIN` on each side. */
export const TEXT_MARGINS: TextMargins = { l: TEXT_MARGIN, t: TEXT_MARGIN, r: TEXT_MARGIN, b: TEXT_MARGIN };

/** A text object's cached raster: its density (device px per logical px), margins and canvas size (device px). */
export type TextRasterFrame = {
  readonly density: number;
  readonly margins: TextMargins;
  readonly width: number;
  readonly height: number;
};

type Measure = Parameters<typeof richTextReach>[0];
let measureCtx: Measure | undefined;
function measure(): Measure | undefined {
  if (!measureCtx) {
    const c =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(1, 1)
        : typeof document !== 'undefined'
          ? document.createElement('canvas')
          : undefined;
    measureCtx = (c?.getContext('2d') ?? undefined) as Measure | undefined;
  }
  return measureCtx;
}

/**
 * The margins a text object's raster takes: `TEXT_MARGINS`, each side grown to what is painted past the box (`reach`,
 * slide px of the object unturned: `richTextReach` or `legacyTextReach`, the renderer's own bounds of what it paints: text
 * that overflows, and a bent text's Boxed look grown to the warped ink), plus 2 px for antialiasing, at most
 * `MAX_TEXT_MARGIN`. With `TEXT_MARGIN` alone such text was cut in the editor while the outputs drew it whole. An
 * unknown reach (vertical writing, 3-D letters) keeps `TEXT_MARGINS`.
 */
export function textMargins(o: TextObject, reach: Reach | undefined): TextMargins {
  if (!reach || ![reach.x, reach.y, reach.w, reach.h].every(Number.isFinite) || !(reach.w > 0 && reach.h > 0))
    return TEXT_MARGINS;
  const b = o.box;
  const need = (past: number) =>
    Math.min(MAX_TEXT_MARGIN, Math.max(TEXT_MARGIN, Number.isFinite(past) ? Math.ceil(past) + 2 : 0));
  return {
    l: need(b.x - reach.x),
    t: need(b.y - reach.y),
    r: need(reach.x + reach.w - (b.x + b.w)),
    b: need(reach.y + reach.h - (b.y + b.h)),
  };
}

/** A text's margins, by object, for the font and painter generations (and edit state) they were bounded in. */
const marginsOf = new WeakMap<TextObject, { key: string; m: TextMargins }>();

/**
 * `textMargins` of `o`, memoised per object. A bent text (`o.warp`) grows only while `growBent` (0.16.0 BT2,
 * `WARP_BOX_ON`): with it off it keeps `TEXT_MARGINS`, as in 0.15.0. A box that clips its text is bounded whole while
 * `editing`, as it is painted.
 */
function rasterMargins(o: TextObject, growBent: boolean, editing: boolean): TextMargins {
  if (!growBent && o.warp !== undefined) return TEXT_MARGINS;
  const whole = editing && o.style.overflow === 'clip';
  const key = `${currentFontEnv().generation}:${glyphPaintersGeneration()}:${whole}`;
  const hit = marginsOf.get(o);
  if (hit && hit.key === key) return hit.m;
  let m = TEXT_MARGINS;
  const ctx = measure();
  if (ctx)
    try {
      m = textMargins(
        o,
        isRichText(o)
          ? richTextReach(ctx, o, { clip: !whole })
          : legacyTextReach(ctx, o.text, o.style, { ...o.box, rotation: 0 }, 1, false),
      );
    } catch {
      m = TEXT_MARGINS;
    }
  marginsOf.set(o, { key, m });
  return m;
}

/**
 * The raster frame of `o` (the object as the raster paints it: unturned) drawn at `screen` density: its margins
 * (`textMargins`; a bent text's only while `growBent`, default `WARP_BOX_ON`; tests and the fx-combos harness inject it
 * both ways), the density (`textDensity` with them) and the canvas size. `editing` as `paintTextRaster` takes it.
 */
export function textRasterFrame(
  o: TextObject,
  screen: number,
  editing = false,
  growBent: boolean = WARP_BOX_ON,
): TextRasterFrame {
  const m = rasterMargins(o, growBent, editing);
  const density = textDensity(o, screen, m);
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
 * or one unrotated copy kept per object (SlideCanvas `unrotatedFor`). While its words are edited (`editing`) a rich
 * box that clips its text is drawn whole.
 */
export function paintTextRaster(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  o: TextObject,
  f: TextRasterFrame,
  editing = false,
): void {
  const { density, margins: m } = f;
  if (isRichText(o)) {
    ctx.save();
    ctx.translate((m.l - o.box.x) * density, (m.t - o.box.y) * density);
    drawTextObject(ctx, o, density, { clip: !editing });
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
