import type { ShapeObject, Slide } from '@ordo/domain';
import { m9Decor } from '@ordo/domain/m9.test-util.ts';
import { clearDecorFiles, decorFileParts } from '@ordo/renderer/decor/files.ts';
import { RecPath } from '@ordo/renderer/geom/path2d.test-util.ts';
import { clearGeomFiles, geomFile } from '@ordo/renderer/geom/stored.ts';
import {
  registerShapeDrawer,
  registerShapeDrawerLoader,
  shapeDrawerRegistered,
} from '@ordo/renderer/shape.ts';
import { spriteCache } from '@ordo/renderer/spritecache.ts';
import { glyphPainterFor, PLAIN_PAINTER, registerGlyphPainter } from '@ordo/renderer/text/paint.ts';
import { lastWarpPicture, TransientPictures, warpPicturesMade } from '@ordo/renderer/text/pictures.ts';
import { registerGlyphPainterLoader } from '@ordo/renderer/text/painterLoaders.ts';
import { drawShape } from '@ordo/renderer/text2d.ts';
import { traceCtx } from '@ordo/renderer/trace.test-util.ts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  bentTextPixels,
  decorationFiles,
  geometryFiles,
  shapeDrawers,
  jobSlides,
  LIVE_BENT_DIRECT_PX,
  type PrepareHost,
  type PrepareStep,
  prepareSlides,
  PAINTER_WAIT_MS,
  PAINTER_POLL_MS,
  prepareSteps,
  registerPrepareStep,
} from './index.ts';

/**
 * The slide prepare steps (design/27 M9 render-seams): one registry for the outputs' asset worker and the
 * operator's thumbnail worker; the shape drawers, the geometry files and the decoration files are its built-in
 * steps.
 */

beforeAll(() => vi.stubGlobal('Path2D', RecPath));
afterAll(() => vi.unstubAllGlobals());

const REF = 'a'.repeat(64);
const MISSING = 'b'.repeat(64);
const file = JSON.stringify({ paths: [{ d: 'M 0 0 L 10 0 L 10 10 Z', w: 10, h: 10 }] });
const slide = (refs: string[]): Slide =>
  ({
    id: 's',
    objects: refs.map((ref, i) => ({
      id: `g${i}`,
      type: 'shape',
      box: { x: 0, y: 0, w: 100, h: 100, rotation: 0 },
      shape: 'rect',
      opacity: 1,
      radius: 0,
      geom: { ref },
    })),
  }) as Slide;

function host(files: Record<string, string>, log: string[] = []): PrepareHost {
  return {
    read: async (hash) => {
      log.push(`read ${hash.slice(0, 1)}`);
      return files[hash] === undefined ? undefined : new Blob([files[hash]!]);
    },
    slice: async (fn) => {
      log.push('slice');
      return fn();
    },
    check: () => log.push('check'),
  };
}

const offs: (() => void)[] = [];
afterEach(() => {
  for (const off of offs.splice(0)) off();
  clearGeomFiles();
  clearDecorFiles();
});

