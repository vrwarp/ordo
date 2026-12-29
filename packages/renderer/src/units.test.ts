import { LOOK_MAIN, type ShapeObject, type Slide, type SlideObject } from '@ordo/domain';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RELEASE_CANVASES_ON, setCanvasRelease } from './canvas-release.ts';
import { clampSlide } from './clamp.ts';
import { drawableContent } from './content.ts';
import { EFFECT_STEP_PIXELS } from './effects.ts';
import { RecPath } from './geom/path2d.test-util.ts';
import { clearGeomFiles, putGeomFile } from './geom/stored.ts';
import { legacyOf, overGeomBudget, slideBudget, withinDrawBudget } from './geombudget.ts';
import { sceneSlides } from './scene-raster.ts';
import { geomShapeReach, slideReach } from './sprite.ts';
import { drawSlide2D } from './text2d.ts';
import { type TraceCtx, traceCtx } from './trace.test-util.ts';
import {
  clearUnits,
  type GeomUnit,
  makeUnit,
  prepareSlideUnits,
  putUnit,
  setEffectUnits,
  slideUnits,
  slideUnitsLeft,
  UNIT_SLIDE_AREAS,
  unitCache,
  unitOf,
  unitReady,
  unitsOfSlide,
  unitUnmade,
  unitWork,
} from './units.ts';

/*
 * Geometry units (design/27 §12-13, M9 "Slow-to-draw elements", Runtime): an object the slide's drawing budget
 * sends to its legacy copy is drawn whole from a unit made in slices, wherever the legacy copy would be drawn.
 */

beforeAll(() => vi.stubGlobal('Path2D', RecPath));

// These tests find a scratch or unit canvas by its size after the run, so they run with EP-4's release off (injected;
// 0.16.0 ships RELEASE_CANVASES_ON on). The release of these same canvases is canvas-release.test.ts's.
beforeAll(() => setCanvasRelease(false));
afterAll(() => setCanvasRelease(RELEASE_CANVASES_ON));
afterEach(() => {
  clearUnits();
  clearGeomFiles();
  vi.unstubAllGlobals();
  vi.stubGlobal('Path2D', RecPath);
});

/** A path zigzagging across a 2000 x 2000 space (a costly fill within the per-geometry bound). */
function zigzag(points: number): string {
  let d = 'M 1000 1000';
  for (let k = 1; k < points; k++) {
    const a = (k / points) * Math.PI * 2 * 37;
    const r = k % 2 ? 1000 : 50;
    d += ` L ${(1000 + r * Math.cos(a)).toFixed(1)} ${(1000 + r * Math.sin(a)).toFixed(1)}`;
  }
  return `${d} Z`;
}

const shape = (id: string, extra: Partial<ShapeObject> = {}): ShapeObject => ({
  id,
  type: 'shape',
  box: { x: 100, y: 50, w: 1600, h: 900, rotation: 0 },
  shape: 'rect',
  fill: { r: 0, g: 0, b: 0, a: 1 },
  opacity: 1,
  radius: 0,
  geom: { paths: [{ d: zigzag(250), w: 2000, h: 2000 }] },
  ...extra,
});

/** A slide past `GEOM_COST.slide`: eight zigzags, the last ones drawn as their legacy shapes by the budget. */
function busySlide(extra: Partial<ShapeObject> = {}): Slide {
  return {
    id: 'busy',
    objects: Array.from({ length: 12 }, (_, i) =>
      shape(`z${i}`, {
        box: { x: 50 + (i % 4) * 400 + i, y: 50 + Math.floor(i / 4) * 250, w: 700, h: 500, rotation: 0 },
        // Each its own colour: units are keyed by what they draw, not where (units.key.test.ts), so twelve
        // identical shapes inside the frame would share one.
        fill: { r: i, g: 0, b: 0, a: 1 },
        ...extra,
      }),
    ),
  };
}

/** The clamped objects a slide draws, as `drawSlide2D` hands them to the budget. */
const objectsOf = (s: Slide) => drawableContent(clampSlide(s)).objects;

