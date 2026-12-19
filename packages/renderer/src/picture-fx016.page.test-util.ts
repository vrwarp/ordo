import type { ImageObject, Slide, SlideObject } from '@ordo/domain';
import {
  clearEffectCache,
  opaqueSkipCount,
  softBodyDraws,
  useShadowSkip,
  useSoftEdgeFast,
} from './effects.ts';
import { type PictureTarget, preparePicture } from './picture.ts';
import { drawSlide2D, type ImageLookup } from './text2d.ts';

/**
 * Browser side of picture-fx016.browser.test.ts (0.16.0 FX1, `SHADOW_SKIP_OPAQUE_ON` injected by `useShadowSkip`): a
 * full-frame shadowed picture drawn as the outputs draw it (prepared for its target, copied 1:1), with the switch on and
 * off, at 1x and 2x: the frames, and how many layer draws were clipped out of the picture's opaque pixels.
 */

export type Fx1Result = { name: string; same: boolean; differing: number; skipsOn: number; skipsOff: number };

const W = 1920;
const H = 1080;
const SOURCES: Record<string, OffscreenCanvas> = {};

function photo(holes: boolean): OffscreenCanvas {
  const c = new OffscreenCanvas(640, 360);
  const x = c.getContext('2d')!;
  const g = x.createLinearGradient(0, 0, 640, 360);
  g.addColorStop(0, 'rgb(30,90,160)');
  g.addColorStop(1, 'rgb(220,180,60)');
  x.fillStyle = g;
  x.fillRect(0, 0, 640, 360);
  if (holes) x.clearRect(200, 100, 120, 80);
  return c;
}

function source(id: string): OffscreenCanvas | undefined {
  SOURCES.opaque ??= photo(false);
  SOURCES.holes ??= photo(true);
  return SOURCES[id];
}

function preparedLookup(): ImageLookup {
  const made = new Map<string, ImageBitmap>();
  return (id, target?: PictureTarget) => {
    const src = source(id);
    if (!src || !target) return src;
    const key = `${id}|${target.key}`;
    let bmp = made.get(key);
    if (!bmp) {
      bmp = preparePicture(src, target);
      if (bmp) made.set(key, bmp);
    }
    return bmp ?? src;
  };
}

const SHADOW = { dx: 24, dy: 24, blur: 40, color: { r: 0, g: 0, b: 0, a: 0.8 } };
function picture(extra: Partial<ImageObject> = {}): ImageObject {
  return {
    id: 'p',
    type: 'image',
    box: { x: 0, y: 0, w: W, h: H, rotation: 0 },
    mediaId: 'opaque',
    fit: 'stretch',
    opacity: 1,
    radius: 0,
    shadow: SHADOW,
    ...extra,
  };
}

function frame(
  objects: SlideObject[],
  scale: number,
  on: boolean,
): { data: Uint8ClampedArray; skips: number } {
  const undo = useShadowSkip(on);
  try {
    clearEffectCache();
    const c = new OffscreenCanvas(W * scale, H * scale);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const slide: Slide = { id: 's', objects };
    const before = opaqueSkipCount();
    // Twice: the first draw may compose, a later one of the same picture draws it layered (`drawEffected`).
    const images = preparedLookup();
    drawSlide2D(ctx, slide, { scale, images, isSong: false });
    ctx.clearRect(0, 0, c.width, c.height);
    drawSlide2D(ctx, slide, { scale, images, isSong: false });
    return { data: ctx.getImageData(0, 0, c.width, c.height).data, skips: opaqueSkipCount() - before };
  } finally {
    undo();
  }
}

function run(name: string, objects: SlideObject[], scale: number): Fx1Result {
  const on = frame(objects, scale, true);
  const off = frame(objects, scale, false);
  let differing = 0;
  for (let i = 0; i < on.data.length; i++) if (on.data[i] !== off.data[i]) differing++;
  return { name, same: differing === 0, differing, skipsOn: on.skips, skipsOff: off.skips };
}

export function runFx1(): Fx1Result[] {
  // A backdrop under the picture, so a missing shadow pixel would show.
  const under: SlideObject = {
    id: 'bg',
    type: 'shape',
    shape: 'rect',
    box: { x: 0, y: 0, w: W, h: H, rotation: 0 },
    fill: { r: 240, g: 240, b: 240, a: 1 },
    opacity: 1,
  } as SlideObject;
  const inset = picture({ box: { x: 200, y: 150, w: 1400, h: 760, rotation: 0 } });
  return [
    run('full frame 1x', [under, picture()], 1),
    run('full frame 2x', [under, picture()], 2),
    run('inset 1x', [under, inset], 1),
    run('inset 2x', [under, inset], 2),
    run('transparent pixels', [under, picture({ mediaId: 'holes' })], 1),
    run('half opacity', [under, picture({ opacity: 0.5 })], 1),
    run('ellipse mask', [under, picture({ mask: { preset: 'ellipse' } } as Partial<ImageObject>)], 1),
    run('soft edge', [under, picture({ softEdge: 30 })], 1),
  ];
}

(globalThis as unknown as { __fx1: typeof runFx1 }).__fx1 = runFx1;

// ── FX3: a soft edge's size changed in the editor ────────────────────────────────────────────────────────────────

export type Fx3Result = { size: number; same: boolean; differing: number };
export type Fx3Report = { results: Fx3Result[]; drawsOn: number; drawsOff: number };

/**
 * FX3 (`SOFT_EDGE_FAST_ON` injected by `useSoftEdgeFast`): a picture drawn from its source (the editor's and the
 * thumbnails' path) at soft edge sizes 20, 30 and 40 in turn, as a slider drag redraws it: the frames with the switch on
 * and off, and how many times the picture itself was drawn and cut (`softBodyDraws`).
 */
export function runFx3(): Fx3Report {
  const sizes = [20, 30, 40];
  const pass = (on: boolean) => {
    const undo = useSoftEdgeFast(on);
    try {
      clearEffectCache();
      const before = softBodyDraws();
      const frames = sizes.map((softEdge) => {
        const c = new OffscreenCanvas(W, H);
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        const slide: Slide = {
          id: 's',
          objects: [
            picture({ shadow: undefined, softEdge, box: { x: 200, y: 150, w: 1400, h: 760, rotation: 0 } }),
          ],
        };
        drawSlide2D(ctx, slide, { scale: 1, images: (id) => source(id), isSong: false });
        return ctx.getImageData(0, 0, W, H).data;
      });
      return { frames, draws: softBodyDraws() - before };
    } finally {
      undo();
    }
  };
  const on = pass(true);
  const off = pass(false);
  const results = sizes.map((size, i) => {
    let differing = 0;
    const a = on.frames[i]!;
    const b = off.frames[i]!;
    for (let j = 0; j < a.length; j++) if (a[j] !== b[j]) differing++;
    return { size, same: differing === 0, differing };
  });
  return { results, drawsOn: on.draws, drawsOff: off.draws };
}

(globalThis as unknown as { __fx3: typeof runFx3 }).__fx3 = runFx3;
