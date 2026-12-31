import type { ImageObject, ShapeObject, Slide, SlideObject } from '@ordo/domain';
import {
  clearEffectCache,
  EFFECT_CACHE_BYTES,
  EFFECT_MAX_PIXELS,
  effectCacheBytes,
  effectWork,
  useShadowSkip,
} from './effects.ts';
import { clampObject } from './clamp.ts';
import { legacyCopy } from './geombudget.ts';
import {
  PREPARE_STEP_PIXELS,
  type PictureTarget,
  pictureTarget,
  preparePicture,
  preparePictureSteps,
} from './picture.ts';
import { drawSlide2D, type ImageLookup } from './text2d.ts';

/**
 * Browser side of picture-effects.browser.test.ts: pictures with a shadow and a soft edge (`ImageObject.shadow`,
 * `softEdge`; design/20 "ProPresenter", design/27 §3.1) drawn as the outputs (prepared pictures), the
 * thumbnails and the editor (from the source) draw them, at 1920 x 1080 on a transparent OffscreenCanvas.
 * Each case returns its checks; the runner expects every one to hold.
 */

export type Check = { what: string; ok: boolean; detail: string };
export type CaseResult = { name: string; checks: Check[] };

const W = 1920;
const H = 1080;
const RED = { r: 220, g: 30, b: 30, a: 1 };
const BLACK = (a: number) => ({ r: 0, g: 0, b: 0, a });

function solid(w: number, h: number, css: string): OffscreenCanvas {
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext('2d')!;
  x.fillStyle = css;
  x.fillRect(0, 0, w, h);
  return c;
}

function quadrants(): OffscreenCanvas {
  const c = new OffscreenCanvas(400, 300);
  const x = c.getContext('2d')!;
  const q = [
    ['#d23', 0, 0],
    ['#2b4', 200, 0],
    ['#24d', 0, 150],
    ['#ec2', 200, 150],
  ] as const;
  for (const [css, qx, qy] of q) {
    x.fillStyle = css;
    x.fillRect(qx, qy, 200, 150);
  }
  return c;
}

const SOURCES: Record<string, OffscreenCanvas> = {};
function source(id: string): OffscreenCanvas | undefined {
  if (!SOURCES.red) SOURCES.red = solid(64, 64, 'rgb(220,30,30)');
  if (!SOURCES.quadrants) SOURCES.quadrants = quadrants();
  return SOURCES[id];
}

/** The thumbnails' and the editor's lookup: every picture from its source. */
const fromSource: ImageLookup = (id) => source(id);

/** The outputs' lookup (the asset worker): each picture prepared once for its target and copied 1:1. */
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

function image(
  id: string,
  box: [number, number, number, number],
  extra: Partial<ImageObject> = {},
): ImageObject {
  return {
    id,
    type: 'image',
    box: { x: box[0], y: box[1], w: box[2], h: box[3], rotation: 0 },
    mediaId: 'red',
    fit: 'stretch',
    opacity: 1,
    radius: 0,
    ...extra,
  };
}

function draw(objects: SlideObject[], images: ImageLookup, scale = 1): ImageData {
  const c = new OffscreenCanvas(W * scale, H * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const slide: Slide = { id: 's', objects };
  drawSlide2D(ctx, slide, { scale, images, isSong: false });
  return ctx.getImageData(0, 0, W * scale, H * scale);
}

function px(d: ImageData, x: number, y: number): [number, number, number, number] {
  const i = (Math.round(y) * d.width + Math.round(x)) * 4;
  return [d.data[i]!, d.data[i + 1]!, d.data[i + 2]!, d.data[i + 3]!];
}

/** Pixels differing by more than `levels` in a premultiplied channel, and the largest difference. */
function diff(a: ImageData, b: ImageData, levels: number): { differing: number; max: number } {
  let differing = 0;
  let max = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const aa = a.data[i + 3]! / 255;
    const ba = b.data[i + 3]! / 255;
    let m = Math.abs(a.data[i + 3]! - b.data[i + 3]!);
    for (let k = 0; k < 3; k++) m = Math.max(m, Math.abs(a.data[i + k]! * aa - b.data[i + k]! * ba));
    if (m > levels) differing++;
    max = Math.max(max, m);
  }
  return { differing, max: Math.round(max) };
}

