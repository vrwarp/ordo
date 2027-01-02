/** Text on the canvas: its raster, and where a caret or a press falls in it. */
import type { TextObject } from '@ordo/domain';
import { caretPosition, hitTestText, isRichText, moveCaretVertically, toLocalBoxPoint } from '@ordo/renderer';
import type { TypedLine } from '../Verses.tsx';
import { paintTextRaster, type TextMargins, textRasterFrame, textRasterKey } from '../textRaster.ts';
import { local, unrotatedFor } from './turn.ts';

// ---- text raster cache: the shared rasterizer into an offscreen canvas (WYSIWYG with outputs) ----
type TextRaster = { key: string; canvas: HTMLCanvasElement; density: number; margins: TextMargins };
export const textCache = new WeakMap<TextObject, TextRaster>();

let sharedMeasureCtx: CanvasRenderingContext2D | null = null;
export function getMeasureCtx(): CanvasRenderingContext2D {
  if (!sharedMeasureCtx) {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    sharedMeasureCtx = c.getContext('2d')!;
  }
  return sharedMeasureCtx;
}

export function hitTestObjectOffset(o: TextObject, slideX: number, slideY: number): number {
  const pt = toLocalBoxPoint(o.box, slideX, slideY);
  const ctx = getMeasureCtx();
  if (isRichText(o)) {
    return hitTestText(ctx, unrotatedFor(o), o.box.x + pt.x, o.box.y + pt.y);
  }
  return hitTestText(ctx, { ...o, box: local(o.box) }, pt.x, pt.y);
}

export function moveObjectCaretVertically(
  o: TextObject,
  offset: number,
  dir: -1 | 1,
  preferredX?: number,
): { offset: number; preferredX: number } {
  const ctx = getMeasureCtx();
  if (isRichText(o)) {
    return moveCaretVertically(ctx, unrotatedFor(o), offset, dir, preferredX);
  }
  return moveCaretVertically(ctx, { ...o, box: local(o.box) }, offset, dir, preferredX);
}

/**
 * The caret of text object `o` at `offset` in slide units, turned with its box: the point and height where an
 * input method's candidate window should open (the hidden backing text field sits there).
 */
export function caretOnSlide(o: TextObject, offset: number): { x: number; y: number; h: number } {
  const ctx = getMeasureCtx();
  const b = o.box;
  let lx: number;
  let ly: number;
  let h: number;
  if (isRichText(o)) {
    const c = caretPosition(ctx, unrotatedFor(o), offset);
    lx = c.x - b.x;
    ly = c.y - b.y;
    h = c.height;
  } else {
    const c = caretPosition(ctx, { ...o, box: local(b) }, offset);
    lx = c.x;
    ly = c.y;
    h = c.height;
  }
  const a = ((b.rotation ?? 0) * Math.PI) / 180;
  const dx = lx - b.w / 2;
  const dy = ly - b.h / 2;
  const x = b.x + b.w / 2 + dx * Math.cos(a) - dy * Math.sin(a);
  const y = b.y + b.h / 2 + dx * Math.sin(a) + dy * Math.cos(a);
  return Number.isFinite(x) && Number.isFinite(y)
    ? { x, y, h: Number.isFinite(h) ? h : 0 }
    : { x: b.x, y: b.y, h: 0 };
}

/** The typed line of `o`, unturned and from the corner of its box: where it starts and ends, and its top and height. */
export function typedLine(o: TextObject): TypedLine {
  const flat = { ...o, box: { ...o.box, rotation: 0 } };
  const end = caretOnSlide(flat, o.text.length);
  return {
    from: caretOnSlide(flat, 0).x - o.box.x,
    to: end.x - o.box.x,
    top: end.y - o.box.y,
    h: end.h,
  };
}

/**
 * `o` drawn into its cached canvas: rich objects through the rich engine at `screen` density (stage scale ×
 * devicePixelRatio), legacy ones through drawText at 1:1 exactly as before (design/27 §6, §7.4).
 *
 * A rich object is drawn as itself (or one unrotated copy kept per object) under a translation, never as a
 * new object per raster: the engine memoises its clamp and layout by object identity, so a new density (a
 * window resize, a zoom) only paints again, and never lays out again on the main thread. While its words are
 * edited (`editing`) a box that clips its text shows it whole.
 */
export function textCanvas(o: TextObject, tick: number, screen: number, editing = false): TextRaster {
  const painted = isRichText(o) ? unrotatedFor(o) : o;
  const f = textRasterFrame(painted, screen, editing);
  const key = textRasterKey(o, tick, f.density, f.margins, editing);
  const hit = textCache.get(o);
  if (hit && hit.key === key) return hit;
  const c = hit?.canvas ?? document.createElement('canvas');
  c.width = f.width;
  c.height = f.height;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  paintTextRaster(ctx, painted, f, editing);
  const out = { key, canvas: c, density: f.density, margins: f.margins };
  textCache.set(o, out);
  return out;
}

/** The last `resizedText` of each object: one layout per size, and one canvas for the whole resize. */
const resized = new WeakMap<TextObject, TextObject>();

/**
 * `o` as letting go of its handles now would leave it, its node scaled by `sx` and `sy`: the same words in a box
 * that much wider and higher, to be laid out again rather than stretched (`unstretch`). Itself while it is not
 * being resized.
 */
export function resizedText(o: TextObject, sx: number, sy: number): TextObject {
  const same = (k: number) => Math.abs(k - 1) < 1e-6;
  // The Transformer keeps a box from turning inside out (`boundBoxFunc`): no such scale to lay out for.
  if ((same(sx) && same(sy)) || !(sx > 0 && sy > 0)) return o;
  // Whole px, as `transformEnd` stores them: the lines break where they will.
  const w = Math.max(8, Math.round(o.box.w * sx));
  const h = Math.max(8, Math.round(o.box.h * sy));
  const last = resized.get(o);
  if (last && last.box.w === w && last.box.h === h) return last;
  const next = { ...o, box: { ...o.box, w, h } };
  const raster = last && textCache.get(last);
  if (raster) textCache.set(next, { ...raster, key: '' });
  resized.set(o, next);
  return next;
}

/** Takes the scale of a node being resized off `ctx`, drawn in the node's frame, for what `resizedText` lays out. */
export function unstretch(ctx: { scale(x: number, y: number): void }, sx: number, sy: number): void {
  if (sx > 0 && sy > 0) ctx.scale(1 / sx, 1 / sy);
}
