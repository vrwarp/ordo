import type { Look, Slide, SlideObject } from '@ordo/domain';
import { clampLook, num } from './clamp.ts';
import { drawableContent } from './content.ts';
import type { Ctx2D } from './ctx.ts';
import { withinDrawBudget } from './geombudget.ts';
import { hasPictureEffects, pictureShape } from './picture.ts';
import { type PictureEffectPart, withPictureEffectPart } from './picture-effects.ts';
import { spriteCache } from './spritecache.ts';
import { drawObject, frameBytes, type ImageLookup, registeredSlideObjectsDrawer } from './text2d.ts';

/*
 * A picture's effect layers made ahead of the draw that copies them (deepen round 2, d2-MEM item 3). A picture's
 * shadow and reflection (`picture-effects.ts`) are no unit (`units.ts`): the draw that first shows a picture makes
 * them and keeps them in the sprite cache ('effect'), later draws copy them. A slide job of the outputs that must
 * draw at once (a hurried GO's armed job) draws in one synchronous turn, and with the layers cold that turn made
 * them all: at 3840 four large pictures with their effects took 70-95 ms (bench/goturn.ts), past design/27 §13's
 * 50 ms task. So the job makes them first, one picture a turn of its own (`pictureEffectWarmers`), and its draw
 * turn copies them.
 *
 * Each warmer draws its one picture as the draw will (the same object as the drawing budget and the units drawer
 * leave it, the same scale, transform and image lookup) onto a 1x1 canvas that reports the draw's canvas size
 * (`sized`): the layers are made on canvases of their own and cut to that size, so their cache keys are the draw's,
 * and the copy onto the 1x1 canvas is nothing. Nothing is drawn that the draw does not draw itself; a warmer whose
 * keys miss (a draw that goes another way) costs its turn and leaves entries the cache trims as any other.
 */

/**
 * The switch of the feature (own off switch, deepen round 2): off, `pictureEffectWarmers` makes no step and a draw
 * makes its pictures' effect layers itself, as 0.14.0. A compile-time constant read as an injected default (`on`).
 */
export const EFFECTS_AHEAD_ON = true;

/** Where the draw draws: its canvas's size and the translation of its sprite (device px). */
export type WarmTarget = { w: number; h: number; x?: number; y?: number };

let scratch: OffscreenCanvasRenderingContext2D | null | undefined;

/** `ctx` as a context whose canvas reports `w` x `h` (what the effect layers are cut to). */
function sized(ctx: OffscreenCanvasRenderingContext2D, w: number, h: number): Ctx2D {
  const canvas = { width: w, height: h };
  return new Proxy(ctx, {
    get(t, k) {
      if (k === 'canvas') return canvas;
      const v = Reflect.get(t, k, t);
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(t, k, v) {
      return Reflect.set(t, k, v, t);
    },
  }) as Ctx2D;
}

/** The pictures with effects the draw of `rawSlide` draws, as it draws them (empty: nothing to make ahead). */
export function picturesWithEffects(rawSlide: Slide, look: Look | undefined, scale: number): SlideObject[] {
  const l = look ? clampLook(look) : undefined;
  if ((l?.layers.slide.mode ?? 'authored') !== 'authored') return [];
  const s = num(scale, 0.01, 8, 1);
  const drawer = registeredSlideObjectsDrawer();
  const out: SlideObject[] = [];
  for (const b of withinDrawBudget(drawableContent(rawSlide).objects)) {
    const o = drawer?.drawnFor?.(b, s) ?? b;
    if (o.type === 'image' && hasPictureEffects(pictureShape(o))) out.push(o);
  }
  return out;
}

/**
 * The steps making the effect layers of `rawSlide`'s pictures with effects (`picturesWithEffects`): one a picture, a
 * reflected one's shadow and reflection each in a step of their own before it. Together they make each picture's layers
 * into the sprite cache as the draw onto `target` at `scale` with `images` will ask for them. Run each in a turn of
 * its own before the draw; `images` must give the bitmaps the draw will be given (the job's preload). `target`: where
 * the draw draws, or a function giving it (asked by the first step). Off (`on`, default `EFFECTS_AHEAD_ON`): none.
 */
export function pictureEffectWarmers(
  rawSlide: Slide,
  look: Look | undefined,
  scale: number,
  images: ImageLookup,
  target: WarmTarget | (() => WarmTarget),
  on: boolean = EFFECTS_AHEAD_ON,
): (() => void)[] {
  if (!on || typeof OffscreenCanvas === 'undefined') return [];
  const s = num(scale, 0.01, 8, 1);
  // A reflected picture's shadow and its reflection each in a step of their own, then the rest (its cached parts
  // copied, what is left made): a full-width reflected picture at 3840 made at once took up to 72 ms (bench/goturn.ts).
  const steps: [SlideObject, PictureEffectPart | undefined][] = [];
  for (const o of picturesWithEffects(rawSlide, look, s)) {
    const sh = o.type === 'image' ? pictureShape(o) : undefined;
    if (sh?.reflection) {
      if (sh.shadow) steps.push([o, 'shadow']);
      steps.push([o, 'reflection']);
    }
    steps.push([o, undefined]);
  }
  return steps.map(([o, part]) => () => {
    if (scratch === undefined)
      scratch = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    if (!scratch) return;
    const t = typeof target === 'function' ? target() : target;
    scratch.setTransform(1, 0, 0, 1, -(t.x ?? 0), -(t.y ?? 0));
    const c = sized(scratch, t.w, t.h);
    const draw = () => spriteCache.raster(() => drawObject(c, o, s, images), frameBytes(s));
    if (part) withPictureEffectPart(part, draw);
    else draw();
    scratch.setTransform(1, 0, 0, 1, 0, 0);
    // The recorded copies run now (Chromium draws a canvas's recorded calls when it is read), with the layers they read.
    scratch.getImageData(0, 0, 1, 1);
  });
}