function check(checks: Check[], what: string, ok: boolean, detail: unknown): void {
  checks.push({ what, ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
}

const SHADOW = { dx: 24, dy: 24, blur: 36, color: BLACK(0.8) };

/** Round corners kept with a shadow, on both paths (with effects, round corners are a mask: prepared too). */
function roundedShadow(): CaseResult {
  const checks: Check[] = [];
  const o = image('p', [400, 300, 600, 400], { radius: 80, shadow: SHADOW });
  const t = pictureTarget(o, 1);
  check(
    checks,
    'a round-cornered picture with effects is prepared, cut to its corners',
    !!t?.shape?.mask,
    t?.key ?? 'none',
  );
  const plain = pictureTarget(image('q', [400, 300, 600, 400], { radius: 80 }), 1);
  check(
    checks,
    'one without effects keeps its clip (not prepared)',
    plain === undefined,
    plain?.key ?? 'none',
  );
  for (const [path, lookup] of [
    ['source', fromSource],
    ['prepared', preparedLookup()],
  ] as const) {
    const d = draw([o], lookup);
    const corner = px(d, 404, 304);
    check(checks, `${path}: the corner outside the round corner is not the picture`, corner[3] < 60, corner);
    const centre = px(d, 700, 500);
    check(checks, `${path}: the centre is the picture`, centre[0] > 200 && centre[3] === 255, centre);
    // The shadow (offset 24, 24) shows past the right edge, where its straight side runs.
    const shadow = px(d, 1012, 600);
    check(checks, `${path}: the shadow shows past the right edge`, shadow[3] > 100 && shadow[0] < 10, shadow);
    const inner = px(d, 990, 600);
    check(
      checks,
      `${path}: the picture's right edge is the picture`,
      inner[0] > 200 && inner[3] > 250,
      inner,
    );
  }
  return { name: 'rounded picture with a shadow', checks };
}

/**
 * A rounded picture past the slide's effect budget is drawn as its legacy copy (`legacyCopy` 'effects': no shadow,
 * no soft edge, the radius kept). Its corners are the original's, and it is prepared as the original is: one
 * bitmap for both (a shadow is no part of the target), cut to its corners (anti-aliased), not drawn from the
 * source through a clip (whose corners are not: a hard edge in Chromium).
 */
function roundedLegacy(): CaseResult {
  const checks: Check[] = [];
  // A shadow too faint to paint (alpha 0.001) still makes the picture "effected": round corners cut as a mask.
  const raw = image('p', [400, 300, 600, 400], {
    radius: 80,
    shadow: { dx: 0, dy: 0, blur: 0, color: BLACK(0.001) },
  });
  // As the drawers hold it: clamped (`clampObject`), so its legacy copy is the very object the budget draws.
  const o = clampObject(raw) as ImageObject;
  const legacy = legacyCopy(o, 'effects');
  const t = pictureTarget(o, 1);
  const lt = pictureTarget(legacy, 1);
  check(checks, 'the original is prepared, cut to its corners', !!t?.shape?.mask, t?.key ?? 'none');
  check(
    checks,
    "the legacy copy is prepared with its original's bitmap",
    !!lt?.shape?.mask && lt.key === t?.key,
    {
      legacy: lt?.key ?? 'none',
      original: t?.key ?? 'none',
    },
  );
  // The outputs' path: both from the prepared bitmap.
  const lookup = preparedLookup();
  const a = draw([o], lookup);
  const b = draw([legacy], lookup);
  const dd = diff(a, b, 12);
  check(
    checks,
    "prepared: the legacy copy's corners are the original's",
    dd.differing <= 40 && dd.max <= 40,
    dd,
  );
  const edge = Array.from({ length: 12 }, (_, k) => px(b, 466 + k, 300)[3]);
  check(
    checks,
    'prepared: the corner arc is anti-aliased (alpha climbs over several pixels, not a hard edge)',
    edge.filter((v) => v > 0 && v < 255).length >= 6,
    edge,
  );
  const corner = px(b, 404, 304);
  check(checks, 'prepared: the corner outside the round corner is not the picture', corner[3] < 60, corner);
  const centre = px(b, 700, 500);
  check(checks, 'prepared: the centre is the picture', centre[0] > 200 && centre[3] === 255, centre);
  return { name: 'rounded picture past the effect budget', checks };
}

/** Round corners kept with a soft edge: the edges fade, the corners round. */
function roundedFeather(): CaseResult {
  const checks: Check[] = [];
  const o = image('p', [400, 300, 600, 400], { radius: 80, softEdge: 40 });
  const d = draw([o], fromSource);
  const dd = diff(d, draw([o], preparedLookup()), 12);
  check(checks, 'prepared and source pictures agree', dd.differing <= 200 && dd.max <= 24, dd);
  const centre = px(d, 700, 500);
  check(checks, 'the centre is opaque', centre[3] === 255, centre);
  const edge = px(d, 401, 500);
  check(checks, 'the box edge has faded', edge[3] < 30, edge);
  const inside = px(d, 400 + 40, 500);
  check(checks, 'half way in at the erosion line', inside[3] > 80 && inside[3] < 180, inside);
  const corner = px(d, 400 + 40, 300 + 40);
  const side = px(d, 700, 300 + 40);
  check(checks, 'the corner fades more than the side (round)', corner[3] + 20 < side[3], { corner, side });
  return { name: 'rounded picture with a soft edge', checks };
}

/** A prepared picture holds the soft edge (`SOFT_EDGE_STEP`) and looks as the source path draws it. */
function preparedFeather(): CaseResult {
  const checks: Check[] = [];
  const objs = [
    image('rect', [300, 200, 800, 500], { mediaId: 'quadrants', fit: 'cover', softEdge: 50 }),
    image('ellipse', [1200, 150, 500, 500], {
      mediaId: 'quadrants',
      fit: 'cover',
      softEdge: 30,
      mask: { preset: 'ellipse' },
      flipH: true,
    }),
    image('edge', [-200, 700, 900, 500], { mediaId: 'quadrants', fit: 'cover', softEdge: 60 }),
  ];
  const t = pictureTarget(objs[0]!, 1);
  check(checks, 'a soft-edged picture is prepared', !!t && t.key.includes(' e50'), t?.key ?? 'none');
  const a = draw(objs, fromSource);
  const b = draw(objs, preparedLookup());
  const dd = diff(a, b, 12);
  // Measured: at most 12 levels (the soft edge's mask is made over the bitmap's rect, not the sprite's).
  check(checks, 'prepared and source pictures agree', dd.differing <= 200 && dd.max <= 24, dd);
  // The ellipse's feather ends at its outline: eroded, not cut half-opaque.
  const rim = px(b, 1200 + 2, 400);
  check(checks, "the ellipse's rim has faded (eroded mask)", rim[3] < 30, rim);
  // A picture the canvas cuts is not faded at the canvas's edge, only at its own.
  const cut = px(b, 300, 1079);
  check(checks, 'no fade where the canvas cuts the picture', cut[3] > 240, cut);
  const own = px(b, 701, 1000);
  check(checks, 'its own edge fades', own[3] < 40, own);
  return { name: 'prepared soft edge', checks };
}

/** Banded preparation (the raster lanes' steps) gives the one-step bitmap byte for byte, soft edge included. */
function bandedFeather(): CaseResult {
  const checks: Check[] = [];
  const o = image('p', [0, 0, 1920, 1080], { mediaId: 'quadrants', fit: 'cover', softEdge: 54 });
  for (const scale of [1, 2]) {
    const t = pictureTarget(o, scale)!;
    const src = source('quadrants')!;
    const one = preparePicture(src, t)!;
    const steps = preparePictureSteps(src, t, undefined, 1 << 18);
    let n = 0;
    let r = steps.next();
    while (!r.done) {
      n++;
      r = steps.next();
    }
    const banded = r.value!;
    const read = (bmp: ImageBitmap) => {
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext('2d', { willReadFrequently: true })!;
      x.drawImage(bmp, 0, 0);
      return x.getImageData(0, 0, bmp.width, bmp.height);
    };
    const dd = diff(read(one), read(banded), 0);
    check(checks, `@${scale}: banded (${n + 1} steps) = one step`, dd.differing === 0, dd);
  }
  // As the raster lanes prepare it at 4K (PREPARE_STEP_PIXELS a step): the soft edge's multiply is banded
  // too (its mask a step, then a band a step), so no step holds the whole frame's multiply.
  // FX1's opaque scan (SHADOW_SKIP_OPAQUE_ON, on in 0.16.0) reads the finished bands after these, a band a step up to
  // the first band with a pixel short of opaque: a feathered picture's first band fades, so one read step.
  const t4 = pictureTarget(o, 2)!;
  const bands = Math.ceil(t4.h / Math.floor(PREPARE_STEP_PIXELS / t4.w));
  for (const scan of [false, true]) {
    const undo = useShadowSkip(scan);
    let steps = 1;
    try {
      const g = preparePictureSteps(source('quadrants')!, t4);
      while (!g.next().done) steps++;
    } finally {
      undo();
    }
    const want = 2 * bands + 1 + (scan ? 1 : 0);
    check(
      checks,
      `@2, opaque scan ${scan ? 'on' : 'off'}: ${steps} steps for ${bands} bands (paint, mask, multiply)`,
      steps === want,
      { steps, bands, want },
    );
  }
  return { name: 'banded preparation of a feathered picture', checks };
}

/**
 * Drawn into a tight sprite, as the outputs' asset worker draws a slide that covers part of the frame: the
 * canvas is the sprite and the drawing is translated to its origin. A prepared picture with a shadow is
 * copied where the full frame has it (it was drawn at the frame's origin, off the sprite).
 */
function intoSprite(): CaseResult {
  const checks: Check[] = [];
  const objs = [
    image('round', [660, 120, 600, 400], { mediaId: 'quadrants', fit: 'cover', radius: 80, shadow: SHADOW }),
    image('soft', [300, 600, 500, 300], { mediaId: 'quadrants', fit: 'cover', softEdge: 30, shadow: SHADOW }),
  ];
  for (const [path, lookup] of [
    ['prepared', preparedLookup()],
    ['source', fromSource],
  ] as const) {
    const full = draw(objs, lookup);
    const ox = 237;
    const oy = 91;
    // Made again for the sprite (the effect cache keeps a composite by its sub-pixel offset only: the
    // frame's would be copied, right, where the outputs make the sprite's first).
    clearEffectCache();
    const c = new OffscreenCanvas(1300, 900);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.translate(-ox, -oy);
    drawSlide2D(ctx, { id: 's', objects: objs }, { scale: 1, images: lookup, isSong: false });
    const part = ctx.getImageData(0, 0, c.width, c.height);
    const fc = new OffscreenCanvas(W, H);
    const fx = fc.getContext('2d', { willReadFrequently: true })!;
    fx.putImageData(full, 0, 0);
    const dd = diff(fx.getImageData(ox, oy, c.width, c.height), part, 12);
    check(checks, `${path}: the sprite holds what the frame holds there`, dd.differing <= 50, dd);
  }
  return { name: 'drawn into a tight sprite', checks };
}

/** A ProPresenter shape and picture with the same fields look the same (one effects path). */
function shapeVsPicture(): CaseResult {
  const checks: Check[] = [];
  const fx = { shadow: { dx: 30, dy: 20, blur: 48, color: BLACK(0.7) }, softEdge: 24 };
  for (const radius of [0, 60]) {
    const shape: ShapeObject = {
      id: 's',
      type: 'shape',
      box: { x: 500, y: 300, w: 700, h: 420, rotation: 0 },
      shape: 'rect',
      fill: RED,
      opacity: 1,
      radius,
      ...fx,
    };
    const pic = image('p', [500, 300, 700, 420], { radius, ...fx });
    const a = draw([shape], fromSource);
    const b = draw([pic], fromSource);
    const dd = diff(a, b, 10);
    // Measured: at most 5 levels (the shape's corner is the geometry engine's arc, the picture's roundRect).
    check(checks, `radius ${radius}: shape and picture agree`, dd.differing <= 200 && dd.max <= 16, dd);
  }
  return { name: 'shape and picture with the same effects', checks };
}

/** The shadow's blur is a shape's: σ = blur/√6 (not a Canvas shadowBlur of `blur`, σ = blur/2). */
function shadowSigma(): CaseResult {
  const checks: Check[] = [];
  const blur = 60;
  const o = image('p', [300, 300, 400, 400], { shadow: { dx: 600, dy: 0, blur, color: BLACK(1) } });
  const d = draw([o], preparedLookup());
  // The shadow's right edge lies at x = 1300; alpha falls as Φ((1300 - x)/σ).
  const y = 500;
  let x50 = 0;
  let x16 = 0;
  for (let x = 1200; x < 1500; x++) {
    const a = px(d, x, y)[3] / 255;
    if (!x50 && a <= 0.5) x50 = x;
    if (!x16 && a <= 0.1587) x16 = x;
  }
  const sigma = x16 - x50;
  const want = blur / Math.sqrt(6);
  check(checks, 'σ = blur/√6 (±25%)', Math.abs(sigma - want) <= want * 0.25, { sigma, want, x50 });
  return { name: 'picture shadow blur', checks };
}

/** Translucent pictures are drawn as a group: the shadow does not show through them. */
function translucent(): CaseResult {
  const checks: Check[] = [];
  const o = image('p', [400, 300, 600, 400], { opacity: 0.5, shadow: SHADOW });
  const d = draw([o], preparedLookup());
  const c = px(d, 700, 500);
  check(
    checks,
    'the centre is the picture at half alpha, no shadow under it',
    Math.abs(c[3] - 128) <= 4 && c[0] > 200,
    c,
  );
  return { name: 'translucent picture with a shadow', checks };
}

/** The effect layers are cached: a slide drawn again makes no effect canvas. */
function cached(): CaseResult {
  const checks: Check[] = [];
  clearEffectCache();
  const objs = [
    image('a', [100, 100, 500, 300], { radius: 40, shadow: SHADOW, softEdge: 20 }),
    image('b', [800, 500, 600, 400], { mediaId: 'quadrants', shadow: SHADOW }),
  ];
  const lookup = preparedLookup();
  draw(objs, lookup);
  const w0 = effectWork();
  draw(objs, lookup);
  const w1 = effectWork();
  check(checks, 'the second draw makes no effect canvas', w1.full === w0.full && w1.reduced === w0.reduced, {
    before: w0,
    after: w1,
  });
  return { name: 'effect sprite cache', checks };
}

/** No `ctx.filter` anywhere (WebKit has none on OffscreenCanvas): Canvas shadows blur instead. */
function noFilter(run: () => void): CaseResult {
  const checks: Check[] = [];
  const proto = OffscreenCanvasRenderingContext2D.prototype as unknown as Record<string, unknown>;
  const desc = Object.getOwnPropertyDescriptor(proto, 'filter');
  let set = 0;
  if (desc?.set) {
    Object.defineProperty(proto, 'filter', {
      ...desc,
      set(v: string) {
        if (v && v !== 'none') set++;
        desc.set!.call(this, v);
      },
    });
  }
  try {
    run();
  } finally {
    if (desc) Object.defineProperty(proto, 'filter', desc);
  }
  check(checks, 'no ctx.filter set', set === 0, { set });
  return { name: 'WebKit-safe blur', checks };
}

// ── B5 Part B: reflection and inner shadow (`PICTURE_FX_ON`) ──────────────────────────────────────────────

const INNER = { dx: 0, dy: 16, blur: 24, color: BLACK(0.7) };
const REFL = { dist: 4, blur: 6, stA: 0.5, stPos: 0, endA: 0, endPos: 0.6 };

/** A prepared picture holds its inner shadow (`INNER_SHADOW_STEP`) and looks as the source path draws it. */
function fxPreparedVsSource(): CaseResult {
  const checks: Check[] = [];
  const objs = [
    image('inner', [200, 150, 700, 400], { mediaId: 'quadrants', fit: 'cover', innerShadow: INNER }),
    image('both', [1000, 80, 600, 350], {
      mediaId: 'quadrants',
      fit: 'cover',
      innerShadow: INNER,
      reflection: REFL,
    }),
    image('masked', [300, 620, 500, 300], {
      mediaId: 'quadrants',
      fit: 'cover',
      innerShadow: { dx: 10, dy: -8, blur: 12, color: BLACK(0.8) },
      mask: { preset: 'ellipse' },
      flipH: true,
      softEdge: 10,
    }),
    image('refl', [1100, 560, 500, 250], { reflection: { ...REFL, stA: 0.8, endPos: 0.8, blur: 0 } }),
    // A hard inner shadow (σ under 2 px): cast at full resolution, cut to the silhouette.
    image('hard', [1000, 620, 400, 300], {
      mediaId: 'quadrants',
      fit: 'cover',
      innerShadow: { dx: 8, dy: 8, blur: 2, color: BLACK(0.8) },
      mask: { preset: 'ellipse' },
    }),
  ];
  const t = pictureTarget(objs[0]!, 1);
  check(
    checks,
    'an inner-shadowed picture is prepared with it',
    !!t && / i[0-9a-z]+/.test(t.key),
    t?.key ?? 'none',
  );
  for (const o of objs) {
    clearEffectCache();
    const a = draw([o], fromSource);
    const b = draw([o], preparedLookup());
    const dd = diff(a, b, 12);
    check(checks, `${o.id}: prepared and source pictures agree`, dd.differing <= 200 && dd.max <= 24, dd);
  }
  return { name: 'prepared and source picture effects (B5)', checks };
}

/** What the two effects look like: the shadow inside the edge it falls from, the reflection fading by `endPos`. */
function fxLooks(): CaseResult {
  const checks: Check[] = [];
  const o = image('p', [400, 100, 800, 400], {
    innerShadow: { dx: 0, dy: 20, blur: 10, color: BLACK(0.9) },
    reflection: { dist: 0, blur: 0, stA: 0.6, stPos: 0, endA: 0, endPos: 0.5 },
  });
  for (const [path, lookup] of [
    ['prepared', preparedLookup()],
    ['source', fromSource],
  ] as const) {
    clearEffectCache();
    const d = draw([o], lookup);
    const top = px(d, 800, 104);
    const mid = px(d, 800, 300);
    const bottom = px(d, 800, 496);
    check(
      checks,
      `${path}: the top edge (the side the shadow falls from) is darker than the centre`,
      top[0] < mid[0] - 60,
      { top, mid },
    );
    check(checks, `${path}: the bottom edge is the picture`, Math.abs(bottom[0] - mid[0]) <= 8, {
      bottom,
      mid,
    });
    const out = px(d, 390, 300);
    check(checks, `${path}: nothing outside the box beside it`, out[3] === 0, out);
    const near = px(d, 800, 503);
    check(
      checks,
      `${path}: just below the box, the reflection at about 0.6`,
      Math.abs(near[3] - 153) <= 20 && near[0] > 150,
      near,
    );
    const half = px(d, 800, 600);
    check(checks, `${path}: a quarter box below, about 0.3`, Math.abs(half[3] - 77) <= 20, half);
    const past = px(d, 800, 712);
    check(checks, `${path}: past endPos, nothing`, past[3] <= 4, past);
  }
  return { name: 'inner shadow and reflection (B5)', checks };
}

/** The reflection lies between the picture's shadow and the picture (PowerPoint's order). */
function fxOrder(): CaseResult {
  const checks: Check[] = [];
  const objs = [
    image('o', [400, 200, 600, 300], {
      shadow: { dx: 0, dy: 120, blur: 0, color: BLACK(1) },
      reflection: { dist: 0, blur: 0, stA: 1, stPos: 0, endA: 1, endPos: 0.3 },
    }),
    image('s', [1100, 200, 600, 300], {
      softEdge: 6,
      shadow: { dx: 0, dy: 120, blur: 0, color: BLACK(1) },
      reflection: { dist: 0, blur: 0, stA: 1, stPos: 0, endA: 1, endPos: 0.3 },
    }),
  ];
  for (const [path, lookup] of [
    ['prepared', preparedLookup()],
    ['source', fromSource],
  ] as const) {
    clearEffectCache();
    const d = draw(objs, lookup);
    for (const [name, x] of [
      ['plain', 700],
      ['soft-edged', 1400],
    ] as const) {
      const over = px(d, x, 540);
      check(
        checks,
        `${path}, ${name}: the reflection is drawn over the shadow`,
        over[0] > 180 && over[1] < 80 && over[3] > 240,
        over,
      );
      const shadow = px(d, x, 604);
      check(
        checks,
        `${path}, ${name}: past the reflection, the shadow`,
        shadow[0] < 40 && shadow[3] > 220,
        shadow,
      );
      const pic = px(d, x, 350);
      check(checks, `${path}, ${name}: the picture over both`, pic[0] > 180 && pic[1] < 80, pic);
    }
  }
  // The same picture without its reflection (an edit), drawn from the same caches: its shadow is drawn with it.
  for (const [path, lookup] of [
    ['prepared', preparedLookup()],
    ['source', fromSource],
  ] as const) {
    clearEffectCache();
    draw(objs, lookup);
    const plain = objs.map((o) => ({ ...o, reflection: undefined }));
    const d = draw(plain, lookup);
    for (const [name, x] of [
      ['plain', 700],
      ['soft-edged', 1400],
    ] as const) {
      const shade = px(d, x, 540);
      check(
        checks,
        `${path}, ${name}, its reflection removed: the shadow is drawn`,
        shade[0] < 40 && shade[3] > 220,
        shade,
      );
    }
  }
  return { name: 'reflection between shadow and picture (B5)', checks };
}

/** Banded preparation gives the one-step bitmap byte for byte with an inner shadow too. */
function bandedInner(): CaseResult {
  const checks: Check[] = [];
  const o = image('p', [0, 0, 1920, 1080], {
    mediaId: 'quadrants',
    fit: 'cover',
    innerShadow: INNER,
    softEdge: 20,
  });
  for (const scale of [1, 2]) {
    const t = pictureTarget(o, scale)!;
    const src = source('quadrants')!;
    const one = preparePicture(src, t)!;
    const steps = preparePictureSteps(src, t, undefined, 1 << 18);
    let r = steps.next();
    while (!r.done) r = steps.next();
    const banded = r.value!;
    const dd = diff(readBitmap(one), readBitmap(banded), 0);
    check(checks, `@${scale}: banded = one step`, dd.differing === 0, dd);
  }
  return { name: 'banded preparation of an inner-shadowed picture', checks };
}

/**
 * The B1 slice cap (50 ms) holds for every step of a full 4K frame with an inner shadow. Every run takes the same steps, so
 * each step counts with its best of three runs: a busy machine interrupts some step in every run, a slow step is slow in all.
 */
function innerSlice(): CaseResult {
  const checks: Check[] = [];
  const o = image('p', [0, 0, 1920, 1080], {
    mediaId: 'quadrants',
    fit: 'cover',
    innerShadow: { dx: 30, dy: 30, blur: 200, color: BLACK(0.8) },
  });
  const t = pictureTarget(o, 2)!;
  const src = source('quadrants')!;
  const best: number[] = [];
  let steps = 0;
  for (let run = 0; run < 3; run++) {
    const g = preparePictureSteps(src, t);
    steps = 0;
    for (;;) {
      const t0 = performance.now();
      const r = g.next();
      best[steps] = Math.min(best[steps] ?? Number.POSITIVE_INFINITY, performance.now() - t0);
      steps++;
      if (r.done) break;
    }
  }
  const longest = Math.max(...best);
  check(checks, `@2 (${steps} steps): the longest step is within the 50 ms slice cap`, longest <= 50, {
    ms: Math.round(longest * 10) / 10,
  });
  // The bands' layers lie on the reduced grid (k = 8 at this σ): no full-resolution layer, and their px a small part
  // of the target's, masked or not (on full-resolution layers they were the whole target again).
  for (const [name, extra] of [
    ['box', {}],
    ['ellipse', { mask: { preset: 'ellipse' } }],
  ] as const) {
    const m = image('p', [0, 0, 1920, 1080], {
      mediaId: 'quadrants',
      fit: 'cover',
      innerShadow: { dx: 30, dy: 30, blur: 200, color: BLACK(0.8) },
      ...extra,
    });
    const mt = pictureTarget(m, 2)!;
    const plain = pictureTarget(
      image('p', [0, 0, 1920, 1080], { mediaId: 'quadrants', fit: 'cover', ...extra }),
      2,
    )!;
    const counted = (target: PictureTarget) => {
      const w0 = effectWork();
      const g = preparePictureSteps(src, target);
      while (!g.next().done);
      const w1 = effectWork();
      return { full: w1.full - w0.full, reduced: w1.reduced - w0.reduced };
    };
    const base = counted(plain);
    const w = counted(mt);
    const layers = { full: w.full - base.full, reduced: w.reduced - base.reduced };
    check(
      checks,
      `@2, ${name}: the inner shadow's band layers are reduced, under a tenth of the target's px`,
      layers.full === 0 && layers.reduced > 0 && layers.reduced <= (mt.w * mt.h) / 10,
      { ...layers, target: mt.w * mt.h },
    );
  }
  return { name: 'inner shadow slice cap', checks };
}

/**
 * The canvases a draw makes at 3840 x 2160 (every OffscreenCanvas, the effect, reflection and inner-shadow layers
 * included): a reflected picture with a shadow and an inner shadow drawn again makes none (its layers are cached),
 * prepared or from the source; an inner shadow drawn from the source is cast on a reduced layer (cold: at most a
 * quarter frame of px past its composite; cast at full resolution it was a whole frame more).
 */
function fxWork(): CaseResult {
  const checks: Check[] = [];
  const Native = globalThis.OffscreenCanvas;
  let sizes: number[] = [];
  globalThis.OffscreenCanvas = class extends Native {
    constructor(w: number, h: number) {
      super(w, h);
      sizes.push(w * h);
    }
  } as typeof OffscreenCanvas;
  const counted = (run: () => void) => {
    sizes = [];
    run();
    // The draw's own canvas (the frame, the first made) is not the effects'.
    const own = sizes.slice(1);
    return { px: own.reduce((a, b) => a + b, 0), canvases: own.length };
  };
  const frame = 4 * W * H;
  try {
    const reflected = image('p', [0, 40, 1920, 640], {
      mediaId: 'quadrants',
      fit: 'cover',
      reflection: { ...REFL, endPos: 0.9 },
      shadow: SHADOW,
      innerShadow: INNER,
    });
    for (const [path, lookup] of [
      ['prepared', preparedLookup()],
      ['source', fromSource],
    ] as const) {
      clearEffectCache();
      draw([reflected], lookup, 2);
      const again = counted(() => draw([reflected], lookup, 2));
      check(checks, `${path}: a reflected picture drawn again makes no canvas`, again.canvases === 0, again);
    }
    const inner = image('p', [0, 0, 1920, 1080], { mediaId: 'quadrants', fit: 'cover', innerShadow: INNER });
    clearEffectCache();
    const cold = counted(() => draw([inner], fromSource, 2));
    check(
      checks,
      'a full-frame inner shadow from the source: its layers make at most a quarter frame past its composite',
      cold.px <= frame * 1.25,
      cold,
    );
    // A thumbnail strip (240 px wide) of slides with their own reflected pictures, one with a shadow: drawn again it
    // makes no canvas, and a slide's layers hold a small share of the shared cache (500 slides' fit in it).
    clearEffectCache();
    const strip: SlideObject[][] = [];
    for (let i = 0; i < 40; i++)
      strip.push([
        image(`a${i}`, [60, 60, 1200 + i, 500], {
          mediaId: 'quadrants',
          fit: 'cover',
          reflection: { ...REFL, endPos: 0.9 },
          shadow: SHADOW,
        }),
        image(`b${i}`, [1300, 200, 520 + i, 360], { mediaId: 'quadrants', fit: 'cover', reflection: REFL }),
      ]);
    const thumb = (objs: SlideObject[]) => {
      const c = new OffscreenCanvas(240, 135);
      drawSlide2D(
        c.getContext('2d')!,
        { id: 's', objects: objs },
        { scale: 240 / 1920, images: fromSource, isSong: false },
      );
    };
    for (const objs of strip) thumb(objs);
    const bytes = effectCacheBytes();
    const second = counted(() => {
      new OffscreenCanvas(1, 1);
      for (const objs of strip) thumb(objs);
    });
    check(
      checks,
      'a thumbnail strip of reflected pictures drawn again makes only its own canvases',
      second.canvases === strip.length,
      second,
    );
    check(
      checks,
      "a reflected slide's thumbnail layers hold at most 1/500 of the effect cache",
      bytes / strip.length <= EFFECT_CACHE_BYTES / 500,
      { perSlide: Math.round(bytes / strip.length), cache: EFFECT_CACHE_BYTES },
    );
  } finally {
    globalThis.OffscreenCanvas = Native;
  }
  return { name: 'canvases of reflected and inner-shadowed pictures at 4K (B5)', checks };
}

/**
 * C3 X1 deepen: the edge cases a pptx picture's outer shadow and soft edge meet (the converter writes them since C3):
 * a turned picture (the shadow's offset is in slide space: the converter turns its direction, `pictureEffects`), a
 * cropped one, one cut to a mask, a tiny one with the largest effects, and a full-frame one with the largest shadow at
 * 4K. Each on both paths (prepared on the outputs, from the source elsewhere).
 */
function pptxEdges(): CaseResult {
  const checks: Check[] = [];
  const Native = globalThis.OffscreenCanvas;
  let largest = 0;
  globalThis.OffscreenCanvas = class extends Native {
    constructor(w: number, h: number) {
      super(w, h);
      largest = Math.max(largest, w * h);
    }
  } as typeof OffscreenCanvas;
  try {
    const hard = (dx: number, dy: number) => ({ dx, dy, blur: 0, color: BLACK(1) });
    // A turned square: its shadow is the square moved 80 px right on the slide, not along the turned box.
    const turned = image('t', [600, 300, 300, 300], { shadow: hard(80, 0) });
    turned.box.rotation = 45;
    // A cropped picture with both effects (the quadrants' middle half).
    const cropped = image('c', [1100, 100, 600, 300], {
      mediaId: 'quadrants',
      fit: 'stretch',
      crop: { l: 0.25, t: 0, r: 0.25, b: 0 },
      shadow: SHADOW,
      softEdge: 24,
    });
    // An ellipse: its shadow is the ellipse's, not the box's.
    const masked = image('m', [300, 650, 400, 300], { mask: { preset: 'ellipse' }, shadow: hard(40, 40) });
    for (const [path, lookup] of [
      ['prepared', preparedLookup()],
      ['source', fromSource],
    ] as const) {
      clearEffectCache();
      const d = draw([turned, cropped, masked], lookup);
      const far = px(d, 1000, 450);
      check(
        checks,
        `${path}, turned: the shadow is the square moved right on the slide`,
        far[3] > 200 && far[0] < 30,
        far,
      );
      const along = px(d, 806, 690);
      check(checks, `${path}, turned: not moved along the turned box`, along[3] < 20, along);
      // Below the cropped picture's bottom edge (its soft edge fades the shadow's too): darker than without a shadow.
      const bare = draw([{ ...cropped, shadow: undefined }], lookup);
      const under = px(d, 1400, 100 + 300 + 10);
      const none = px(bare, 1400, 100 + 300 + 10);
      check(checks, `${path}, cropped: its shadow shows below it`, under[3] > none[3] + 40 && under[0] < 30, {
        under,
        none,
      });
      const corner = px(d, 300 + 400 + 30, 650 + 300 + 30);
      check(checks, `${path}, masked: no shadow at the box's corner`, corner[3] < 10, corner);
      const side = px(d, 300 + 400 + 20, 650 + 150 + 40);
      check(checks, `${path}, masked: the ellipse's shadow beside it`, side[3] > 200 && side[0] < 30, side);
    }
    const a = draw([turned, cropped, masked], fromSource);
    clearEffectCache();
    const b = draw([turned, cropped, masked], preparedLookup());
    const dd = diff(a, b, 12);
    check(
      checks,
      'turned, cropped, masked: prepared and source pictures agree',
      dd.differing <= 400 && dd.max <= 32,
      dd,
    );
    // A tiny picture with the largest effects, and a full-frame one with the largest shadow, at 1x and 2x (4K).
    const big = { dx: 500, dy: -500, blur: 500, color: BLACK(0.8) };
    const tiny = image('x', [100, 100, 2, 2], { shadow: big, softEdge: 500 });
    const full = image('f', [0, 0, 1920, 1080], {
      mediaId: 'quadrants',
      fit: 'cover',
      shadow: big,
      softEdge: 500,
    });
    for (const scale of [1, 2])
      for (const [path, lookup] of [
        ['prepared', preparedLookup()],
        ['source', fromSource],
      ] as const) {
        clearEffectCache();
        largest = 0;
        let error = '';
        try {
          draw([tiny, full], lookup, scale);
        } catch (e) {
          error = String(e);
        }
        check(
          checks,
          `@${scale} ${path}: tiny and full-frame pictures with the largest effects draw`,
          !error,
          error,
        );
        check(
          checks,
          `@${scale} ${path}: no canvas past the frame or EFFECT_MAX_PIXELS`,
          largest <= Math.max(W * H * scale * scale, EFFECT_MAX_PIXELS),
          { largest, frame: W * H * scale * scale },
        );
      }
  } finally {
    globalThis.OffscreenCanvas = Native;
  }
  return { name: 'pptx picture shadow and soft edge edge cases (C3 X1 deepen)', checks };
}

function readBitmap(bmp: ImageBitmap): ImageData {
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(bmp, 0, 0);
  return x.getImageData(0, 0, bmp.width, bmp.height);
}

export function runCases(): CaseResult[] {
  const out: CaseResult[] = [];
  const all = [
    intoSprite,
    roundedShadow,
    roundedLegacy,
    roundedFeather,
    preparedFeather,
    bandedFeather,
    shapeVsPicture,
    shadowSigma,
    translucent,
    cached,
    fxPreparedVsSource,
    fxLooks,
    fxOrder,
    bandedInner,
    innerSlice,
    fxWork,
    pptxEdges,
  ];
  out.push(
    noFilter(() => {
      clearEffectCache();
      for (const c of all) out.push(c());
    }),
  );
  return out;
}

(globalThis as unknown as { __pictureEffects: typeof runCases }).__pictureEffects = runCases;
