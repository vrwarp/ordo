import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RELEASE_CANVASES_ON, releaseCanvas, setCanvasRelease } from './canvas-release.ts';
import {
  clearFrameWork,
  dropFrameWork,
  FRAME_WORK_MAX,
  frameKey,
  makeFrame,
  setFrames,
  splitFrame,
} from './frame.ts';
import { slideOf, squares } from './frame.test-util.ts';
import { RecPath } from './geom/path2d.test-util.ts';
import { renderSlideThumbnail } from './raster.ts';
import { traceCtx } from './trace.test-util.ts';
import type { ShapeObject, Slide } from '@ordo/domain';
import { clearUnits, makeUnit, slideUnits, unitCache, unitReady } from './units.ts';
import { clampSlide } from './clamp.ts';
import { drawableContent } from './content.ts';

/*
 * ed1 EP-4 (`RELEASE_CANVASES_ON`): a scratch or intermediate canvas the renderer lets go of is set to width 0, so
 * its backing store is freed at once rather than at the next collection: a frame's scratch when it is evicted past
 * FRAME_WORK_MAX, dropped, or done (after its bitmap is taken); a thumbnail's own canvas after its bitmap; never a
 * picture still in use, a caller's canvas or a frame stopped to be resumed. Off (the switch's shipped value in the
 * draft): no write at all (0.15.0). Red first.
 */

class Canvas {
  static made: Canvas[] = [];
  readonly widths: number[] = [];
  #w: number;
  height: number;
  readonly ctx: ReturnType<typeof traceCtx>;
  constructor(w: number, h: number) {
    this.#w = w;
    this.height = h;
    const t = traceCtx(w, h);
    (t as unknown as { getImageData: unknown }).getImageData = () => ({ data: new Uint8ClampedArray(4) });
    this.ctx = new Proxy(t, { get: (target, k) => (k === 'canvas' ? this : Reflect.get(target, k)) });
    Canvas.made.push(this);
  }
  get width() {
    return this.#w;
  }
  set width(v: number) {
    this.widths.push(v);
    this.#w = v;
  }
  getContext() {
    return this.ctx;
  }
  transferToImageBitmap() {
    return { width: this.#w, height: this.height, close() {} };
  }
}

/** A lane's turns; `cancelAfter`: stop after that many drawing turns (turns after the frame's canvas is made). */
function runner(cancelAfter?: number) {
  let draws = 0;
  let clock = 0;
  const made0 = Canvas.made.length;
  return {
    slice: async <T>(fn: () => T): Promise<T> => {
      if (Canvas.made.length > made0) draws++;
      return fn();
    },
    check: () => {
      if (cancelAfter !== undefined && draws >= cancelAfter) throw new Error('Cancelled');
    },
    now: () => (clock += 1),
  };
}
const released = () => Canvas.made.filter((c) => c.widths.includes(0));

beforeAll(() => vi.stubGlobal('Path2D', RecPath));
afterEach(() => {
  setCanvasRelease(RELEASE_CANVASES_ON);
  clearUnits();
  clearFrameWork();
  setFrames(true);
  Canvas.made = [];
  vi.unstubAllGlobals();
  vi.stubGlobal('Path2D', RecPath);
});

describe('releaseCanvas (EP-4)', () => {
  it('sets width 0 when on; nothing when off; nothing for no canvas', () => {
    const c = new Canvas(10, 10);
    setCanvasRelease(false);
    releaseCanvas(c as unknown as OffscreenCanvas);
    expect(c.widths).toEqual([]);
    setCanvasRelease(true);
    releaseCanvas(c as unknown as OffscreenCanvas);
    expect(c.widths).toEqual([0]);
    releaseCanvas(undefined);
  });
  it('ships on in 0.16.0 (owner 2026-12-21T08:40Z, the track’s recommendation); the off cases inject it', () => {
    expect(RELEASE_CANVASES_ON).toBe(true);
  });
});

describe('frames (EP-4)', () => {
  const frame = (i: number) => {
    const split = splitFrame(slideOf(squares(340), `r${i}`), 1)!;
    return { split, key: `${frameKey(split)}:${i}` };
  };
  it('done: the scratch is released after its bitmap is taken; the picture stays cached', async () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    setCanvasRelease(true);
    const { split, key } = frame(0);
    await makeFrame(split, key, runner());
    expect(unitCache.has('unit', key)).toBe(true);
    expect(released()).toHaveLength(1);
  });
  it('stopped to resume: kept; evicted past FRAME_WORK_MAX or dropped: released', async () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    setCanvasRelease(true);
    const keys: string[] = [];
    for (let i = 0; i < FRAME_WORK_MAX + 1; i++) {
      const { split, key } = frame(i);
      keys.push(key);
      await expect(makeFrame(split, key, runner(3))).rejects.toThrow('Cancelled');
    }
    // The oldest evicted (released); the two in progress kept.
    expect(released()).toHaveLength(1);
    dropFrameWork(keys[1]!);
    expect(released()).toHaveLength(2);
    // The one left resumes on its own canvas, not released.
    const last = frame(FRAME_WORK_MAX);
    await makeFrame(last.split, keys[2]!, runner());
    expect(unitCache.has('unit', keys[2]!)).toBe(true);
  });
  it('off: no canvas width is written', async () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    setCanvasRelease(false);
    const { split, key } = frame(9);
    await makeFrame(split, key, runner());
    dropFrameWork(key);
    expect(released()).toHaveLength(0);
  });
});

