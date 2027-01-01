import {
  DEFAULT_LYRIC_STYLE,
  LOOK_LOWER_THIRD,
  LOOK_MAIN,
  type Look,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import {
  type AssetJob,
  type AssetToMain,
  type AssetLiveRole,
  type AssetToRender,
  type FromAsset,
  type ToAsset,
  PLANE_FLAGS,
  PLANE_FLOATS,
  PLANE_HAS_OVER,
  PLANE_UV,
  clampSlide,
  clearEffectCache,
  SRC_BITMAP,
  SRC_SCENE,
  planeSample,
  preparedKey,
} from '@ordo/renderer';
import {
  clearFrameWork,
  frameProgress,
  frameStats,
  frameWorkKeys,
  framesInProgress,
  splitFrame,
} from '@ordo/renderer/frame.ts';
import {
  effectUnits,
  putUnit,
  UNIT_CACHE_BYTES,
  unitCache,
  unitReady,
  unitsOfSlide,
  unitWork,
} from '@ordo/renderer/units.ts';
import { lineArtSlide } from '@ordo/renderer/units.test-util.ts';
import { cappedSlide } from '@ordo/renderer/decor/test-util.ts';
// The decoration drawer, as the worker's drawers step loads it before a decorated slide's units are planned.
import '@ordo/renderer/decor/index.ts';
import { CONTENT_CASES, contentCase } from '@ordo/domain/content.test-util.ts';
import { RecPath } from '@ordo/renderer/geom/path2d.test-util.ts';
import { geomFile } from '@ordo/renderer/geom/stored.ts';
import { OpfsStore } from '@ordo/cache';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { glyphPainterRegistered, registerGlyphPainterLoader } from '@ordo/renderer/text/painterLoaders.ts';
import { PLAIN_PAINTER, registerGlyphPainter } from '@ordo/renderer/text/paint.ts';
import { registerShapeDrawerLoader } from '@ordo/renderer/shape.ts';
import { LIVE_TRANSIENT_COUNT, warpPictureCounts, warpPicturesMade } from '@ordo/renderer/text/pictures.ts';
import { liveBentPictures, setLiveBentPictures } from './live-bent.ts';
import { spriteCache } from '@ordo/renderer/spritecache.ts';
import { type PictureJob, SLICE_CAP_MS } from './picture-contract.ts';
import {
  bentTextPixels,
  LIVE_BENT_DIRECT_PX,
  PAINTER_WAIT_MS,
  registerPrepareStep,
} from './prepare/index.ts';

/**
 * The asset worker with fakes (design/27 §7.2, SCENE.md item E): its global scope, OffscreenCanvas,
 * createImageBitmap and the hub's file route are stand-ins, the render and link ports are recorders. A
 * picture records what was drawn on its canvas since the last one was taken, so the base and over of a
 * scene can be told apart. Every canvas has its own record: the worker prepares each picture a slide draws
 * on a canvas of its own (`preparePicture`, design/27 §7.1), and a picture prepared that way keeps the tag
 * of the file it was made from. Drawing a closed bitmap throws, as in Chromium.
 */

type FakeBitmap = {
  /** What was drawn on the canvas it was taken from. */
  ops: string[];
  /** The bitmaps drawn on that canvas, in order. */
  drawn: FakeBitmap[];
  /** The file a decode, reduction or prepared picture shows. */
  tag?: string;
  width: number;
  height: number;
  closed: boolean;
  close(): void;
};

const W = 960;
const H = 540;

/**
 * The worker's clock in the tests that time unit making (`performance.now` while `on`): only unit steps move it
 * (`stepMs` each, `fakeCtx`), so how long units take, and when a picture is sent, depends on no real time.
 */
const clock: {
  on: boolean;
  t: number;
  stepMs: number;
  /** Each fill or stroke call on any canvas takes this long of the clock while `on` (0: none). */
  paintMs?: number;
  at?: { t: number; fn: () => void };
} = {
  on: false,
  t: 0,
  stepMs: 0,
};
/** Fill and stroke calls made on every canvas so far (the work a raster or a unit step drew). */
let paints = 0;
const realNow = performance.now.bind(performance);
/** Geometry files the fake hub serves, by hash, and one it does not have. */
const GEOM_READ = 'a'.repeat(64);
const GEOM_GONE = 'b'.repeat(64);
/** One only a warm job reads first. */
const GEOM_WARM = 'c'.repeat(64);
const GEOM_FILES = new Map([
  [GEOM_READ, JSON.stringify({ paths: [{ d: 'M 0 0 L 10 0 L 10 10 Z', w: 10, h: 10 }] })],
  [GEOM_WARM, JSON.stringify({ paths: [{ d: 'M 0 0 L 10 0 L 0 10 Z', w: 10, h: 10 }] })],
]);
/** Geometry files the hub serves only once their gate opens (a slow read: a job reading one waits there). */
const slowGeoms = new Map<string, Promise<void>>();
/** Files whose decode (createImageBitmap) settles only once their gate opens. */
const slowDecodes = new Map<string, Promise<void>>();
/** Every bitmap a decode made, by the file it shows. */
const bitmapsMade: { tag?: string; closed: boolean }[] = [];

/** A 2D context that logs fillText and drawImage on `rec` (every glyph is 10 device px wide). */
function fakeCtx(rec: { ops: string[]; drawn: FakeBitmap[] }, canvas?: { width: number; height: number }) {
  const state: Record<string | symbol, unknown> = {
    // Its canvas (a drawer that reads the canvas's size, as a WordArt picture does, sees the surface's).
    ...(canvas ? { canvas } : {}),
    font: '10px x',
    letterSpacing: '0px',
    globalAlpha: 1,
    // The transform these fakes never move (a decoration's drawer reads it to place its sprite).
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
  };
  return new Proxy(state, {
    get(t, k) {
      if (k === 'measureText') return (s: string) => ({ width: s.length * 10 });
      // A gradient takes its stops (a picture's reflection ramps its alpha with one).
      if (k === 'createLinearGradient' || k === 'createRadialGradient')
        return () => ({ addColorStop: () => undefined });
      // Nothing drawn reaches a pixel of these fakes: a tight sprite's edge ring reads transparent.
      if (k === 'getImageData')
        return (_x: number, _y: number, w: number, h: number) => {
          // A unit step's flush (a one-pixel read) takes `clock.stepMs` of the test's clock while it runs.
          if (clock.on && w === 1 && h === 1) {
            clock.t += clock.stepMs;
            // Something that happens at a time of the clock (a GO), between two steps.
            const due = clock.at;
            if (due && clock.t >= due.t) {
              clock.at = undefined;
              due.fn();
            }
          }
          return { data: new Uint8ClampedArray(w * h * 4) };
        };
      if (k in t) return t[k];
      return (...args: unknown[]) => {
        if (k === 'fill' || k === 'stroke') {
          paints++;
          if (clock.on && clock.paintMs) clock.t += clock.paintMs;
        }
        if (k === 'fillText') rec.ops.push(`text:${args[0]}`);
        else if (k === 'drawImage') {
          const img = args[0] as FakeBitmap;
          if (img.closed) throw new Error('The image source is detached');
          rec.ops.push(`image:${img.tag}`);
          rec.drawn.push(img);
        }
      };
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
    has: () => true,
  });
}

class FakeOffscreenCanvas {
  private readonly rec = { ops: [] as string[], drawn: [] as FakeBitmap[] };
  private ctx = fakeCtx(this.rec, this);
  private w: number;
  private h: number;
  /** Every size a surface was set to (the asset worker sizes it to each tight sprite). */
  static sizes: [number, number][] = [];
  /** While true, a canvas made has no 2D context (an allocation refused under memory pressure). */
  static refuse2d = false;
  /** Called at every size a canvas is set to (d2-MEM: what the caches hold when the surface is sized for a draw). */
  static onSize: ((w: number, h: number) => void) | undefined;
  private readonly refused: boolean;
  constructor(width: number, height: number) {
    this.w = width;
    this.h = height;
    this.refused = FakeOffscreenCanvas.refuse2d;
  }
  // Setting a size clears the canvas, as in Chromium.
  get width(): number {
    return this.w;
  }
  set width(v: number) {
    this.w = v;
    this.reset();
  }
  get height(): number {
    return this.h;
  }
  set height(v: number) {
    this.h = v;
    this.reset();
  }
  private reset(): void {
    this.rec.ops.length = 0;
    this.rec.drawn.length = 0;
    FakeOffscreenCanvas.sizes.push([this.w, this.h]);
    FakeOffscreenCanvas.onSize?.(this.w, this.h);
  }
  getContext() {
    return this.refused ? null : this.ctx;
  }
  transferToImageBitmap(): FakeBitmap {
    const ops = this.rec.ops.splice(0);
    const drawn = this.rec.drawn.splice(0);
    const b: FakeBitmap = {
      ops,
      drawn,
      // A picture prepared from one file shows that file.
      tag: drawn.length === 1 ? drawn[0]!.tag : undefined,
      width: this.width,
      height: this.height,
      closed: false,
      close() {
        b.closed = true;
      },
    };
    return b;
  }
}

const scope: { postMessage: (m: unknown) => void; onmessage: ((ev: { data: unknown }) => void) | null } = {
  postMessage: () => undefined,
  onmessage: null,
};
/**
 * Pictures sent to the renderer, with the units made on the thread, the fill and stroke calls drawn so far and
 * the test's clock when each was sent.
 */
const rendered: {
  msg: AssetToRender;
  transfer: unknown[];
  made: number;
  steps: number;
  paints: number;
  at: number;
}[] = [];
/** Files decoded (createImageBitmap of a fetched file). */
const decoded: string[] = [];
/** Hub reads that hang until aborted (`hang*` hashes). */
const hangingReads: string[] = [];
/** Of those, the ones that were aborted. */
const abortedReads: string[] = [];
const replies: FromAsset[] = [];
/**
 * The worker's `want`s (a read that missed OPFS asks whether the fill is downloading the file),
 * kept apart from `replies`. The link answers as the real one does when no fill downloads the file
 * (at once, not stored), unless a case sets `wantAnswer`: 'silent' never answers (a link without the handler).
 */
const wants: Extract<FromAsset, { t: 'want' }>[] = [];
let wantAnswer: 'none' | 'silent' | ((m: Extract<FromAsset, { t: 'want' }>) => void) = 'none';
const link: {
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage(m: FromAsset): void;
  close(): void;
} = {
  onmessage: null,
  postMessage: (m) => {
    if (m.t !== 'want') {
      replies.push(m);
      return;
    }
    wants.push(m);
    const a = wantAnswer;
    if (a === 'silent') return;
    if (a === 'none')
      queueMicrotask(() =>
        link.onmessage?.({ data: { t: 'wanted', n: m.n, hash: m.hash, stored: false } satisfies ToAsset }),
      );
    else a(m);
  },
  close: () => undefined,
};
/**
 * Track G (deepen C2): the render port's messages in order, `content <key>` and `liveRole <key>` (a stand-in a GO took
 * after it was sent, `AssetLiveRole`); the `liveRole` messages are kept out of `rendered`.
 */
const renderOrder: string[] = [];
const render = {
  postMessage: (msg: AssetToRender | AssetLiveRole, transfer: unknown[]) => {
    renderOrder.push(`${msg.t} ${msg.key}`);
    if (msg.t === 'liveRole') return;
    rendered.push({ msg, transfer, made: unitWork().made, steps: unitWork().steps, paints, at: clock.t });
  },
  close: () => undefined,
};

/** The head of an opaque RGB PNG of `w` x `h`: signature, IHDR (colour type 2), then an IDAT chunk. */
function pngHead(w: number, h: number): Uint8Array {
  const b = new Uint8Array(41);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b.set([8, 2, 0, 0, 0], 24);
  b.set([0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54], 33);
  return b;
}

/** createImageBitmap and transferToImageBitmap as the test made them, before the worker was imported. */
const unpatched: { create?: unknown; transfer?: unknown } = {};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['setInterval'] });
  vi.spyOn(performance, 'now').mockImplementation(() => (clock.on ? clock.t : realNow()));
  vi.stubGlobal('self', scope);
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  // Pictures arrive from the hub's file route, tagged with their hash; the poster is 4:3. Geometry files
  // (`ShapeGeom.ref`) are JSON; one the hub does not have is a 404.
  vi.stubGlobal('fetch', async (url: string, init?: { signal?: AbortSignal }) => {
    const hash = /files\/([^?]+)/.exec(url)?.[1] ?? '';
    if (hash === GEOM_GONE) return { status: 404, ok: false, blob: async () => ({}) };
    // A hub read that never answers: only its abort ends it (a B1 picture's cancel or read timeout).
    if (hash.startsWith('hang')) {
      hangingReads.push(hash);
      return new Promise((_resolve, reject) => {
        const s = init?.signal;
        if (s?.aborted) reject(s.reason);
        s?.addEventListener('abort', () => {
          abortedReads.push(hash);
          reject(s.reason);
        });
      });
    }
    const gate = slowGeoms.get(hash);
    if (gate) await gate;
    const json = gate ? GEOM_FILES.get(GEOM_READ) : GEOM_FILES.get(hash);
    if (json)
      return { status: 200, ok: true, blob: async () => ({ size: json.length, text: async () => json }) };
    // A file's head (opaque.ts and the B1 picture check read it): a .jpg starts with the JPEG marker, a .png is an
    // opaque 1920x1080 RGB PNG (its IHDR, then IDAT; a '@4k' one lies about its size), anything else is unknown.
    const head = hash.endsWith('.jpg')
      ? new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
      : hash.endsWith('.png')
        ? pngHead(1920, 1080)
        : new Uint8Array(4);
    const slice = () => ({ arrayBuffer: async () => head.buffer });
    return { status: 200, ok: true, blob: async () => ({ hash, size: 4, slice }) };
  });
  vi.stubGlobal('Path2D', RecPath);
  // A decode of a file, or a reduction of a decoded picture (`downscaleFor`), keeps the tag.
  vi.stubGlobal(
    'createImageBitmap',
    async (b: { hash?: string; tag?: string }, o?: { resizeWidth: number; resizeHeight: number }) => {
      if (b.hash) decoded.push(b.hash);
      const tag = b.hash ?? b.tag;
      const gate = tag ? slowDecodes.get(tag) : undefined;
      if (gate) await gate;
      // A file named '@4k' is a 3840x2160 picture (a row that lies about its size).
      const k4 = tag?.includes('@4k');
      const bmp = {
        tag,
        width: o?.resizeWidth ?? (tag === 'poster.jpg' ? 400 : k4 ? 3840 : 1920),
        height: o?.resizeHeight ?? (tag === 'poster.jpg' ? 300 : k4 ? 2160 : 1080),
        closed: false,
        close: () => {
          bmp.closed = true;
        },
      };
      bitmapsMade.push(bmp);
      return bmp;
    },
  );
  // The globals before the worker runs: an init without testMode must leave them as they are.
  unpatched.create = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
  unpatched.transfer = FakeOffscreenCanvas.prototype.transferToImageBitmap;
  await import('./asset.worker.ts');
  scope.onmessage!({ data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } });
  scope.onmessage!({ data: { t: 'ports', render, link } });
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Send a job and wait for the worker's answer to the link. */
async function run(job: AssetJob): Promise<{ msg?: AssetToRender; transfer?: unknown[]; reply: FromAsset }> {
  rendered.length = 0;
  replies.length = 0;
  link.onmessage!({ data: { t: 'job', job } });
  await vi.waitFor(() => expect(replies.length).toBeGreaterThan(0));
  return { msg: rendered[0]?.msg, transfer: rendered[0]?.transfer, reply: replies[0]! };
}

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
const text = (id: string, t: string, b: ReturnType<typeof box>): SlideObject => ({
  id,
  type: 'text',
  box: b,
  text: t,
  style: {
    ...DEFAULT_LYRIC_STYLE,
    fontSizePx: 60,
    padding: 0,
    valign: 'top',
    outline: undefined,
    shadow: undefined,
  },
  opacity: 1,
});
const clip = {
  id: 'vid',
  type: 'image',
  box: box(400, 300, 800, 450),
  mediaId: 'vposter',
  fit: 'contain',
  opacity: 1,
  radius: 0,
  play: { mediaId: 'clip' },
} as SlideObject;
const slide: Slide = {
  id: 's1',
  objects: [
    clip,
    text('title', 'Title', box(500, 250, 600, 120)),
    text('footer', 'Footer', box(100, 900, 400, 100)),
  ],
  imported: { fileId: 'deck', page: 0, imageMediaId: 'page' },
};

function slideJob(over: Partial<Extract<AssetJob, { kind: 'slide' }>> = {}): AssetJob {
  return {
    kind: 'slide',
    layer: 1,
    key: 'sl|3|s1',
    cueIndex: 3,
    slide,
    isSong: false,
    look: LOOK_MAIN,
    images: { vposter: 'poster.jpg', page: 'page.png' },
    video: { objectId: 'vid', slot: 2, gen: 7 },
    ...over,
  };
}

/** The worker's answer to a test-mode `bitmapCounts` readout, caught off its main-thread port. */
async function readBitmaps(): Promise<Extract<AssetToMain, { t: 'bitmapCounts' }>> {
  const was = scope.postMessage;
  let got: Extract<AssetToMain, { t: 'bitmapCounts' }> | undefined;
  scope.postMessage = (m: unknown) => {
    if ((m as { t?: string }).t === 'bitmapCounts') got = m as typeof got;
    else was(m);
  };
  try {
    scope.onmessage!({ data: { t: 'bitmapCounts', id: 7 } });
  } finally {
    scope.postMessage = was;
  }
  if (!got) throw new Error('no bitmapCounts answer');
  return got;
}

describe('asset worker: a generated background’s still (design/32)', () => {
  const job = { kind: 'image' as const, layer: 0, key: 'bg|hill|h', hash: 'page.png', fit: 'cover' as const };

  it('is the scene of its slot: the still under it, the motion over exactly the same frame', async () => {
    const { msg, transfer } = await run({ ...job, motion: { slot: 5, gen: 9 } });
    expect(msg).toMatchObject({ kind: SRC_SCENE, layer: 0, videoSlot: 5, videoGen: 9, over: null });
    expect(msg?.refresh).toBeUndefined();
    expect((msg!.bitmap as unknown as FakeBitmap).ops).toEqual(['image:page.png']);
    expect(transfer).toEqual([msg!.bitmap]);
    const s = [0, 0, 0];
    for (const [x, y] of [
      [0.5, 0.5],
      [W / 2, H / 2],
      [W - 0.5, H - 0.5],
    ] as const) {
      planeSample(msg!.plane!, x, y, s);
      expect(s[0]).toBeCloseTo(x / W, 5);
      expect(s[1]).toBeCloseTo(y / H, 5);
      expect(s[2]).toBeCloseTo(1, 3);
    }
    // Under another slot since: drawn again in place.
    expect((await run({ ...job, motion: { slot: 4, gen: 10 }, refresh: true })).msg).toMatchObject({
      refresh: true,
      videoSlot: 4,
      videoGen: 10,
    });
  });

  it('is a plain picture without a slot', async () => {
    const { msg } = await run(job);
    expect(msg?.kind).toBe(SRC_BITMAP);
    expect(msg).not.toHaveProperty('plane');
  });
});

describe('asset worker: test-mode bitmap counters', () => {
  it('init without testMode leaves createImageBitmap unpatched and the counters at zero', async () => {
    expect(unpatched.create).toBeTypeOf('function');
    scope.onmessage!({ data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } });
    expect((globalThis as { createImageBitmap?: unknown }).createImageBitmap).toBe(unpatched.create);
    expect(FakeOffscreenCanvas.prototype.transferToImageBitmap).toBe(unpatched.transfer);
    const r = await readBitmaps();
    expect(r).toMatchObject({ id: 7, counts: { created: 0, received: 0, closed: 0, transferred: 0 } });
  });
});

describe('asset worker: the prepare worker’s channel (track H, H2-7)', () => {
  it('an init without a prepare port (the switch off) makes no client: nothing is offered away', async () => {
    scope.onmessage!({ data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } });
    const r = await readBitmaps();
    expect(r.away).toBeUndefined();
    expect(r.pictureSlices).toEqual({ first: expect.any(Number), band: expect.any(Number) });
  });

  it('an init with one (the switch on) makes the client, which tells the worker the output size', async () => {
    const sent: unknown[] = [];
    const port = { postMessage: (m: unknown) => sent.push(m), onmessage: null } as unknown as MessagePort;
    scope.onmessage!({
      data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1', prepare: port },
    });
    expect(sent).toEqual([{ t: 'size', w: W, h: H }]);
    expect((await readBitmaps()).away).toEqual({ sent: 0, done: 0, fallback: 0, late: 0, timeouts: 0 });
    // A later init without it (the window's switch off) drops it again.
    scope.onmessage!({ data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } });
    expect((await readBitmaps()).away).toBeUndefined();
  });
});

describe('asset worker: slide jobs whose video plays in its box', () => {
  it('answers SRC_SCENE under the unchanged key: base, over, plane, slot and generation', async () => {
    const { msg, transfer, reply } = await run(slideJob({ refresh: true }));
    expect(reply).toMatchObject({ t: 'done', layer: 1, key: 'sl|3|s1' });
    expect(msg).toMatchObject({
      t: 'content',
      layer: 1,
      key: 'sl|3|s1',
      kind: SRC_SCENE,
      cueIndex: 3,
      refresh: true,
      videoSlot: 2,
      videoGen: 7,
    });
    const base = msg!.bitmap as unknown as FakeBitmap;
    const over = msg!.over as unknown as FakeBitmap;
    // The page picture, the poster and the footer are in base; the title over the video is in over.
    expect(base.ops).toEqual(['image:page.png', 'image:poster.jpg', 'text:Footer']);
    expect(over.ops).toEqual(['text:Title']);
    expect(transfer).toEqual([base, over]);
    // The plane at this output's scale (960 / 1920): the box centre is the middle of the clip.
    const plane = msg!.plane!;
    expect(plane).toHaveLength(PLANE_FLOATS);
    expect(plane[PLANE_FLAGS]).toBe(PLANE_HAS_OVER);
    const s = [0, 0, 0];
    planeSample(plane, 400, 262.5, s);
    expect(s[0]).toBeCloseTo(0.5, 5);
    expect(s[1]).toBeCloseTo(0.5, 5);
    expect(s[2]).toBe(1);
  });

  it("fits the video with the clip's size from the job, not the poster's", async () => {
    // The poster is 4:3 (400x300); a 16:9 clip fills the 16:9 box, a 4:3 one is pillarboxed.
    const wide = (await run(slideJob({ video: { objectId: 'vid', slot: 2, gen: 7, w: 1920, h: 1080 } }))).msg;
    expect(wide!.plane![PLANE_UV]).toBeCloseTo(0, 5);
    expect(wide!.plane![PLANE_UV + 2]).toBeCloseTo(1, 5);
    const poster = (await run(slideJob())).msg;
    expect(poster!.plane![PLANE_UV]).toBeCloseTo(-1 / 6, 5);
  });

  it('sends no over when nothing above the video overlaps it', async () => {
    const lone = { ...slide, objects: [clip, slide.objects[2]!] };
    const { msg, transfer } = await run(slideJob({ slide: lone }));
    expect(msg?.kind).toBe(SRC_SCENE);
    expect(msg?.over).toBeNull();
    expect(msg!.plane![PLANE_FLAGS]).toBe(0);
    expect(transfer).toEqual([msg!.bitmap]);
  });

  it('draws one bitmap, the poster included, when the job has no video or the slide is not a scene', async () => {
    const lyric: Look = LOOK_LOWER_THIRD;
    for (const job of [
      slideJob({ video: undefined }),
      slideJob({ video: { objectId: 'gone', slot: 2, gen: 7 } }),
      slideJob({ look: lyric }),
    ]) {
      const { msg, transfer } = await run(job);
      expect(msg?.kind).toBe(SRC_BITMAP);
      expect(msg).not.toHaveProperty('over');
      expect(msg).not.toHaveProperty('plane');
      expect(transfer).toEqual([msg!.bitmap]);
    }
    const { msg } = await run(slideJob({ video: undefined }));
    expect((msg!.bitmap as unknown as FakeBitmap).ops).toEqual([
      'image:page.png',
      'image:poster.jpg',
      'text:Title',
      'text:Footer',
    ]);
  });

  it('draws in base and over the very prepared pictures the slide drawn as one bitmap draws', async () => {
    // A badge above the video that overlaps it goes to over with the title; the poster's size fits the plane.
    const badge = {
      id: 'badge',
      type: 'image',
      box: box(1100, 650, 200, 200),
      mediaId: 'badge',
      fit: 'cover',
      opacity: 1,
      radius: 0,
    } as SlideObject;
    const images = { vposter: 'poster.jpg', page: 'page.png', badge: 'badge.png' };
    for (const stopped of [true, false]) {
      const play = stopped
        ? clip
        : ({ ...clip, play: { mediaId: 'clip', showWhenStopped: false } } as SlideObject);
      const s: Slide = { ...slide, objects: [play, slide.objects[1]!, badge, slide.objects[2]!] };
      const flat = (await run(slideJob({ slide: s, images, video: undefined }))).msg!
        .bitmap as unknown as FakeBitmap;
      // As one bitmap every picture is a 1:1 copy of the one prepared for its box at this output's size.
      expect(flat.drawn.map((b) => [b.tag, b.width, b.height])).toEqual([
        ['page.png', 960, 540],
        ['poster.jpg', 400, 225],
        ['badge.png', 100, 100],
      ]);
      expect(flat.drawn.every((b) => preparedKey(b as unknown as CanvasImageSource))).toBe(true);
      const { msg } = await run(slideJob({ slide: s, images }));
      expect(msg?.kind).toBe(SRC_SCENE);
      const base = msg!.bitmap as unknown as FakeBitmap;
      const over = msg!.over as unknown as FakeBitmap;
      expect(base.ops).toEqual([
        ...(stopped ? ['image:page.png', 'image:poster.jpg'] : ['image:page.png']),
        'text:Footer',
      ]);
      expect(over.ops).toEqual(['text:Title', 'image:badge.png']);
      // The same bitmaps (the prepared ones, from the cache), less the poster when it is hidden while stopped.
      const scene = [...base.drawn, ...over.drawn];
      const expected = stopped ? flat.drawn : flat.drawn.filter((b) => b.tag !== 'poster.jpg');
      expect(scene).toHaveLength(expected.length);
      for (const [i, b] of scene.entries()) expect(b).toBe(expected[i]);
      // The clip's size is unknown: the plane is fitted with the 4:3 poster's own size, pillarboxed.
      expect(msg!.plane![PLANE_UV]).toBeCloseTo(-1 / 6, 5);
    }
  });
});