describe('prepare steps (M9 render-seams)', () => {
  it('reads the geometry files the slides draw through its host, and reports those not there yet', async () => {
    expect(prepareSteps()).toEqual([shapeDrawers, geometryFiles, decorationFiles]);
    const log: string[] = [];
    const job = {
      slides: jobSlides({ slide: slide([REF]), nextSlide: slide([MISSING, 'pptxgeom:1']) }),
      scale: 1,
    };
    expect(job.slides).toHaveLength(2);
    expect(await prepareSlides(job, host({ [REF]: file }, log))).toEqual([MISSING]);
    // Parsed in a slice of the job; placeholders (not hub names) are never read. (The first check is the
    // shape drawers step's turn: no M9 kind to load; the last, the decoration files step's: none named.)
    expect(log).toEqual(['check', 'check', 'read a', 'read b', 'slice', 'check', 'check']);
    expect(geomFile(REF)).toBeDefined();
    expect(await prepareSlides({ slides: [slide([])], scale: 1 }, host({}))).toEqual([]);
  });

  it('runs registered steps after the built-in ones, in order, each missing hash once', async () => {
    const order: string[] = [];
    const step = (name: string, missing: string[]): PrepareStep => ({
      name,
      run: async (job, h) => {
        order.push(`${name} ${job.slides.length} ${job.scale}`);
        await h.slice(() => order.push(`${name} slice`));
        return missing;
      },
    });
    offs.push(registerPrepareStep(step('tables', ['x', 'y'])));
    offs.push(registerPrepareStep(step('vectors', ['y', 'z'])));
    expect(prepareSteps().map((s) => s.name)).toEqual([
      'shape drawers',
      'geometry files',
      'decoration files',
      'tables',
      'vectors',
    ]);
    const missing = await prepareSlides({ slides: [slide([])], scale: 2 }, host({}));
    expect(order).toEqual(['tables 1 2', 'tables slice', 'vectors 1 2', 'vectors slice']);
    expect(missing).toEqual(['x', 'y', 'z']);
    // A step of the same name replaces the registered one in its place; removal leaves the rest.
    const again = step('tables', []);
    const off = registerPrepareStep(again);
    expect(prepareSteps().map((s) => s.name)).toEqual([
      'shape drawers',
      'geometry files',
      'decoration files',
      'tables',
      'vectors',
    ]);
    expect(prepareSteps()[3]).toBe(again);
    off();
    expect(prepareSteps().map((s) => s.name)).toEqual([
      'shape drawers',
      'geometry files',
      'decoration files',
      'vectors',
    ]);
  });

  it('stops at a cancelled job (the host’s check throws) before the next step', async () => {
    let ran = false;
    offs.push(
      registerPrepareStep({
        name: 'late',
        run: async () => {
          ran = true;
          return undefined;
        },
      }),
    );
    let calls = 0;
    const cancelled: PrepareHost = {
      ...host({}),
      check: () => {
        if (++calls > 1) throw new Error('cancelled');
      },
    };
    await expect(prepareSlides({ slides: [slide([])], scale: 1 }, cancelled)).rejects.toThrow('cancelled');
    expect(ran).toBe(false);
  });
});