/** A picture standing in for a unit's bitmap (the trace logs it by its size and id). */
const fakeBitmap = (u: GeomUnit) => ({
  width: u.rect.w,
  height: u.rect.h,
  id: `unit-${u.object.id}`,
  close() {},
});

/** Every unit the slide asks for, made ready with a stand-in picture. */
function ready(slide: Slide, scale = 1): readonly GeomUnit[] {
  const units = slideUnits(objectsOf(slide), scale);
  for (const u of units) expect(putUnit(u, fakeBitmap(u) as unknown as CanvasImageSource)).toBe(true);
  return units;
}

/** The fills and strokes of a trace (what a legacy rect or a geometry paints). */
const paints = (t: TraceCtx) => t.trace.filter((e) => e[0] === 'call' && /^(fill|stroke)/.test(e[1]));
const images = (t: TraceCtx) => t.trace.filter((e) => e[0] === 'call' && e[1] === 'drawImage');

describe('geometry units (M9 Slow-to-draw, Runtime)', () => {
  it('asks for a unit for each object the budget sends to a legacy copy, in z-order', () => {
    const slide = busySlide();
    const objects = objectsOf(slide);
    const over = [...overGeomBudget(objects)];
    expect(over.length).toBeGreaterThanOrEqual(4);
    const units = slideUnits(objects, 2);
    // In z-order, while their area stays within one frame: the rest keep their legacy copies.
    expect(units.length).toBeGreaterThanOrEqual(2);
    expect(units.length).toBeLessThan(over.length);
    expect(units.map((u) => u.object)).toEqual(over.filter((o) => units.some((u) => u.object === o)));
    expect(units.reduce((a, u) => a + u.rect.w * u.rect.h, 0)).toBeLessThanOrEqual(
      3840 * 2160 * UNIT_SLIDE_AREAS,
    );
    // Drawn whole without effects, at the device scale, over its reach cut to the frame at an integer origin.
    for (const u of units) {
      expect(u.scale).toBe(2);
      for (const v of Object.values(u.rect)) expect(Number.isInteger(v)).toBe(true);
      expect(u.rect.x).toBeGreaterThanOrEqual(0);
      expect(u.rect.y).toBeGreaterThanOrEqual(0);
      expect(u.rect.x + u.rect.w).toBeLessThanOrEqual(3840);
      expect(u.rect.y + u.rect.h).toBeLessThanOrEqual(2160);
      expect(u.bytes).toBe(u.rect.w * u.rect.h * 4);
      const r = geomShapeReach(u.drawn as ShapeObject, 2)!;
      expect(u.rect.x).toBe(Math.floor(r.x * 2));
      expect(u.rect.y).toBe(Math.floor(r.y * 2));
    }
    // Memoised; none for a slide within the budget, a look that draws bands, or text.
    expect(slideUnits(objects, 2)).toBe(units);
    expect(unitsOfSlide({ id: 'calm', objects: [shape('a')] }, 2)).toEqual([]);
    expect(
      unitsOfSlide(slide, 2, {
        ...LOOK_MAIN,
        layers: { ...LOOK_MAIN.layers, slide: { mode: 'hidden' } },
      } as never),
    ).toEqual([]);
    expect(
      unitOf({ id: 't', type: 'text', box: shape('x').box, text: 'Hi' } as SlideObject, 1),
    ).toBeUndefined();
  });

  it('a slide past GEOM_COST.slide with ready units draws no legacy fill for them: each copied 1:1 at its origin', () => {
    const slide = busySlide();
    const objects = objectsOf(slide);
    // Without units: the legacy copies are drawn (a fill each).
    const before = traceCtx(1920, 1080);
    drawSlide2D(before, slide, { scale: 1 });
    expect(images(before)).toEqual([]);
    const units = ready(slide);
    const after = traceCtx(1920, 1080);
    drawSlide2D(after, slide, { scale: 1 });
    // Each object past the budget is one copy of its unit at its rect's origin, and no legacy paint is left.
    expect(images(after)).toEqual(
      units.map((u) => [
        'call',
        'drawImage',
        { image: [u.rect.w, u.rect.h, `unit-${u.object.id}`] },
        u.rect.x,
        u.rect.y,
      ]),
    );
    expect(paints(before).length - paints(after).length).toBe(units.length);
    // The other objects are drawn as before (within the budget, or as legacy copies past the units' frame), in
    // the same order around the copies.
    const copied = new Set(units.map((u) => u.object));
    const drawn = withinDrawBudget(objects);
    const live = objects.flatMap((o, i) => (copied.has(o) ? [] : [drawn[i]!]));
    const alone = traceCtx(1920, 1080);
    drawSlide2D(alone, { id: 'live', objects: live }, { scale: 1 });
    expect(paints(after)).toEqual(paints(alone));
  });

  it('leaves the legacy copy where the unit is not ready, at another scale or under a transform', () => {
    const slide = busySlide();
    const [first, ...rest] = slideUnits(objectsOf(slide), 1);
    putUnit(first!, fakeBitmap(first!) as unknown as CanvasImageSource);
    const t = traceCtx(1920, 1080);
    drawSlide2D(t, slide, { scale: 1 });
    expect(images(t)).toHaveLength(1);
    expect(rest.length).toBeGreaterThan(0);
    // At 2x the unit of 1x is not used.
    const big = traceCtx(3840, 2160);
    drawSlide2D(big, slide, { scale: 2 });
    expect(images(big)).toEqual([]);
    // Under a scale (the editor's zoom), a copy would not be 1:1: every legacy copy is drawn as before.
    const zoomed = traceCtx(1920, 1080);
    zoomed.scale(0.5, 0.5);
    drawSlide2D(zoomed, slide, { scale: 1 });
    expect(images(zoomed)).toEqual([]);
    // A whole-pixel translation (a tight sprite's surface) keeps the copy exact.
    const sprite = traceCtx(1920, 1080);
    sprite.translate(-64, -32);
    drawSlide2D(sprite, slide, { scale: 1 });
    expect(images(sprite)).toHaveLength(1);
  });

  // Unit keys: units.key.test.ts (effect units key what a unit draws, its effects and kind included).

  it("a geometry file not read yet makes no unit; once read, the slide's units are worked out again", () => {
    const hash = 'a'.repeat(64);
    const slide: Slide = {
      id: 'file',
      objects: Array.from({ length: 8 }, (_, i) =>
        shape(`f${i}`, {
          box: { x: 100 + i, y: 50, w: 1600, h: 900, rotation: 0 },
          geom: { ref: hash } as never,
        }),
      ),
    };
    expect(unitsOfSlide(slide, 1)).toEqual([]);
    putGeomFile(hash, { paths: [{ d: zigzag(250), w: 2000, h: 2000 }] });
    const units = unitsOfSlide(slide, 1);
    expect(units.length).toBeGreaterThan(0);
  });

  it('copies only units of the current plan: a plan made before a geometry file was read is made again first', () => {
    const slide = busySlide();
    const units = ready(slide);
    const drawn = () => {
      const t = traceCtx(1920, 1080);
      drawSlide2D(t, slide, { scale: 1 });
      return images(t).length;
    };
    expect(drawn()).toBe(units.length);
    // Another file read: the budget and the plan are worked out again before a unit is copied.
    putGeomFile('b'.repeat(64), { paths: [{ d: 'M 0 0 L 10 0 L 10 10 Z', w: 10, h: 10 }] });
    expect(drawn()).toBe(0);
    expect(unitsOfSlide(slide, 1).map((u) => u.key)).toEqual(units.map((u) => u.key));
    expect(drawn()).toBe(units.length);
  });

  it("cuts a unit to the frame: an object partly off the slide is drawn from the frame's edge", () => {
    const slide: Slide = {
      id: 'off',
      objects: Array.from({ length: 8 }, (_, i) =>
        shape(`o${i}`, { box: { x: -400 + i, y: 700, w: 1600, h: 900, rotation: 0 } }),
      ),
    };
    const units = slideUnits(objectsOf(slide), 1);
    expect(units.length).toBeGreaterThan(0);
    for (const u of units) {
      expect(u.rect.x).toBe(0);
      expect(u.rect.y + u.rect.h).toBe(1080);
    }
  });

  it("sizes a slide's reach by the unit's rect where the unit is drawn: its original's drawn bounds", () => {
    const slide = busySlide();
    const objects = objectsOf(slide);
    const last = slideUnits(objects, 1).at(-1)!.object;
    const lonely: Slide = { id: 'one', objects: [last] };
    // Within the budget alone: the slide reaches its original's drawn bounds.
    const original = slideReach(traceCtx(), lonely, { scale: 1 })!;
    // On the busy slide, the legacy copy reaches its box until the unit is ready, then its original's bounds.
    const legacyOnly: Slide = { id: 'legacy', objects: [withinDrawBudget(objects)[objects.indexOf(last)]!] };
    const { x, y, w, h } = last.box;
    expect(slideReach(traceCtx(), legacyOnly, { scale: 1 })).toEqual({ x, y, w, h });

    ready(slide);
    const viaUnit = slideReach(traceCtx(), legacyOnly, { scale: 1 })!;
    const u = unitOf(last, 1)!;
    expect(viaUnit).toEqual({ x: u.rect.x, y: u.rect.y, w: u.rect.w, h: u.rect.h });
    // The unit's rect is the original's drawn bounds rounded out to whole device px.
    expect(viaUnit.x).toBeLessThanOrEqual(original.x);
    expect(viaUnit.y).toBeLessThanOrEqual(original.y);
    expect(viaUnit.x + viaUnit.w).toBeGreaterThanOrEqual(original.x + original.w);
    expect(viaUnit.y + viaUnit.h).toBeGreaterThanOrEqual(original.y + original.h);
    expect(viaUnit.w - original.w).toBeLessThan(2);
    expect(viaUnit.h - original.h).toBeLessThan(2);
  });

  it("keeps the budget's legacy copies in a scene's parts, so base and over draw their units too", () => {
    const slide: Slide = {
      id: 'scene',
      objects: [
        {
          id: 'vid',
          type: 'image',
          box: { x: 1500, y: 800, w: 300, h: 200, rotation: 0 },
          mediaId: 'm',
          fit: 'contain',
          opacity: 1,
          radius: 0,
          play: { mediaId: 'clip' },
        } as SlideObject,
        ...busySlide().objects,
      ],
    };
    const objects = objectsOf(slide);
    const copies = [...slideBudget(objects).values()];
    expect(copies.length).toBeGreaterThan(0);
    for (const c of copies) expect(legacyOf(c)?.original).toBeDefined();
    ready(slide);
    const scene = sceneSlides(traceCtx(), slide, LOOK_MAIN, 1, () => undefined, 'vid')!;
    // Base and over hold the very legacy copies (clamping them again keeps them), so their units are found.
    const parts = [...scene.base.objects, ...(scene.over?.objects ?? [])];
    for (const c of copies) expect(parts).toContain(c);
    for (const part of [scene.base, scene.over].filter((p) => p !== null)) {
      expect(clampSlide(part).objects).toEqual(part.objects);
      for (const o of clampSlide(part).objects) if (legacyOf(o)) expect(copies).toContain(o);
    }
    const t = traceCtx(1920, 1080);
    drawSlide2D(t, scene.base, { scale: 1 });
    if (scene.over) drawSlide2D(t, scene.over, { scale: 1 });
    expect(images(t)).toHaveLength(slideUnits(objects, 1).length);
  });
});