describe('asset worker: what a slide job draws follows slideContent (design/27 §5)', () => {
  // The link sends the pictures a slide draws (link-core.test.ts); here every picture any case names is
  // available, so what is drawn is the worker's own choice.
  const images: Record<string, string> = { vposter: 'poster.jpg' };
  for (const id of ['page', 'ref', 'art', 'photo', 'photo2', 'mine']) images[id] = `${id}.png`;
  const ops = (c: (typeof CONTENT_CASES)[number]) => [
    ...c.pictures.map((id) => `image:${id}.png`),
    ...c.texts.map((t) => `text:${t}`),
  ];

  for (const c of CONTENT_CASES)
    it(`${c.name}: one bitmap with the picture, then the objects drawn`, async () => {
      const { msg } = await run(
        slideJob({ slide: c.slide, images, video: undefined, key: `sl|${c.slide.id}` }),
      );
      expect(msg?.kind).toBe(SRC_BITMAP);
      const drawn = (msg!.bitmap as unknown as FakeBitmap).ops;
      // Pictures in drawing order, texts in theirs (each case draws its pictures under its texts or keeps
      // them in z order; the renderer's tests check the interleaving).
      expect(drawn.filter((o) => o.startsWith('image:'))).toEqual(
        ops(c).filter((o) => o.startsWith('image:')),
      );
      expect(drawn.filter((o) => o.startsWith('text:'))).toEqual(ops(c).filter((o) => o.startsWith('text:')));
    });

  it('the hybrid art is drawn at its place in the z order', async () => {
    const { msg } = await run(
      slideJob({ slide: contentCase('hybrid').slide, images, video: undefined, key: 'sl|hybrid' }),
    );
    expect((msg!.bitmap as unknown as FakeBitmap).ops).toEqual([
      'text:Under',
      'image:art.png',
      'image:photo2.png',
      'text:Over',
    ]);
  });

  it('on a slide showing its PowerPoint picture an added clip plays in its box, an imported one does not', async () => {
    const ref = contentCase('ref').slide;
    const added: Slide = { ...ref, objects: [...ref.objects, clip] };
    const scene = await run(slideJob({ slide: added, images, key: 'sl|ref-added' }));
    expect(scene.msg?.kind).toBe(SRC_SCENE);
    expect((scene.msg!.bitmap as unknown as FakeBitmap).ops).toEqual([
      'image:ref.png',
      'image:mine.png',
      'text:Added',
      'image:poster.jpg',
    ]);
    const imported: Slide = {
      ...ref,
      objects: [...ref.objects, { ...clip, origin: { src: 'pptx', role: 'poster' } } as SlideObject],
    };
    const flat = await run(slideJob({ slide: imported, images, key: 'sl|ref-imported' }));
    expect(flat.msg?.kind).toBe(SRC_BITMAP);
    expect((flat.msg!.bitmap as unknown as FakeBitmap).ops).toEqual([
      'image:ref.png',
      'image:mine.png',
      'text:Added',
    ]);
  });
});

describe('asset worker: tight sprites and opaque layers (design/27 §7.3, M7)', () => {
  it('draws a lower third as a tight sprite at its offset', async () => {
    const { msg, transfer } = await run({
      kind: 'lowerThird',
      layer: 2,
      key: 'lt|x',
      text: 'Pastor Anna',
      look: LOOK_MAIN,
    });
    const b = msg!.bitmap as unknown as FakeBitmap;
    expect(msg!.kind).toBe(SRC_BITMAP);
    expect(b.width * b.height).toBeLessThan(W * H * 0.8);
    expect(msg!.x).toBeGreaterThanOrEqual(0);
    expect(msg!.y).toBeGreaterThan(H / 2);
    expect(b.ops).toEqual(['text:Pastor Anna']);
    expect(msg).not.toHaveProperty('opaque');
    expect(transfer).toEqual([msg!.bitmap]);
  });

  it('draws a lower third above the words it is given', async () => {
    const lt = { kind: 'lowerThird' as const, layer: 2, text: 'Fake Person', look: LOOK_LOWER_THIRD };
    const usual = (await run({ ...lt, key: 'lt|a' })).msg!;
    const { slide, isSong } = slideJob({ video: undefined, isSong: true }) as Extract<
      AssetJob,
      { kind: 'slide' }
    >;
    const above = (await run({ ...lt, key: 'lt|b', words: { slide, isSong } })).msg!;
    const bottom = above.y! + (above.bitmap as unknown as FakeBitmap).height;
    expect(above.y).toBeLessThan(usual.y!);
    expect(bottom).toBeLessThan(usual.y! + (usual.bitmap as unknown as FakeBitmap).height);
  });

  it('draws a lyric-only band as a sprite, and a slide covering the frame full-frame', async () => {
    const band = (await run(slideJob({ video: undefined, look: LOOK_LOWER_THIRD, isSong: true }))).msg!;
    expect(band.y).toBeGreaterThan(0);
    expect((band.bitmap as unknown as FakeBitmap).height).toBeLessThan(H);
    // The slide's page picture covers the frame: one full-frame bitmap, no offset.
    const page = (await run(slideJob({ video: undefined }))).msg!;
    expect(page).not.toHaveProperty('x');
    expect((page.bitmap as unknown as FakeBitmap).width).toBe(W);
  });

  it('marks a cover-fitted JPEG opaque, and neither a contained one nor another file', async () => {
    const job = (hash: string, fit: 'cover' | 'contain'): AssetJob => ({
      kind: 'image',
      layer: 0,
      key: `img|${hash}|${fit}`,
      hash,
      fit,
    });
    const cover = (await run(job('photo.jpg', 'cover'))).msg!;
    expect(cover.opaque).toBe(true);
    expect(cover).not.toHaveProperty('x');
    const contain = (await run(job('photo.jpg', 'contain'))).msg!;
    expect(contain).not.toHaveProperty('opaque');
    const png = (await run(job('art.gif', 'cover'))).msg!;
    expect(png).not.toHaveProperty('opaque');
  });
});

describe('asset worker: raster lanes (design/27 §7.5)', () => {
  const send = (m: unknown) => link.onmessage!({ data: m });

  it('reports the lane and the timing of each job with its result', async () => {
    const { reply } = await run(slideJob({ video: undefined, key: 'sl|timed' }));
    expect(reply).toMatchObject({ t: 'done', key: 'sl|timed', lane: 'interactive' });
    const done = reply as Extract<FromAsset, { t: 'done' }>;
    expect(done.waitMs).toBeGreaterThanOrEqual(0);
    expect(done.busyMs).toBeGreaterThanOrEqual(0);
    expect(done.longestMs).toBeLessThanOrEqual(done.busyMs! + 1e-9);
    // The draw is one of the job's slices.
    expect(done.rasterMs!).toBeLessThanOrEqual(done.busyMs! + 1e-9);
  });

  it('a cancelled job sends nothing, to the renderer or to the link', async () => {
    rendered.length = 0;
    replies.length = 0;
    // Two jobs of one layer: the second waits behind the first, and is cancelled there.
    send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|first' }), role: 'armed' });
    send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|superseded' }), role: 'armed' });
    send({ t: 'cancel', keys: ['sl|superseded'] });
    send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|after' }), role: 'armed' });
    await vi.waitFor(() => expect(replies.map((r) => (r as { key: string }).key)).toContain('sl|after'));
    expect(replies.map((r) => (r as { key: string }).key)).toEqual(['sl|first', 'sl|after']);
    expect(rendered.map((r) => r.msg.key)).toEqual(['sl|first', 'sl|after']);
  });

  it('runs a live job ahead of an armed one queued before it on the same layer', async () => {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|running' }), role: 'armed' });
    send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|armed' }), role: 'armed' });
    send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|live' }), role: 'live' });
    await vi.waitFor(() => expect(replies).toHaveLength(3));
    expect(rendered.map((r) => r.msg.key)).toEqual(['sl|running', 'sl|live', 'sl|armed']);
  });

  it('a warm job prepares the next cue’s pictures and sends no content; arming it then decodes nothing', async () => {
    rendered.length = 0;
    replies.length = 0;
    decoded.length = 0;
    const next: Slide = {
      id: 'next',
      objects: [
        {
          id: 'photo',
          type: 'image',
          box: box(0, 0, 1920, 1080),
          mediaId: 'bgphoto',
          fit: 'cover',
          opacity: 1,
          radius: 0,
        } as SlideObject,
      ],
    };
    const images = { bgphoto: 'warm-photo.jpg' };
    send({
      t: 'warm',
      warm: { key: 'wm|next', slide: next, look: LOOK_MAIN, images, sources: ['warm-bg.jpg'] },
    });
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]).toMatchObject({ t: 'warmed', key: 'wm|next', decodes: 2 });
    expect(rendered).toHaveLength(0);
    expect(decoded.sort()).toEqual(['warm-bg.jpg', 'warm-photo.jpg']);
    decoded.length = 0;
    const { msg } = await run(slideJob({ slide: next, images, video: undefined, key: 'sl|next' }));
    expect(msg?.kind).toBe(SRC_BITMAP);
    expect(decoded).toEqual([]);
    await run({ kind: 'image', layer: 0, key: 'im|bg', hash: 'warm-bg.jpg', fit: 'cover' });
    expect(decoded).toEqual([]);
  });
});

describe('asset worker: picture effects made ahead of the draw turn (d2-MEM item 3, EFFECTS_AHEAD_ON)', () => {
  it('a slide job makes each picture’s effect layers in a turn of its own: its draw turn makes none', async () => {
    const BLACK = { r: 0, g: 0, b: 0, a: 0.6 };
    const fx = (id: string, b: ReturnType<typeof box>, extra: Partial<SlideObject>): SlideObject =>
      ({
        id,
        type: 'image',
        box: b,
        mediaId: 'fxph',
        fit: 'cover',
        opacity: 1,
        radius: 0,
        ...extra,
      }) as SlideObject;
    const s: Slide = {
      id: 'fx',
      objects: [
        fx('p1', box(100, 80, 800, 420), { shadow: { dx: 12, dy: 12, blur: 24, color: BLACK } } as never),
        fx('p2', box(1000, 80, 800, 420), {
          shadow: { dx: 8, dy: 8, blur: 16, color: BLACK },
          reflection: { dist: 0, blur: 0.67, stA: 0.5, stPos: 0, endA: 0.003, endPos: 0.9 },
        } as never),
        text('t', 'Welcome', box(300, 700, 1200, 200)),
      ],
    };
    clearEffectCache();
    // The effect sprites held each time the surface is sized for a draw (both sides past 1: the draw turn's surface;
    // a measure shrinks it to 1 x 1 one side at a time).
    const atDraw: number[] = [];
    const sizes: string[] = [];
    FakeOffscreenCanvas.onSize = (w, h) => {
      sizes.push(`${w}x${h}:${spriteCache.count('effect')}`);
      if (w > 1 && h > 1) atDraw.push(spriteCache.count('effect'));
    };
    try {
      const { msg, reply } = await run(
        slideJob({ slide: s, images: { fxph: 'fx-photo.jpg' }, video: undefined, key: 'sl|fx' }),
      );
      expect(reply, JSON.stringify(reply)).toMatchObject({ t: 'done' });
      expect(msg?.kind).toBe(SRC_BITMAP);
      const made = spriteCache.count('effect');
      // The two pictures' layers (a shadow; a shadow and a reflection) were made, and all of them before the draw.
      expect(made).toBeGreaterThanOrEqual(2);
      expect(atDraw.length).toBeGreaterThan(0);
      expect(atDraw[0], sizes.join(' ')).toBe(made);
    } finally {
      FakeOffscreenCanvas.onSize = undefined;
      clearEffectCache();
    }
  });
});

describe('asset worker: what health reads from a result (design/27 §13, M7)', () => {
  it("reports the draw on the worker's thread apart from the job's whole time", async () => {
    for (const job of [
      slideJob({ video: undefined }),
      slideJob(),
      { kind: 'lowerThird', layer: 2, key: 'lt|x', text: 'Pastor Jo', look: LOOK_LOWER_THIRD } as AssetJob,
    ]) {
      const { reply } = await run(job);
      expect(reply.t).toBe('done');
      if (reply.t !== 'done') continue;
      expect(reply.rasterMs).toBeGreaterThanOrEqual(0);
      expect(reply.rasterMs!).toBeLessThanOrEqual(reply.ms + 0.01);
      // No face is loaded here: text in an unloaded family is a font fallback, never probed glyph by glyph.
      expect(reply.uncovered).toBeUndefined();
    }
  });
});