describe('the shape drawers step (M9 drawers loaded per object kind)', () => {
  const table = (id: string) => ({
    id,
    objects: [
      {
        id: 't',
        type: 'shape',
        box: { x: 0, y: 0, w: 100, h: 50, rotation: 0 },
        shape: 'rect',
        opacity: 1,
        radius: 0,
        table: { cols: [100], rows: [50], cells: [{ text: 'Hi' }], base: {} },
      },
    ],
  });

  it("loads a table's drawer before the draw, only for a look that draws the slide as authored", async () => {
    const loaded: string[] = [];
    let registered = false;
    offs.push(
      registerShapeDrawerLoader('chart', async () => {
        loaded.push('chart');
        offs.push(registerShapeDrawer('chart', () => true));
        registered = true;
      }),
    );
    const chart = {
      id: 'c',
      objects: [{ ...table('x').objects[0]!, table: undefined, chart: { kind: 'bar' } }],
    } as unknown as Slide;
    // A lyric-only look draws no chart: nothing is loaded.
    const lyricOnly = { layers: { slide: { mode: 'lyricOnly' } } } as never;
    await shapeDrawers.run({ slides: [chart], scale: 1, look: lyricOnly }, host({}));
    expect(loaded).toEqual([]);
    await shapeDrawers.run({ slides: [table('a') as unknown as Slide, chart], scale: 1 }, host({}));
    expect(loaded).toEqual(['chart']);
    expect(registered).toBe(true);
    expect(shapeDrawerRegistered('table')).toBe(true);
    // Loaded once: a later slide with the same kinds loads nothing.
    await shapeDrawers.run({ slides: [chart], scale: 1 }, host({}));
    expect(loaded).toEqual(['chart']);
  });

  // B3 WordArt: the warp painter is loaded here too, before the synchronous draw; a load that fails never fails the
  // job nor holds it (the slide draws its text flat, and the GO draws whatever is ready: nothing waits on it).
  const warped = {
    id: 'w',
    objects: [
      {
        id: 'a',
        type: 'text',
        box: { x: 0, y: 0, w: 400, h: 200, rotation: 0 },
        text: 'Arch',
        style: {},
        opacity: 1,
        warp: { preset: 'textArchUp' },
      },
    ],
  } as unknown as Slide;

  it("loads a warped text's painter before the draw", async () => {
    const painter = { ...PLAIN_PAINTER, kind: 'warp' as const };
    let imports = 0;
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        imports++;
        offs.push(registerGlyphPainter('warp', (o) => !!o.warp, painter));
      }),
    );
    await shapeDrawers.run({ slides: [warped], scale: 1 }, host({}));
    expect(imports).toBe(1);
    expect(glyphPainterFor(warped.objects[0] as never)).toBe(painter);
  });

  it('a warp painter that fails to load resolves the step (the text draws flat), and is tried again next time', async () => {
    let tries = 0;
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        tries++;
        throw new Error('stale chunk');
      }),
    );
    await expect(shapeDrawers.run({ slides: [warped], scale: 1 }, host({}))).resolves.toBeUndefined();
    expect(glyphPainterFor(warped.objects[0] as never)).toBe(PLAIN_PAINTER);
    await shapeDrawers.run({ slides: [warped], scale: 1 }, host({}));
    expect(tries).toBe(2);
  });

  /** A warp load that stalls until `release` (a chunk fetch that hangs), released at the end of the test. */
  function stalled(): () => void {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    offs.push(registerGlyphPainterLoader('warp', () => gate));
    return () => release();
  }

  it('a cancelled job stops waiting for a stalled warp painter within a poll, not after PAINTER_WAIT_MS', async () => {
    const release = stalled();
    try {
      let cancelled = false;
      const gone = new Error('Cancelled');
      const h: PrepareHost = {
        ...host({}),
        check: () => {
          if (cancelled) throw gone;
        },
      };
      setTimeout(() => {
        cancelled = true;
      }, 30);
      const t0 = performance.now();
      await expect(shapeDrawers.run({ slides: [warped], scale: 1 }, h)).rejects.toBe(gone);
      expect(performance.now() - t0).toBeLessThan(PAINTER_WAIT_MS / 4);
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  it('a hurried or rushed job does not wait for the warp painter at all (the text draws flat, the load goes on)', async () => {
    const release = stalled();
    try {
      const t0 = performance.now();
      await expect(
        shapeDrawers.run({ slides: [warped], scale: 1 }, { ...host({}), hurried: () => true }),
      ).resolves.toBeUndefined();
      expect(performance.now() - t0).toBeLessThan(PAINTER_WAIT_MS / 4);
      expect(glyphPainterFor(warped.objects[0] as never)).toBe(PLAIN_PAINTER);
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });
});

describe('the shape drawers step: waits without polling, and the painter warm-up (B3 WordArt, round 2)', () => {
  const offs: (() => void)[] = [];
  afterEach(() => {
    for (const off of offs.splice(0)) off();
    vi.restoreAllMocks();
  });
  const warped = {
    id: 'w2',
    objects: [
      {
        id: 'a',
        type: 'text',
        box: { x: 0, y: 0, w: 400, h: 200, rotation: 0 },
        text: 'Arch',
        style: {},
        opacity: 1,
        warp: { preset: 'textArchUp' },
      },
    ],
  } as unknown as Slide;
  /** A host whose wait is woken by `wake()` (the asset worker's cancel, hurry and rush), as `until` says. */
  function wakeable(base: PrepareHost) {
    const wakes = new Set<() => void>();
    const h: PrepareHost = {
      ...base,
      until: (p) =>
        new Promise<boolean>((resolve) => {
          const end = () => {
            wakes.delete(end);
            resolve(false);
          };
          wakes.add(end);
          p.then(() => {
            wakes.delete(end);
            resolve(true);
          });
        }),
    };
    const wake = () => {
      for (const w of [...wakes]) w();
    };
    return { h, wake, waiting: () => wakes.size };
  }

  it('a host that can wake the step sets no poll timer while the painter loads, and a cancel stops it at once', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    offs.push(registerGlyphPainterLoader('warp', () => gate));
    const polls = vi.spyOn(globalThis, 'setTimeout');
    let cancelled = false;
    const gone = new Error('Cancelled');
    const { h, wake, waiting } = wakeable({
      ...host({}),
      check: () => {
        if (cancelled) throw gone;
      },
    });
    try {
      const run = shapeDrawers.run({ slides: [warped], scale: 1 }, h);
      await new Promise((r) => setImmediate(r));
      expect(waiting()).toBe(1);
      // No timer of the poll's period: the step sleeps until it is woken (the painter's own wait is one timer).
      expect(polls.mock.calls.filter((c) => c[1] === PAINTER_POLL_MS)).toHaveLength(0);
      cancelled = true;
      wake();
      await expect(run).rejects.toBe(gone);
      expect(waiting()).toBe(0);
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  it('woken by a hurry, a job stops waiting for the painter and draws the text flat', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    offs.push(registerGlyphPainterLoader('warp', () => gate));
    let hurry = false;
    const { h, wake } = wakeable({ ...host({}), hurried: () => hurry });
    try {
      const run = shapeDrawers.run({ slides: [warped], scale: 1 }, h);
      await new Promise((r) => setImmediate(r));
      hurry = true;
      wake();
      await expect(run).resolves.toBeUndefined();
      expect(glyphPainterFor(warped.objects[0] as never)).toBe(PLAIN_PAINTER);
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  it('once the painter is there, its per-object work is done in a turn of the job, not in the draw (warm-up)', async () => {
    const warmed: string[] = [];
    const painter = {
      ...PLAIN_PAINTER,
      kind: 'warp' as const,
      warm: (o: { id: string }) => warmed.push(o.id),
    };
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        offs.push(registerGlyphPainter('warp', (o) => !!o.warp, painter));
      }),
    );
    const log: string[] = [];
    await shapeDrawers.run({ slides: [warped], scale: 1 }, host({}, log));
    expect(warmed).toEqual(['a']);
    expect(log).toContain('slice');
    // A slide without a warped text costs no turn.
    const flat = { id: 'f', objects: [{ ...warped.objects[0]!, warp: undefined }] } as unknown as Slide;
    const log2: string[] = [];
    await shapeDrawers.run({ slides: [flat], scale: 1 }, host({}, log2));
    expect(log2).not.toContain('slice');
    expect(warmed).toEqual(['a']);
  });
});

describe('the shape drawers step: WordArt pictured ahead (B3 WordArt, deepen round 2)', () => {
  const offs2: (() => void)[] = [];
  afterEach(() => {
    for (const off of offs2.splice(0)) off();
  });
  const text = (id: string, warp?: string) => ({
    id,
    type: 'text',
    box: { x: 0, y: 0, w: 400, h: 200, rotation: 0 },
    text: id,
    style: {},
    opacity: 1,
    ...(warp ? { warp: { preset: warp } } : {}),
  });
  const slide = {
    id: 'p',
    objects: [text('a', 'textArchUp'), text('plain'), text('b', 'textWave1')],
  } as unknown as Slide;
  /** A warp painter that asks for pictures, as the warp painter does for a bent text. */
  function pictured() {
    const painter = { ...PLAIN_PAINTER, kind: 'warp' as const, pictured: () => true };
    offs2.push(
      registerGlyphPainterLoader('warp', async () => {
        offs2.push(registerGlyphPainter('warp', (o) => !!o.warp, painter));
      }),
    );
    // An offscreen canvas as the outputs' worker has one (a recording context in node).
    const g = globalThis as { OffscreenCanvas?: unknown };
    const had = g.OffscreenCanvas;
    g.OffscreenCanvas = class {
      readonly width: number;
      readonly height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return traceCtx(this.width, this.height);
      }
    };
    offs2.push(() => {
      g.OffscreenCanvas = had;
      spriteCache.clear('warp');
    });
  }

  it("makes each warped text's picture ahead, one object a turn, for the job's frame size", async () => {
    pictured();
    const made = warpPicturesMade();
    const log: string[] = [];
    await shapeDrawers.run({ slides: [slide], scale: 2 }, { ...host({}, log), pictures: true });
    expect(warpPicturesMade() - made).toBe(2);
    // On the frame of the job's scale (3840 x 2160): the last one's rect lies on it.
    const r = lastWarpPicture()!;
    expect(r.x0).toBeGreaterThanOrEqual(0);
    expect(r.x1).toBeLessThanOrEqual(3840);
    expect(r.y1).toBeLessThanOrEqual(2160);
    // One turn for each warped text (none for the plain one).
    expect(log.filter((e) => e === 'slice').length).toBe(2);
  });

  it('a one-shot draw (the bake, a thumbnail, the units warm-up: a host without `pictures`) makes no picture (perf-3)', async () => {
    pictured();
    const made = warpPicturesMade();
    const log: string[] = [];
    await shapeDrawers.run({ slides: [slide], scale: 2 }, host({}, log));
    expect(warpPicturesMade()).toBe(made);
    expect(log).not.toContain('slice');
  });

  it('a job that must draw now (hurried: a GO) makes no picture: its draw draws the text directly', async () => {
    pictured();
    // The painter is there already (loaded by an earlier job).
    await shapeDrawers.run({ slides: [slide], scale: 1 }, host({}));
    spriteCache.clear('warp');
    const made = warpPicturesMade();
    const log: string[] = [];
    await shapeDrawers.run(
      { slides: [slide], scale: 1 },
      { ...host({}, log), pictures: true, hurried: () => true },
    );
    expect(warpPicturesMade()).toBe(made);
    expect(log).not.toContain('slice');
  });

  it('LIVE_BENT_DIRECT_PX: the bench WordArt slide is drawn directly at 1920 (13-20 ms p95) and pictured at 3840 (42-64 ms direct) (closing review)', async () => {
    // bench/cases/wordart.ts: three 96 px titles of 1600 x 280. Direct paint costs about 10-12 ms a million device px
    // (closing round bench), so the bound sits where a direct paint keeps about half of design/27 §13's 50 ms task
    // for the rest of the slide; under it a GO's frame needs no extra picture turns.
    const titles = [0, 1, 2].map((i) => ({
      ...text(`t${i}`, 'textArchUp'),
      box: { x: 160, y: 60 + i * 330, w: 1600, h: 280, rotation: 0 },
    }));
    pictured();
    // The painter loaded (as by an earlier job): its bent texts are pictured ones.
    await shapeDrawers.run(
      { slides: [{ id: 'b', objects: titles } as unknown as Slide], scale: 1 },
      host({}),
    );
    expect(bentTextPixels(titles, 1)).toBe(3 * 1600 * 280);
    expect(bentTextPixels(titles, 1)).toBeLessThanOrEqual(LIVE_BENT_DIRECT_PX);
    expect(bentTextPixels(titles, 2)).toBeGreaterThan(LIVE_BENT_DIRECT_PX);
    // 2560 x 1440 (scale 4/3): about 2.4 million px, pictured.
    expect(bentTextPixels(titles, 4 / 3)).toBeGreaterThan(LIVE_BENT_DIRECT_PX);
  });

  it('a job that must draw now pictures its bent texts, one a turn, when they pass LIVE_BENT_DIRECT_PX at its scale (closing round)', async () => {
    pictured();
    const big = (id: string, warp: string) => ({
      ...text(id, warp),
      box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
    });
    const heavy = {
      id: 'h',
      objects: [big('a', 'textArchUp'), text('plain'), big('b', 'textWave1')],
    } as unknown as Slide;
    // The painter is there already (loaded by an earlier job): its bent texts are pictured ones.
    await shapeDrawers.run({ slides: [heavy], scale: 2 }, host({}));
    expect(bentTextPixels(heavy.objects, 2)).toBe(2 * 1920 * 1080 * 4);
    expect(bentTextPixels(heavy.objects, 2)).toBeGreaterThan(LIVE_BENT_DIRECT_PX);
    // The light slide above at 3840: 2 x 400 x 200 x 4 px, within the bound (drawn directly when hurried).
    expect(bentTextPixels(slide.objects, 2)).toBeLessThanOrEqual(LIVE_BENT_DIRECT_PX);
    spriteCache.clear('warp');
    const made = warpPicturesMade();
    const log: string[] = [];
    const transient: string[] = [];
    await shapeDrawers.run(
      { slides: [heavy], scale: 2 },
      { ...host({}, log), pictures: true, hurried: () => true, transient },
    );
    expect(warpPicturesMade() - made).toBe(2);
    expect(log.filter((e) => e === 'slice').length).toBe(2);
    // Each listed for the host to let go after its draw.
    expect(transient).toHaveLength(2);
    expect(spriteCache.count('warp')).toBe(2);
    // None for a host that does not let them go (a B2 composite) or has no pictures (the bake), however heavy.
    for (const h of [
      { ...host({}), pictures: true, hurried: () => true },
      { ...host({}), hurried: () => true, transient: [] },
    ]) {
      spriteCache.clear('warp');
      const made2 = warpPicturesMade();
      await shapeDrawers.run({ slides: [heavy], scale: 2 }, h);
      expect(warpPicturesMade()).toBe(made2);
    }
  });

  it('M-10 (C2 track M): a host with a transient holder that must draw now pictures its heavy bent texts one a turn into the holder, none into the shared cache; none without a holder', async () => {
    pictured();
    const big = (id: string, warp: string) => ({
      ...text(id, warp),
      box: { x: 0, y: 0, w: 900, h: 600, rotation: 0 },
    });
    const heavy = {
      id: 'hm',
      objects: [big('ma', 'textArchUp'), text('plain'), big('mb', 'textWave1')],
    } as unknown as Slide;
    await shapeDrawers.run({ slides: [heavy], scale: 2 }, host({}));
    expect(bentTextPixels(heavy.objects, 2)).toBeGreaterThan(LIVE_BENT_DIRECT_PX);
    spriteCache.clear('warp');
    const made = warpPicturesMade();
    const log: string[] = [];
    const holder = new TransientPictures();
    try {
      await shapeDrawers.run(
        { slides: [heavy], scale: 2 },
        { ...host({}, log), pictures: true, hurried: () => true, holder },
      );
      expect(warpPicturesMade() - made).toBe(2);
      expect(log.filter((e) => e === 'slice').length).toBe(2);
      expect(holder.count).toBe(2);
      expect(spriteCache.count('warp')).toBe(0);
    } finally {
      holder.close();
    }
    // Light (within the bound at its scale): none made, holder or not.
    const light = new TransientPictures();
    const made2 = warpPicturesMade();
    await shapeDrawers.run(
      { slides: [heavy], scale: 1 },
      { ...host({}), pictures: true, hurried: () => true, holder: light },
    );
    expect(warpPicturesMade()).toBe(made2);
    expect(light.count).toBe(0);
    // An armed (not hurried) job with a holder pictures into the shared cache, as before.
    spriteCache.clear('warp');
    const armed = new TransientPictures();
    await shapeDrawers.run(
      { slides: [heavy], scale: 2 },
      { ...host({}), pictures: true, hurried: () => false, holder: armed },
    );
    expect(armed.count).toBe(0);
    expect(spriteCache.count('warp')).toBe(2);
    spriteCache.clear('warp');
  });
});

describe('the decoration files step (M9 decorations)', () => {
  const DECOR = 'd'.repeat(64);
  const decorated: Slide = {
    id: 'decorated',
    objects: [
      {
        id: 'decor',
        type: 'shape',
        box: { x: 0, y: 0, w: 1920, h: 48, rotation: 0 },
        shape: 'line',
        opacity: 1,
        radius: 0,
        decor: { ...m9Decor(), parts: [], ref: DECOR },
        locked: true,
      } as ShapeObject,
    ],
  };
  const fills = (s: Slide) => {
    const ctx = traceCtx(960, 540);
    for (const o of s.objects) if (o.type === 'shape') drawShape(ctx, o, 0.5);
    return ctx.trace.filter((e) => e[0] === 'call' && e[1] === 'fill').length;
  };

  it('reports a decoration file not there yet, then reads it and the slide draws its parts', async () => {
    const job = { slides: [decorated], scale: 0.5 };
    const log: string[] = [];
    // The drawer's own module is loaded by the shape drawers step; the file is not there yet: reported
    // missing (the link draws the slide again once it is cached), and the decoration draws nothing meanwhile.
    expect(await prepareSlides(job, host({}, log))).toEqual([DECOR]);
    expect(shapeDrawerRegistered('decor')).toBe(true);
    expect(log).toContain('read d');
    expect(decorFileParts(DECOR)).toBeUndefined();
    expect(fills(decorated)).toBe(0);
    // Once cached it is read, parsed in a turn of the job, and the slide draws its 40 filled parts. (Read
    // again at once: a file reported missing is asked for again only after the retry time, so a fresh store.)
    clearDecorFiles();
    const file = JSON.stringify({ parts: m9Decor().parts });
    const again: string[] = [];
    expect(await decorationFiles.run(job, host({ [DECOR]: file }, again))).toEqual([]);
    expect(again).toEqual(['read d', 'slice', 'check']);
    expect(decorFileParts(DECOR)).toHaveLength(m9Decor().parts.length);
    expect(fills(decorated)).toBe(40);
    // A placeholder (not a hub name) is never read; a file that is not a decoration is not kept.
    const placeholder = {
      ...decorated,
      objects: [{ ...decorated.objects[0]!, decor: { ...m9Decor(), parts: [], ref: 'pptxdecor:1' } }],
    } as Slide;
    const none: string[] = [];
    expect(await decorationFiles.run({ slides: [placeholder], scale: 1 }, host({}, none))).toBeUndefined();
    expect(none).toEqual([]);
    clearDecorFiles();
    expect(await decorationFiles.run(job, host({ [DECOR]: '{"paths":[]}' }))).toEqual([]);
    expect(decorFileParts(DECOR)).toBeUndefined();
  });
});