describe('thumbnails (EP-4)', () => {
  it('a canvas made here is released after its bitmap; a caller’s canvas never', () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    setCanvasRelease(true);
    const slide = slideOf([], 'thumb');
    const bmp = renderSlideThumbnail(slide, undefined, new Map(), 64, 36);
    expect(bmp).toMatchObject({ width: 64, height: 36 });
    expect(released()).toHaveLength(1);
    const own = new Canvas(64, 36);
    renderSlideThumbnail(slide, undefined, new Map(), 64, 36, undefined, {
      canvas: own as unknown as OffscreenCanvas,
    });
    expect(own.widths).toEqual([]);
  });
});

const objectsOf = (s: Slide) => drawableContent(clampSlide(s)).objects;

describe('units (EP-4)', () => {
  /** Twelve many-point shapes: over the slide's draw budget, so each is a unit of its own. */
  function busy(): Slide {
    const zigzag = (points: number) => {
      let d = 'M 1000 1000';
      for (let k = 1; k < points; k++) {
        const a = (k / points) * Math.PI * 2 * 37;
        const r = k % 2 ? 1000 : 50;
        d += ` L ${(1000 + r * Math.cos(a)).toFixed(1)} ${(1000 + r * Math.sin(a)).toFixed(1)}`;
      }
      return `${d} Z`;
    };
    return {
      id: 'busy',
      objects: Array.from(
        { length: 12 },
        (_, i): ShapeObject => ({
          id: `z${i}`,
          type: 'shape',
          shape: 'rect',
          box: { x: 50 + (i % 4) * 400 + i, y: 50 + Math.floor(i / 4) * 250, w: 700, h: 500, rotation: 0 },
          fill: { r: i, g: 0, b: 0, a: 1 },
          opacity: 1,
          radius: 0,
          geom: { paths: [{ d: zigzag(400), w: 2000, h: 2000 }] },
        }),
      ),
    } as Slide;
  }
  it('a unit made but refused by the cache: its canvas released, nothing kept; kept: its canvas released too', async () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    setCanvasRelease(true);
    const [u, v] = slideUnits(objectsOf(busy()), 1);
    expect(u && v).toBeTruthy();
    const set = vi.spyOn(unitCache, 'set').mockReturnValueOnce(false);
    const made0 = Canvas.made.length;
    expect(await makeUnit(u!, runner())).toBeUndefined();
    expect(unitReady(u!)).toBeUndefined();
    const mine = Canvas.made.slice(made0);
    expect(mine.length).toBeGreaterThan(0);
    // Every canvas this unit made is let go of: the scratch with its last band, the unit's own when refused.
    expect(mine.filter((c) => !c.widths.includes(0))).toEqual([]);
    set.mockRestore();
    // Kept: the bitmap was taken from the canvas, which is let go of as well; the picture stays cached.
    const made1 = Canvas.made.length;
    expect(await makeUnit(v!, runner())).toBeDefined();
    expect(unitReady(v!)).toBeDefined();
    expect(Canvas.made.slice(made1).filter((c) => !c.widths.includes(0))).toEqual([]);
  });
  it('off: a refused unit writes no canvas width', async () => {
    vi.stubGlobal('OffscreenCanvas', Canvas);
    setCanvasRelease(false);
    const [u] = slideUnits(objectsOf(busy()), 1);
    vi.spyOn(unitCache, 'set').mockReturnValueOnce(false);
    expect(await makeUnit(u!, runner())).toBeUndefined();
    expect(released()).toHaveLength(0);
  });
});