describe('asset worker: a WordArt painter that does not load never holds a slide back (B3, bar: live safety)', () => {
  const warped = (id: string): Slide => ({
    id,
    objects: [
      {
        ...text(`${id}-w`, 'Alleluia', box(200, 200, 800, 300)),
        warp: { preset: 'textArchUp' },
      } as SlideObject,
    ],
  });
  const offs: (() => void)[] = [];
  afterEach(() => {
    for (const off of offs.splice(0)) off();
  });

  it('a load that fails: the live job draws the text flat and answers done at once, and the next job tries again', async () => {
    let calls = 0;
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        calls++;
        throw new Error('stale chunk');
      }),
    );
    const t0 = realNow();
    const { reply } = await run(
      slideJob({ slide: warped('wa-fail'), images: {}, video: undefined, key: 'sl|wa-fail' }),
    );
    expect(reply).toMatchObject({ t: 'done', key: 'sl|wa-fail' });
    expect(realNow() - t0).toBeLessThan(5_000);
    expect(calls).toBe(1);
    const again = await run(
      slideJob({ slide: warped('wa-fail2'), images: {}, video: undefined, key: 'sl|wa-fail2' }),
    );
    expect(again.reply).toMatchObject({ t: 'done', key: 'sl|wa-fail2' });
    expect(calls).toBe(2);
  });

  const send = (m: unknown) => link.onmessage!({ data: m });
  /** A warp load that stalls until the returned release (a hanging chunk fetch); released by each test's end. */
  function stalledLoad(): () => void {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    offs.push(registerGlyphPainterLoader('warp', () => gate));
    return () => release();
  }

  it('a job cancelled while it waits for the painter stops within 250 ms, and the next job of its lane is not held', async () => {
    const release = stalledLoad();
    try {
      replies.length = 0;
      send({
        t: 'job',
        job: slideJob({ slide: warped('wa-cut'), images: {}, video: undefined, key: 'sl|wa-cut' }),
        role: 'armed',
      });
      await new Promise((r) => setTimeout(r, 60));
      const t0 = realNow();
      send({ t: 'cancel', keys: ['sl|wa-cut'] });
      send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|wa-after' }), role: 'armed' });
      await vi.waitFor(
        () => expect(replies.map((r) => (r as { key?: string }).key)).toContain('sl|wa-after'),
        { timeout: 5_000, interval: 5 },
      );
      expect(realNow() - t0).toBeLessThan(250);
      expect(replies.map((r) => (r as { key?: string }).key)).not.toContain('sl|wa-cut');
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  it('an armed job hurried while it waits for the painter draws within 250 ms (the text flat, the load goes on)', async () => {
    const release = stalledLoad();
    try {
      replies.length = 0;
      send({
        t: 'job',
        job: slideJob({ slide: warped('wa-hurry'), images: {}, video: undefined, key: 'sl|wa-hurry' }),
        role: 'armed',
      });
      await new Promise((r) => setTimeout(r, 60));
      const t0 = realNow();
      send({ t: 'hurry', keys: ['sl|wa-hurry'] });
      await vi.waitFor(
        () => expect(replies.map((r) => (r as { key?: string }).key)).toContain('sl|wa-hurry'),
        { timeout: 5_000, interval: 5 },
      );
      expect(realNow() - t0).toBeLessThan(250);
      expect(replies.find((r) => (r as { key?: string }).key === 'sl|wa-hurry')).toMatchObject({ t: 'done' });
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  /**
   * A timer set at 90 % of `PAINTER_WAIT_MS`, before a job is sent: a job held by the painter's bound answers only
   * after it fired (the bound's own timer, set later and longer, fires after it), so `fired()` false at the answer
   * means the job did not wait for the painter. An order of timers, not a wall-clock bound.
   */
  function boundMarker() {
    let fired = false;
    const t = setTimeout(() => {
      fired = true;
    }, PAINTER_WAIT_MS * 0.9);
    offs.push(() => clearTimeout(t));
    return { fired: () => fired };
  }

  /** A reply of `key` (the job sent with `role`), how long it took, and whether it came before the painter's bound. */
  async function answerOf(job: AssetJob, role?: 'live' | 'armed' | 'late') {
    replies.length = 0;
    const t0 = realNow();
    const marker = boundMarker();
    let beforeBound: boolean | undefined;
    send({ t: 'job', job, ...(role ? { role } : {}) });
    await vi.waitFor(
      () => {
        const got = replies.some((r) => (r as { key?: string }).key === job.key);
        if (got && beforeBound === undefined) beforeBound = !marker.fired();
        expect(got).toBe(true);
      },
      { timeout: 5_000, interval: 2 },
    );
    return {
      ms: realNow() - t0,
      beforeBound,
      reply: replies.find((r) => (r as { key?: string }).key === job.key)!,
    };
  }

  it('a live job never waits for the warp painter (D2-1): it draws the text flat at once and starts the load', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    offs.push(
      registerGlyphPainterLoader('warp', () => {
        calls++;
        return gate;
      }),
    );
    try {
      const live = await answerOf(
        slideJob({ slide: warped('wa-live'), images: {}, video: undefined, key: 'sl|wa-live' }),
        'live',
      );
      expect(live.reply).toMatchObject({ t: 'done' });
      // No painter wait at all: answered while the load is still pending and before its bound would have let the job
      // go (an order, not a clock: the bound's timer fires after the marker set just before the job was sent).
      expect(live.beforeBound).toBe(true);
      // The load was started, so the slide's next natural draw bends the text.
      expect(calls).toBe(1);
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  /** A slide holding a WordArt title and a shape whose drawer is loaded lazily (a chart's, `chart` here). */
  const warpedWithChart = (id: string): Slide => ({
    id,
    objects: [
      ...warped(id).objects,
      {
        id: `${id}-c`,
        type: 'shape',
        box: box(100, 600, 400, 300),
        shape: 'rect',
        fill: { r: 0, g: 0, b: 255, a: 1 },
        opacity: 1,
        radius: 0,
        chart: {},
      } as unknown as SlideObject,
    ],
  });

  /** A stalled warp load and a chart drawer's load that lands after a few ms; counts both. */
  function stalledWarpQuickChart() {
    const n = { warp: 0, chart: 0 };
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    offs.push(
      registerGlyphPainterLoader('warp', () => {
        n.warp++;
        return gate;
      }),
    );
    offs.push(
      registerShapeDrawerLoader('chart', async () => {
        n.chart++;
        await new Promise((r) => setTimeout(r, 10));
      }),
    );
    return { n, release: () => release() };
  }

  it('a live job waits for a drawer the slide needs, never for the warp painter beside it (D2-1, live-safety-1)', async () => {
    const { n, release } = stalledWarpQuickChart();
    try {
      const live = await answerOf(
        slideJob({ slide: warpedWithChart('wa-mix'), images: {}, video: undefined, key: 'sl|wa-mix' }),
        'live',
      );
      expect(live.reply).toMatchObject({ t: 'done' });
      expect(n).toEqual({ warp: 1, chart: 1 });
      expect(live.beforeBound).toBe(true);
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  it('an armed job hurried while it waits for the warp painter and another drawer stops waiting for the painter (D2-1)', async () => {
    const { n, release } = stalledWarpQuickChart();
    try {
      replies.length = 0;
      const marker = boundMarker();
      send({
        t: 'job',
        job: slideJob({ slide: warpedWithChart('wa-mixh'), images: {}, video: undefined, key: 'sl|wa-mixh' }),
        role: 'armed',
      });
      // The chart's drawer lands; the job goes on waiting for the painter (it is not hurried yet).
      await vi.waitFor(() => expect(n.chart).toBe(1));
      await new Promise((r) => setTimeout(r, 30));
      expect(replies.map((r) => (r as { key?: string }).key)).not.toContain('sl|wa-mixh');
      send({ t: 'hurry', keys: ['sl|wa-mixh'] });
      await vi.waitFor(
        () => expect(replies.map((r) => (r as { key?: string }).key)).toContain('sl|wa-mixh'),
        { timeout: 5_000, interval: 2 },
      );
      expect(marker.fired()).toBe(false);
      expect(n.warp).toBe(1);
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  it('a flat WordArt on screen is not flipped to bent by a re-draw once the painter lands; its next natural draw bends it (D2-1)', async () => {
    let bent = 0;
    const painter = {
      ...PLAIN_PAINTER,
      kind: 'warp' as const,
      glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
        bent++;
        PLAIN_PAINTER.glyphs(...a);
      },
    };
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        await gate;
        offs.push(registerGlyphPainter('warp', (o) => o.warp !== undefined, painter));
      }),
    );
    const job = (over: Partial<Extract<AssetJob, { kind: 'slide' }>> = {}) =>
      slideJob({ slide: warped('wa-show'), images: {}, video: undefined, key: 'sl|wa-show', ...over });
    try {
      const shown = await answerOf(job(), 'live');
      expect(shown.reply).toMatchObject({ t: 'done' });
      expect(bent).toBe(0);
      release();
      await vi.waitFor(() => expect(glyphPainterRegistered('warp')).toBe(true));
      // Re-draws of the slide on screen (late units, a picture that arrived late) keep it flat.
      for (const role of ['late', 'live'] as const) {
        const again = await answerOf(job({ refresh: true }), role);
        expect(again.reply).toMatchObject({ t: 'done' });
        expect(bent).toBe(0);
      }
      // Its next natural draw (shown again, armed again) is bent.
      const next = await answerOf(job(), 'armed');
      expect(next.reply).toMatchObject({ t: 'done' });
      expect(bent).toBeGreaterThan(0);
    } finally {
      release();
      await new Promise((r) => setTimeout(r, 0));
    }
  });

  it('pictures a bent text ahead in the armed job: its draw and the live draw copy the picture (deepen round 2)', async () => {
    let glyphs = 0;
    const painter = {
      ...PLAIN_PAINTER,
      kind: 'warp' as const,
      pictured: () => true,
      glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
        // Painted on a canvas (the bounds of a picture or of the slide's reach are found on a context with none).
        if ((a[0] as { canvas?: unknown }).canvas) glyphs++;
        PLAIN_PAINTER.glyphs(...a);
      },
    };
    offs.push(
      registerGlyphPainterLoader('warp', async () => {
        offs.push(registerGlyphPainter('warp', (o) => o.warp !== undefined, painter));
      }),
    );
    offs.push(() => spriteCache.clear('warp'));
    const made = warpPicturesMade();
    const job = slideJob({ slide: warped('wa-pic'), images: {}, video: undefined, key: 'sl|wa-pic' });
    const armed = await answerOf(job, 'armed');
    expect(armed.reply).toMatchObject({ t: 'done' });
    // Made in the prepare step, drawn into the picture once (one run, one pass); the slide's draw copied it, painting
    // nothing.
    expect(warpPicturesMade() - made).toBe(1);
    expect(glyphs).toBe(1);
    // The GO's draw of the same slide copies it too: the picture was made for the output's own frame.
    const live = await answerOf({ ...job, key: 'sl|wa-pic|live' }, 'live');
    expect(live.reply).toMatchObject({ t: 'done' });
    expect(warpPicturesMade() - made).toBe(1);
    expect(glyphs).toBe(1);
  });

  it("a live draw never makes a bent text's picture inline: it copies one made ahead, or draws the text directly (perf-4)", async () => {
    let glyphs = 0;
    const painter = {
      ...PLAIN_PAINTER,
      kind: 'warp' as const,
      pictured: () => true,
      glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
        if ((a[0] as { canvas?: unknown }).canvas) glyphs++;
        PLAIN_PAINTER.glyphs(...a);
      },
    };
    offs.push(registerGlyphPainter('warp', (o) => o.warp !== undefined, painter));
    offs.push(() => spriteCache.clear('warp'));
    spriteCache.clear('warp');
    const made = warpPicturesMade();
    // Two GOs to the slide, never armed: the first draw marks the object, the second finds the mark and no picture.
    for (const key of ['sl|wa-go1', 'sl|wa-go2']) {
      const live = await answerOf(
        slideJob({ slide: warped('wa-go'), images: {}, video: undefined, key }),
        'live',
      );
      expect(live.reply).toMatchObject({ t: 'done' });
    }
    // Both drew the text directly (one paint each); neither made a picture (a bounds pass, a raster and a copy more).
    expect(warpPicturesMade() - made).toBe(0);
    expect(glyphs).toBe(2);
    // The armed draw after them makes it (ahead, in its prepare step), as before.
    const armed = await answerOf(
      slideJob({ slide: warped('wa-go'), images: {}, video: undefined, key: 'sl|wa-go3' }),
      'armed',
    );
    expect(armed.reply).toMatchObject({ t: 'done' });
    expect(warpPicturesMade() - made).toBe(1);
  });

  it.each([false, true])(
    'a live draw of heavy bent text (past LIVE_BENT_DIRECT_PX at its scale) pictures each one in a prepare turn and copies them: its draw turn paints none (closing round; LIVE_BENT_PICTURES_ON %s)',
    async (on) => {
      offs.push(setLiveBentPictures(on));
      const counts0 = warpPictureCounts();
      let glyphs = 0;
      const painter = {
        ...PLAIN_PAINTER,
        kind: 'warp' as const,
        pictured: () => true,
        glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
          if ((a[0] as { canvas?: unknown }).canvas) glyphs++;
          PLAIN_PAINTER.glyphs(...a);
        },
      };
      offs.push(registerGlyphPainter('warp', (o) => o.warp !== undefined, painter));
      offs.push(() => spriteCache.clear('warp'));
      spriteCache.clear('warp');
      // A 3840 output: three titles of 1600 x 300 one under another (the bench's WordArt slide) are past the bound; one
      // title of 800 x 300 is not.
      const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
      const fromMain = (m: unknown) => scope.onmessage!({ data: m });
      fromMain({ ...base, width: 3840, height: 2160 });
      const titles = (id: string, n: number, w = 1600): Slide => ({
        id,
        objects: Array.from(
          { length: n },
          (_, i) =>
            ({
              ...text(`${id}-w${i}`, `Alleluia ${i}`, box(160, 60 + i * 330, w, 300)),
              warp: { preset: 'textArchUp' },
            }) as SlideObject,
        ),
      });
      try {
        expect(bentTextPixels(titles('x', 3).objects, 2)).toBeGreaterThan(LIVE_BENT_DIRECT_PX);
        expect(bentTextPixels(titles('x', 1, 800).objects, 2)).toBeLessThanOrEqual(LIVE_BENT_DIRECT_PX);
        // A light slide (one title, within the bound) is drawn directly by the live draw, as before (perf-4): what one
        // bent text's paint costs in painter calls.
        const before = warpPicturesMade();
        const light = await answerOf(
          slideJob({ slide: titles('wa-light', 1, 800), images: {}, video: undefined, key: 'sl|wa-light' }),
          'live',
        );
        expect(light.reply).toMatchObject({ t: 'done' });
        expect(warpPicturesMade()).toBe(before);
        const perText = glyphs;
        expect(perText).toBeGreaterThan(0);
        const made = warpPicturesMade();
        const live = await answerOf(
          slideJob({ slide: titles('wa-heavy', 3), images: {}, video: undefined, key: 'sl|wa-heavy' }),
          'live',
        );
        expect(live.reply).toMatchObject({ t: 'done' });
        // Made ahead, one a prepare turn (each one paint of its text), and copied by the draw: three paints in all, none
        // of them in the draw turn (the old live path made no picture and painted the three in its draw turn).
        expect(warpPicturesMade() - made).toBe(3);
        expect(glyphs - perText).toBe(3 * perText);
        // Made only to bound the GO's draw turn: let go once it is drawn (the cache's share is the armed jobs').
        expect(spriteCache.count('warp')).toBe(0);
        // C2 track M: on, the job held them itself (never the cache) and closed every one; off, none held so.
        const counts1 = warpPictureCounts();
        expect(counts1.transientMade - counts0.transientMade).toBe(on ? 3 : 0);
        expect(counts1.transientClosed - counts0.transientClosed).toBe(on ? 3 : 0);
        // An armed job keeps the pictures it makes ahead (its GO copies them).
        const armed = await answerOf(
          slideJob({ slide: titles('wa-armed', 3), images: {}, video: undefined, key: 'sl|wa-armed' }),
          'armed',
        );
        expect(armed.reply).toMatchObject({ t: 'done' });
        expect(spriteCache.count('warp')).toBe(3);
      } finally {
        fromMain(base);
      }
    },
  );

  it.each([false, true])(
    'a live job cancelled between its bent-text picture turns lets go of the pictures it made (closing review: transient leak; LIVE_BENT_PICTURES_ON %s)',
    async (on) => {
      offs.push(setLiveBentPictures(on));
      const counts0 = warpPictureCounts();
      let cut = false;
      const painter = {
        ...PLAIN_PAINTER,
        kind: 'warp' as const,
        pictured: () => true,
        glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
          PLAIN_PAINTER.glyphs(...a);
          // The first picture is painted: the operator GOes again before the next picture turn.
          if ((a[0] as { canvas?: unknown }).canvas && !cut) {
            cut = true;
            send({ t: 'cancel', keys: ['sl|wa-cancelled'] });
          }
        },
      };
      offs.push(registerGlyphPainter('warp', (o) => o.warp !== undefined, painter));
      offs.push(() => spriteCache.clear('warp'));
      spriteCache.clear('warp');
      const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
      const fromMain = (m: unknown) => scope.onmessage!({ data: m });
      fromMain({ ...base, width: 3840, height: 2160 });
      const slide: Slide = {
        id: 'wa-cancelled',
        objects: Array.from(
          { length: 3 },
          (_, i) =>
            ({
              ...text(`wa-cancelled-w${i}`, `Alleluia ${i}`, box(160, 60 + i * 330, 1600, 300)),
              warp: { preset: 'textArchUp' },
            }) as SlideObject,
        ),
      };
      try {
        const made = warpPicturesMade();
        replies.length = 0;
        send({
          t: 'job',
          job: slideJob({ slide, images: {}, video: undefined, key: 'sl|wa-cancelled' }),
          role: 'live',
        });
        await vi.waitFor(() => expect(cut).toBe(true), { timeout: 5_000, interval: 2 });
        // The next GO's job on the lane runs once the cancelled one has unwound.
        const after = await answerOf(slideJob({ video: undefined, key: 'sl|wa-after-cut' }), 'live');
        expect(after.reply).toMatchObject({ t: 'done' });
        expect(replies.map((r) => (r as { key?: string }).key)).not.toContain('sl|wa-cancelled');
        // It made at least the one picture before it was cancelled, and kept none of them.
        expect(warpPicturesMade() - made).toBeGreaterThanOrEqual(1);
        expect(spriteCache.count('warp')).toBe(0);
        // C2 track M: on, every picture its holder took was closed.
        const counts1 = warpPictureCounts();
        expect(counts1.transientClosed - counts0.transientClosed).toBe(
          counts1.transientMade - counts0.transientMade,
        );
        expect(counts1.transientMade - counts0.transientMade).toBe(on ? warpPicturesMade() - made : 0);
      } finally {
        fromMain(base);
      }
    },
  );

  it("test mode's bitmap readout counts the bent texts' pictures the sprite cache holds as cached (closing round: arm N balance)", async () => {
    const painter = { ...PLAIN_PAINTER, kind: 'warp' as const, pictured: () => true };
    offs.push(registerGlyphPainter('warp', (o) => o.warp !== undefined, painter));
    offs.push(() => spriteCache.clear('warp'));
    spriteCache.clear('warp');
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    const fromMain = (m: unknown) => scope.onmessage!({ data: m });
    fromMain({ ...base, testMode: true });
    try {
      const open = (r: Awaited<ReturnType<typeof readBitmaps>>) =>
        r.counts.created + r.counts.received - r.counts.closed - r.counts.transferred;
      const a = await readBitmaps();
      const made = warpPicturesMade();
      const armed = await answerOf(
        slideJob({ slide: warped('wa-count'), images: {}, video: undefined, key: 'sl|wa-count' }),
        'armed',
      );
      expect(armed.reply).toMatchObject({ t: 'done' });
      expect(warpPicturesMade() - made).toBe(1);
      const b = await readBitmaps();
      // The picture is a bitmap the worker made and keeps: open by the counters, and counted as held by a cache.
      expect(open(b) - open(a)).toBe(1);
      expect(b.cached - a.cached).toBe(open(b) - open(a));
      // Let go by the cache: no longer counted as cached (closed there; this node fake's close is not counted).
      spriteCache.clear('warp');
      const c = await readBitmaps();
      expect(c.cached - a.cached).toBe(0);
    } finally {
      fromMain(base);
    }
  });

  it('a load that never settles (a stalled chunk fetch): the job draws the text flat after PAINTER_WAIT_MS, and the next one does not wait again', async () => {
    offs.push(registerGlyphPainterLoader('warp', () => new Promise<never>(() => undefined)));
    const answer = async (key: string) => {
      replies.length = 0;
      const t0 = realNow();
      link.onmessage!({
        data: { t: 'job', job: slideJob({ slide: warped(key), images: {}, video: undefined, key }) },
      });
      await vi.waitFor(() => expect(replies.some((r) => (r as { key?: string }).key === key)).toBe(true), {
        timeout: 10_000,
      });
      return { ms: realNow() - t0, reply: replies.find((r) => (r as { key?: string }).key === key)! };
    };
    const first = await answer('sl|wa-stall');
    expect(first.reply).toMatchObject({ t: 'done' });
    expect(first.ms).toBeGreaterThanOrEqual(PAINTER_WAIT_MS - 50);
    const second = await answer('sl|wa-stall2');
    expect(second.reply).toMatchObject({ t: 'done' });
    // The stalled load's wait is spent: the lane is not held a second time.
    expect(second.ms).toBeLessThan(PAINTER_WAIT_MS / 2);
  }, 30_000);
});

describe('asset worker: geometry files (ShapeGeom.ref)', () => {
  const shape = (id: string, ref: string): SlideObject =>
    ({
      id,
      type: 'shape',
      box: box(100, 100, 400, 300),
      shape: 'rect',
      fill: { r: 255, g: 0, b: 0, a: 1 },
      opacity: 1,
      radius: 0,
      geom: { ref },
    }) as SlideObject;

  it('reads the files a slide draws before drawing it, and reports one the hub lacks with the missing images', async () => {
    const s: Slide = { id: 'g', objects: [shape('a', GEOM_READ), shape('b', GEOM_GONE)] };
    const { reply } = await run(slideJob({ slide: s, images: {}, video: undefined, key: 'sl|geoms' }));
    expect(reply).toMatchObject({ t: 'done', key: 'sl|geoms', missingImages: [GEOM_GONE] });
    expect(geomFile(GEOM_READ)).toEqual(JSON.parse(GEOM_FILES.get(GEOM_READ)!));
    expect(geomFile(GEOM_GONE)).toBeUndefined();
  });

  it("a warm job reads the next cue's geometry files, so its masked pictures are prepared cut to them", async () => {
    replies.length = 0;
    const next: Slide = {
      id: 'warm-geom',
      objects: [
        {
          id: 'm',
          type: 'image',
          box: box(0, 0, 400, 300),
          mediaId: 'photo',
          fit: 'cover',
          opacity: 1,
          radius: 0,
          mask: { ref: GEOM_WARM },
        } as SlideObject,
      ],
    };
    expect(geomFile(GEOM_WARM)).toBeUndefined();
    link.onmessage!({
      data: { t: 'warm', warm: { key: 'wm|geom', slide: next, look: LOOK_MAIN, images: { photo: 'w.jpg' } } },
    });
    await vi.waitFor(() => expect(replies.some((r) => (r as { key?: string }).key === 'wm|geom')).toBe(true));
    expect(geomFile(GEOM_WARM)).toEqual(JSON.parse(GEOM_FILES.get(GEOM_WARM)!));
  });
});

describe('asset worker: geometry units (M9 Slow-to-draw, Runtime)', () => {
  const send = (m: unknown) => link.onmessage!({ data: m });
  /**
   * Line art past the slide's drawing budget, without gradients (these fakes make none), moved by `dx` (units are
   * keyed by what they draw: each test's slide asks for units of its own).
   */
  const busy = (id: string, dx: number): Slide => {
    const art = lineArtSlide().objects.filter((o) => o.type === 'shape' && !('gradient' in o && o.gradient));
    const last = art.at(-1)!;
    const again = { ...last.box, x: last.box.x - 300, w: last.box.w / 2, h: last.box.h / 2 };
    const objects = [...art, { ...last, id: `${last.id}-again`, box: again }];
    return { id, objects: objects.map((o) => ({ ...o, box: { ...o.box, x: o.box.x + dx } })) };
  };
  const unitsOf = (s: Slide) => unitsOfSlide(s, W / 1920, LOOK_MAIN);
  /** `n` copies of a line art, each moved a little: past the budget, several units within one frame. */
  const many = (id: string, n: number): Slide => {
    const art = lineArtSlide().objects.find((o) => o.type === 'shape')!;
    const objects = Array.from({ length: n }, (_, i) => ({
      ...art,
      id: `${art.id}-${i}`,
      // A sub-pixel phase each (i / 16 px at scale 0.5): copies at one phase would share one unit.
      box: { x: 20 + i * 30 + i / 8, y: 20 + i * 20, w: 600, h: 400, rotation: 0 },
    }));
    return { id, objects };
  };
  /**
   * Send a job with its role and wait for its answer. `msg`: the job's content, its last for its key (track G: a cold
   * armed slide sends a stand-in first, then its full copy, the content it is done with; the tests of that rule read
   * `rendered` themselves).
   */
  async function runAs(job: AssetJob, role: 'live' | 'armed' | 'late') {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'job', job, role });
    await vi.waitFor(() => expect(replies.length).toBeGreaterThan(0));
    return { msg: rendered.filter((r) => r.msg.key === job.key).at(-1)?.msg, reply: replies[0]! };
  }
  /** The unit pictures a drawn bitmap copied (a unit's picture holds the frame scratch it was copied from). */
  const unitCopies = (b: FakeBitmap) =>
    b.drawn.filter((d) => d.width < W || d.height < H || d.drawn.length > 0);

  it('arming a cue past the budget makes its units; its GO (a live job of the slide) does no unit work', async () => {
    // Track G off (`?arm=wait`, Q-G1): the armed job sends nothing before its units (its on-twin: 'track G ...').
    init({ arm: 'wait' });
    const s = busy('arm-then-go', 0);
    const units = unitsOf(s);
    expect(units.length).toBeGreaterThanOrEqual(2);
    const before = unitWork();
    const armed = await runAs(
      slideJob({ slide: s, images: {}, video: undefined, key: 'sl|armed-units' }),
      'armed',
    );
    expect(armed.reply, JSON.stringify(armed.reply)).toMatchObject({ t: 'done' });
    expect(armed.msg?.role, "O84: the armed job's content carries its role").toBe('armed');
    expect(unitWork().made - before.made).toBe(units.length);
    // Each unit is copied where its legacy copy would be drawn.
    expect(unitCopies(armed.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(units.length);
    const after = unitWork();
    const live = await runAs(
      slideJob({ slide: s, images: {}, video: undefined, key: 'sl|live-units' }),
      'live',
    );
    expect(live.reply.t).toBe('done');
    expect(live.msg?.role, "O84: the live job's content carries its role").toBe('live');
    expect(unitWork()).toEqual(after);
    expect(unitCopies(live.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(units.length);
  });

  it('B3: geometry units draw no text, so one unit serves every font scope (its key names none)', async () => {
    const s = busy('scope-units', 53.5625);
    const units = unitsOf(s);
    expect(units.length).toBeGreaterThan(0);
    // What a unit draws is a shape: no text field, so no face can change its pixels.
    for (const u of units) {
      expect(u.drawn.type).toBe('shape');
      expect(JSON.stringify(u.drawn)).not.toMatch(/"(text|runs|cells)"/);
    }
    const before = unitWork();
    const a = await runAs(
      slideJob({ slide: s, images: {}, video: undefined, key: 'sl|scope-units-a', fontScope: 'A' }),
      'armed',
    );
    expect(unitWork().made - before.made).toBe(units.length);
    const after = unitWork();
    const b = await runAs(
      slideJob({ slide: s, images: {}, video: undefined, key: 'sl|scope-units-b', fontScope: 'B' }),
      'armed',
    );
    expect(unitWork()).toEqual(after);
    for (const r of [a, b]) {
      const copies = unitCopies(r.msg!.bitmap as unknown as FakeBitmap);
      expect(copies).toHaveLength(units.length);
      for (const c of copies) expect(c.ops.filter((o) => o.startsWith('text:'))).toEqual([]);
    }
  });

  it('a warm job makes the next cue’s units, kept pinned: arming it then makes none', async () => {
    const s = busy('warm-units', 7);
    const units = unitsOf(s);
    replies.length = 0;
    const before = unitWork();
    send({ t: 'warm', warm: { key: 'wm|units', slide: s, look: LOOK_MAIN, images: {} } });
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]).toMatchObject({ t: 'warmed', key: 'wm|units' });
    expect(unitWork().made - before.made).toBe(units.length);
    for (const u of units) expect(unitReady(u)).toBeDefined();
    const after = unitWork();
    await runAs(slideJob({ slide: s, images: {}, video: undefined, key: 'sl|warmed-units' }), 'armed');
    expect(unitWork()).toEqual(after);
  });

  /** Re-send the worker's init with these drawing switches (the asset init's `drawing`). */
  const init = (drawing: Record<string, unknown> = {}) =>
    scope.onmessage!({ data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1', drawing } });
  /** The test's clock on, each unit step `stepMs` long; off again after the test. */
  const timed = (stepMs: number) => {
    clock.on = true;
    clock.t = 0;
    clock.stepMs = stepMs;
  };
  afterEach(() => {
    clock.on = false;
    clock.stepMs = 0;
    clock.paintMs = 0;
    clock.at = undefined;
    FakeOffscreenCanvas.refuse2d = false;
    init();
  });
  const ready = () =>
    replies.filter((r) => r.t === 'unitsReady') as Extract<FromAsset, { t: 'unitsReady' }>[];

  it('a jump to a cue neither armed nor warmed is sent at once; its units are made late and reported (r2b units-live)', async () => {
    // Each test's slide at a sub-pixel phase of its own (at this frame's scale 0.5): units are keyed by what
    // they draw and its phase, not where (r2b effect units), so a whole-pixel move would find earlier units made.
    const s = busy('jump', 13.5);
    const units = unitsOf(s);
    // Each unit step takes 40 ms of the clock: the slide's units take several hundred ms of turns.
    timed(40);
    const before = unitWork();
    rendered.length = 0;
    replies.length = 0;
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|jump' }),
      role: 'live',
    });
    await vi.waitFor(() => expect(rendered.length).toBeGreaterThan(0));
    // Sent before any unit was made, within the plan's turn: the units not ready are drawn as their legacy copies.
    expect(rendered[0]!.made).toBe(before.made);
    expect(rendered[0]!.at).toBe(0);
    expect(unitCopies(rendered[0]!.msg.bitmap as unknown as FakeBitmap)).toHaveLength(0);
    await vi.waitFor(() => expect(replies.find((r) => r.t === 'done')).toBeDefined());
    expect(replies.find((r) => r.t === 'done')).toMatchObject({ key: 'sl|jump', unitsLeft: units.length });
    // The late job makes them all and says so once (made within 300 ms of each other at most: one report).
    await vi.waitFor(() => expect(ready().reduce((n, r) => n + r.keys.length, 0)).toBe(units.length));
    expect(ready().at(-1)).toMatchObject({ layer: 1, slideKey: 'sl|jump', left: 0 });
    expect(unitWork().made - before.made).toBe(units.length);
    for (const u of units) expect(unitReady(u)).toBeDefined();
    // The re-draw the link sends then copies them, and fades in on screen.
    const again = await runAs(
      slideJob({ slide: s, images: {}, video: undefined, key: 'sl|jump', refresh: true, refreshFadeMs: 300 }),
      'late',
    );
    expect(unitCopies(again.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(units.length);
    expect(again.msg).toMatchObject({ refresh: true, refreshFadeMs: 300 });
  });

  it('a jump to a slide with a capped decoration is sent at once without it, and it fades in once made (C2b)', async () => {
    // The largest decoration allowed (`cappedSlide`, past DECOR_SPRITE): drawn at once it is one task of about
    // 100-115 ms at 3840. Each fill or stroke takes 0.4 ms of the clock here, each unit step 1 ms.
    const s = cappedSlide();
    const units = unitsOf(s);
    expect(units.map((u) => u.of)).toEqual(['decor']);
    timed(1);
    clock.paintMs = 0.4;
    rendered.length = 0;
    replies.length = 0;
    const p0 = paints;
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|capped' }),
      role: 'live',
    });
    await vi.waitFor(() => expect(rendered.length).toBeGreaterThan(0));
    // Sent in the raster's own turn, the decoration left out (its unit is not made): nothing of it drawn, so
    // no task near 50 ms of the clock (drawn directly it would be several hundred calls).
    expect(rendered[0]!.paints - p0).toBe(0);
    expect(rendered[0]!.at).toBeLessThan(50);
    await vi.waitFor(() => expect(replies.find((r) => r.t === 'done')).toBeDefined());
    expect(replies.find((r) => r.t === 'done')).toMatchObject({ key: 'sl|capped', unitsLeft: 1 });
    // The late job makes it in turns and says so; the re-draw the link sends copies it and fades in.
    await vi.waitFor(() =>
      expect(ready().find((r) => r.slideKey === 'sl|capped' && r.left === 0)).toBeDefined(),
    );
    expect(ready().flatMap((r) => r.keys)).toEqual([units[0]!.key]);
    expect(unitReady(units[0]!)).toBeDefined();
    const p1 = paints;
    const again = await runAs(
      slideJob({
        slide: s,
        images: {},
        video: undefined,
        key: 'sl|capped',
        refresh: true,
        refreshFadeMs: 300,
      }),
      'late',
    );
    expect(unitCopies(again.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    expect(rendered[0]!.paints - p1).toBe(0);
    expect(again.msg).toMatchObject({ refresh: true, refreshFadeMs: 300 });
  });

  it('a harness or arm path still waits: an armed job makes every unit before it is sent', async () => {
    init({ arm: 'wait' }); // track G off (Q-G1); the on-twin is 'track G: a cold armed slide sends a stand-in ...'
    const s = busy('arm-waits', 17.25);
    timed(40);
    const before = unitWork();
    const { msg } = await runAs(
      slideJob({ slide: s, images: {}, video: undefined, key: 'sl|arm-waits' }),
      'armed',
    );
    expect(unitWork().made - before.made).toBe(unitsOf(s).length);
    expect(unitCopies(msg!.bitmap as unknown as FakeBitmap)).toHaveLength(unitsOf(s).length);
    expect(ready().filter((r) => r.slideKey === 'sl|arm-waits')).toEqual([]);
  });

  it('a GO 20 ms after the arm hurries the armed job: it is sent within the lead, its units made late', async () => {
    init({ arm: 'wait' }); // track G off (Q-G1); the on-twin is 'track G: a GO after the stand-in ...'
    const s = busy('hurry', 23.75);
    const units = unitsOf(s);
    // 60 ms a step: more than 300 ms of unit turns for the slide.
    timed(60);
    rendered.length = 0;
    replies.length = 0;
    let goAt = -1;
    clock.at = {
      t: 20,
      fn: () => {
        goAt = clock.t;
        expect(rendered).toHaveLength(0);
        send({ t: 'hurry', keys: ['sl|hurry'] });
      },
    };
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|hurry' }),
      role: 'armed',
    });
    await vi.waitFor(() => expect(rendered.length).toBeGreaterThan(0));
    expect(goAt).toBeGreaterThanOrEqual(20);
    // The lead is 33 ms: the unit being made is abandoned at its next turn (one step at most).
    expect(rendered[0]!.at - goAt).toBeLessThanOrEqual(33);
    expect(rendered[0]!.msg.role, "O84: a hurried job's cue went live: its content is live-role").toBe(
      'live',
    );
    expect(units.length * 3 * 60).toBeGreaterThan(300);
    await vi.waitFor(() => expect(replies.find((r) => r.t === 'done')).toBeDefined());
    expect((replies.find((r) => r.t === 'done') as { unitsLeft?: number }).unitsLeft).toBeGreaterThan(0);
    await vi.waitFor(() => expect(ready().at(-1)?.left).toBe(0));
    for (const u of units) expect(unitReady(u)).toBeDefined();
  });

  it('track G: a cold armed slide sends a stand-in before any unit is made, then its full copy (same key, every unit copied)', async () => {
    const s = busy('g-standin', 60.25);
    const units = unitsOf(s);
    expect(units.length).toBeGreaterThanOrEqual(2);
    timed(40);
    rendered.length = 0;
    replies.length = 0;
    const before = unitWork();
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|g-standin' }),
      role: 'armed',
    });
    await vi.waitFor(() => expect(replies.find((r) => r.t === 'done')).toBeDefined());
    const mine = rendered.filter((r) => r.msg.key === 'sl|g-standin');
    expect(mine).toHaveLength(2);
    const [standIn, full] = mine as [(typeof mine)[0], (typeof mine)[0]];
    // The stand-in: within the plan's turn, before the first unit step moved the clock; legacy copies only.
    expect(standIn.at).toBeLessThan(40);
    expect(standIn.msg.role).toBe('armed');
    expect(unitCopies(standIn.msg.bitmap as unknown as FakeBitmap)).toEqual([]);
    // The full copy: every unit made and copied, armed, the same key (a silent swap in the render stacks).
    expect(unitWork().made - before.made).toBe(units.length);
    expect(full.msg.role).toBe('armed');
    expect(full.at).toBeGreaterThanOrEqual(40);
    expect(unitCopies(full.msg.bitmap as unknown as FakeBitmap)).toHaveLength(units.length);
    expect(
      (standIn.msg.bitmap as unknown as FakeBitmap).closed,
      'the stand-in went to the render worker',
    ).toBe(false);
    // One done, nothing left late, no late job.
    expect(replies.filter((r) => r.t === 'done')).toHaveLength(1);
    expect((replies.find((r) => r.t === 'done') as { unitsLeft?: number }).unitsLeft ?? 0).toBe(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(ready().filter((r) => r.slideKey === 'sl|g-standin')).toEqual([]);
  });

  it('track G: a GO after the stand-in draws nothing more; its late job makes and reports every unit the stand-in drew as a legacy copy', async () => {
    const s = busy('g-hurry', 37.625);
    const units = unitsOf(s);
    timed(60);
    rendered.length = 0;
    replies.length = 0;
    let goAt = -1;
    let madeAtGo = -1;
    const before = unitWork();
    clock.at = {
      t: 600,
      fn: () => {
        goAt = clock.t;
        madeAtGo = unitWork().made - before.made;
        // The stand-in is on the render worker already: the GO's content is there before the GO.
        expect(rendered.filter((r) => r.msg.key === 'sl|g-hurry')).toHaveLength(1);
        send({ t: 'hurry', keys: ['sl|g-hurry'] });
      },
    };
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|g-hurry' }),
      role: 'armed',
    });
    await vi.waitFor(() => expect(replies.find((r) => r.t === 'done')).toBeDefined());
    expect(goAt).toBeGreaterThanOrEqual(600);
    expect(madeAtGo, 'some units were made after the stand-in, before the GO').toBeGreaterThan(0);
    expect(madeAtGo).toBeLessThan(units.length);
    // No second content for the key: the stand-in is the GO's content.
    const mine = rendered.filter((r) => r.msg.key === 'sl|g-hurry');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.at).toBeLessThan(60);
    expect(unitCopies(mine[0]!.msg.bitmap as unknown as FakeBitmap)).toEqual([]);
    // Every unit the stand-in drew as its legacy copy is a late part, those made meanwhile too.
    expect((replies.find((r) => r.t === 'done') as { unitsLeft?: number }).unitsLeft).toBe(units.length);
    await vi.waitFor(() =>
      expect(
        ready()
          .filter((r) => r.slideKey === 'sl|g-hurry')
          .at(-1)?.left,
      ).toBe(0),
    );
    const reported = ready()
      .filter((r) => r.slideKey === 'sl|g-hurry')
      .flatMap((r) => r.keys);
    expect([...reported].sort()).toEqual(units.map((u) => u.key).sort());
    for (const u of units) expect(unitReady(u)).toBeDefined();
  });

  it("track G (deepen C2): a GO after the stand-in was sent makes it the live cue's on the render worker (liveRole), before any later content", async () => {
    const s = busy('g-role', 38.375);
    timed(60);
    rendered.length = 0;
    replies.length = 0;
    renderOrder.length = 0;
    const key = 'sl|g-role';
    const next = slideJob({
      slide: { id: 'g-role-next', objects: [] },
      images: {},
      video: undefined,
      key: 'sl|g-role-next',
    });
    clock.at = {
      t: 300,
      fn: () => {
        expect(renderOrder).toEqual([`content ${key}`]);
        // The GO: the link hurries the cue's job, then arms the next cue.
        send({ t: 'hurry', keys: [key] });
        send({ t: 'job', job: next, role: 'armed' });
      },
    };
    send({ t: 'job', job: slideJob({ slide: s, images: {}, video: undefined, key }), role: 'armed' });
    await vi.waitFor(() => expect(replies.filter((r) => r.t === 'done')).toHaveLength(2));
    expect(renderOrder).toEqual([`content ${key}`, `liveRole ${key}`, 'content sl|g-role-next']);
    // A warm arm sends no stand-in (one content): a GO to it sends no liveRole (its flip takes the armed content).
    renderOrder.length = 0;
    rendered.length = 0;
    replies.length = 0;
    clock.at = undefined;
    const w = busy('g-role-warm', 44.125);
    send({ t: 'warm', warm: { key: 'wm|g-role-warm', slide: w, look: LOOK_MAIN, images: {} } });
    await vi.waitFor(() => expect(replies.filter((r) => r.t === 'warmed')).toHaveLength(1));
    const { msg } = await runAs(
      slideJob({ slide: w, images: {}, video: undefined, key: 'sl|g-role-warm' }),
      'armed',
    );
    send({ t: 'hurry', keys: ['sl|g-role-warm'] });
    expect(msg?.role).toBe('armed');
    expect(renderOrder.filter((o) => o.startsWith('liveRole'))).toEqual([]);
  });

  it('track G: a cancel after the stand-in sends nothing more for the key (no full copy, no done, no late job)', async () => {
    const s = busy('g-cancel', 62.375);
    timed(60);
    rendered.length = 0;
    replies.length = 0;
    const key = 'sl|g-cancel';
    let cancelled = false;
    clock.at = {
      t: 120,
      fn: () => {
        expect(rendered.filter((r) => r.msg.key === key)).toHaveLength(1);
        send({ t: 'cancel', keys: [key] });
        cancelled = true;
      },
    };
    send({ t: 'job', job: slideJob({ slide: s, images: {}, video: undefined, key }), role: 'armed' });
    await vi.waitFor(() => expect(cancelled).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(rendered.filter((r) => r.msg.key === key)).toHaveLength(1);
    expect(replies.filter((r) => (r as { key?: string }).key === key)).toEqual([]);
    expect(ready().filter((r) => r.slideKey === key)).toEqual([]);
  });

  it('track G (deepen C4): the same cue armed again after a cancel between its stand-in and its full copy: no copy of the cancelled job comes after the cancel, each unit is made once', async () => {
    const s = busy('g-rearm', 51.625);
    const units = unitsOf(s);
    timed(60);
    rendered.length = 0;
    replies.length = 0;
    const key = 'sl|g-rearm';
    const before = unitWork();
    // Units an earlier case of this file made are cached (a shared geometry): only the others are made here.
    const unmade = units.filter((u) => !unitReady(u)).length;
    expect(unmade).toBeGreaterThanOrEqual(1);
    let atCancel = -1;
    clock.at = {
      t: 120,
      fn: () => {
        // The stand-in is out, some units are made: the operator moves the next cue away and back.
        expect(rendered.filter((r) => r.msg.key === key)).toHaveLength(1);
        atCancel = rendered.length;
        send({ t: 'cancel', keys: [key] });
        send({ t: 'job', job: slideJob({ slide: s, images: {}, video: undefined, key }), role: 'armed' });
      },
    };
    send({ t: 'job', job: slideJob({ slide: s, images: {}, video: undefined, key }), role: 'armed' });
    await vi.waitFor(() => expect(replies.filter((r) => r.t === 'done')).toHaveLength(1));
    expect(atCancel).toBe(1);
    // After the cancel: only the new job's content, its last one the full copy (every unit copied), armed.
    const after = rendered.slice(atCancel).filter((r) => r.msg.key === key);
    expect(after.length).toBeGreaterThanOrEqual(1);
    expect(after.length).toBeLessThanOrEqual(2);
    expect(after.every((r) => r.at >= 120)).toBe(true);
    expect(after.every((r) => r.msg.role === 'armed')).toBe(true);
    expect(unitCopies(after.at(-1)!.msg.bitmap as unknown as FakeBitmap)).toHaveLength(units.length);
    // The cancelled job's units are kept for the new one: each unit made once.
    expect(unitWork().made - before.made).toBe(unmade);
    // One done (the new job's), nothing left late.
    expect((replies.find((r) => r.t === 'done') as { unitsLeft?: number }).unitsLeft ?? 0).toBe(0);
  });

  it('track G: a warm armed slide (every unit cached) sends exactly one content, as before', async () => {
    const s = busy('g-warm', 43.875);
    const units = unitsOf(s);
    replies.length = 0;
    send({ t: 'warm', warm: { key: 'wm|g-warm', slide: s, look: LOOK_MAIN, images: {} } });
    await vi.waitFor(() => expect(replies.filter((r) => r.t === 'warmed')).toHaveLength(1));
    for (const u of units) expect(unitReady(u)).toBeDefined();
    const { msg } = await runAs(
      slideJob({ slide: s, images: {}, video: undefined, key: 'sl|g-warm' }),
      'armed',
    );
    expect(rendered.filter((r) => r.msg.key === 'sl|g-warm')).toHaveLength(1);
    expect(msg?.role).toBe('armed');
    expect(unitCopies(msg!.bitmap as unknown as FakeBitmap)).toHaveLength(units.length);
  });

  it('track G off (?arm=wait): a cold armed slide sends one content, after its units', async () => {
    init({ arm: 'wait' });
    const s = busy('g-off', 60.75);
    timed(40);
    await runAs(slideJob({ slide: s, images: {}, video: undefined, key: 'sl|g-off' }), 'armed');
    const mine = rendered.filter((r) => r.msg.key === 'sl|g-off');
    expect(mine).toHaveLength(1);
    expect(unitCopies(mine[0]!.msg.bitmap as unknown as FakeBitmap)).toHaveLength(unitsOf(s).length);
  });

  it('a hurried job cancelled before it ends is not hurried when its key is sent again', async () => {
    const s = busy('hurry-cancel', 29.125);
    const units = unitsOf(s);
    timed(60);
    replies.length = 0;
    const before = unitWork();
    // A GO to the warmed cue hurries its warm job, then the next GO moves the warm work on: it is cancelled.
    clock.at = {
      t: 20,
      fn: () => {
        send({ t: 'hurry', keys: ['wm|again'] });
        send({ t: 'cancel', keys: ['wm|again'] });
        // The operator comes back: the same cue is the one after the armed one again.
        send({ t: 'warm', warm: { key: 'wm|again', slide: s, look: LOOK_MAIN, images: {} } });
      },
    };
    send({ t: 'warm', warm: { key: 'wm|again', slide: s, look: LOOK_MAIN, images: {} } });
    await vi.waitFor(() => expect(replies.filter((r) => r.t === 'warmed')).toHaveLength(1));
    // Sent again, it waits for its units as any warm job does.
    expect(unitWork().made - before.made).toBe(units.length);
    for (const u of units) expect(unitReady(u)).toBeDefined();
  });

  it('reports late units at most once per 300 ms while some remain, then once all are made', async () => {
    const s = many('coalesce', 10);
    const units = unitsOf(s);
    expect(units.length).toBeGreaterThanOrEqual(3);
    // 40 ms a step, three steps a unit: one unit every 120 ms of the clock.
    timed(40);
    rendered.length = 0;
    replies.length = 0;
    const at: number[] = [];
    const record = link.postMessage;
    link.postMessage = (m) => {
      if (m.t === 'unitsReady') at.push(clock.t);
      record(m);
    };
    try {
      send({
        t: 'job',
        job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|co' }),
        role: 'live',
      });
      await vi.waitFor(() => expect(ready().at(-1)?.left).toBe(0));
    } finally {
      link.postMessage = record;
    }
    const r = ready();
    expect(r.reduce((n, x) => n + x.keys.length, 0)).toBe(units.length);
    expect(r.length).toBeLessThan(units.length);
    for (let i = 1; i < at.length - 1; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(300);
  });

  it("with ?late=next the late units are made but not reported: the slide's next draw copies them", async () => {
    init({ late: 'next' });
    const s = busy('next', 31.375);
    const units = unitsOf(s);
    const before = unitWork();
    rendered.length = 0;
    replies.length = 0;
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|next' }),
      role: 'live',
    });
    await vi.waitFor(() => expect(unitWork().made - before.made).toBe(units.length));
    await new Promise((r) => setTimeout(r, 20));
    expect(ready().filter((x) => x.slideKey === 'sl|next')).toEqual([]);
    expect(unitCopies(rendered[0]!.msg.bitmap as unknown as FakeBitmap)).toHaveLength(0);
    // The next arm of the slide copies them.
    const armed = await runAs(
      slideJob({ slide: s, images: {}, video: undefined, key: 'sl|next-again' }),
      'armed',
    );
    expect(unitCopies(armed.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(units.length);
  });

  it('a jump to another slide drops the late units of the one that left the screen', async () => {
    const a = busy('left-a', 37.0625);
    const b = busy('left-b', 41.1875);
    timed(40);
    replies.length = 0;
    // The jump to b comes while a's late job makes its first unit.
    clock.at = {
      t: 80,
      fn: () =>
        send({
          t: 'job',
          job: slideJob({ slide: b, images: {}, video: undefined, key: 'sl|b' }),
          role: 'live',
        }),
    };
    send({ t: 'job', job: slideJob({ slide: a, images: {}, video: undefined, key: 'sl|a' }), role: 'live' });
    await vi.waitFor(() => expect(ready().find((r) => r.slideKey === 'sl|b' && r.left === 0)).toBeDefined());
    expect(ready().filter((r) => r.slideKey === 'sl|a' && r.left === 0)).toEqual([]);
    expect(unitsOf(a).filter((u) => unitReady(u)).length).toBeLessThan(unitsOf(a).length);
  });

  /** The largest decoration allowed (`cappedSlide`) at a sub-pixel phase of its own (a unit of its own). */
  const cappedAt = (id: string, dx: number): Slide => {
    const base = cappedSlide();
    const o = base.objects[0]!;
    return { ...base, id, objects: [{ ...o, box: { ...o.box, x: o.box.x + dx } }] };
  };
  const readyOf = (key: string) => ready().filter((r) => r.slideKey === key);
  /**
   * `many` moved by `dx` logical px: units of its own (`many` alone gives every test the same units). Its first
   * eight copies get units (one frame's area), at phases i / 16 + dx / 2 device px: two slides share none while
   * their `dx` differ by other than a multiple of 1/8 (repair 4's slides: odd multiples of 1/256).
   */
  const manyAt = (id: string, n: number, dx: number): Slide => {
    const s = many(id, n);
    return { ...s, objects: s.objects.map((o) => ({ ...o, box: { ...o.box, x: o.box.x + dx } })) };
  };

  it('a late job whose rounds run out goes on while it makes parts: every part comes, its last report ends it (repair 3)', async () => {
    const s = manyAt('rounds', 10, 0.03125);
    const units = unitsOf(s);
    // 400 ms a step on the clock: one unit a round of UNIT_WAIT_MS, so LATE_ROUNDS (4) rounds make 4 of them.
    expect(units.length).toBeGreaterThan(4);
    timed(400);
    rendered.length = 0;
    replies.length = 0;
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|rounds' }),
      role: 'live',
    });
    await vi.waitFor(() => expect(readyOf('sl|rounds').at(-1)?.left).toBe(0), { timeout: 10_000 });
    expect(units.filter((u) => unitReady(u)).length).toBe(units.length);
    const r = readyOf('sl|rounds');
    expect(r.flatMap((x) => x.keys).sort()).toEqual(units.map((u) => u.key).sort());
    // One report ends the late job (the link lets a held re-draw go on it), and it is the last.
    expect(r.filter((x) => x.ended)).toHaveLength(1);
    expect(r.at(-1)).toMatchObject({ left: 0, ended: true });
  });

  it('a decoration whose unit cannot be made is drawn directly by the next draw: its late job ends and names it, once (repair 3)', async () => {
    const s = cappedAt('unmade', 0.375);
    const [u] = unitsOf(s);
    expect(u?.of).toBe('decor');
    rendered.length = 0;
    replies.length = 0;
    const p0 = paints;
    // The unit's canvas gets no 2D context (memory pressure): it cannot be made.
    FakeOffscreenCanvas.refuse2d = true;
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|unmade' }),
      role: 'live',
    });
    await vi.waitFor(() => expect(readyOf('sl|unmade').length).toBeGreaterThan(0));
    FakeOffscreenCanvas.refuse2d = false;
    // Shown at once without it ...
    expect(rendered[0]!.paints - p0).toBe(0);
    expect(replies.find((r) => r.t === 'done')).toMatchObject({ key: 'sl|unmade', unitsLeft: 1 });
    // ... its late job could not make it: it ends, naming the part the next draw draws differently.
    expect(readyOf('sl|unmade')).toEqual([
      { t: 'unitsReady', layer: 1, slideKey: 'sl|unmade', keys: [u!.key], left: 0, ended: true },
    ]);
    expect(unitReady(u!)).toBeUndefined();
    // The re-draw the link sends draws it directly (one long task, never dropped) and leaves nothing late.
    const p1 = paints;
    const again = await runAs(
      slideJob({
        slide: s,
        images: {},
        video: undefined,
        key: 'sl|unmade',
        refresh: true,
        refreshFadeMs: 300,
      }),
      'late',
    );
    expect(rendered[0]!.paints - p1).toBeGreaterThan(200);
    expect(again.reply).toMatchObject({ t: 'done', key: 'sl|unmade' });
    expect((again.reply as { unitsLeft?: number }).unitsLeft).toBeUndefined();
    // Nothing loops: no late job tries it again, nothing more is reported.
    const w0 = unitWork();
    await new Promise((r) => setTimeout(r, 50));
    expect(readyOf('sl|unmade')).toEqual([]);
    expect(unitWork()).toEqual(w0);
  });

  it('with ?late=next nothing is left out: a capped decoration is drawn at once, its unit made for the next draw (repair 3)', async () => {
    init({ late: 'next' });
    const s = cappedAt('next-decor', 0.625);
    const [u] = unitsOf(s);
    rendered.length = 0;
    replies.length = 0;
    const p0 = paints;
    send({
      t: 'job',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|next-decor' }),
      role: 'live',
    });
    await vi.waitFor(() => expect(rendered.length).toBeGreaterThan(0));
    // No fade comes with ?late=next: a decoration left out would stay off the screen while the slide is shown.
    expect(rendered[0]!.paints - p0).toBeGreaterThan(200);
    await vi.waitFor(() => expect(unitReady(u!)).toBeDefined());
    expect(readyOf('sl|next-decor')).toEqual([]);
  });

  it('a late job pins what it makes with the slide’s last draw: parts made after a re-draw are not evicted before theirs (repair 3)', async () => {
    const s = manyAt('pinned', 10, 0.046875);
    const units = unitsOf(s);
    expect(units.length).toBeGreaterThanOrEqual(3);
    // 100 ms of real time after each unit turn (a unit is one turn here): the first report, 300 ms after the job
    // starts, comes while it still makes parts.
    init({ unitTurnMs: 100 });
    rendered.length = 0;
    replies.length = 0;
    // At the first report the link draws the slide again (as late work); the late job goes on meanwhile.
    const record = link.postMessage;
    let redrawn = false;
    link.postMessage = (m) => {
      record(m);
      if (m.t === 'unitsReady' && !redrawn) {
        redrawn = true;
        send({
          t: 'job',
          job: slideJob({
            slide: s,
            images: {},
            video: undefined,
            key: 'sl|pin',
            refresh: true,
            refreshFadeMs: 300,
          }),
          role: 'late',
        });
      }
    };
    try {
      send({
        t: 'job',
        job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|pin' }),
        role: 'live',
      });
      await vi.waitFor(() => expect(readyOf('sl|pin').at(-1)?.left).toBe(0), { timeout: 10_000 });
      await vi.waitFor(() =>
        expect(replies.filter((r) => r.t === 'done' && r.key === 'sl|pin')).toHaveLength(2),
      );
    } finally {
      link.postMessage = record;
    }
    // The re-draw came while parts were still being made.
    expect(readyOf('sl|pin').length).toBeGreaterThan(1);
    // Every part reported stays pinned while the slide is live: memory pressure (or other slides' units) cannot
    // take one before the re-draw that fades it in copies it.
    unitCache.clear('unit');
    expect(units.filter((x) => !unitReady(x)).map((x) => x.key)).toEqual([]);
  });

  it('a part evicted before its re-draw is made again and reported, also while the late job still runs (repair 3)', async () => {
    const s = manyAt('evicted', 10, 0.078125);
    const units = unitsOf(s);
    init({ unitTurnMs: 100 });
    rendered.length = 0;
    replies.length = 0;
    const record = link.postMessage;
    let gone = '';
    link.postMessage = (m) => {
      record(m);
      // At the first report its first part is evicted, and the re-draw for it comes while the late job runs.
      if (m.t === 'unitsReady' && !gone) {
        gone = m.keys[0]!;
        unitCache.delete('unit', gone);
        send({
          t: 'job',
          job: slideJob({
            slide: s,
            images: {},
            video: undefined,
            key: 'sl|ev',
            refresh: true,
            refreshFadeMs: 300,
          }),
          role: 'late',
        });
      }
    };
    try {
      send({
        t: 'job',
        job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|ev' }),
        role: 'live',
      });
      await vi.waitFor(() => expect(readyOf('sl|ev').at(-1)?.left).toBe(0), { timeout: 10_000 });
      await vi.waitFor(() =>
        expect(replies.filter((r) => r.t === 'done' && r.key === 'sl|ev')).toHaveLength(2),
      );
    } finally {
      link.postMessage = record;
    }
    const redraw = replies.filter((r) => r.t === 'done' && r.key === 'sl|ev')[1] as { unitsLeft?: number };
    expect(redraw.unitsLeft).toBeGreaterThan(0);
    // The evicted part is reported again after that re-draw, so the next re-draw fades it in.
    const reports = readyOf('sl|ev');
    expect(reports.length).toBeGreaterThan(1);
    expect(reports.slice(1).flatMap((r) => r.keys)).toContain(gone);
    expect(reports.at(-1)).toMatchObject({ left: 0, ended: true });
    for (const u of units) expect(unitReady(u)).toBeDefined();
  });

  it('after an asset worker restart, `units` makes a held slide’s parts again without drawing it, and reports them (repair 3)', async () => {
    const s = busy('remake', 47.4375);
    const units = unitsOf(s);
    rendered.length = 0;
    replies.length = 0;
    send({
      t: 'units',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|remake' }),
      role: 'live',
    });
    await vi.waitFor(() => expect(readyOf('sl|remake').at(-1)?.ended).toBe(true));
    // Nothing is drawn: the renderer's copy stays on screen until the link draws the slide with them.
    expect(rendered).toEqual([]);
    expect(replies.filter((r) => r.t === 'done')).toEqual([]);
    expect(
      readyOf('sl|remake')
        .flatMap((r) => r.keys)
        .sort(),
    ).toEqual(units.map((u) => u.key).sort());
    expect(readyOf('sl|remake').at(-1)).toMatchObject({ left: 0, ended: true });
    for (const u of units) expect(unitReady(u)).toBeDefined();
    // Found made already (by the warm-up, say): reported at once, so the slide is drawn with them.
    replies.length = 0;
    send({
      t: 'units',
      job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|remade' }),
      role: 'armed',
    });
    await vi.waitFor(() => expect(readyOf('sl|remade').at(-1)?.ended).toBe(true));
    expect(readyOf('sl|remade')).toHaveLength(1);
    expect(readyOf('sl|remade')[0]!.keys.sort()).toEqual(units.map((u) => u.key).sort());
    expect(rendered).toEqual([]);
  });

  /** Units of other slides pinned (their holds), as fillers: the cache keeps room for `share` of `units`' bytes. */
  const fillers: string[] = [];
  const pressure = (units: readonly { bytes: number }[], share = 0.6) => {
    const total = units.reduce((n, u) => n + u.bytes, 0);
    const each = (UNIT_CACHE_BYTES - Math.round(total * share)) / 3;
    for (let i = 0; i < 3; i++) {
      const k = `filler-${fillers.length}`;
      fillers.push(k);
      unitCache.pin('unit', k);
      unitCache.set('unit', k, {
        source: {} as CanvasImageSource,
        w: 1,
        h: 1,
        bytes: each,
        close: () => undefined,
      } as never);
    }
  };
  afterEach(() => {
    for (const k of fillers.splice(0)) {
      unitCache.unpin('unit', k);
      unitCache.delete('unit', k);
    }
  });
  /** A live job of another slide on layer 1: it drops every late job of the layer (a test that failed leaves none). */
  const dropLate = (id: string) =>
    send({
      t: 'job',
      job: slideJob({
        slide: { id, objects: [] },
        images: {},
        video: undefined,
        key: `sl|${id}`,
        cueIndex: 9,
      }),
      role: 'live',
    });
  const madeSince = (w0: number) => unitWork().made - w0;
  const doneOf = (key: string) => replies.filter((r) => r.t === 'done' && r.key === key);

  it('a hurried GO away stops the late job of the slide that left the screen, under cache pressure too: it ends, makes no part twice, and bulk work gets its turn (repair 4)', async () => {
    const s = manyAt('gone', 20, 0.00390625);
    const units = unitsOf(s);
    expect(units.length).toBeGreaterThanOrEqual(8);
    // The other slides' units pinned leave room for 60% of this slide's: once its hold is let go, each unit its
    // late job made would evict an earlier one, which a round made again (36f06d2: 70,000 units in 6 s, no end).
    pressure(units);
    // 120 ms of the clock a unit step: a round of UNIT_WAIT_MS makes a few units.
    timed(120);
    rendered.length = 0;
    replies.length = 0;
    const w0 = unitWork().made;
    try {
      // The slide goes live by a jump: drawn at once, its parts left to its late job ...
      send({
        t: 'job',
        job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|gone' }),
        role: 'live',
      });
      // ... and the operator GOes on to the next cue while its arm runs: the link hurries it (no live job is
      // sent), and the hurried job holds the layer's live units now.
      const next: Slide = { id: 'gone-next', objects: [] };
      send({
        t: 'job',
        job: slideJob({ slide: next, images: {}, video: undefined, key: 'sl|gone-next' }),
        role: 'armed',
      });
      send({ t: 'hurry', keys: ['sl|gone-next'] });
      await vi.waitFor(() => expect(readyOf('sl|gone').some((r) => r.ended)).toBe(true), { timeout: 10_000 });
      const made = madeSince(w0);
      // It stopped with parts left, which the slide's next draw makes (the link sends one if the slide is on
      // screen all the same); none was made twice.
      expect(readyOf('sl|gone').at(-1)).toMatchObject({ ended: true, stopped: true });
      expect(readyOf('sl|gone').at(-1)!.left).toBeGreaterThan(0);
      expect(made).toBeLessThanOrEqual(units.length);
      await new Promise((r) => setTimeout(r, 100));
      expect(madeSince(w0)).toBe(made);
      // Bulk work gets its turn: the pictures of the cue after the armed one (36f06d2: no answer in 8 s).
      send({
        t: 'warm',
        warm: { key: 'wm|after-gone', slide: { id: 'after', objects: [] }, look: LOOK_MAIN, images: {} },
      });
      await vi.waitFor(
        () => expect(replies.some((r) => r.t === 'warmed' && r.key === 'wm|after-gone')).toBe(true),
        { timeout: 2_000 },
      );
    } finally {
      dropLate('gone-stop');
    }
  }, 30_000);

  it('the next arm lets go of the hold of a slide whose late job runs (it may be on screen by a GO to its armed cue): the job keeps it and makes each part once, under cache pressure too (repair 4)', async () => {
    // These slides pass one frame of unit area (20 line-art units): with the underlay frame the slide is split and its first units
    // are one frame unit; this test is about the late job's holds on separate units, so it runs with the frame off (`?frame=off`).
    init({ frame: 'off' });
    const s = manyAt('armed-away', 20, 0.01171875);
    const units = unitsOf(s);
    pressure(units);
    timed(120);
    rendered.length = 0;
    replies.length = 0;
    const w0 = unitWork().made;
    const key = 'sl|armed-away';
    try {
      // The slide armed: its arm waits UNIT_WAIT_MS and is drawn with the rest left to its late job.
      send({ t: 'job', job: slideJob({ slide: s, images: {}, video: undefined, key }), role: 'armed' });
      // A GO to it (drawn already: the worker is told nothing) and the next cue armed at once: the layer's armed
      // units are that cue's now, and no re-draw of the slide has come yet.
      const next: Slide = { id: 'armed-away-next', objects: [] };
      send({
        t: 'job',
        job: slideJob({ slide: next, images: {}, video: undefined, key: 'sl|armed-away-next' }),
        role: 'armed',
      });
      await vi.waitFor(() => expect([...doneOf(key), ...doneOf('sl|armed-away-next')]).toHaveLength(2), {
        timeout: 5_000,
      });
      const left = (doneOf(key)[0] as { unitsLeft?: number }).unitsLeft;
      expect(left).toBeGreaterThan(0);
      await vi.waitFor(() => expect(readyOf(key).some((r) => r.ended)).toBe(true), { timeout: 10_000 });
      // Every part made, each once (none evicted while the job ran), and reported: its re-draw fades them in.
      expect(readyOf(key).at(-1)).toMatchObject({ left: 0, ended: true });
      expect(madeSince(w0)).toBe(units.length);
      expect(readyOf(key).flatMap((r) => r.keys).length).toBe(left);
      // Its hold let go at its end, the pressure takes the parts before that re-draw copies them: the re-draw
      // leaves them again and its late job makes them, pinned with it while the slide is live; nothing more.
      replies.length = 0;
      send({
        t: 'job',
        job: slideJob({ slide: s, images: {}, video: undefined, key, refresh: true, refreshFadeMs: 300 }),
        role: 'late',
      });
      await vi.waitFor(() => expect(readyOf(key).some((r) => r.ended)).toBe(true), { timeout: 10_000 });
      expect((doneOf(key)[0] as { unitsLeft?: number }).unitsLeft).toBeGreaterThan(0);
      expect(readyOf(key).at(-1)).toMatchObject({ left: 0, ended: true });
      expect(madeSince(w0)).toBeLessThanOrEqual(2 * units.length);
      unitCache.clear('unit');
      expect(units.filter((u) => !unitReady(u)).map((u) => u.key)).toEqual([]);
    } finally {
      dropLate('armed-away-stop');
    }
  }, 30_000);

  it('a stopped late job replaced by a new draw of its slide (shown again) says nothing more; the new one makes the parts (repair 4)', async () => {
    const s = manyAt('again', 10, 0.07421875);
    const units = unitsOf(s);
    const busyOther = manyAt('again-other', 20, 0.08203125);
    // A late job of another layer's slide keeps the late lane busy (60 ms of real time after each unit turn),
    // so the slide's own late job is still queued when it stops.
    init({ unitTurnMs: 60 });
    rendered.length = 0;
    replies.length = 0;
    try {
      send({
        t: 'job',
        job: slideJob({ slide: busyOther, images: {}, video: undefined, key: 'sl|again-other', layer: 2 }),
        role: 'live',
      });
      await vi.waitFor(() => expect(doneOf('sl|again-other')).toHaveLength(1));
      send({
        t: 'job',
        job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|again' }),
        role: 'live',
      });
      await vi.waitFor(() => expect(doneOf('sl|again')).toHaveLength(1));
      // A GO away (the next cue's arm hurried) stops its late job, still queued; a jump back draws it again.
      const next: Slide = { id: 'again-next', objects: [] };
      send({
        t: 'job',
        job: slideJob({ slide: next, images: {}, video: undefined, key: 'sl|again-next' }),
        role: 'armed',
      });
      send({ t: 'hurry', keys: ['sl|again-next'] });
      await vi.waitFor(() => expect(doneOf('sl|again-next')).toHaveLength(1));
      send({
        t: 'job',
        job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|again' }),
        role: 'live',
      });
      await vi.waitFor(() => expect(readyOf('sl|again').some((r) => r.ended)).toBe(true), {
        timeout: 15_000,
      });
      // One end only, the new job's, with every part.
      expect(readyOf('sl|again').filter((r) => r.ended)).toEqual([
        expect.objectContaining({ left: 0, ended: true }),
      ]);
      expect(readyOf('sl|again').some((r) => r.stopped)).toBe(false);
      expect(
        readyOf('sl|again')
          .flatMap((r) => r.keys)
          .sort(),
      ).toEqual(units.map((u) => u.key).sort());
    } finally {
      dropLate('again-stop');
      send({
        t: 'job',
        job: slideJob({
          slide: { id: 'again-l2', objects: [] },
          images: {},
          video: undefined,
          key: 'sl|again-l2',
          layer: 2,
        }),
        role: 'live',
      });
    }
  }, 30_000);

  it('a hold a late job kept itself is let go when the job is dropped: nothing of it stays pinned (repair 4)', async () => {
    const s = manyAt('owned-drop', 20, 0.08984375);
    const units = unitsOf(s);
    const key = 'sl|owned-drop';
    timed(120);
    init({ unitTurnMs: 60 });
    rendered.length = 0;
    replies.length = 0;
    // Armed, its parts left late; the next cue armed (the job keeps the hold); then a jump to another slide.
    send({ t: 'job', job: slideJob({ slide: s, images: {}, video: undefined, key }), role: 'armed' });
    await vi.waitFor(() => expect(doneOf(key)).toHaveLength(1), { timeout: 5_000 });
    expect((doneOf(key)[0] as { unitsLeft?: number }).unitsLeft).toBeGreaterThan(0);
    send({
      t: 'job',
      job: slideJob({
        slide: { id: 'owned-next', objects: [] },
        images: {},
        video: undefined,
        key: 'sl|owned-next',
      }),
      role: 'armed',
    });
    await vi.waitFor(() => expect(doneOf('sl|owned-next')).toHaveLength(1));
    dropLate('owned-jump');
    await vi.waitFor(() => expect(doneOf('sl|owned-jump')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 200));
    expect(readyOf(key).some((r) => r.ended)).toBe(false);
    // Its units are no longer pinned: a clear takes every one of them.
    unitCache.clear('unit');
    expect(units.filter((u) => unitReady(u)).map((u) => u.key)).toEqual([]);
  }, 30_000);

  it('a re-draw of the slide takes over the hold its late job kept: what it made stays pinned while the slide is live (repair 4)', async () => {
    const s = manyAt('kept', 20, 0.01953125);
    const units = unitsOf(s);
    const key = 'sl|kept';
    // The arm's wait runs on the test's clock (120 ms a step); 60 ms of real time after each unit turn keeps the
    // late job making parts when the re-draw comes.
    timed(120);
    init({ unitTurnMs: 60, frame: 'off' });
    rendered.length = 0;
    replies.length = 0;
    const record = link.postMessage;
    let next = false;
    let redrawn = false;
    link.postMessage = (m) => {
      record(m);
      // Armed and drawn: a GO to it (the worker is told nothing), then the next cue armed.
      if (m.t === 'done' && m.key === key && !next) {
        next = true;
        send({
          t: 'job',
          job: slideJob({
            slide: { id: 'kept-next', objects: [] },
            images: {},
            video: undefined,
            key: 'sl|kept-next',
          }),
          role: 'armed',
        });
      }
      // On screen: its first report draws it again with a fade, as the link does.
      if (m.t === 'unitsReady' && m.slideKey === key && !redrawn) {
        redrawn = true;
        send({
          t: 'job',
          job: slideJob({ slide: s, images: {}, video: undefined, key, refresh: true, refreshFadeMs: 300 }),
          role: 'late',
        });
      }
    };
    try {
      send({ t: 'job', job: slideJob({ slide: s, images: {}, video: undefined, key }), role: 'armed' });
      await vi.waitFor(() => expect(readyOf(key).some((r) => r.ended)).toBe(true), { timeout: 15_000 });
      await vi.waitFor(() => expect(doneOf(key)).toHaveLength(2));
      expect(redrawn).toBe(true);
      expect((doneOf(key)[0] as { unitsLeft?: number }).unitsLeft).toBeGreaterThan(0);
      // Memory pressure clears what is not pinned: the slide's parts stay for its next re-draw.
      unitCache.clear('unit');
      expect(units.filter((u) => !unitReady(u)).map((u) => u.key)).toEqual([]);
    } finally {
      link.postMessage = record;
      dropLate('kept-stop');
    }
  }, 30_000);

  /** `manyAt`'s slide with a shape whose geometry file the hub serves only once `open` is called. */
  const slowSlide = (id: string, dx: number, hash: string) => {
    let open: () => void = () => undefined;
    slowGeoms.set(
      hash,
      new Promise<void>((r) => {
        open = r;
      }),
    );
    const s = manyAt(id, 10, dx);
    const geom = {
      id: `${id}-geom`,
      type: 'shape',
      box: box(100, 100, 40, 30),
      shape: 'rect',
      fill: { r: 255, g: 0, b: 0, a: 1 },
      opacity: 1,
      radius: 0,
      geom: { ref: hash },
    } as SlideObject;
    return { slide: { ...s, objects: [geom, ...s.objects] }, open: () => open() };
  };

  it('a live job of another slide drops a restart’s `units` job still queued or planning: it makes nothing, the new slide’s units stay pinned (repair 4)', async () => {
    const a = manyAt('remake-a', 10, 0.02734375);
    const b = manyAt('remake-b', 10, 0.03515625);
    const ub = unitsOf(b);
    rendered.length = 0;
    replies.length = 0;
    // After a restart the link asks the new worker to make the live slide's parts ...
    send({
      t: 'units',
      job: slideJob({ slide: a, images: {}, video: undefined, key: 'sl|ra' }),
      role: 'live',
    });
    // ... and the operator jumps to another slide at once.
    send({ t: 'job', job: slideJob({ slide: b, images: {}, video: undefined, key: 'sl|rb' }), role: 'live' });
    await vi.waitFor(() => expect(readyOf('sl|rb').some((r) => r.ended)).toBe(true), { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 100));
    // 36f06d2: the first slide's parts were made and reported after it left, and its `units` job took the live
    // slide's hold, so a clear left none of the new slide's parts.
    expect(readyOf('sl|ra')).toEqual([]);
    unitCache.clear('unit');
    expect(ub.filter((u) => !unitReady(u)).map((u) => u.key)).toEqual([]);
  }, 30_000);

  it('a restart’s `units` job for the live slide makes nothing once another slide holds the layer’s live units: a GO hurried its arm meanwhile (repair 4)', async () => {
    // The GO to another slide hurries that slide's arm while the `units` job reads a geometry file.
    const a = slowSlide('remake-slow-a', 0.04296875, 'd'.repeat(64));
    const b = manyAt('remake-slow-b', 10, 0.05078125);
    const ub = unitsOf(b);
    rendered.length = 0;
    replies.length = 0;
    send({
      t: 'units',
      job: slideJob({ slide: a.slide, images: {}, video: undefined, key: 'sl|rsa' }),
      role: 'live',
    });
    send({
      t: 'job',
      job: slideJob({ slide: b, images: {}, video: undefined, key: 'sl|rsb' }),
      role: 'armed',
    });
    send({ t: 'hurry', keys: ['sl|rsb'] });
    // Drawn, it holds the layer's live units; then the geometry file comes.
    await vi.waitFor(() => expect(doneOf('sl|rsb')).toHaveLength(1));
    a.open();
    await vi.waitFor(() => expect(readyOf('sl|rsb').some((r) => r.ended)).toBe(true), { timeout: 10_000 });
    await new Promise((r) => setTimeout(r, 200));
    expect(readyOf('sl|rsa')).toEqual([]);
    unitCache.clear('unit');
    expect(ub.filter((u) => !unitReady(u)).map((u) => u.key)).toEqual([]);
  }, 30_000);

  it('a restart’s `units` job for the armed slide, the next cue armed meanwhile: it makes and reports the parts with a hold of its own (the slide may be on screen by a GO), and the armed cue’s units stay pinned (repair 4)', async () => {
    const c = slowSlide('remake-slow-c', 0.05859375, 'e'.repeat(64));
    const d = manyAt('remake-slow-d', 10, 0.06640625);
    const uc = unitsOf(c.slide);
    const ud = unitsOf(d);
    replies.length = 0;
    send({
      t: 'units',
      job: slideJob({ slide: c.slide, images: {}, video: undefined, key: 'sl|rsc' }),
      role: 'armed',
    });
    await runAs(slideJob({ slide: d, images: {}, video: undefined, key: 'sl|rsd' }), 'armed');
    replies.length = 0;
    c.open();
    await vi.waitFor(() => expect(readyOf('sl|rsc').some((r) => r.ended)).toBe(true), { timeout: 10_000 });
    expect(readyOf('sl|rsc').at(-1)).toMatchObject({ left: 0, ended: true });
    expect(
      readyOf('sl|rsc')
        .flatMap((r) => r.keys)
        .sort(),
    ).toEqual(uc.map((u) => u.key).sort());
    unitCache.clear('unit');
    expect(ud.filter((u) => !unitReady(u)).map((u) => u.key)).toEqual([]);
  }, 30_000);

  it('a jump while another cue stays armed does not wait for that arm: its unit wait stops, it draws with what is ready, its parts come late with its hold on the armed chain (integrate-1b)', async () => {
    // The armed cue: more units than its arm can make in UNIT_WAIT_MS at 150 ms of real time a unit turn.
    const t = manyAt('jump-armed', 20, 0.09765625);
    const units = unitsOf(t);
    expect(units.length).toBeGreaterThanOrEqual(8);
    init({ unitTurnMs: 150, frame: 'off' });
    rendered.length = 0;
    replies.length = 0;
    renderOrder.length = 0;
    try {
      // The operator armed cue 10 (its arm waits for its units) and, 150 ms later, jumps to cue 9: the cue after
      // the jump's target is still cue 10, so nothing cancels or hurries its arm.
      send({
        t: 'job',
        job: slideJob({ slide: t, images: {}, video: undefined, key: 'sl|jump-armed', cueIndex: 10 }),
        role: 'armed',
      });
      await new Promise((r) => setTimeout(r, 150));
      const t0 = realNow();
      send({
        t: 'job',
        job: slideJob({
          slide: { id: 'jump-target', objects: [] },
          images: {},
          video: undefined,
          key: 'sl|jump-target',
          cueIndex: 9,
        }),
        role: 'live',
      });
      await vi.waitFor(() => expect(doneOf('sl|jump-target')).toHaveLength(1), { timeout: 10_000 });
      // Answered within a unit turn or two, not after the arm's UNIT_WAIT_MS.
      expect(realNow() - t0).toBeLessThan(2 * 150);
      // The arm drew at once with what was ready, its parts left to its late job.
      const armed = doneOf('sl|jump-armed');
      expect(armed).toHaveLength(1);
      // Track G (deepen C5): its stand-in, sent at the arm, is its content; the rush draws nothing more for it.
      const armedSent = rendered.filter((r) => r.msg.key === 'sl|jump-armed');
      expect(armedSent).toHaveLength(1);
      expect(armedSent[0]!.msg.role, 'a rush leaves its cue armed').toBe('armed');
      expect(
        renderOrder.filter((o) => o === 'liveRole sl|jump-armed'),
        'a rush is no GO',
      ).toEqual([]);
      expect((armed[0] as { unitsLeft?: number }).unitsLeft).toBeGreaterThan(0);
      // Its cue is not live: the jump's slide holds the layer's live units, the arm keeps the armed chain's, so
      // its late job is not stopped and makes every part, each once.
      await vi.waitFor(() => expect(readyOf('sl|jump-armed').some((r) => r.ended)).toBe(true), {
        timeout: 15_000,
      });
      expect(readyOf('sl|jump-armed').some((r) => r.stopped)).toBe(false);
      expect(readyOf('sl|jump-armed').at(-1)).toMatchObject({ left: 0, ended: true });
      const made = readyOf('sl|jump-armed').flatMap((r) => r.keys);
      expect([...made].sort()).toEqual(units.map((u) => u.key).sort());
      // Pinned with the armed cue: a GO to it does no unit work.
      unitCache.clear('unit');
      expect(units.filter((u) => !unitReady(u)).map((u) => u.key)).toEqual([]);
    } finally {
      dropLate('jump-armed-stop');
      send({
        t: 'job',
        job: slideJob({
          slide: { id: 'jump-armed-next', objects: [] },
          images: {},
          video: undefined,
          key: 'sl|jump-armed-next',
        }),
        role: 'armed',
      });
      await vi.waitFor(() => expect(doneOf('sl|jump-armed-next')).toHaveLength(1));
    }
  }, 30_000);

  it('the drawing switches of the asset init reach the worker; ?unitTurnMs waits after each unit turn', async () => {
    init({ late: 'next', warm: false, effects: 'base', unitTurnMs: 30, other: 'ignored' });
    replies.length = 0;
    scope.onmessage!({ data: { t: 'ports', render, link } });
    expect(replies.at(-1)).toEqual({
      t: 'drawing',
      switches: { late: 'next', warm: false, effects: 'base', unitTurnMs: 30 },
    });
    // `?effects=base` turns effect units off in the worker (C6): a capped decoration gets no unit, and is drawn
    // as 62a1c3a drew it; the next init without it turns them on again.
    expect(effectUnits()).toBe(false);
    expect(unitsOf(cappedSlide())).toEqual([]);
    init({});
    expect(effectUnits()).toBe(true);
    expect(unitsOf(cappedSlide()).map((u) => u.of)).toEqual(['decor']);
    // Each unit turn of a late job is followed by a 30 ms wait (real time).
    init({ unitTurnMs: 30 });
    const s = busy('turn-wait', 43.3125);
    const t0 = realNow();
    send({ t: 'job', job: slideJob({ slide: s, images: {}, video: undefined, key: 'sl|tw' }), role: 'live' });
    await vi.waitFor(
      () => expect(ready().find((r) => r.slideKey === 'sl|tw' && r.left === 0)).toBeDefined(),
      {
        timeout: 10_000,
      },
    );
    expect(realNow() - t0).toBeGreaterThanOrEqual(30 * unitsOf(s).length);
  });
});