/** A canvas standing in for OffscreenCanvas: a trace context, its bitmap a record of its size. */
class FakeOffscreenCanvas {
  static made: FakeOffscreenCanvas[] = [];
  readonly width: number;
  readonly height: number;
  readonly ctx: TraceCtx;
  constructor(w: number, h: number) {
    this.width = w;
    this.height = h;
    const t = traceCtx(w, h);
    // The trace has no pixels: a read gives a transparent one.
    (t as unknown as { getImageData: unknown }).getImageData = () => ({ data: new Uint8ClampedArray(4) });
    // Its `canvas` is this canvas, as an OffscreenCanvas's context's is (a unit may be the canvas it was drawn on).
    this.ctx = new Proxy(t, { get: (target, k) => (k === 'canvas' ? this : Reflect.get(target, k)) });
    FakeOffscreenCanvas.made.push(this);
  }
  getContext() {
    return this.ctx;
  }
  transferToImageBitmap() {
    return { width: this.width, height: this.height, close() {} };
  }
}

describe('making geometry units in slices', () => {
  const run = (log: { slices: number; checks: number }) => ({
    slice: async <T>(fn: () => T) => {
      log.slices++;
      return fn();
    },
    check: () => {
      log.checks++;
    },
  });

  it('draws a unit call by call on a scratch of the frame, then copies its rect, in turns, and keeps it', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    FakeOffscreenCanvas.made = [];
    // Shapes of two paths and an outline: a fill and an outline each, four draw calls.
    const slide = busySlide({
      geom: {
        paths: [
          { d: zigzag(150), w: 2000, h: 2000 },
          { d: zigzag(100), w: 2000, h: 2000 },
        ],
      },
      stroke: { width: 1, color: { r: 255, g: 0, b: 0, a: 1 } },
    });
    const u = slideUnits(objectsOf(slide), 2)[0];
    expect(u).toBeDefined();
    // A clock where each step takes 3 ms: about one step a turn (half of SLICE_MS is 5 ms).
    let clock = 0;
    const log = { slices: 0, checks: 0 };
    const before = unitWork();
    const longest = await makeUnit(u!, {
      ...run(log),
      now: () => {
        clock += 1.5;
        return clock;
      },
    });
    expect(longest).toBeGreaterThan(0);
    expect(unitReady(u!)).toBeDefined();
    const [scratch, unit] = FakeOffscreenCanvas.made.slice(-2);
    // The scratch is the frame at the job's scale, drawn at the frame's own transform: no clip, no offset.
    expect([scratch!.width, scratch!.height]).toEqual([3840, 2160]);
    const drawn = scratch!.ctx.trace.filter((e) => e[0] === 'call');
    expect(drawn.filter((e) => e[1] === 'clip')).toEqual([]);
    expect(drawn.filter((e) => e[1] === 'fill')).toHaveLength(2);
    expect(drawn.filter((e) => e[1] === 'stroke')).toHaveLength(2);
    // Its rect copied 1:1 into the unit's own picture, a band of whole rows (EFFECT_STEP_PIXELS) a step.
    expect([unit!.width, unit!.height]).toEqual([u!.rect.w, u!.rect.h]);
    const { x, y, w, h } = u!.rect;
    const rows = Math.floor(EFFECT_STEP_PIXELS / w);
    const bands: unknown[] = [];
    for (let y0 = 0; y0 < h; y0 += rows) {
      const n = Math.min(rows, h - y0);
      bands.push(['call', 'drawImage', { image: [3840, 2160, ''] }, x, y + y0, w, n, 0, y0, w, n]);
    }
    expect(unit!.ctx.trace.filter((e) => e[1] === 'drawImage')).toEqual(bands);
    const work = unitWork();
    expect(work.made - before.made).toBe(1);
    // The scratch, four calls and the copy's bands.
    expect(work.steps - before.steps).toBe(1 + 4 + bands.length);
    expect(log.slices).toBe(work.turns - before.turns);
    expect(log.slices).toBeGreaterThan(1);
    expect(log.checks).toBeGreaterThanOrEqual(log.slices);
    // Ready: made again, nothing is drawn.
    expect(await makeUnit(u!, run(log))).toBe(0);
    expect(unitWork().made).toBe(work.made);
  });

  it('stops at a cancelled job and keeps nothing', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const [u] = slideUnits(objectsOf(busySlide()), 1);
    let n = 0;
    await expect(
      makeUnit(u!, {
        slice: async (fn) => fn(),
        check: () => {
          if (++n > 1) throw new Error('cancelled');
        },
        now: () => n * 100,
      }),
    ).rejects.toThrow('cancelled');
    expect(unitReady(u!)).toBeUndefined();
  });

  it('leaves the legacy copy without OffscreenCanvas, and bounds a job by its wait', async () => {
    const slide = busySlide();
    expect(await prepareSlideUnits(slide, 1, undefined, run({ slices: 0, checks: 0 }))).toMatchObject({
      made: 0,
      left: unitsOfSlide(slide, 1).length,
    });
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const units = unitsOfSlide(slide, 1);
    expect(units.length).toBeGreaterThanOrEqual(2);
    const pins: string[] = [];
    // Past the wait after the first unit, nothing more is started this time.
    let clock = 0;
    const one = await prepareSlideUnits(
      slide,
      1,
      undefined,
      { ...run({ slices: 0, checks: 0 }), now: () => (clock += 100) },
      { waitMs: 150, pin: (k) => pins.push(k) },
    );
    expect(one).toMatchObject({ units: units.length, made: 1, left: units.length - 1 });
    expect(pins).toEqual([units[0]!.key]);
    // The next job goes on; what is ready is only pinned.
    const all = await prepareSlideUnits(slide, 1, undefined, run({ slices: 0, checks: 0 }), {
      pin: (k) => pins.push(k),
    });
    expect(all).toMatchObject({ made: units.length - 1, ready: 1, left: 0 });
    expect(pins).toEqual([units[0]!.key, ...units.map((u) => u.key)]);
    expect(unitCache.bytes('unit')).toBe(units.reduce((n, u) => n + u.bytes, 0));
  });

  it('a stop() that is true makes no unit, even at t = 0 (an output job that must not wait, r2b units-live)', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const slide = busySlide();
    const units = unitsOfSlide(slide, 1);
    expect(units.length).toBeGreaterThanOrEqual(2);
    const before = unitWork();
    const pins: string[] = [];
    // The clock never moves: `now() - t0 > waitMs` is false for the first unit, so waitMs 0 alone makes one.
    const clockless = { ...run({ slices: 0, checks: 0 }), now: () => 0 };
    const stopped = await prepareSlideUnits(slide, 1, undefined, clockless, {
      waitMs: 0,
      stop: () => true,
      pin: (k) => pins.push(k),
    });
    expect(stopped).toMatchObject({ units: units.length, made: 0, ready: 0, left: units.length });
    expect(unitWork().made).toBe(before.made);
    expect(pins).toEqual([]);
    // A stop that turns true after the first unit: the rest are left.
    let n = 0;
    const one = await prepareSlideUnits(slide, 1, undefined, clockless, {
      stop: () => n > 0,
      onUnit: () => n++,
    });
    expect(one).toMatchObject({ made: 1, left: units.length - 1 });
  });

  it('a unit whose making failed is remembered until made; `skip` leaves it untried, so it cannot use up a job’s wait (repair 3)', async () => {
    const slide = busySlide();
    const units = unitsOfSlide(slide, 1);
    expect(units.length).toBeGreaterThanOrEqual(2);
    // No canvas: every unit's making fails, and each is remembered.
    await prepareSlideUnits(slide, 1, undefined, run({ slices: 0, checks: 0 }));
    expect(units.map((u) => unitUnmade(u.key))).toEqual(units.map(() => true));
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    // A late job skips the first (it failed: drawn as its legacy copy, or a decoration directly): within a wait
    // of one unit, the next one is made, not the failed one again.
    let clock = 0;
    const late = await prepareSlideUnits(
      slide,
      1,
      undefined,
      { ...run({ slices: 0, checks: 0 }), now: () => (clock += 100) },
      { waitMs: 150, skip: (k: string) => k === units[0]!.key },
    );
    expect(late).toMatchObject({ made: 1, left: units.length - 1 });
    expect(unitReady(units[0]!)).toBeUndefined();
    expect(unitReady(units[1]!)).toBeDefined();
    expect(unitUnmade(units[1]!.key)).toBe(false);
    // A job that waits still tries it (a canvas refused once may be had later), and made, it is forgotten.
    expect(await makeUnit(units[0]!, run({ slices: 0, checks: 0 }))).toBeDefined();
    expect(unitUnmade(units[0]!.key)).toBe(false);
  });

  it('calls onUnit once for each unit it makes, never for one ready already; without stop it waits as before', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const slide = busySlide();
    const units = unitsOfSlide(slide, 1);
    // The first unit made beforehand (ready): the call makes the others, each reported once, in z-order.
    expect(await makeUnit(units[0]!, run({ slices: 0, checks: 0 }))).toBeDefined();
    const made: string[] = [];
    const r = await prepareSlideUnits(slide, 1, undefined, run({ slices: 0, checks: 0 }), {
      onUnit: (k) => made.push(k),
    });
    expect(r).toMatchObject({ units: units.length, made: units.length - 1, ready: 1, left: 0 });
    expect(made).toEqual(units.slice(1).map((u) => u.key));
    // Without a stop the wait bounds it as before: past waitMs after the first unit, nothing more is started.
    clearUnits();
    let clock = 0;
    const waited = await prepareSlideUnits(
      slide,
      1,
      undefined,
      { ...run({ slices: 0, checks: 0 }), now: () => (clock += 100) },
      { waitMs: 150, onUnit: (k) => made.push(k) },
    );
    expect(waited).toMatchObject({ made: 1, left: units.length - 1 });
    expect(made.at(-1)).toBe(units[0]!.key);
  });

  it("keeps the shadow the budget kept: a 'geom' legacy copy's unit draws the shape with it (r2a repair)", async () => {
    // Twelve shadowed zigzags: the shadows fit the effect budget, the geometry does not, so the later ones go
    // to legacy copies that keep their shadows ('geom'), which their units draw too, in one call.
    const shadow = { dx: 6, dy: 6, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.5 } };
    const objects = objectsOf(busySlide({ shadow }));
    const copies = slideBudget(objects);
    const over = [...overGeomBudget(objects)];
    expect(over.length).toBeGreaterThan(0);
    for (const o of over) expect(legacyOf(copies.get(o)!)?.part).toBe('geom');
    const units = slideUnits(objects, 2);
    expect(units.length).toBeGreaterThan(0);
    for (const u of units) expect(u.drawn.type === 'shape' && u.drawn.shadow).toEqual(shadow);
    // The unit reaches over the shadow (its rect is the composite of the shape and its layers), and its key
    // differs from the unit 62a1c3a made of the shape without its effects (`setEffectUnits(false)`, 'both').
    setEffectUnits(false);
    const bare = unitOf(units[0]!.object, 2, 'both')!;
    setEffectUnits(true);
    expect(bare.drawn.type === 'shape' && bare.drawn.shadow).toBeFalsy();
    expect(units[0]!.key).not.toBe(bare.key);
    expect(units[0]!.rect.x + units[0]!.rect.w).toBeGreaterThan(bare.rect.x + bare.rect.w);
    // Made in steps through the effects path (`effectSteps`): the shadow's reduced layer painted call by call
    // and blurred, enlarged into the composite in bands, the shape over it call by call, then the composite's
    // part on the frame copied into the unit in bands: more than one step, none of a full frame's scratch.
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    FakeOffscreenCanvas.made = [];
    const before = unitWork();
    expect(await makeUnit(units[0]!, { slice: async (fn) => fn(), check: () => {} })).toBeDefined();
    expect(unitWork().steps - before.steps).toBeGreaterThan(3);
    expect(FakeOffscreenCanvas.made.find((c) => c.width === 3840 && c.height === 2160)).toBeUndefined();
    const layers = FakeOffscreenCanvas.made.filter((c) => c.ctx.trace.some((e) => e[1] === 'fill'));
    expect(layers.length).toBeGreaterThan(1);
    expect(
      FakeOffscreenCanvas.made.some((c) => c.width === units[0]!.rect.w && c.height === units[0]!.rect.h),
    ).toBe(true);
    // The same slide past the effect budget as well ('both'): its units draw the shape without its shadow.
    const objectsBoth = objectsOf(busySlide({ shadow: { ...shadow, blur: 400, dx: 0, dy: 0 } }));
    const copiesBoth = slideBudget(objectsBoth);
    const both = [...overGeomBudget(objectsBoth)].filter(
      (o) => legacyOf(copiesBoth.get(o)!)?.part === 'both',
    );
    expect(both.length).toBeGreaterThan(0);
    // Effect units draw them with their shadows all the same (never a legacy copy); off (`setEffectUnits`), as
    // 62a1c3a did, without.
    for (const u of slideUnits(objectsBoth, 2))
      if (both.includes(u.object)) expect(u.drawn.type === 'shape' && u.drawn.shadow).toBeTruthy();
    setEffectUnits(false);
    try {
      expect(slideUnits(objectsBoth, 2).length).toBeGreaterThan(0);
      for (const u of slideUnits(objectsBoth, 2))
        if (both.includes(u.object)) expect(u.drawn.type === 'shape' && u.drawn.shadow).toBeFalsy();
    } finally {
      setEffectUnits(true);
    }
  });

  it('says which objects past the budget get no unit, and why', () => {
    // Past GEOM_COST.slide alone: no task could draw it (its legacy copy is drawn).
    const hostile = objectsOf(busySlide({ stroke: { width: 500, color: { r: 0, g: 0, b: 0, a: 1 } } }));
    const left = slideUnitsLeft(hostile, 2);
    expect(left.length).toBe(overGeomBudget(hostile).size);
    expect(new Set(left)).toEqual(new Set(['alone']));
    // Twelve zigzags: the units of the later ones would pass the slide's one frame of units.
    const busy = objectsOf(busySlide());
    const busyLeft = slideUnitsLeft(busy, 2);
    expect(busyLeft.length).toBe(overGeomBudget(busy).size - slideUnits(busy, 2).length);
    expect(new Set(busyLeft)).toEqual(new Set(['area']));
    // A plain shape past it for its gradient (no stored geometry): no unit draws it yet.
    const plain = objectsOf({
      id: 'plain',
      objects: Array.from({ length: 160 }, (_, i) =>
        shape(`g${i}`, {
          geom: undefined,
          box: { x: (i % 16) * 120, y: Math.floor(i / 16) * 108, w: 1900, h: 1000, rotation: 0 },
          gradient: {
            kind: 'radial',
            stops: [
              { at: 0, color: { r: 255, g: 255, b: 255, a: 1 } },
              { at: 0.4, color: { r: 0, g: 0, b: 0, a: 1 } },
              { at: 1, color: { r: 0, g: 0, b: 255, a: 1 } },
            ],
          },
        }),
      ),
    });
    // Effect units draw it (its gradient kept) within the slide's frame of units, the rest past it ('area');
    // off (`setEffectUnits`), as 62a1c3a did, none ('kind').
    expect(overGeomBudget(plain).size).toBeGreaterThan(0);
    expect(slideUnits(plain, 2).length).toBeGreaterThan(0);
    expect(new Set(slideUnitsLeft(plain, 2))).toEqual(new Set(['area']));
    setEffectUnits(false);
    try {
      expect(new Set(slideUnitsLeft(plain, 2))).toEqual(new Set(['kind']));
    } finally {
      setEffectUnits(true);
    }
  });

  it('makes no unit for an object no task could draw: it keeps its legacy copy', () => {
    // A 500 px outline on a zigzag: past GEOM_COST.slide alone.
    const hostile = busySlide({ stroke: { width: 500, color: { r: 0, g: 0, b: 0, a: 1 } } });
    const objects = objectsOf(hostile);
    expect(overGeomBudget(objects).size).toBeGreaterThan(0);
    for (const o of overGeomBudget(objects)) expect(unitOf(o, 1)).toBeUndefined();
    expect(slideUnits(objects, 1)).toEqual([]);
  });

  it('asks for no unit past half of what the host allows them', () => {
    const all = unitCache.budgetBytes;
    const biggest = Math.max(...slideUnits(objectsOf(busySlide()), 1).map((u) => u.bytes));
    unitCache.limit(biggest);
    try {
      const objects = objectsOf(busySlide());
      for (const u of slideUnits(objects, 1)) expect(u.bytes).toBeLessThanOrEqual(biggest / 2);
      expect(slideUnitsLeft(objects, 1)).toContain('area');
    } finally {
      unitCache.limit(all);
    }
  });
});