describe('asset worker: warming the live playlist’s units (r2b units-live)', () => {
  const send = (m: unknown) => link.onmessage!({ data: m });
  const busy = (id: string, dx: number): Slide => {
    const art = lineArtSlide().objects.filter((o) => o.type === 'shape' && !('gradient' in o && o.gradient));
    return { id, objects: art.map((o) => ({ ...o, box: { ...o.box, x: o.box.x + dx } })) };
  };
  const unitsOf = (s: Slide) => unitsOfSlide(s, W / 1920, LOOK_MAIN);
  const warmed = () =>
    replies.filter((r) => r.t === 'unitsWarmed') as Extract<FromAsset, { t: 'unitsWarmed' }>[];
  afterEach(() => {
    clock.on = false;
    clock.stepMs = 0;
    clock.at = undefined;
    scope.onmessage!({ data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } });
  });

  it('makes the units of the slides it is sent, in their order, unpinned, and says so per cue', async () => {
    const slides = [5, 6, 7].map((cueIndex) => ({
      cueIndex,
      slide: busy(`warm-${cueIndex}`, 50 + cueIndex / 16),
    }));
    replies.length = 0;
    const pinned = unitCache.pinned;
    send({ t: 'warmUnits', warm: { key: 'wu|a', slides, look: LOOK_MAIN } });
    await vi.waitFor(() => expect(warmed().at(-1)?.stopped).toBe('done'));
    expect(warmed().map((w) => w.cueIndex)).toEqual([5, 6, 7]);
    for (const w of warmed()) expect(w.ready).toBe(w.units);
    for (const { slide } of slides) for (const u of unitsOf(slide)) expect(unitReady(u)).toBeDefined();
    expect(unitCache.pinned).toBe(pinned);
  });

  it('carries the units this worker has made so far with each cue it warms, so the health count does not wait for a slide job', async () => {
    // The link counts `unitsMade` from the worker's reports; a slide job's `done` carried it, a warm-up's
    // `unitsWarmed` did not, so after the last `done` the count stayed behind what the warm-up made ahead.
    const slides = [3, 4].map((cueIndex) => ({
      cueIndex,
      slide: busy(`warm-made-${cueIndex}`, 110 + cueIndex / 16),
    }));
    const fresh = new Set(
      slides.flatMap(({ slide }) =>
        unitsOf(slide)
          .filter((u) => !unitReady(u))
          .map((u) => u.key),
      ),
    );
    expect(fresh.size).toBeGreaterThan(0);
    replies.length = 0;
    const before = unitWork().made;
    send({ t: 'warmUnits', warm: { key: 'wu|made', slides, look: LOOK_MAIN } });
    await vi.waitFor(() => expect(warmed().at(-1)?.stopped).toBe('done'));
    const made = warmed().map((w) => w.unitsMade);
    expect(made).toHaveLength(2);
    expect(made.every((n) => typeof n === 'number')).toBe(true);
    expect(made[0]!).toBeGreaterThan(before);
    expect(made[1]!).toBeGreaterThanOrEqual(made[0]!);
    expect(made.at(-1)).toBe(unitWork().made);
    expect(unitWork().made - before).toBe(fresh.size);
  });

  it('stops at two thirds of the unit cache', async () => {
    // Two stand-in units of 65 MiB: past 128 MiB, two thirds of 192.
    const big = (k: string) => ({ key: k, rect: { x: 0, y: 0, w: 1, h: 1 }, bytes: 65 * 1024 * 1024 });
    const fake = { width: 1, height: 1, close() {} } as unknown as CanvasImageSource;
    expect(putUnit(big('big-1') as never, fake)).toBe(true);
    expect(putUnit(big('big-2') as never, fake)).toBe(true);
    expect(unitCache.bytes('unit')).toBeGreaterThanOrEqual((UNIT_CACHE_BYTES * 2) / 3);
    try {
      replies.length = 0;
      const before = unitWork();
      const slides = [{ cueIndex: 1, slide: busy('warm-full', 70.5) }];
      send({ t: 'warmUnits', warm: { key: 'wu|full', slides, look: LOOK_MAIN } });
      await vi.waitFor(() => expect(warmed().at(-1)?.stopped).toBe('full'));
      expect(unitWork().made).toBe(before.made);
    } finally {
      unitCache.delete('unit', 'big-1');
      unitCache.delete('unit', 'big-2');
    }
  });

  it('a GO preempts it within one lane turn, and it goes on afterwards', async () => {
    const slides = [1, 2, 3, 4].map((cueIndex) => ({
      cueIndex,
      slide: busy(`warm-go-${cueIndex}`, 80 + (16 + cueIndex) / 32),
    }));
    clock.on = true;
    clock.t = 0;
    clock.stepMs = 20;
    replies.length = 0;
    rendered.length = 0;
    let goAt = -1;
    let goSteps = -1;
    clock.at = {
      t: 40,
      fn: () => {
        goAt = clock.t;
        goSteps = unitWork().steps;
        send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|go-during-warm' }), role: 'live' });
      },
    };
    send({ t: 'warmUnits', warm: { key: 'wu|go', slides, look: LOOK_MAIN } });
    await vi.waitFor(() => expect(rendered.length).toBeGreaterThan(0));
    expect(goAt).toBeGreaterThanOrEqual(40);
    // No unit step after the one running when it arrived.
    expect(rendered[0]!.at - goAt).toBeLessThanOrEqual(20);
    expect(rendered[0]!.steps - goSteps).toBeLessThanOrEqual(1);
    await vi.waitFor(() => expect(warmed().at(-1)?.stopped).toBe('done'));
    expect(warmed().map((w) => w.cueIndex)).toEqual([1, 2, 3, 4]);
  });

  it('?warm=off makes nothing ahead', async () => {
    scope.onmessage!({
      data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1', drawing: { warm: false } },
    });
    replies.length = 0;
    const before = unitWork();
    send({
      t: 'warmUnits',
      warm: { key: 'wu|off', slides: [{ cueIndex: 1, slide: busy('warm-off', 91) }], look: LOOK_MAIN },
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(warmed()).toEqual([]);
    expect(unitWork().made).toBe(before.made);
  });
});

describe('asset worker: the underlay frame (design 29 R1)', () => {
  const send = (m: unknown) => link.onmessage!({ data: m });
  const init = (drawing: Record<string, unknown> = {}) =>
    scope.onmessage!({ data: { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1', drawing } });
  const timed = (stepMs: number, paintMs = 0) => {
    clock.on = true;
    clock.t = 0;
    clock.stepMs = stepMs;
    clock.paintMs = paintMs;
  };
  afterEach(() => {
    clock.on = false;
    clock.stepMs = 0;
    clock.paintMs = 0;
    clock.at = undefined;
    init();
    clearFrameWork();
  });
  const ready = () =>
    replies.filter((r) => r.t === 'unitsReady') as Extract<FromAsset, { t: 'unitsReady' }>[];

  /** `n` squares in their own colours (each one fill), `distinct` making each slide's frame a key of its own. */
  const squareSlide = (id: string, n: number, distinct: number): Slide => ({
    id,
    objects: Array.from({ length: n }, (_, i) => ({
      id: `sq${i}`,
      type: 'shape',
      box: { x: 20 + (i % 20) * 90, y: 20 + Math.floor(i / 20) * 60, w: 80, h: 50, rotation: 0 },
      shape: 'rect',
      fill: { r: i % 256, g: distinct % 256, b: (i * 13) % 256, a: 1 },
      opacity: 1,
      radius: 0,
    })) as SlideObject[],
  });
  /** `n` text boxes of text of their own, so which of them a bitmap holds shows in its ops. */
  let saltOf = 0;
  const textSlide = (id: string, n: number, salt = ++saltOf): Slide => ({
    id,
    objects: Array.from({ length: n }, (_, i) =>
      text(`t${i}`, `L${salt}-${i}`, box(20, 20 + (i % 40) * 12, 300, 10)),
    ),
  });
  /** Job of `slide` with its uncut form (`full`) the way the link sends a crowded slide. */
  const crowdedJob = (s: Slide, key: string, extra: Partial<Extract<AssetJob, { kind: 'slide' }>> = {}) =>
    slideJob({
      slide: clampSlide(s),
      full: clampSlide(s, 'bake'),
      images: {},
      video: undefined,
      key,
      ...extra,
    });
  /** Send a job and wait for its answer; `msg`: its last content for its key (track G: see the units' `runAs`). */
  async function runAs(job: AssetJob, role: 'live' | 'armed' | 'late') {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'job', job, role });
    await vi.waitFor(() => expect(replies.length).toBeGreaterThan(0));
    return { msg: rendered.filter((r) => r.msg.key === job.key).at(-1)?.msg, reply: replies[0]! };
  }
  const textsOf = (b: FakeBitmap) => b.ops.filter((o) => o.startsWith('text:')).length;
  const copiesOf = (b: FakeBitmap, w = W, h = H) => b.drawn.filter((d) => d.width === w && d.height === h);

  it('a jump to a crowded slide shows its direct part at once, the frame fading in once made', async () => {
    const s = textSlide('crowd-jump', 260);
    timed(1);
    const key = 'sl|crowd-jump';
    rendered.length = 0;
    replies.length = 0;
    const made0 = unitWork().made;
    send({ t: 'job', job: crowdedJob(s, key), role: 'live' });
    await vi.waitFor(() => expect(rendered.length).toBeGreaterThan(0));
    // Sent before any frame work: the top 200 objects, none of the 60 under them, no frame copied.
    const first = rendered[0]!.msg.bitmap as unknown as FakeBitmap;
    expect(textsOf(first)).toBe(200);
    expect(copiesOf(first)).toHaveLength(0);
    expect(rendered[0]!.made).toBe(made0);
    await vi.waitFor(() => expect(replies.find((r) => r.t === 'done')).toBeDefined());
    expect(replies.find((r) => r.t === 'done')).toMatchObject({ key, unitsLeft: 1 });
    // The late job makes the frame and reports it (its one key); the re-draw the link sends copies it.
    await vi.waitFor(() => expect(ready().find((r) => r.slideKey === key && r.left === 0)).toBeDefined());
    expect(ready().flatMap((r) => r.keys)).toHaveLength(1);
    expect(unitWork().made - made0).toBe(1);
    const again = await runAs(crowdedJob(s, key, { refresh: true, refreshFadeMs: 300 }), 'late');
    const second = again.msg!.bitmap as unknown as FakeBitmap;
    expect(textsOf(second)).toBe(200);
    expect(copiesOf(second)).toHaveLength(1);
    // the frame holds the 60 objects under the direct part (its canvas drew their text)
    expect(textsOf(copiesOf(second)[0]!)).toBe(60);
    expect(again.msg).toMatchObject({ refresh: true, refreshFadeMs: 300 });
  });

  it('arming a crowded slide makes its frame before it is sent; its GO does no frame work', async () => {
    const s = textSlide('crowd-arm', 260);
    timed(1);
    const made0 = unitWork().made;
    const armed = await runAs(crowdedJob(s, 'sl|crowd-arm-a'), 'armed');
    expect(armed.reply).toMatchObject({ t: 'done' });
    expect(unitWork().made - made0).toBe(1);
    expect(copiesOf(armed.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    const after = unitWork();
    const live = await runAs(crowdedJob(s, 'sl|crowd-arm-b'), 'live');
    expect(live.reply).toMatchObject({ t: 'done' });
    expect(unitWork()).toEqual(after);
    expect(copiesOf(live.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    expect(textsOf(live.msg!.bitmap as unknown as FakeBitmap)).toBe(200);
  });

  it('a GO that hurries a half-made frame loses no step: a later job finishes it, each step made once', async () => {
    init({ arm: 'wait' }); // track G off (Q-G1): the armed job sends nothing before the GO; the on-twin follows
    const s = squareSlide('crowd-hurry', 340, 77);
    // One fill is a millisecond of the clock: the frame's 140 squares are a few dozen turns of 5 ms.
    timed(1, 1);
    const key = 'sl|crowd-hurry';
    let progress = 0;
    clock.at = {
      t: 40,
      fn: () => {
        const k = frameWorkKeys()[0];
        progress = (k && frameProgress(k)?.done) || 0;
        send({ t: 'hurry', keys: [key] });
      },
    };
    rendered.length = 0;
    replies.length = 0;
    const p0 = paints;
    send({ t: 'job', job: crowdedJob(s, key), role: 'armed' });
    await vi.waitFor(() => expect(rendered.length).toBeGreaterThan(0));
    // Hurried part-way: some steps done and kept in the work state, the frame not in the cache.
    expect(progress).toBeGreaterThan(5);
    expect(progress).toBeLessThan(140);
    // Its late job goes on from the step it stopped at, and reports the frame.
    await vi.waitFor(() => expect(ready().find((r) => r.slideKey === key && r.left === 0)).toBeDefined());
    expect(frameStats().resumed).toBeGreaterThanOrEqual(1);
    expect(framesInProgress()).toBe(0);
    expect(ready().flatMap((r) => r.keys)).toHaveLength(1);
    // The armed raster's 200 direct squares and the frame's 140: no step was drawn twice.
    expect(paints - p0).toBe(340);
  });

  it('track G: a GO after the stand-in hurries a half-made frame and loses no step: the stand-in is the content, a later job finishes the frame, each step made once', async () => {
    const s = squareSlide('crowd-hurry-g', 340, 79);
    // One fill is a millisecond of the clock: the frame's 140 squares are a few dozen turns of 5 ms.
    timed(1, 1);
    const key = 'sl|crowd-hurry-g';
    let progress = 0;
    // The stand-in's 200 direct squares take 200 ms of this clock first: the GO comes 40 ms into the frame's making.
    clock.at = {
      t: 240,
      fn: () => {
        const k = frameWorkKeys()[0];
        progress = (k && frameProgress(k)?.done) || 0;
        send({ t: 'hurry', keys: [key] });
      },
    };
    rendered.length = 0;
    replies.length = 0;
    const p0 = paints;
    send({ t: 'job', job: crowdedJob(s, key), role: 'armed' });
    await vi.waitFor(() => expect(rendered.length).toBeGreaterThan(0));
    // Hurried part-way: some steps done and kept in the work state, the frame not in the cache.
    expect(progress).toBeGreaterThan(5);
    expect(progress).toBeLessThan(140);
    // Its late job goes on from the step it stopped at, and reports the frame.
    await vi.waitFor(() => expect(ready().find((r) => r.slideKey === key && r.left === 0)).toBeDefined());
    expect(frameStats().resumed).toBeGreaterThanOrEqual(1);
    expect(framesInProgress()).toBe(0);
    expect(ready().flatMap((r) => r.keys)).toHaveLength(1);
    // The stand-in's 200 direct squares and the frame's 140: no step was drawn twice, nothing drawn after the GO.
    expect(paints - p0).toBe(340);
    expect(rendered.filter((r) => r.msg.key === key)).toHaveLength(1);
  });

  it('?frame=off draws a crowded slide cut as before: 200 objects, no frame', async () => {
    init({ frame: 'off' });
    const s = textSlide('crowd-off', 260);
    const made0 = unitWork().made;
    const r = await runAs(crowdedJob(s, 'sl|crowd-off'), 'armed');
    const bmp = r.msg!.bitmap as unknown as FakeBitmap;
    expect(textsOf(bmp)).toBe(200);
    expect(copiesOf(bmp)).toHaveLength(0);
    expect(unitWork().made).toBe(made0);
    expect((r.reply as Extract<FromAsset, { t: 'done' }>).unitsLeft).toBeUndefined();
  });

  it('?effects=base implies ?frame=off', async () => {
    init({ effects: 'base' });
    const r = await runAs(crowdedJob(textSlide('crowd-base', 260), 'sl|crowd-base'), 'armed');
    expect(textsOf(r.msg!.bitmap as unknown as FakeBitmap)).toBe(200);
    expect(copiesOf(r.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(0);
  });

  it('draws an ordinary slide as it always was: no frame work, whole objects', async () => {
    const made0 = unitWork().made;
    const r = await runAs(
      slideJob({ slide: textSlide('calm', 30), images: {}, video: undefined, key: 'sl|calm' }),
      'armed',
    );
    expect(textsOf(r.msg!.bitmap as unknown as FakeBitmap)).toBe(30);
    expect(unitWork().made).toBe(made0);
    expect(frameStats().made).toBe(0);
  });

  it('a warm job makes the frame of the next crowded cue, kept pinned: arming it then makes none', async () => {
    const s = textSlide('crowd-warm', 260);
    replies.length = 0;
    const made0 = unitWork().made;
    send({
      t: 'warm',
      warm: {
        key: 'wm|crowd',
        slide: clampSlide(s),
        full: clampSlide(s, 'bake'),
        look: LOOK_MAIN,
        images: {},
      },
    });
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(replies[0]).toMatchObject({ t: 'warmed', key: 'wm|crowd' });
    expect(unitWork().made - made0).toBe(1);
    const after = unitWork();
    const armed = await runAs(crowdedJob(s, 'sl|crowd-warm'), 'armed');
    expect(unitWork()).toEqual(after);
    expect(copiesOf(armed.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
  });

  // The three hold tests of the geometry-units describe run with `frame: 'off'` (they are about separate units); these are
  // their counterparts with the frame on: the same subjects (the next arm lets go of a slide's hold, a re-draw takes over
  // the hold its late job kept, a jump while another cue stays armed) through the frame unit, which goes through the same
  // pin, hold and outstanding machinery by its key.
  const nextArm = (id: string) =>
    runAs(slideJob({ slide: { id, objects: [] }, images: {}, video: undefined, key: `sl|${id}` }), 'armed');

  it('the next arm lets go of a crowded slide’s hold: its GO did no frame work, and under cache pressure its re-draw makes the frame again, once, and ends (frame on)', async () => {
    const s = textSlide('hold-away', 260);
    const key = 'sl|hold-away';
    timed(1);
    const made0 = unitWork().made;
    const armed = await runAs(crowdedJob(s, key), 'armed');
    expect(unitWork().made - made0).toBe(1);
    expect(copiesOf(armed.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    // A GO to it (drawn already: the worker is told nothing) and the next cue armed at once: the layer's armed units
    // are that cue's now. Memory pressure then takes what nothing holds.
    await nextArm('hold-away-next');
    expect(unitWork().made - made0).toBe(1);
    unitCache.clear('unit');
    // The re-draw of the slide never waits for the frame: the direct part at once, the frame made by its late job.
    const again = await runAs(crowdedJob(s, key, { refresh: true, refreshFadeMs: 300 }), 'late');
    expect(textsOf(again.msg!.bitmap as unknown as FakeBitmap)).toBe(200);
    await vi.waitFor(() =>
      expect(ready().some((r) => r.slideKey === key && r.ended && r.left === 0)).toBe(true),
    );
    expect(unitWork().made - made0).toBe(2);
    expect(framesInProgress()).toBe(0);
    // And it stays: pinned with the slide, a later re-draw copies it and makes nothing.
    const made1 = unitWork().made;
    const third = await runAs(crowdedJob(s, key, { refresh: true, refreshFadeMs: 300 }), 'late');
    expect(copiesOf(third.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    expect(unitWork().made).toBe(made1);
  });

  it('a re-draw of a crowded slide takes over the hold its late job kept: the frame stays pinned while the slide is live, pressure or not (frame on)', async () => {
    const s = textSlide('hold-kept', 260);
    const key = 'sl|hold-kept';
    timed(1);
    const made0 = unitWork().made;
    rendered.length = 0;
    replies.length = 0;
    // A jump: the direct part at once, the frame made by its late job, then reported.
    send({ t: 'job', job: crowdedJob(s, key), role: 'live' });
    await vi.waitFor(() =>
      expect(ready().some((r) => r.slideKey === key && r.ended && r.left === 0)).toBe(true),
    );
    expect(unitWork().made - made0).toBe(1);
    // On screen: its re-draw copies the frame and takes the hold over from the late job that made it.
    const redraw = await runAs(crowdedJob(s, key, { refresh: true, refreshFadeMs: 300 }), 'late');
    expect(copiesOf(redraw.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    // Memory pressure takes what is not pinned: the slide's frame stays for the next re-draw.
    unitCache.clear('unit');
    const made1 = unitWork().made;
    const next = await runAs(crowdedJob(s, key, { refresh: true, refreshFadeMs: 300 }), 'late');
    expect(copiesOf(next.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    expect(unitWork().made).toBe(made1);
  });

  it('a jump while another crowded cue stays armed draws at once: the armed cue keeps its frame on the armed chain and makes it once (frame on)', async () => {
    const armedSlide = textSlide('jump-armed-c', 260);
    const armedKey = 'sl|jump-armed-c';
    timed(1);
    const made0 = unitWork().made;
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'job', job: crowdedJob(armedSlide, armedKey, { cueIndex: 10 }), role: 'armed' });
    send({
      t: 'job',
      job: slideJob({
        slide: { id: 'jump-target-c', objects: [] },
        images: {},
        video: undefined,
        key: 'sl|jump-target-c',
        cueIndex: 9,
      }),
      role: 'live',
    });
    await vi.waitFor(() => {
      expect(replies.some((r) => r.t === 'done' && r.key === 'sl|jump-target-c')).toBe(true);
      expect(replies.some((r) => r.t === 'done' && r.key === armedKey)).toBe(true);
    });
    // Its frame is made once, whichever of the two went first, and nothing is left in progress.
    await vi.waitFor(() => expect(framesInProgress()).toBe(0));
    expect(unitWork().made - made0).toBe(1);
    expect(replies.some((r) => r.t === 'unitsReady' && r.stopped)).toBe(false);
    // Pinned with the armed cue: a GO to it does no frame work.
    unitCache.clear('unit');
    const made1 = unitWork().made;
    const go = await runAs(crowdedJob(armedSlide, armedKey), 'live');
    expect(go.reply).toMatchObject({ t: 'done' });
    expect(textsOf(go.msg!.bitmap as unknown as FakeBitmap)).toBe(200);
    expect(copiesOf(go.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    expect(unitWork().made).toBe(made1);
  });

  /** `n` copies of a line art, each moved a little (units are keyed by what they draw: `dx` is the test's own). */
  const artSlide = (id: string, n: number, dx: number): Slide => {
    const art = lineArtSlide().objects.find((o) => o.type === 'shape')!;
    return {
      id,
      objects: Array.from({ length: n }, (_, i) => ({
        ...art,
        id: `${art.id}-${i}`,
        box: { x: 20 + i * 30 + i / 8 + dx, y: 20 + i * 20, w: 600, h: 400, rotation: 0 },
      })),
    };
  };

  it('a jump to a slide past one frame of unit area only is drawn as it always was; its late job makes the whole split off the GO path (rule e)', async () => {
    const s = artSlide('area-jump', 20, 0.2109375);
    const key = 'sl|area-jump';
    const scale = W / 1920;
    const bake = clampSlide(s, 'bake');
    // Within the counts and past one frame of area only: the whole split has a frame, the one by the counts none.
    const whole = splitFrame(bake, scale)!;
    expect(whole.why.area).toBe(true);
    expect(splitFrame(bake, scale, { area: false })).toBeUndefined();
    const plan = unitsOfSlide(s, scale, LOOK_MAIN);
    const kept = unitsOfSlide(whole.direct, scale, LOOK_MAIN);
    expect(plan.length).toBeGreaterThan(0);
    timed(1);
    rendered.length = 0;
    replies.length = 0;
    const frames0 = frameStats().made;
    send({ t: 'job', job: crowdedJob(s, key), role: 'live' });
    await vi.waitFor(() => expect(replies.find((r) => r.t === 'done')).toBeDefined());
    // The slide as it always was: all its objects drawn (past the drawing budget as the base's draw of it, `heavy`; the
    // direct part of the whole split is 12 of 20), every unit of its plan left to the late job, nothing copied.
    expect(replies.find((r) => r.t === 'done')).toMatchObject({ key, heavy: true, unitsLeft: plan.length });
    expect(copiesOf(rendered[0]!.msg.bitmap as unknown as FakeBitmap)).toHaveLength(0);
    // Its late job works the whole split out: the frame and the units of the direct part, reported once made.
    await vi.waitFor(() => expect(ready().find((r) => r.slideKey === key && r.left === 0)).toBeDefined(), {
      timeout: 10_000,
    });
    expect(frameStats().made - frames0).toBe(1);
    expect(ready().flatMap((r) => r.keys)).toHaveLength(kept.length + 1);
    // The re-draw the link sends is the whole split's: the frame copied, nothing left.
    const again = await runAs(crowdedJob(s, key, { refresh: true, refreshFadeMs: 300 }), 'late');
    expect(copiesOf(again.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    expect((again.reply as Extract<FromAsset, { t: 'done' }>).unitsLeft ?? 0).toBe(0);
  });

  it('the live playlist warm-up makes the frame of a crowded raw slide', async () => {
    const s = textSlide('crowd-wu', 260);
    replies.length = 0;
    const made0 = unitWork().made;
    send({ t: 'warmUnits', warm: { key: 'wu|crowd', slides: [{ cueIndex: 1, slide: s }], look: LOOK_MAIN } });
    await vi.waitFor(() =>
      expect(replies.find((r) => r.t === 'unitsWarmed' && r.stopped === 'done')).toBeDefined(),
    );
    const w = replies.find((r) => r.t === 'unitsWarmed') as Extract<FromAsset, { t: 'unitsWarmed' }>;
    expect(w).toMatchObject({ units: 1, ready: 1 });
    expect(unitWork().made - made0).toBe(1);
    // its job after: the same frame key, nothing made
    const after = unitWork();
    await runAs(crowdedJob(s, 'sl|crowd-wu'), 'armed');
    expect(unitWork()).toEqual(after);
  });

  it("B3: a crowded slide's frame is made in its deck's font scope and never shared with another scope (plan §4.2 fix 5)", async () => {
    const s = textSlide('crowd-scope', 260);
    timed(1);
    const made0 = unitWork().made;
    // Deck A: the frame is made for its scope.
    await runAs(crowdedJob(s, 'sl|scope-a1', { fontScope: 'A' }), 'armed');
    expect(unitWork().made - made0).toBe(1);
    // The same under objects in deck A again: the frame is copied.
    await runAs(crowdedJob(s, 'sl|scope-a2', { fontScope: 'A' }), 'armed');
    expect(unitWork().made - made0).toBe(1);
    // With the library's faces (no scope), or in deck B: a frame of its own, never deck A's.
    const none = await runAs(crowdedJob(s, 'sl|scope-none'), 'armed');
    expect(unitWork().made - made0).toBe(2);
    expect(copiesOf(none.msg!.bitmap as unknown as FakeBitmap)).toHaveLength(1);
    await runAs(crowdedJob(s, 'sl|scope-b', { fontScope: 'B' }), 'armed');
    expect(unitWork().made - made0).toBe(3);
    // The warm-up of a slide of deck C makes the frame its job then copies.
    replies.length = 0;
    send({
      t: 'warmUnits',
      warm: { key: 'wu|scope', slides: [{ cueIndex: 1, slide: s, fontScope: 'C' }], look: LOOK_MAIN },
    });
    await vi.waitFor(() =>
      expect(replies.find((r) => r.t === 'unitsWarmed' && r.stopped === 'done')).toBeDefined(),
    );
    expect(unitWork().made - made0).toBe(4);
    const after = unitWork();
    await runAs(crowdedJob(s, 'sl|scope-c', { fontScope: 'C' }), 'armed');
    expect(unitWork()).toEqual(after);
  });

  it("B3: the prepare steps (the table layouts) run with the slide's font scope, on every path", async () => {
    const seen: (string | undefined)[] = [];
    const off = registerPrepareStep({
      name: 'scope probe',
      async run(job) {
        seen.push(job.fontScope);
        return undefined;
      },
    });
    try {
      // A plain slide job, a crowded one (its frame split), a warm job and a unit warm-up.
      await runAs(
        slideJob({
          slide: textSlide('plain-scope', 3),
          images: {},
          video: undefined,
          key: 'sl|ps',
          fontScope: 'P',
        }),
        'armed',
      );
      await runAs(crowdedJob(textSlide('crowd-scope2', 260), 'sl|cs', { fontScope: 'Q' }), 'armed');
      replies.length = 0;
      send({
        t: 'warm',
        warm: {
          key: 'wm|scope',
          slide: textSlide('warm-scope', 3),
          look: LOOK_MAIN,
          images: {},
          fontScope: 'R',
        },
      });
      await vi.waitFor(() => expect(replies.find((r) => r.t === 'warmed')).toBeDefined());
      replies.length = 0;
      send({
        t: 'warmUnits',
        warm: {
          key: 'wu|scope2',
          slides: [{ cueIndex: 1, slide: textSlide('wu-scope', 260), fontScope: 'S' }],
          look: LOOK_MAIN,
        },
      });
      await vi.waitFor(() =>
        expect(replies.find((r) => r.t === 'unitsWarmed' && r.stopped === 'done')).toBeDefined(),
      );
      // Without a scope: none (the library's faces).
      await runAs(
        slideJob({ slide: textSlide('plain-none', 3), images: {}, video: undefined, key: 'sl|pn' }),
        'armed',
      );
      for (const want of ['P', 'Q', 'R', 'S']) expect(seen, want).toContain(want);
      expect(seen.at(-1)).toBeUndefined();
      expect(new Set(seen)).toEqual(new Set(['P', 'Q', 'R', 'S', undefined]));
    } finally {
      off();
    }
  });
});

/*
 * B1 pictures (design/29 §1.6 (B1), Track B, picture-decode.ts). Last in this file: `watch` turns on spans and beats for
 * the rest of the worker's life, which the cases above do not expect in their replies.
 */
describe('asset worker: B1 picture jobs', () => {
  // Typed: the contract's messages as the link sends them (a drifted test fails the typecheck, not silently).
  const send = (m: ToAsset) => link.onmessage!({ data: m });
  type Rep = Extract<FromAsset, { t: 'picture' }>;
  type Span = Extract<FromAsset, { t: 'span' }>;
  const reps = () => replies.filter((r): r is Rep => r.t === 'picture');
  const spansOf = () => replies.filter((r): r is Span => r.t === 'span');
  function gate() {
    let open!: () => void;
    const p = new Promise<void>((r) => (open = r));
    return { p, open };
  }
  const pic = (key: string, o: Partial<PictureJob> = {}): PictureJob => ({
    kind: 'picture',
    layer: 1,
    key,
    hash: `${key}.png`,
    w: 1920,
    h: 1080,
    cue: 4,
    role: 'live',
    rank: 1,
    gen: 3,
    job: 1,
    go: 1,
    ...o,
  });

  beforeAll(() => {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'watch', gen: 3, beatMs: 40, sliceMs: SLICE_CAP_MS });
  });

  it('decodes a picture and sends it to the renderer as the layer content of its cue, reported delivered', async () => {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'picture', job: pic('pa') });
    await vi.waitFor(() => expect(reps()).toHaveLength(1));
    expect(reps()[0]).toMatchObject({
      t: 'picture',
      layer: 1,
      key: 'pa',
      gen: 3,
      outcome: 'delivered',
      bytes: 4,
    });
    const r = reps()[0]!;
    expect(r.decodeEndAt!).toBeGreaterThanOrEqual(r.decodeStartAt!);
    expect(rendered).toHaveLength(1);
    expect(rendered[0]!.msg).toMatchObject({
      t: 'content',
      layer: 1,
      key: 'pa',
      kind: SRC_BITMAP,
      cueIndex: 4,
    });
    expect((rendered[0]!.msg as unknown as { bitmap: { tag: string } }).bitmap.tag).toBe('pa.png');
    expect(rendered[0]!.transfer).toHaveLength(1);
    expect(spansOf().map((s) => [s.phase, s.key, s.kind, s.lane, s.pool, s.gen])).toEqual([
      ['start', 'pa', 'picture', 'picture', 'picture', 3],
      ['end', 'pa', 'picture', 'picture', 'picture', 3],
    ]);
  });

  it("a picture's decode never waits for the slides' photo decodes (its own pool)", async () => {
    rendered.length = 0;
    replies.length = 0;
    const photos = gate();
    for (const h of ['ph1.jpg', 'ph2.jpg']) slowDecodes.set(h, photos.p);
    try {
      // Two slides whose photo decodes hang hold the general pool's two permits.
      for (const n of [1, 2])
        send({
          t: 'job',
          job: slideJob({
            video: undefined,
            key: `sl|ph${n}`,
            layer: n + 1,
            images: { vposter: `ph${n}.jpg` },
          }),
          role: 'live',
        });
      await vi.waitFor(() => expect(decoded).toEqual(expect.arrayContaining(['ph1.jpg', 'ph2.jpg'])));
      send({ t: 'picture', job: pic('pb') });
      await vi.waitFor(() => expect(reps().map((r) => [r.key, r.outcome])).toEqual([['pb', 'delivered']]));
      expect(replies.filter((r) => r.t === 'done')).toEqual([]);
    } finally {
      photos.open();
      slowDecodes.clear();
    }
    await vi.waitFor(() => expect(replies.filter((r) => r.t === 'done')).toHaveLength(2));
  });

  it('a picture cancelled while it decodes closes its bitmap when the decode settles, ends its span then, never reports', async () => {
    rendered.length = 0;
    replies.length = 0;
    const g = gate();
    slowDecodes.set('pc.png', g.p);
    send({ t: 'picture', job: pic('pc') });
    await vi.waitFor(() => expect(decoded).toContain('pc.png'));
    send({ t: 'cancel', keys: ['pc'] });
    await new Promise((r) => setTimeout(r, 20));
    // The decode has not settled: the span is still open.
    expect(spansOf().map((s) => [s.phase, s.key])).toEqual([['start', 'pc']]);
    const before = bitmapsMade.length;
    g.open();
    slowDecodes.clear();
    await vi.waitFor(() => expect(spansOf()).toHaveLength(2));
    expect(spansOf()[1]).toMatchObject({ phase: 'end', key: 'pc', cancelled: true });
    const made = bitmapsMade.slice(before).filter((b) => b.tag === 'pc.png');
    expect(made).toHaveLength(1);
    expect(made[0]!.closed).toBe(true);
    expect(reps()).toEqual([]);
    expect(rendered).toEqual([]);
  });

  it('a queued picture behind a live one is dropped by cancel: never decoded, never reported', async () => {
    rendered.length = 0;
    replies.length = 0;
    const g = gate();
    slowDecodes.set('pd.png', g.p);
    send({ t: 'picture', job: pic('pd') });
    send({ t: 'picture', job: pic('pe', { rank: 2, role: 'armed' }) });
    send({ t: 'cancel', keys: ['pe'] });
    g.open();
    slowDecodes.clear();
    await vi.waitFor(() => expect(reps()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(reps().map((r) => r.key)).toEqual(['pd']);
    expect(decoded).not.toContain('pe.png');
  });

  it('refuses a row above 1920 undecoded; a file whose header lies is decoded at the window size, never larger', async () => {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'picture', job: pic('wide', { w: 3840, h: 2160 }) });
    send({ t: 'picture', job: pic('lies', { hash: 'lies@4k.png' }) });
    await vi.waitFor(() => expect(reps()).toHaveLength(2));
    expect(reps().map((r) => [r.key, r.outcome])).toEqual([
      ['wide', 'refused'],
      ['lies', 'delivered'],
    ]);
    expect(decoded).not.toContain('wide.png');
    // The window is 960x540: the decode itself resizes (a 3840 file behind a 1920 header included); the queue's
    // own check closes a bitmap that still comes out larger than the cap (picture-decode.test.ts).
    const b = (rendered[0]!.msg as unknown as { bitmap: { width: number; height: number } }).bitmap;
    expect([b.width, b.height]).toEqual([W, H]);
  });

  it('a B1 picture at the window size: resized in the decode, opaque from its header, with its what, job and gen', async () => {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'picture', job: pic('pz', { job: 7 }) });
    await vi.waitFor(() => expect(reps()).toHaveLength(1));
    expect(rendered[0]!.msg).toMatchObject({ key: 'pz', what: 'picture', job: 7, gen: 3, opaque: true });
    expect(rendered[0]!.msg).not.toHaveProperty('scale'); // decoded at 960x540: drawn 1:1
  });

  it('a file that is not a PNG or WebP, or not of the window aspect, is never handed to createImageBitmap', async () => {
    replies.length = 0;
    const before = decoded.length;
    send({ t: 'picture', job: pic('notpic', { hash: 'notpic.bin' }) });
    send({ t: 'picture', job: pic('jpg', { hash: 'photo2.jpg' }) });
    await vi.waitFor(() => expect(reps()).toHaveLength(2));
    expect(reps().map((r) => [r.key, r.outcome])).toEqual([
      ['notpic', 'refused'],
      ['jpg', 'refused'],
    ]);
    expect(decoded.length).toBe(before);
  });

  it('a picture whose file the hub lacks is an error with its cause', async () => {
    replies.length = 0;
    send({ t: 'picture', job: pic('gone', { hash: GEOM_GONE }) });
    await vi.waitFor(() => expect(reps()).toHaveLength(1));
    expect(reps()[0]).toMatchObject({ key: 'gone', outcome: 'error', cause: 'missing', gen: 3 });
  });

  it("a slide job sent with fallback ids is a picture's fallback: drawn live, 'done' with its generation and job, spanned as a fallback", async () => {
    rendered.length = 0;
    replies.length = 0;
    send({
      t: 'job',
      job: slideJob({ video: undefined, key: 'fb|1' }),
      role: 'live',
      fallback: { fallbackFor: 'pa', rank: 0, gen: 3, job: 9, go: 1 },
    });
    await vi.waitFor(() => expect(replies.some((r) => r.t === 'done')).toBe(true));
    expect(replies.find((r) => r.t === 'done')).toMatchObject({ key: 'fb|1', gen: 3, job: 9 });
    expect(spansOf().map((s) => [s.phase, s.key, s.kind, s.pool, s.lane, s.job, s.role])).toEqual([
      ['start', 'fb|1', 'fallback', 'general', 'layer 1', 9, 'live'],
      ['end', 'fb|1', 'fallback', 'general', 'layer 1', 9, 'live'],
    ]);
    expect(rendered.map((r) => r.msg.key)).toEqual(['fb|1']);
    expect(rendered[0]!.msg).toMatchObject({ what: 'fallback', job: 9, gen: 3 });
  });

  it('spans every other lane job too (a slide in the general pool), with the watch generation', async () => {
    replies.length = 0;
    send({ t: 'job', job: slideJob({ video: undefined, key: 'sl|spanned' }), role: 'armed' });
    await vi.waitFor(() => expect(spansOf()).toHaveLength(2));
    expect(spansOf().map((s) => [s.phase, s.key, s.kind, s.pool, s.lane, s.gen])).toEqual([
      ['start', 'sl|spanned', 'slide', 'general', 'layer 1', 3],
      ['end', 'sl|spanned', 'slide', 'general', 'layer 1', 3],
    ]);
    // A slide job's 'done' and content carry no generation and no `what` (main's).
    expect((replies.find((r) => r.t === 'done') as { gen?: number }).gen).toBeUndefined();
    const content = rendered.find((r) => r.msg.key === 'sl|spanned')!.msg;
    expect(content).not.toHaveProperty('what');
    expect(content).not.toHaveProperty('gen');
  });

  it('beats to the link every beatMs with its generation', () => {
    replies.length = 0;
    vi.advanceTimersByTime(200);
    const beats = replies.filter((r) => r.t === 'beat');
    expect(beats.length).toBeGreaterThanOrEqual(5);
    expect(beats.every((b) => b.t === 'beat' && b.gen === 3)).toBe(true);
  });

  it('a read of a file the fill is downloading joins it: one GET, the file read from OPFS', async () => {
    const res = await fetch('/api/v1/files/pj.png');
    const stored = await res.blob();
    const got: string[] = [];
    const fetch0 = globalThis.fetch;
    globalThis.fetch = ((url: string, init?: object) => {
      got.push(url);
      return fetch0(url, init);
    }) as typeof fetch;
    // OPFS: empty until the link says the fill stored it
    let inStore = false;
    const get = vi
      .spyOn(OpfsStore.prototype, 'get')
      .mockImplementation(async (h: string) => (inStore && h === 'pj.png' ? (stored as Blob) : undefined));
    wantAnswer = (m) =>
      setTimeout(() => {
        inStore = true;
        link.onmessage!({ data: { t: 'wanted', n: m.n, hash: m.hash, stored: true } satisfies ToAsset });
      }, 20);
    try {
      wants.length = 0;
      replies.length = 0;
      send({ t: 'picture', job: pic('pj') });
      await vi.waitFor(() => expect(reps().map((r) => [r.key, r.outcome])).toEqual([['pj', 'delivered']]));
      expect(wants.map((w) => w.hash)).toEqual(['pj.png']);
      expect(got).toEqual([]);
    } finally {
      globalThis.fetch = fetch0;
      get.mockRestore();
      wantAnswer = 'none';
    }
  });

  it('a read whose want gets no answer in 100 ms fetches the file itself', async () => {
    const got: string[] = [];
    const fetch0 = globalThis.fetch;
    globalThis.fetch = ((url: string, init?: object) => {
      got.push(url);
      return fetch0(url, init);
    }) as typeof fetch;
    wantAnswer = 'silent';
    try {
      wants.length = 0;
      replies.length = 0;
      const t0 = realNow();
      send({ t: 'picture', job: pic('pk') });
      await vi.waitFor(() => expect(reps().map((r) => [r.key, r.outcome])).toEqual([['pk', 'delivered']]), {
        timeout: 2000,
      });
      expect(wants.map((w) => w.hash)).toEqual(['pk.png']);
      expect(got).toHaveLength(1);
      expect(got[0]).toContain('/files/pk.png');
      expect(realNow() - t0).toBeGreaterThanOrEqual(100);
    } finally {
      globalThis.fetch = fetch0;
      wantAnswer = 'none';
    }
  });

  it('a stall is ignored outside test mode and from the link port; in test mode from the main thread it blocks for its time', () => {
    // The worker's only clock reads during a stall are its spin (`block`): a stall that is ignored reads none.
    const reads = () => vi.mocked(performance.now).mock.calls.length;
    const fromMain = (m: ToAsset) => scope.onmessage!({ data: m });
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    // Not test mode (this file's init): from the main thread, nothing.
    let r0 = reads();
    fromMain({ t: 'stall', ms: 200 });
    expect(reads() - r0).toBe(0);
    // Test mode: from the link port, nothing (only the host's chaos hook may stall the worker).
    fromMain({ ...base, testMode: true });
    r0 = reads();
    send({ t: 'stall', ms: 200 });
    expect(reads() - r0).toBe(0);
    // Test mode, from the main thread: blocked for its time.
    const t0 = realNow();
    fromMain({ t: 'stall', ms: 30 });
    expect(realNow() - t0).toBeGreaterThanOrEqual(30);
    // A later init without the flag turns it off again.
    fromMain(base);
    r0 = reads();
    fromMain({ t: 'stall', ms: 200 });
    expect(reads() - r0).toBe(0);
  });

  it('C2 track M: a test-mode init with drawing.liveBent sets the switch for its jobs; outside test mode it is ignored', () => {
    const fromMain = (m: ToAsset) => scope.onmessage!({ data: m });
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    const undo = setLiveBentPictures(false);
    try {
      fromMain({ ...base, drawing: { liveBent: true } });
      expect(liveBentPictures()).toBe(false);
      fromMain({ ...base, testMode: true, drawing: { liveBent: true } });
      expect(liveBentPictures()).toBe(true);
      fromMain({ ...base, testMode: true, drawing: { liveBent: false } });
      expect(liveBentPictures()).toBe(false);
    } finally {
      fromMain(base);
      undo();
    }
  });

  it('C2 M-11: the bitmapCounts readout carries test-mode detail (sprite evictions, warp pictures, composite draws) only in test mode', async () => {
    const fromMain = (m: ToAsset) => scope.onmessage!({ data: m });
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    fromMain(base);
    expect((await readBitmaps()).detail).toBeUndefined();
    fromMain({ ...base, testMode: true });
    try {
      const d = (await readBitmaps()).detail;
      expect(d).toBeDefined();
      expect(d!.sprites).toMatchObject({ refused: expect.any(Number), highWater: expect.any(Number) });
      expect(typeof d!.sprites.evicted).toBe('object');
      expect(d!.warp).toMatchObject({ made: expect.any(Number), refusedOpen: expect.any(Number) });
      expect(d!.composites).toMatchObject({
        n: expect.any(Number),
        p95: expect.any(Number),
        max: expect.any(Number),
      });
    } finally {
      fromMain(base);
    }
  });

  it('the chaos hooks (C1-int) act only in test mode and only from the main thread', async () => {
    const fromMain = (m: ToAsset) => scope.onmessage!({ data: m });
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    const outcome = async (key: string, job: number) => {
      replies.length = 0;
      send({ t: 'picture', job: pic(key, { hash: 'pa.png', job }) });
      await vi.waitFor(() => expect(reps()).toHaveLength(1));
      return reps()[0]!;
    };
    // Not test mode: from the main thread, nothing.
    fromMain({ t: 'chaos', pictureFail: { key: '*', atMs: 0 } });
    expect(await outcome('ch1', 21)).toMatchObject({ key: 'ch1', outcome: 'delivered' });
    // Test mode, from the link port: nothing.
    fromMain({ ...base, testMode: true });
    send({ t: 'chaos', pictureFail: { key: '*', atMs: 0 } });
    expect(await outcome('ch2', 22)).toMatchObject({ key: 'ch2', outcome: 'delivered' });
    // Test mode, from the main thread: that picture fails; another one does not.
    fromMain({ t: 'chaos', pictureFail: { key: 'ch3', atMs: 0 } });
    expect(await outcome('ch3', 23)).toMatchObject({ key: 'ch3', outcome: 'error', cause: 'invalid' });
    expect(await outcome('ch4', 24)).toMatchObject({ key: 'ch4', outcome: 'delivered' });
    // 'deliver' delay: the report comes when decoded, the renderer gets the bitmap later.
    fromMain({ t: 'chaos', pictureFail: null, pictureDelay: { ms: 60, stage: 'deliver' } });
    rendered.length = 0;
    const t0 = realNow();
    expect(await outcome('ch5', 25)).toMatchObject({ key: 'ch5', outcome: 'delivered' });
    expect(rendered).toHaveLength(0);
    await vi.waitFor(() => expect(rendered).toHaveLength(1));
    expect(realNow() - t0).toBeGreaterThanOrEqual(55);
    fromMain({ t: 'chaos', pictureDelay: { ms: 0, stage: 'deliver' } });
    fromMain(base);
  });

  it("a fallback held by the chaos delay is a slow slide draw, not a hung one: it makes live progress each slice (the watchdog's HUNG is for a job with none)", async () => {
    const fromMain = (m: ToAsset) => scope.onmessage!({ data: m });
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    fromMain({ ...base, testMode: true });
    fromMain({ t: 'chaos', fallbackDelay: 300 });
    try {
      replies.length = 0;
      send({
        t: 'job',
        job: slideJob({ video: undefined, key: 'chf7' }),
        role: 'live',
        fallback: { fallbackFor: 'ch7', rank: 0, gen: 3, job: 28, go: 1 },
      });
      await vi.waitFor(() => expect(replies.some((r) => r.t === 'done' && r.key === 'chf7')).toBe(true));
      const done = replies.findIndex((r) => r.t === 'done' && r.key === 'chf7');
      const beats = replies.slice(0, done).filter((r) => r.t === 'beat') as Extract<
        FromAsset,
        { t: 'beat' }
      >[];
      // The longest stretch with no live work event while the job was held (the watchdog's HUNG measure): about
      // one slice (SLICE_CAP_MS 50), never the whole 300 ms hold.
      let still = 0;
      for (let k = 1, since = beats[0]!.at; k < beats.length; k++) {
        if (beats[k]!.liveWork !== beats[k - 1]!.liveWork) since = beats[k]!.at;
        still = Math.max(still, beats[k]!.at - since);
      }
      expect(beats.length).toBeGreaterThan(4);
      expect(still).toBeLessThan(2 * SLICE_CAP_MS);
    } finally {
      fromMain({ t: 'chaos', fallbackDelay: 0 });
      fromMain(base);
    }
  });

  it("a picture job's runs go to the link as JobSlice records (its decode at least), a fallback's do not", async () => {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'picture', job: pic('sl1', { hash: 'sl1.png', job: 51 }) });
    send({
      t: 'job',
      job: slideJob({ video: undefined, key: 'slf1' }),
      role: 'live',
      fallback: { fallbackFor: 'sl1', rank: 0, gen: 3, job: 52, go: 1 },
    });
    await vi.waitFor(() => expect(reps().filter((r) => r.key === 'sl1')).toHaveLength(1));
    await vi.waitFor(() => expect(replies.some((r) => r.t === 'done' && r.key === 'slf1')).toBe(true));
    const slices = replies.filter((r): r is Extract<FromAsset, { t: 'slice' }> => r.t === 'slice');
    expect(slices.length).toBeGreaterThan(0);
    expect(slices.every((x) => x.key === 'sl1' && x.job === 51 && x.gen === 3 && x.from <= x.to)).toBe(true);
    expect(slices.some((x) => x.what === 'decode')).toBe(true);
    // Every slice of the job comes between its span's start and end.
    const i = (pred: (r: FromAsset) => boolean) => replies.findIndex(pred);
    const st = i((r) => r.t === 'span' && r.key === 'sl1' && r.phase === 'start');
    const en = i((r) => r.t === 'span' && r.key === 'sl1' && r.phase === 'end');
    for (const x of slices) {
      const k = replies.indexOf(x);
      expect(k).toBeGreaterThan(st);
      expect(k).toBeLessThan(en);
    }
  });

  it('with testMode a picture job counts one bitmap created and one transferred; the readout counts the caches', async () => {
    const fromMain = (m: ToAsset) => scope.onmessage!({ data: m });
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    fromMain({ ...base, testMode: true });
    try {
      const a = await readBitmaps();
      rendered.length = 0;
      replies.length = 0;
      send({ t: 'picture', job: pic('bc1', { hash: 'bc1.png', job: 41 }) });
      await vi.waitFor(() => expect(reps().filter((r) => r.key === 'bc1')).toHaveLength(1));
      expect(rendered).toHaveLength(1);
      const b = await readBitmaps();
      expect(b.counts.created - a.counts.created).toBe(1);
      expect(b.counts.transferred - a.counts.transferred).toBe(1);
      expect(b.counts.received - a.counts.received).toBe(0);
      expect(Number.isInteger(b.cached) && b.cached >= 0).toBe(true);
    } finally {
      fromMain(base);
    }
  });

  it('the chaos fallback failure (E-arms S7d) makes a live fallback draw fail, in test mode only', async () => {
    const fromMain = (m: ToAsset) => scope.onmessage!({ data: m });
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    const fallback = async (key: string, job: number) => {
      replies.length = 0;
      send({
        t: 'job',
        job: slideJob({ video: undefined, key }),
        role: 'live',
        fallback: { fallbackFor: `p-${key}`, rank: 0, gen: 3, job, go: 1 },
      });
      // Its span ends (the job ran), then 200 ms more for a 'done' that a draw that worked sends.
      await vi.waitFor(() =>
        expect(
          replies.filter((r) => r.t === 'span' && r.key === key).map((r) => r.t === 'span' && r.phase),
        ).toEqual(['start', 'end']),
      );
      await new Promise((r) => setTimeout(r, 200));
      return replies.some((r) => r.t === 'done' && r.key === key) ? 'drawn' : 'failed';
    };
    // Not test mode: the hook does nothing.
    fromMain({ t: 'chaos', fallbackFail: true });
    expect(await fallback('chff1', 31)).toBe('drawn');
    fromMain({ ...base, testMode: true });
    fromMain({ t: 'chaos', fallbackFail: true });
    try {
      expect(await fallback('chff2', 32)).toBe('failed');
      // O12: the failed draw is reported to the link with the fallback's generation and job
      expect(replies.filter((r) => r.t === 'error' && r.key === 'chff2')).toEqual([
        expect.objectContaining({
          t: 'error',
          key: 'chff2',
          gen: 3,
          job: 32,
          error: 'chaos: fallback failed',
        }),
      ]);
    } finally {
      fromMain({ t: 'chaos', fallbackFail: false });
    }
    expect(await fallback('chff3', 33)).toBe('drawn');
    fromMain(base);
  });

  it('a picture or fallback cancelled while a chaos delay holds it never starts (the delay models a slow job, not one past its cancel)', async () => {
    const fromMain = (m: ToAsset) => scope.onmessage!({ data: m });
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    fromMain({ ...base, testMode: true });
    fromMain({ t: 'chaos', pictureDelay: { ms: 60, stage: 'decode' }, fallbackDelay: 60 });
    try {
      replies.length = 0;
      send({ t: 'picture', job: pic('ch6', { hash: 'pa.png', job: 26 }) });
      send({
        t: 'job',
        job: slideJob({ video: undefined, key: 'chf6' }),
        role: 'live',
        fallback: { fallbackFor: 'ch6', rank: 0, gen: 3, job: 27, go: 1 },
      });
      await new Promise((r) => setTimeout(r, 10));
      send({ t: 'cancel', keys: ['ch6', 'chf6'] });
      await new Promise((r) => setTimeout(r, 150));
      const of = (k: string) =>
        replies
          .filter((r) => 'key' in r && r.key === k)
          .map((r) => (r.t === 'span' ? `span ${r.phase}` : r.t));
      expect(of('ch6')).toEqual([]);
      expect(of('chf6')).toEqual([]);
    } finally {
      fromMain({ t: 'chaos', pictureDelay: { ms: 0, stage: 'decode' }, fallbackDelay: 0 });
      fromMain(base);
    }
  });

  /** The last beat after one more beat period: `liveOpen` counts the live jobs the queue still holds. */
  const liveOpenNow = () => {
    vi.advanceTimersByTime(40);
    const beats = replies.filter((r) => r.t === 'beat');
    return (beats.at(-1) as Extract<FromAsset, { t: 'beat' }>).liveOpen;
  };

  it('a live fallback its lane drops before running it (cancelled at its fonts gate) frees the fallback slot: the next fallback is drawn (GateFix13)', async () => {
    rendered.length = 0;
    replies.length = 0;
    const fb = (key: string, job: number, go: number) =>
      send({
        t: 'job',
        job: slideJob({ video: undefined, key }),
        role: 'live',
        fallback: { fallbackFor: `p-${key}`, rank: 0, gen: 3, job, go },
      });
    // Sent and cancelled in one turn: its lane job waits at its fonts gate (an await) when the cancel lands, so the
    // lane ends it unstarted (gate epoch 13: a GO's fallback cancelled by the picture's flip while its lane waited).
    fb('fbg13|1', 70, 1);
    send({ t: 'cancel', keys: ['fbg13|1'] });
    fb('fbg13|2', 71, 2);
    await vi.waitFor(() =>
      expect(replies.filter((r) => r.t === 'done').map((r) => 'key' in r && r.key)).toEqual(['fbg13|2']),
    );
    expect(rendered.map((r) => r.msg.key)).toEqual(['fbg13|2']);
    // The dropped one never started: no span of it, and nothing live stays open.
    expect(spansOf().filter((s) => s.key === 'fbg13|1')).toEqual([]);
    expect(liveOpenNow()).toBe(0);
  });

  it('a live picture is decoded and shown while a cancelled decode before it still runs; that one ends at its real settle (Q151)', async () => {
    rendered.length = 0;
    replies.length = 0;
    const g = gate();
    slowDecodes.set('q151a.png', g.p);
    try {
      send({ t: 'picture', job: pic('q151a', { job: 74 }) });
      await vi.waitFor(() => expect(decoded).toContain('q151a.png'));
      send({ t: 'cancel', keys: ['q151a'] });
      send({ t: 'picture', job: pic('q151b', { job: 75 }) });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toEqual(['q151b']));
      // The causal check's ground truth: the cancelled decode's span stays open until it settles.
      expect(spansOf().map((s) => [s.phase, s.key])).toEqual([
        ['start', 'q151a'],
        ['start', 'q151b'],
        ['end', 'q151b'],
      ]);
    } finally {
      g.open();
      slowDecodes.delete('q151a.png');
    }
    await vi.waitFor(() => expect(spansOf().map((s) => [s.phase, s.key])).toContainEqual(['end', 'q151a']));
    expect(rendered.map((r) => r.msg.key)).toEqual(['q151b']);
    expect(replies.filter((r) => r.t === 'slice' && r.key === 'q151a')).toHaveLength(1);
    expect(liveOpenNow()).toBe(0);
  });

  it('a live picture its lane drops while it queues behind a cancelled decode leaves no live job open (GateFix13)', async () => {
    rendered.length = 0;
    replies.length = 0;
    const g = gate();
    slowDecodes.set('pg13z.png', g.p);
    slowDecodes.set('pg13a.png', g.p);
    try {
      // Two cancelled decodes: the lanes let go of one at a time, so the second holds the picture chain.
      send({ t: 'picture', job: pic('pg13z', { job: 71 }) });
      await vi.waitFor(() => expect(decoded).toContain('pg13z.png'));
      send({ t: 'cancel', keys: ['pg13z'] });
      send({ t: 'picture', job: pic('pg13a', { job: 72 }) });
      await vi.waitFor(() => expect(decoded).toContain('pg13a.png'));
      send({ t: 'cancel', keys: ['pg13a'] });
      // The next live picture takes the slot; its lane job queues behind the cancelled decode, and is dropped there.
      send({ t: 'picture', job: pic('pg13b', { job: 73 }) });
      send({ t: 'cancel', keys: ['pg13b'] });
    } finally {
      g.open();
      slowDecodes.delete('pg13z.png');
      slowDecodes.delete('pg13a.png');
    }
    await vi.waitFor(() => expect(spansOf().map((s) => [s.phase, s.key])).toContainEqual(['end', 'pg13a']));
    await new Promise((r) => setTimeout(r, 20));
    expect(spansOf().filter((s) => s.key === 'pg13b')).toEqual([]);
    expect(reps()).toEqual([]);
    expect(liveOpenNow()).toBe(0);
  });

  // B2 perf round 2 (plan §6 "arm N memory at 3840", deepen2-P): a composite draws its picture file as the slide's page
  // picture, prepared at the window's size in the decoded-picture cache. Once the composite is drawn (it is the
  // content the screen holds) its picture is let go from that cache: at 3840 each one is a 33 MB bitmap, and arm N
  // with moving slides held eight (264 MB, its memory past O34's 950 MB ceiling) where B1's pictures hold none.
  it('B2: a drawn composite lets its picture go from the decoded-picture cache (nothing of it stays cached)', async () => {
    rendered.length = 0;
    replies.length = 0;
    const before = (await readBitmaps()).cached;
    const file = 'b2mem.png';
    const form: Slide = {
      id: 'b2-mem',
      objects: [text('live', 'Step one', box(100, 800, 800, 120))],
      imported: { fileId: `pic:${file}`, page: 0, imageMediaId: `pic:${file}` },
    };
    send({
      t: 'picture',
      job: pic('b2mem', {
        hash: file,
        job: 91,
        draw: slideJob({
          slide: form,
          video: undefined,
          key: 'b2mem',
          images: { [`pic:${file}`]: file },
        }) as NonNullable<PictureJob['draw']>,
      }),
    });
    await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('b2mem'));
    expect(decoded, 'the picture file was decoded for the composite').toContain(file);
    expect(
      rendered.map((r) => r.msg.key),
      'the composite was sent',
    ).toContain('b2mem');
    await vi.waitFor(async () => expect((await readBitmaps()).cached).toBe(before));
  });

  // perf-2 (deepen round 2 review): the steps of a split reveal, and a song's slides over one still part, share one
  // picture file. A composite whose file another slide's picture also names (`draw.pictureShared`, set by the link)
  // keeps its decode for the next one: N steps decode the file once, not N times. At most one such file is kept: the
  // next shared composite of another file lets the earlier one go.
  it('B2: composites of slides sharing one picture file decode it once; at most one shared file stays decoded', async () => {
    rendered.length = 0;
    replies.length = 0;
    const before = (await readBitmaps()).cached;
    const composite = (key: string, file: string, job: number) => {
      const form: Slide = {
        id: key,
        objects: [text(`${key}-live`, key, box(100, 800, 800, 120))],
        imported: { fileId: `pic:${file}`, page: 0, imageMediaId: `pic:${file}` },
      };
      return pic(key, {
        hash: file,
        job,
        draw: {
          ...slideJob({ slide: form, video: undefined, key, images: { [`pic:${file}`]: file } }),
          pictureShared: true,
        } as NonNullable<PictureJob['draw']>,
      });
    };
    const decodesOf = (file: string) => decoded.filter((h) => h === file).length;
    const steps = ['b2rv|1', 'b2rv|2', 'b2rv|3'];
    for (const [i, key] of steps.entries()) {
      send({ t: 'picture', job: composite(key, 'b2rv.png', 95 + i) });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain(key));
    }
    expect(rendered.map((r) => r.msg.key)).toEqual(expect.arrayContaining(steps));
    // Three steps over one file: one decode.
    expect(decodesOf('b2rv.png')).toBe(1);
    expect((await readBitmaps()).cached).toBe(before + 1);
    // A shared composite of another file: the earlier file is let go, the new one kept (one file at most).
    send({ t: 'picture', job: composite('b2rv2|1', 'b2rv2.png', 98) });
    await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('b2rv2|1'));
    expect((await readBitmaps()).cached).toBe(before + 1);
  });

  // Closing round (3): a B2 composite is drawn at each GO; making its bent texts' pictures at each GO took arm N's
  // memory at 3840 past O34's ceiling (ARMS_WORDART), so a live composite draws them directly, heavy or not, and
  // makes no picture (counted: none made, none kept; each text painted once in the draw).
  it('B2: a live composite of heavy bent text at 3840 draws it directly and makes no picture at the GO (LIVE_BENT_PICTURES_ON false, M-9)', async () => {
    const undo = setLiveBentPictures(false);
    let glyphs = 0;
    const painter = {
      ...PLAIN_PAINTER,
      kind: 'warp' as const,
      pictured: () => true,
      glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
        if ((a[0] as { canvas?: unknown }).canvas) glyphs++;
        PLAIN_PAINTER.glyphs(...a);
      },
    };
    const off = registerGlyphPainter('warp', (o) => o.warp !== undefined, painter);
    spriteCache.clear('warp');
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    scope.onmessage!({ data: { ...base, width: 3840, height: 2160 } });
    const composite = (key: string, file: string, job: number, n: number, w: number) => {
      const form: Slide = {
        id: key,
        objects: Array.from(
          { length: n },
          (_, i) =>
            ({
              ...text(`${key}-w${i}`, `Alleluia ${i}`, box(160, 60 + i * 330, w, 300)),
              warp: { preset: 'textArchUp' },
            }) as SlideObject,
        ),
        imported: { fileId: `pic:${file}`, page: 0, imageMediaId: `pic:${file}` },
      };
      return pic(key, {
        hash: file,
        job,
        draw: slideJob({
          slide: form,
          video: undefined,
          key,
          images: { [`pic:${file}`]: file },
        }) as NonNullable<PictureJob['draw']>,
      });
    };
    try {
      rendered.length = 0;
      replies.length = 0;
      // Light: one title of 800 x 300 (within the bound) drawn directly, as before: one text's paint calls.
      send({ t: 'picture', job: composite('b2wa|light', 'b2wal.png', 120, 1, 800) });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('b2wa|light'));
      const perText = glyphs;
      expect(perText).toBeGreaterThan(0);
      const made = warpPicturesMade();
      send({ t: 'picture', job: composite('b2wa|heavy', 'b2wah.png', 121, 3, 1600) });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('b2wa|heavy'));
      expect(rendered.map((r) => r.msg.key)).toContain('b2wa|heavy');
      // No picture made or kept; each text painted once, in the draw.
      expect(warpPicturesMade() - made).toBe(0);
      expect(glyphs - perText).toBe(3 * perText);
      expect(spriteCache.count('warp')).toBe(0);
    } finally {
      scope.onmessage!({ data: base });
      off();
      undo();
      spriteCache.clear('warp');
    }
  });

  // C2 track M (spec-M §3.2, M-1, M-2, M-9 on): with LIVE_BENT_PICTURES_ON a live composite of heavy bent text at 3840
  // pictures each in a prepare turn of its own, into the job's holder (never the shared cache), copies them in its draw
  // turn and closes every one; light (one 800 x 300 title at 3840, or the heavy set at 1920) is drawn directly, as before.
  it('M-1: a live composite of heavy bent text at 3840 pictures each in a prepare turn and copies them; none kept after (LIVE_BENT_PICTURES_ON true)', async () => {
    const undo = setLiveBentPictures(true);
    let glyphs = 0;
    const painter = {
      ...PLAIN_PAINTER,
      kind: 'warp' as const,
      pictured: () => true,
      glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
        if ((a[0] as { canvas?: unknown }).canvas) glyphs++;
        PLAIN_PAINTER.glyphs(...a);
      },
    };
    const off = registerGlyphPainter('warp', (o) => o.warp !== undefined, painter);
    spriteCache.clear('warp');
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    const composite = (key: string, file: string, job: number, n: number, w: number) => {
      const form: Slide = {
        id: key,
        objects: Array.from(
          { length: n },
          (_, i) =>
            ({
              ...text(`${key}-w${i}`, `Alleluia ${i}`, box(160, 60 + i * 330, w, 300)),
              warp: { preset: 'textArchUp' },
            }) as SlideObject,
        ),
        imported: { fileId: `pic:${file}`, page: 0, imageMediaId: `pic:${file}` },
      };
      return pic(key, {
        hash: file,
        job,
        draw: slideJob({
          slide: form,
          video: undefined,
          key,
          images: { [`pic:${file}`]: file },
        }) as NonNullable<PictureJob['draw']>,
      });
    };
    /** The bitmaps drawn on the content a composite sent. */
    const copiedOf = (key: string) =>
      rendered
        .filter((r) => r.msg.key === key)
        .flatMap((r) => r.transfer as FakeBitmap[])
        .flatMap((b) => (b && typeof b === 'object' && 'drawn' in b ? b.drawn : []));
    try {
      rendered.length = 0;
      replies.length = 0;
      scope.onmessage!({ data: { ...base, width: 3840, height: 2160 } });
      // M-2, light at 3840: one title of 800 x 300 (within the bound) drawn directly: no picture.
      const c0 = warpPictureCounts();
      send({ t: 'picture', job: composite('m1|light', 'm1l.png', 130, 1, 800) });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('m1|light'));
      const perText = glyphs;
      expect(perText).toBeGreaterThan(0);
      expect(warpPictureCounts().made).toBe(c0.made);
      const cacheBytes = spriteCache.bytes();
      const cacheWarp = spriteCache.count('warp');
      const c1 = warpPictureCounts();
      send({ t: 'picture', job: composite('m1|heavy', 'm1h.png', 131, 3, 1600) });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('m1|heavy'));
      expect(rendered.map((r) => r.msg.key)).toContain('m1|heavy');
      const c2 = warpPictureCounts();
      // Three made, one a prepare turn, into the holder; each text painted once (into its picture), none in the draw.
      expect(c2.made - c1.made).toBe(3);
      expect(c2.transientMade - c1.transientMade).toBe(3);
      expect(glyphs - perText).toBe(3 * perText);
      // Copied by the draw: three picture bitmaps on the content (beside the 3840 picture target), every one closed
      // after it.
      const copied = copiedOf('m1|heavy').filter((b) => b.width < 3840 && b.height < 2160);
      expect(copied).toHaveLength(3);
      expect(copied.every((b) => b.closed)).toBe(true);
      expect(c2.transientClosed - c1.transientClosed).toBe(3);
      // The shared cache untouched by the job.
      expect(spriteCache.count('warp')).toBe(cacheWarp);
      expect(spriteCache.bytes()).toBe(cacheBytes);
      // M-2, the heavy set at 1920 (0.82 x 2 M px... within the bound at its scale): drawn directly, no picture.
      scope.onmessage!({ data: { ...base, width: 1920, height: 1080 } });
      const c3 = warpPictureCounts();
      send({ t: 'picture', job: composite('m1|1920', 'm1n.png', 132, 3, 1600) });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('m1|1920'));
      expect(warpPictureCounts().made).toBe(c3.made);
    } finally {
      scope.onmessage!({ data: base });
      off();
      undo();
      spriteCache.clear('warp');
    }
  });

  // C2 track M (M-4): a live composite holding its transient pictures is cancelled at each point between its picture
  // turns (after the 1st, 2nd and 3rd picture is painted: the last one before its draw turn): nothing is sent, every
  // picture its holder took is closed, nothing reaches the shared cache.
  it.each([1, 2, 3])(
    'M-4: a live composite cancelled after its picture %i closes every transient picture, sends nothing',
    async (k) => {
      const undo = setLiveBentPictures(true);
      const key = `m4|${k}`;
      /** transientMade before the job. */
      let painted = Number.POSITIVE_INFINITY;
      let cut = false;
      const painter = {
        ...PLAIN_PAINTER,
        kind: 'warp' as const,
        pictured: () => true,
        glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
          PLAIN_PAINTER.glyphs(...a);
          const c = (a[0] as { canvas?: { width: number } }).canvas;
          // Painting the k-th picture (k - 1 held already): the operator GOes elsewhere before its next turn.
          if (c && c.width < 3840 && !cut && warpPictureCounts().transientMade - painted === k - 1) {
            cut = true;
            send({ t: 'cancel', keys: [key] });
          }
        },
      };
      const off = registerGlyphPainter('warp', (o) => o.warp !== undefined, painter);
      spriteCache.clear('warp');
      const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
      const form: Slide = {
        id: key,
        objects: Array.from(
          { length: 3 },
          (_, i) =>
            ({
              ...text(`${key}-w${i}`, `Alleluia ${i}`, box(160, 60 + i * 330, 1600, 300)),
              warp: { preset: 'textArchUp' },
            }) as SlideObject,
        ),
        imported: { fileId: 'pic:m4.png', page: 0, imageMediaId: 'pic:m4.png' },
      };
      try {
        scope.onmessage!({ data: { ...base, width: 3840, height: 2160 } });
        rendered.length = 0;
        replies.length = 0;
        const c0 = warpPictureCounts();
        painted = c0.transientMade;
        send({
          t: 'picture',
          job: pic(key, {
            hash: 'm4.png',
            job: 140 + k,
            draw: slideJob({
              slide: form,
              video: undefined,
              key,
              images: { 'pic:m4.png': 'm4.png' },
            }) as NonNullable<PictureJob['draw']>,
          }),
        });
        await vi.waitFor(() => expect(spansOf().map((x) => [x.phase, x.key])).toContainEqual(['end', key]), {
          timeout: 5_000,
          interval: 2,
        });
        expect(cut).toBe(true);
        expect(spansOf().find((x) => x.phase === 'end' && x.key === key)).toMatchObject({ cancelled: true });
        await new Promise((r) => setTimeout(r, 20));
        expect(reps().filter((r) => r.key === key)).toEqual([]);
        expect(rendered.map((r) => r.msg.key)).not.toContain(key);
        const c1 = warpPictureCounts();
        // The picture being painted at the cancel is finished in its turn: k made, no turn after.
        expect(c1.transientMade - c0.transientMade).toBe(k);
        expect(c1.transientClosed - c0.transientClosed).toBe(c1.transientMade - c0.transientMade);
        expect(spriteCache.count('warp')).toBe(0);
      } finally {
        scope.onmessage!({ data: base });
        off();
        undo();
        spriteCache.clear('warp');
      }
    },
  );

  // B2 deepen (plan §4.3 bar table, live safety): a composite in flight stops within a quarter second of its cancel,
  // on the test's manual clock. An armed composite of a slide past the unit budget makes its units in timed steps (20
  // ms of the clock each) before it is drawn; the cancel comes between two steps: no step after the next one, the
  // span ends cancelled within 250 ms of the cancel, nothing is reported or sent to the renderer.
  it('B2: a composite in flight stops within 250 ms of its cancel (manual clock): no report, nothing sent', async () => {
    const art = lineArtSlide().objects.filter((o) => o.type === 'shape' && !('gradient' in o && o.gradient));
    const slide: Slide = {
      id: 'b2-cancel',
      objects: art.map((o) => ({ ...o, box: { ...o.box, x: o.box.x + 77.25 } })),
    };
    rendered.length = 0;
    replies.length = 0;
    clock.on = true;
    clock.t = 0;
    clock.stepMs = 20;
    let cancelAt = -1;
    let stepsAtCancel = -1;
    clock.at = {
      t: 40,
      fn: () => {
        cancelAt = clock.t;
        stepsAtCancel = unitWork().steps;
        send({ t: 'cancel', keys: ['b2c'] });
      },
    };
    try {
      send({
        t: 'picture',
        job: pic('b2c', {
          role: 'armed',
          rank: 2,
          job: 81,
          draw: slideJob({ slide, video: undefined, key: 'b2c', images: {} }) as NonNullable<
            PictureJob['draw']
          >,
        }),
      });
      await vi.waitFor(() => expect(spansOf().map((s) => [s.phase, s.key])).toContainEqual(['end', 'b2c']));
      expect(cancelAt, 'the cancel came while the composite made its units').toBeGreaterThanOrEqual(40);
      const end = spansOf().find((s) => s.phase === 'end' && s.key === 'b2c')!;
      expect(end).toMatchObject({ cancelled: true });
      // Span times are on the contract's monotonic clock (timeOrigin + the test's clock).
      expect(end.at - performance.timeOrigin - cancelAt).toBeLessThanOrEqual(250);
      expect(unitWork().steps - stepsAtCancel, 'no unit step after the one running').toBeLessThanOrEqual(1);
      await new Promise((r) => setTimeout(r, 20));
      expect(reps().filter((r) => r.key === 'b2c')).toEqual([]);
      expect(rendered).toEqual([]);
    } finally {
      clock.on = false;
      clock.stepMs = 0;
      clock.at = undefined;
    }
  });

  // Deepen round 1, track M (D1): shared by the cases below. A composite of `n` bent titles of `w` x 300 (ids fixed by
  // `id`, words by `words`) over picture file `file`, live or armed.
  const bentComposite = (
    key: string,
    o: {
      file: string;
      job: number;
      n: number;
      w?: number;
      h?: number;
      id?: string;
      words?: string;
      role?: 'live' | 'armed';
    },
  ) => {
    const id = o.id ?? key;
    const form: Slide = {
      id,
      objects: Array.from(
        { length: o.n },
        (_, i) =>
          ({
            ...text(
              `${id}-w${i}`,
              o.words ? `${o.words}-${i}` : `Alleluia ${i}`,
              box(160, 40 + i * (o.h ?? 300) * 1.05, o.w ?? 1600, o.h ?? 300),
            ),
            warp: { preset: 'textArchUp' },
          }) as SlideObject,
      ),
      imported: { fileId: `pic:${o.file}`, page: 0, imageMediaId: `pic:${o.file}` },
    };
    return pic(key, {
      hash: o.file,
      job: o.job,
      ...(o.role === 'armed' ? { role: 'armed' as const, rank: 2 } : {}),
      draw: slideJob({
        slide: form,
        video: undefined,
        key,
        images: { [`pic:${o.file}`]: o.file },
      }) as NonNullable<PictureJob['draw']>,
    });
  };
  /** Every text drawn on a content, through the pictures copied onto it (a picture's own ops), recursively. */
  const textsOf = (b: FakeBitmap): string[] => [
    ...(b.ops ?? []).filter((op) => op.startsWith('text:')).map((op) => op.slice(5)),
    ...(b.drawn ?? []).flatMap(textsOf),
  ];

  // D1 (spec-M Deepen): a hurried heavy composite whose holder is full (LIVE_TRANSIENT_COUNT pictures) pictures no more:
  // the texts it could not hold are drawn directly in the draw turn anyway, so a bounds pass for each of them in a
  // prepare turn of its own only delays the GO's frame (an untrusted deck of many bent texts: one turn each).
  it('d1-M: a live composite whose holder is full makes no bounds pass for a bent text it cannot hold (LIVE_BENT_PICTURES_ON true)', async () => {
    const undo = setLiveBentPictures(true);
    /** Painter calls by where they paint: a picture's canvas, the draw's, or no canvas (a bounds pass). */
    const calls = { bounds: 0, picture: 0, draw: 0 };
    const painter = {
      ...PLAIN_PAINTER,
      kind: 'warp' as const,
      pictured: () => true,
      glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
        const c = (a[0] as { canvas?: { width: number; height: number } }).canvas;
        if (!c) calls.bounds++;
        else if (c.width < 3840 && c.height < 1000) calls.picture++;
        else calls.draw++;
        PLAIN_PAINTER.glyphs(...a);
      },
    };
    const off = registerGlyphPainter('warp', (o) => o.warp !== undefined, painter);
    spriteCache.clear('warp');
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    try {
      scope.onmessage!({ data: { ...base, width: 3840, height: 2160 } });
      rendered.length = 0;
      replies.length = 0;
      // One light title (drawn directly): one text's painter calls.
      send({
        t: 'picture',
        job: bentComposite('d1cap|light', { file: 'd1capl.png', job: 150, n: 1, w: 800 }),
      });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('d1cap|light'));
      const perText = calls.draw;
      expect(perText).toBeGreaterThan(0);
      calls.bounds = calls.picture = calls.draw = 0;
      // Ten titles of 700 x 100 (1400 x 200 px each at 3840: within the byte cap, past the count cap of 6).
      const c0 = warpPictureCounts();
      send({
        t: 'picture',
        job: bentComposite('d1cap|ten', { file: 'd1capt.png', job: 151, n: 10, w: 700, h: 100 }),
      });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toContain('d1cap|ten'));
      const c1 = warpPictureCounts();
      expect(c1.transientMade - c0.transientMade).toBe(LIVE_TRANSIENT_COUNT);
      expect(c1.transientClosed - c0.transientClosed).toBe(LIVE_TRANSIENT_COUNT);
      // Six held (a bounds pass and a paint each), four drawn directly in the draw; no bounds pass for those four.
      expect(calls.picture).toBe(LIVE_TRANSIENT_COUNT * perText);
      expect(calls.draw).toBe((10 - LIVE_TRANSIENT_COUNT) * perText);
      expect(calls.bounds).toBe(LIVE_TRANSIENT_COUNT * perText);
      expect(spriteCache.count('warp')).toBe(0);
    } finally {
      scope.onmessage!({ data: base });
      off();
      undo();
      spriteCache.clear('warp');
    }
  });

  // D1 (spec-M Deepen, correctness): composites of the same objects with changing words, live or armed, with the switch
  // flipped between jobs and in the middle of one (at its first picture), and cancelled after a random picture: a
  // delivered composite shows exactly its own words (never a picture of another job's), every transient picture is
  // closed, a live composite leaves the shared cache as it found it, and no picture the cache refused is left open.
  it('d1-M: across LIVE_BENT_PICTURES_ON flips, cancels and changing words, a composite never draws a stale picture and frees every transient one (fast-check)', async () => {
    const was = liveBentPictures();
    let onPaint: (() => void) | undefined;
    const seen = new WeakSet<object>();
    const painter = {
      ...PLAIN_PAINTER,
      kind: 'warp' as const,
      pictured: () => true,
      glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
        PLAIN_PAINTER.glyphs(...a);
        const c = (a[0] as { canvas?: { width: number; height: number } }).canvas;
        // A picture's first paint (a text paints in more than one pass).
        if (c && c.width < 3840 && c.height < 1000 && !seen.has(c)) {
          seen.add(c);
          onPaint?.();
        }
      },
    };
    const off = registerGlyphPainter('warp', (o) => o.warp !== undefined, painter);
    const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
    let serial = 0;
    try {
      scope.onmessage!({ data: { ...base, width: 3840, height: 2160 } });
      await fc.assert(
        fc.asyncProperty(
          fc.array(
            fc.record({
              on: fc.boolean(),
              flipMid: fc.boolean(),
              armed: fc.boolean(),
              words: fc.integer({ min: 0, max: 2 }),
              cut: fc.integer({ min: 0, max: 3 }),
            }),
            { minLength: 1, maxLength: 4 },
          ),
          async (steps) => {
            spriteCache.clear('warp');
            for (const s of steps) {
              const n = serial++;
              const key = `d1f|${n}`;
              const words = `Step${s.words}`;
              setLiveBentPictures(s.on);
              let pictures = 0;
              let cut = false;
              onPaint = () => {
                pictures++;
                if (pictures === 1 && s.flipMid) setLiveBentPictures(!s.on);
                if (pictures === s.cut && !cut) {
                  cut = true;
                  send({ t: 'cancel', keys: [key] });
                }
              };
              rendered.length = 0;
              replies.length = 0;
              const c0 = warpPictureCounts();
              const warp0 = spriteCache.count('warp');
              send({
                t: 'picture',
                job: bentComposite(key, {
                  file: `d1f${n}.png`,
                  job: 200 + n,
                  n: 3,
                  id: 'd1f',
                  words,
                  role: s.armed ? 'armed' : 'live',
                }),
              });
              await vi.waitFor(
                () => expect(spansOf().map((x) => [x.phase, x.key])).toContainEqual(['end', key]),
                {
                  timeout: 5_000,
                  interval: 2,
                },
              );
              onPaint = undefined;
              const c1 = warpPictureCounts();
              expect(c1.transientClosed - c0.transientClosed).toBe(c1.transientMade - c0.transientMade);
              expect(c1.refusedOpen).toBe(c0.refusedOpen);
              if (!s.armed) expect(spriteCache.count('warp')).toBe(warp0);
              const sent = rendered.filter((r) => r.msg.key === key);
              if (cut) expect(sent).toEqual([]);
              for (const r of sent) {
                const drawn = (r.transfer as FakeBitmap[]).flatMap(textsOf);
                const own = [0, 1, 2].map((i) => `${words}-${i}`);
                // Only its own words, each of them.
                expect(drawn.filter((t) => t.startsWith('Step') && !own.includes(t))).toEqual([]);
                for (const t of own) expect(drawn).toContain(t);
              }
              setLiveBentPictures(was);
            }
          },
        ),
        { numRuns: 60 },
      );
    } finally {
      onPaint = undefined;
      setLiveBentPictures(was);
      scope.onmessage!({ data: base });
      off();
      spriteCache.clear('warp');
    }
  });

  // D1 (spec-M Deepen): a live composite picturing heavy bent text stops within 250 ms of its cancel, on the test's
  // manual clock: each picture's paint takes 46 ms of it (the bench's longest picture turn at 3840, closing round), the
  // cancel comes during the first; no picture turn after the one running, nothing sent, every picture closed.
  it.each([false, true])(
    'd1-M: a live composite picturing heavy bent text stops within 250 ms of its cancel (manual clock; LIVE_BENT_PICTURES_ON %s)',
    async (on) => {
      const undo = setLiveBentPictures(on);
      const key = `d1c|${on}`;
      let pictures = 0;
      let cancelAt = -1;
      let picturesAtCancel = -1;
      const seen = new WeakSet<object>();
      const painter = {
        ...PLAIN_PAINTER,
        kind: 'warp' as const,
        pictured: () => true,
        glyphs: (...a: Parameters<typeof PLAIN_PAINTER.glyphs>) => {
          PLAIN_PAINTER.glyphs(...a);
          const c = (a[0] as { canvas?: { width: number; height: number } }).canvas;
          if (!clock.on) return;
          // Every pass of a bent text's paint (a picture's, the draw's, a bounds pass) takes 23 ms of the clock: about
          // 46 ms a text.
          clock.t += 23;
          if (c && c.width < 3840 && c.height < 1000 && !seen.has(c)) {
            seen.add(c);
            pictures++;
            if (pictures === 1) {
              cancelAt = clock.t;
              picturesAtCancel = pictures;
              send({ t: 'cancel', keys: [key] });
            }
          }
        },
      };
      const off = registerGlyphPainter('warp', (o) => o.warp !== undefined, painter);
      spriteCache.clear('warp');
      const base = { t: 'init', width: W, height: H, token: '', apiPrefix: '/api/v1' } as const;
      try {
        scope.onmessage!({ data: { ...base, width: 3840, height: 2160 } });
        rendered.length = 0;
        replies.length = 0;
        const c0 = warpPictureCounts();
        clock.on = true;
        clock.t = 0;
        send({
          t: 'picture',
          job: bentComposite(key, { file: `d1c${on}.png`, job: 160 + Number(on), n: 3 }),
        });
        await vi.waitFor(() => expect(spansOf().map((x) => [x.phase, x.key])).toContainEqual(['end', key]), {
          timeout: 5_000,
          interval: 2,
        });
        const end = spansOf().find((x) => x.phase === 'end' && x.key === key)!;
        if (on) {
          // Switch on: it pictures (off, a live composite draws directly and makes no picture: nothing to cancel in).
          expect(cancelAt).toBeGreaterThanOrEqual(0);
          expect(end).toMatchObject({ cancelled: true });
          expect(end.at - performance.timeOrigin - cancelAt).toBeLessThanOrEqual(250);
          expect(pictures - picturesAtCancel, 'no picture turn after the one running').toBe(0);
          await new Promise((r) => setTimeout(r, 20));
          expect(rendered.map((r) => r.msg.key)).not.toContain(key);
          const c1 = warpPictureCounts();
          expect(c1.transientClosed - c0.transientClosed).toBe(c1.transientMade - c0.transientMade);
        } else expect(pictures).toBe(0);
        expect(spriteCache.count('warp')).toBe(0);
      } finally {
        clock.on = false;
        scope.onmessage!({ data: base });
        off();
        undo();
        spriteCache.clear('warp');
      }
    },
  );
});

describe('asset worker: B1 stand-in job and picture reads (AB2)', () => {
  const send = (m: ToAsset) => link.onmessage!({ data: m });
  const slideOf = (objects: SlideObject[]): Slide => ({ id: 'sx', objects });
  const sjob = (key: string, objects: SlideObject[]) =>
    slideJob({ key, video: undefined, images: {}, slide: slideOf(objects) }) as Extract<
      AssetJob,
      { kind: 'slide' }
    >;
  const reps = () => replies.filter((r) => r.t === 'standIn') as Extract<FromAsset, { t: 'standIn' }>[];

  beforeAll(() => {
    send({ t: 'watch', gen: 5, beatMs: 1000, sliceMs: SLICE_CAP_MS });
  });

  it("draws the slide's text on its own canvas under the si: key, sent to the stand-in slot; no file is read", async () => {
    rendered.length = 0;
    replies.length = 0;
    const reads = decoded.length;
    const job = sjob('fb|1', [clip, text('t1', 'Synthetic line', box(100, 100, 600, 100))]);
    send({
      t: 'standIn',
      job: { ...job, key: 'si:fb|1' },
      meta: { layer: 1, key: 'si:fb|1', cue: 6, role: 'live', gen: 5, job: 11, go: 2 },
    });
    await vi.waitFor(() => expect(reps()).toHaveLength(1));
    expect(reps()[0]).toMatchObject({ key: 'si:fb|1', cue: 6, gen: 5, job: 11, outcome: 'delivered' });
    expect(rendered).toHaveLength(1);
    expect(rendered[0]!.msg).toMatchObject({
      t: 'content',
      key: 'si:fb|1',
      standIn: { cue: 6 },
      what: 'standin',
      job: 11,
      gen: 5,
      cueIndex: 6,
    });
    expect(rendered[0]!.msg).not.toHaveProperty('scale'); // 960 wide: drawn at the window's size
    const b = (rendered[0]!.msg as unknown as { bitmap: { width: number; drawn: unknown[] } }).bitmap;
    expect(b.width).toBe(W);
    expect(b.drawn).toEqual([]); // no picture drawn: text and colours only
    expect(decoded.length).toBe(reads);
  });

  it('a slide with no visible text sends nothing and reports empty', async () => {
    rendered.length = 0;
    replies.length = 0;
    const job = sjob('fb|2', [clip, text('t1', '   ', box(100, 100, 600, 100))]);
    send({
      t: 'standIn',
      job: { ...job, key: 'si:fb|2' },
      meta: { layer: 1, key: 'si:fb|2', cue: 7, role: 'live', gen: 5, job: 12, go: 3 },
    });
    await vi.waitFor(() => expect(reps()).toHaveLength(1));
    expect(reps()[0]).toMatchObject({ key: 'si:fb|2', outcome: 'empty' });
    expect(rendered).toEqual([]);
  });

  it('a cancelled picture aborts its hub read: no report, and the next picture is read at once (the slot is free)', async () => {
    replies.length = 0;
    hangingReads.length = 0;
    abortedReads.length = 0;
    const pic = (key: string, hash: string, job: number): PictureJob => ({
      kind: 'picture',
      layer: 1,
      key,
      hash,
      w: 1920,
      h: 1080,
      cue: 4,
      role: 'live',
      rank: 1,
      gen: 5,
      job,
      go: 1,
    });
    send({ t: 'picture', job: pic('h1', 'hang1.png', 21) });
    await vi.waitFor(() => expect(hangingReads).toEqual(['hang1.png']));
    send({ t: 'cancel', keys: ['h1'] });
    send({ t: 'picture', job: pic('h2', 'hang2.png', 22) });
    await vi.waitFor(() => expect(hangingReads).toEqual(['hang1.png', 'hang2.png']));
    expect(abortedReads).toEqual(['hang1.png']);
    expect(replies.filter((r) => r.t === 'picture')).toEqual([]);
    send({ t: 'cancel', keys: ['h2'] });
  });

  it('a hub read longer than the read timeout reports unavailable once and frees the picture slot', async () => {
    replies.length = 0;
    hangingReads.length = 0;
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval'] });
    try {
      send({
        t: 'picture',
        job: {
          kind: 'picture',
          layer: 1,
          key: 'h3',
          hash: 'hang3.png',
          w: 1920,
          h: 1080,
          cue: 4,
          role: 'live',
          rank: 1,
          gen: 5,
          job: 31,
          go: 1,
        },
      });
      await vi.waitFor(() => expect(hangingReads).toEqual(['hang3.png']));
      vi.advanceTimersByTime(2000);
      await vi.waitFor(() => expect(replies.filter((r) => r.t === 'picture')).toHaveLength(1));
      expect(replies.find((r) => r.t === 'picture')).toMatchObject({
        key: 'h3',
        job: 31,
        outcome: 'error',
        cause: 'unavailable',
      });
    } finally {
      vi.useRealTimers();
      vi.useFakeTimers({ toFake: ['setInterval'] });
    }
  });

  function held() {
    let open!: () => void;
    const p = new Promise<void>((r) => (open = r));
    return { p, open };
  }
  const textOps = (m: AssetToRender) =>
    ((m as unknown as { bitmap: { ops: string[] } }).bitmap.ops ?? []).filter((o) => o.startsWith('text:'));
  const dones = () => replies.filter((r) => r.t === 'done') as Extract<FromAsset, { t: 'done' }>[];

  it("does not wait behind the layer's live fallback: drawn while the fallback waits on its photo", async () => {
    rendered.length = 0;
    replies.length = 0;
    const photo = held();
    slowDecodes.set('fb10.jpg', photo.p);
    try {
      // The layer's live draw (chain `layer 1`) holds at its photo's decode.
      send({
        t: 'job',
        job: slideJob({ key: 'sl|fb10', video: undefined, images: { vposter: 'fb10.jpg' } }),
        role: 'live',
      });
      await vi.waitFor(() => expect(decoded).toContain('fb10.jpg'));
      const job = sjob('fb10', [text('t1', 'Standing', box(100, 100, 600, 100))]);
      send({
        t: 'standIn',
        job: { ...job, key: 'si:fb10' },
        meta: { layer: 1, key: 'si:fb10', cue: 3, role: 'live', gen: 5, job: 40, go: 4 },
      });
      await vi.waitFor(() =>
        expect(reps().map((r) => [r.key, r.outcome])).toEqual([['si:fb10', 'delivered']]),
      );
      expect(rendered.map((r) => r.msg.key)).toEqual(['si:fb10']);
    } finally {
      photo.open();
      slowDecodes.delete('fb10.jpg');
    }
    await vi.waitFor(() => expect(dones().map((d) => d.key)).toEqual(['sl|fb10']));
    expect(rendered.map((r) => r.msg.key)).toEqual(['si:fb10', 'sl|fb10']);
  });

  it("a stand-in drawn while the layer's fallback is part-way leaves the fallback's picture whole (its own canvas)", async () => {
    // The fallback alone first: the text it draws.
    rendered.length = 0;
    replies.length = 0;
    const slide = (key: string) =>
      slideJob({
        key,
        video: undefined,
        images: { vposter: `${key}.jpg` },
        slide: slideOf([clip, text('t1', 'Whole', box(100, 600, 900, 100))]),
      });
    send({ t: 'job', job: slide('sl|solo'), role: 'live' });
    await vi.waitFor(() => expect(dones().map((d) => d.key)).toEqual(['sl|solo']));
    const solo = textOps(rendered.find((r) => r.msg.key === 'sl|solo')!.msg);
    expect(solo.length).toBeGreaterThan(0);
    // The same slide again, held after its prepare at its photo; a stand-in is drawn meanwhile.
    rendered.length = 0;
    replies.length = 0;
    const photo = held();
    slowDecodes.set('sl|part.jpg', photo.p);
    try {
      send({ t: 'job', job: slide('sl|part'), role: 'live' });
      await vi.waitFor(() => expect(decoded).toContain('sl|part.jpg'));
      const job = sjob('part', [text('t1', 'Interloper', box(100, 100, 600, 100))]);
      send({
        t: 'standIn',
        job: { ...job, key: 'si:part' },
        meta: { layer: 1, key: 'si:part', cue: 3, role: 'live', gen: 5, job: 41, go: 5 },
      });
      await vi.waitFor(() => expect(reps().map((r) => r.key)).toEqual(['si:part']));
    } finally {
      photo.open();
      slowDecodes.delete('sl|part.jpg');
    }
    await vi.waitFor(() => expect(dones().map((d) => d.key)).toEqual(['sl|part']));
    const part = rendered.find((r) => r.msg.key === 'sl|part')!.msg;
    const standIn = rendered.find((r) => r.msg.key === 'si:part')!.msg;
    expect(textOps(part)).toEqual(solo);
    expect(textOps(standIn).join()).toContain('Interloper');
    expect(textOps(standIn).join()).not.toContain('Whole');
    expect(dones()[0]).not.toHaveProperty('canvasOutsideTurn');
  });

  it('an edit replaces a held stand-in: two sends for one key inside the admit window give one content, of the edited text', async () => {
    rendered.length = 0;
    replies.length = 0;
    // An armed stand-in neither starts nor is delivered inside the admit window around a GO.
    send({ t: 'admit', goAt: performance.timeOrigin + performance.now() + 200, windowMs: 1000, go: 9 }); // monoNow
    const meta = { layer: 2, key: 'si:ed', cue: 9, role: 'armed' as const, gen: 5, go: 9 };
    const first = sjob('ed', [text('t1', 'Before', box(100, 100, 600, 100))]);
    send({ t: 'standIn', job: { ...first, layer: 2, key: 'si:ed' }, meta: { ...meta, job: 50 } });
    const edited = sjob('ed', [text('t1', 'Edited', box(100, 100, 600, 100))]);
    send({ t: 'standIn', job: { ...edited, layer: 2, key: 'si:ed' }, meta: { ...meta, job: 51 } });
    await new Promise((r) => setTimeout(r, 20));
    expect(rendered).toEqual([]);
    send({ t: 'admit', goAt: null, windowMs: 0, go: 9 });
    await vi.waitFor(() => expect(reps()).toHaveLength(1));
    expect(reps()[0]).toMatchObject({ key: 'si:ed', job: 51, outcome: 'delivered' });
    expect(rendered).toHaveLength(1);
    expect(rendered[0]!.msg).toMatchObject({ key: 'si:ed', job: 51 });
    expect(textOps(rendered[0]!.msg).join()).toContain('Edited');
    expect(textOps(rendered[0]!.msg).join()).not.toContain('Before');
  });

  it('the shared canvas is used only inside draw turns: a slide, a scene and a lower third side by side, and every job of this file before them', async () => {
    rendered.length = 0;
    replies.length = 0;
    send({ t: 'job', job: slideJob({ key: 'sl|c1', video: undefined }), role: 'live' });
    send({ t: 'job', job: slideJob({ key: 'sl|c2', layer: 3 }), role: 'live' });
    send({
      t: 'job',
      job: { kind: 'lowerThird', layer: 2, key: 'lt|c3', text: 'Synthetic', look: LOOK_MAIN } as AssetJob,
      role: 'live',
    });
    await vi.waitFor(() => expect(dones()).toHaveLength(3));
    for (const d of dones()) expect(d).not.toHaveProperty('canvasOutsideTurn');
  });

  it('a live stand-in its lane drops before running it (cancelled at its fonts gate) frees the stand-in slot: the next one is drawn (GateFix13)', async () => {
    rendered.length = 0;
    replies.length = 0;
    const si = (key: string, job: number) =>
      send({
        t: 'standIn',
        job: { ...sjob(key, [text('t1', 'Synthetic', box(100, 100, 600, 100))]), key },
        meta: { layer: 1, key, cue: 3, role: 'live', gen: 5, job, go: job },
      });
    // Sent and cancelled in one turn: its lane job waits at its fonts gate when the cancel lands.
    si('si:g13a', 80);
    send({ t: 'cancel', keys: ['si:g13a'] });
    si('si:g13b', 81);
    await vi.waitFor(() => expect(reps().map((r) => [r.key, r.outcome])).toEqual([['si:g13b', 'delivered']]));
    expect(rendered.map((r) => r.msg.key)).toEqual(['si:g13b']);
    // The dropped one never started (the lane ended it at its gate, the path under test): no span of it.
    expect(replies.filter((r) => r.t === 'span' && r.key === 'si:g13a')).toEqual([]);
  });
});
