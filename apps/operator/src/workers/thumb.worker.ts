/// <reference lib="webworker" />
import type { Look, Rgba, Slide, TextObject } from '@ordo/domain';
import { isControl, startHeartbeat } from '@ordo/client';
import {
  type BuildPart,
  FontResolver,
  PARTS_PX_MAX,
  drawImageFit,
  drawSlide2D,
  fillColor,
  installFontEnv,
  lineRect,
  planBuild,
  type PropsModel,
  rasterProps,
  withFontScope,
} from '@ordo/renderer';
import { glyphPaintersWanted } from '@ordo/renderer/text/painterLoaders.ts';
// The outputs' slide prepare steps (geometry files, and what M9 registers): thumbnails draw what outputs draw.
import { jobSlides, prepareSlides } from '../../../output/src/prepare/index.ts';
import '../../../output/src/prepare/tables.ts';
import { setGeometryUnits } from '../../../output/src/prepare/units.ts';
import { type PropsSample, samplePropsModel } from '../lib/lookPropsSample.ts';
import { createScopedFaces } from '../lib/scopedFaces.ts';
import { fitMessage } from '../views/editor/textFit.ts';

/** Thumbnail worker (design/15): the shared 2D rasterizer on an OffscreenCanvas; the main thread never rasterizes. */

export type ThumbJob = {
  slide: Slide;
  look?: Look;
  isSong: boolean;
  presentationKind?: 'song' | 'slides' | 'loop';
  /** Background image hash (an image, or a video's poster). */
  bg?: string;
  /** mediaId -> file hash for image objects and imported page images. */
  images: Record<string, string>;
  width: number;
  height: number;
  /** Look previews: the look's clear colour (the stream key green) instead of black. */
  clear?: Rgba;
  /** Look previews: the following slide, for a look that shows it (the stage look). */
  nextSlide?: Slide;
  /** The presentation whose deck-embedded faces draw the slide (B3; set when one of them is listed). */
  fontScope?: string;
  /**
   * 0.16.0 SO-5 (look previews with `LOOK_PROPS_ON`): draw the look's props layer over the slide at this sample
   * instant (`lib/lookPropsSample.ts`). Absent (every ordinary thumbnail): drawn exactly as before.
   */
  props?: PropsSample;
  /** A slide on air (Program): the props the service shows now, drawn over the slide in place of a sample. */
  propsNow?: PropsModel;
  /** Optional Cache API store override (e.g. 'ordo-guest-files' for Guest Mode / ClaimDialog). */
  cacheName?: string;
  /** When true, never fall back to network fetch('/api/v1/files/...') on cache miss. */
  guest?: boolean;
  /** Where pictures are read from that are not among the library's files, by hash: those of a guest's deck nobody accepted yet. */
  urls?: Record<string, string>;
};
export type ThumbFont = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  /** The file's hash: read from the service-file cache when it is there. */
  hash: string;
  url: string;
  /** `Font.scope`: a deck-embedded face, drawn only for its presentation (B3). */
  scope?: string;
  /** `Font.unicodeRange`, for a font match's face only: every other face is registered whole, as before. */
  unicodeRange?: string;
  /** A font match's face (`standInFields`): it stops drawing when it leaves the list. */
  standIn?: true;
  /** A font match's face of other widths than the family's (`FontFile.substitute`). */
  substitute?: true;
  /** The size a font match's face is drawn at (`FontFile.scale`). */
  scale?: number;
};
/** A slide as the outputs hold one that moves: what stays, and the things that come and go over it. */
export type SlideParts = { base: ImageBitmap; parts: BuildPart<ImageBitmap>[] };
export type ThumbIn =
  /**
   * The page's input (lib/capabilities.ts): with a fine pointer (a desktop) the worker makes geometry units for
   * shapes past a slide's drawing budget (prepare/units.ts); with a coarse one (a phone, a tablet) it keeps their
   * legacy copies and makes none.
   */
  | { t: 'init'; finePointer: boolean; files?: string; cacheName?: string; guest?: boolean }
  | { t: 'fonts'; fonts: ThumbFont[] }
  | { t: 'render'; id: number; job: ThumbJob }
  /** The slide taken apart to be played in the editor (design/36). */
  | { t: 'motion'; id: number; job: ThumbJob }
  /** Does the text fit its box? Asked by a phone's words editor, whose page may not hold the text engine. */
  | { t: 'fit'; id: number; text: TextObject; fontScope?: string }
  | { t: 'decoded'; id: number; hash: string; bmp?: ImageBitmap };
export type ThumbOut =
  /**
   * `flat`: a warped text was drawn flat because its painter could not be loaded (B3 WordArt, the desktop worker
   * `thumbBent.worker.ts`): show it, do not keep it, so the next request loads the painter again.
   */
  | { t: 'done'; id: number; blob?: Blob; error?: string; flat?: true }
  | ({ t: 'motion'; id: number } & SlideParts)
  /** A font failed at first and has loaded since: thumbnails drawn before used a fallback for it. */
  | { t: 'fonts'; families: string[] }
  | { t: 'decode'; id: number; hash: string }
  | { t: 'fit'; id: number; fits: boolean };

const scope = self as unknown as DedicatedWorkerGlobalScope & { fonts?: FontFaceSet };
// No geometry units until the page says its pointer is fine (`init`).
setGeometryUnits(false);
const smallBitmaps = new Map<string, Promise<ImageBitmap | undefined>>();
const bigBitmaps = new Map<string, Promise<ImageBitmap | undefined>>();
let decodeSeq = 1;
const pendingDecodes = new Map<number, (bmp: ImageBitmap | undefined) => void>();

function decodeViaMainThread(hash: string): Promise<ImageBitmap | undefined> {
  const id = decodeSeq++;
  return new Promise((resolve) => {
    pendingDecodes.set(id, resolve);
    scope.postMessage({ t: 'decode', id, hash } satisfies ThumbOut);
  });
}
let fontsReady: Promise<unknown> = Promise.resolve();
/** Where each font file is fetched from when the service-file cache does not have it. */
const fontUrls = new Map<string, string>();

/** Where files are read from (`filesBase`, @ordo/client). */
let filesFrom = '/api/v1/files/';
/** Active Cache API store ('ordo-files' for trusted, 'ordo-guest-files' for Guest Mode). */
let activeCacheName = 'ordo-files';
/** When true, never fall back to network fetch('/api/v1/files/...') on cache miss. */
let activeGuest = false;

function clearBitmaps(map: Map<string, Promise<ImageBitmap | undefined>>): void {
  for (const p of map.values()) void p.then((b) => b?.close());
  map.clear();
}

export async function readThumbBlob(
  hash: string,
  url = `${filesFrom}${hash}`,
  opts?: { cacheName?: string; guest?: boolean },
): Promise<Blob | undefined> {
  const cName = opts?.cacheName ?? activeCacheName;
  const isGuest = opts?.guest ?? activeGuest;
  try {
    const c = await caches.open(cName);
    const hit = await c.match(`/__ordo_cache/${hash}`);
    if (hit) return await hit.blob();
  } catch {
    /* no Cache API */
  }
  if (isGuest) return undefined;
  try {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (r.ok) return await r.blob();
  } catch {
    /* offline */
  }
  return undefined;
}

const fileBlob = readThumbBlob;

/** The width a file is decoded at: a grid's thumbnail, or a slide drawn big (a presenter's view, an export). */
const SMALL = 640;
const BIG = 1920;

function bitmap(
  hash: string,
  big = false,
  opts?: { cacheName?: string; guest?: boolean },
  url?: string,
): Promise<ImageBitmap | undefined> {
  const cName = opts?.cacheName ?? activeCacheName;
  const isGuest = opts?.guest ?? activeGuest;
  const key = `${cName}:${hash}`;
  const bitmaps = big ? bigBitmaps : smallBitmaps;
  let p = bitmaps.get(key);
  if (!p) {
    p = fileBlob(hash, url, { cacheName: cName, guest: isGuest }).then(async (b) => {
      if (!b) {
        bitmaps.delete(key);
        return undefined;
      }
      try {
        return await createImageBitmap(b, {
          resizeWidth: big ? BIG : SMALL,
          resizeQuality: big ? 'high' : 'medium',
        });
      } catch {
        // If createImageBitmap failed in the worker (e.g. SVG in worker scope), delegate to main thread
        if (!isGuest) {
          try {
            const bmp = await decodeViaMainThread(hash);
            if (bmp) return bmp;
          } catch {
            /* fallback */
          }
        }
        bitmaps.delete(key);
        return undefined;
      }
    });
    bitmaps.set(key, p);
    if (bitmaps.size > (big ? 8 : 120)) {
      const first = bitmaps.keys().next().value;
      if (first !== undefined) {
        void bitmaps.get(first)?.then((b) => b?.close());
        bitmaps.delete(first);
      }
    }
  }
  return p;
}

// Fonts (design/27 §10): the same resolver as the outputs, so thumbnails break lines like them and a font
// that loads late (a retried failure) is used without restarting this worker.
const fonts = new FontResolver({
  set: scope.fonts,
  async data(f) {
    const b = await fileBlob(f.hash, fontUrls.get(f.hash));
    if (!b) throw new Error('file unavailable');
    return b.arrayBuffer();
  },
});
installFontEnv(fonts);
fonts.onChange((c) => {
  if (c.late) scope.postMessage({ t: 'fonts', families: c.families } satisfies ThumbOut);
});
// B3: the library's faces from the list, a deck's embedded faces with its first thumbnail (lib/scopedFaces.ts).
const faces = createScopedFaces<ThumbFont>((list) => {
  fontsReady = Promise.allSettled([fontsReady, fonts.sync(list)]);
});

/**
 * Whether the slides hold a warped text whose painter has a loader but is not registered (B3 WordArt): it is about
 * to be drawn flat for want of the painter (a failed load, or one slower than the prepare step's wait). Never with no loader (this worker on a phone, or WordArt off),
 * where flat is the look. Only for a look that draws the slides as authored (the shape drawers step's rule).
 */
function drewWarpFlat(job: ThumbJob): boolean {
  if ((job.look?.layers.slide.mode ?? 'authored') !== 'authored') return false;
  const objects: unknown[] = [];
  for (const s of jobSlides(job)) if (Array.isArray(s.objects)) objects.push(...s.objects);
  return glyphPaintersWanted(objects).length > 0;
}

/** The slide drawn on `ctx`, with its pictures at hand to draw more of it. */
async function paint(
  job: ThumbJob,
): Promise<{ canvas: OffscreenCanvas; bms: Map<string, ImageBitmap>; flat: boolean }> {
  faces.want(job.fontScope);
  await fontsReady;
  const canvas = new OffscreenCanvas(job.width, job.height);
  // CPU-backed, as the effect sprites and prepared pictures drawn into it (`@ordo/renderer` effects.ts, picture.ts):
  // the thumbnail is encoded (`convertToBlob`), and a GPU-backed canvas is read back from the GPU process for that,
  // every draw of it run there first. On a software GPU (SwiftShader) the first thumbnail of a picture with a new
  // effect held the GPU process 260-390 ms, and the editor's frames waited behind it (PR 69's CI).
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('no 2d context');
  if (job.clear) fillColor(ctx, job.clear, job.width, job.height);
  else {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, job.width, job.height);
  }
  const scale = job.width / 1920;
  const jobFileOpts =
    job.cacheName !== undefined || job.guest !== undefined
      ? { cacheName: job.cacheName, guest: job.guest }
      : undefined;
  // The slide prepare steps (geometry files the slides draw, `ShapeGeom.ref`), run as their pictures are read.
  await prepareSlides(
    // B3: in the deck's font scope, as the draw below (the table layouts it measures).
    { slides: jobSlides(job), scale, look: job.look, ...(job.fontScope ? { fontScope: job.fontScope } : {}) },
    { read: (hash) => fileBlob(hash, undefined, jobFileOpts), slice: async (fn) => fn(), check: () => {} },
  );
  const big = job.width > SMALL;
  const ids = Object.entries(job.images);
  const bms = new Map<string, ImageBitmap>();
  await Promise.all(
    ids.map(async ([mediaId, hash]) => {
      const b = await bitmap(hash, big, jobFileOpts, job.urls?.[hash]);
      if (b) bms.set(mediaId, b);
    }),
  );
  if (job.bg) {
    const b = await bitmap(job.bg, big, jobFileOpts, job.urls?.[job.bg]);
    if (b) drawImageFit(ctx, b, { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, scale, 'cover');
  }
  // Read before the (synchronous) draw: a painter load the prepare step stopped waiting for (PAINTER_WAIT_MS) can
  // land while the picture is encoded, and the answer must say how it was drawn, not how it would be drawn now.
  const flat = drewWarpFlat(job);
  withFontScope(job.fontScope, () =>
    drawSlide2D(ctx, job.slide, {
      scale,
      look: job.look,
      images: (id) => bms.get(id),
      isSong: job.isSong,
      presentationKind: job.presentationKind,
      nextSlide: job.nextSlide,
    }),
  );
  const props = job.propsNow ?? (job.props && job.look ? samplePropsModel(job.look, job.props) : undefined);
  if (props) drawPropsOver(ctx, props, scale, (id) => bms.get(id));
  return { canvas, bms, flat };
}

/** The slide's base and its parts, each on a frame of its own. */
async function takeApart(job: ThumbJob): Promise<SlideParts> {
  const plan = planBuild(job.slide);
  const { canvas, bms } = await paint(plan ? { ...job, slide: plan.base } : job);
  const parts: BuildPart<ImageBitmap>[] = [];
  const { width: W, height: H } = job;
  const n = plan?.parts.length ?? 0;
  const q = Math.min(1, Math.sqrt(PARTS_PX_MAX / Math.max(1, n * W * H)));
  for (const p of plan?.parts ?? []) {
    const c = new OffscreenCanvas(Math.round(W * q), Math.round(H * q));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) continue;
    withFontScope(job.fontScope, () =>
      drawSlide2D(ctx, p.slide, {
        scale: c.width / 1920,
        images: (id) => bms.get(id),
        isSong: job.isSong,
        presentationKind: job.presentationKind,
      }),
    );
    const l = p.lines;
    const own = l && withFontScope(job.fontScope, () => lineRect(ctx, l.of, l.from, l.to));
    const box = p.box ? [...p.box, ...(own ?? [])].map((v) => (v * W) / 1920) : [0, 0, W, H];
    parts.push({ bitmap: c.transferToImageBitmap(), x: 0, y: 0, w: W, h: H, box, fx: p.fx });
  }
  return { base: canvas.transferToImageBitmap(), parts };
}

async function render(job: ThumbJob): Promise<{ blob: Blob; flat: boolean }> {
  const { canvas, flat } = await paint(job);
  const blob = await (job.clear && job.clear.a < 1
    ? canvas.convertToBlob({ type: 'image/png' })
    : canvas.convertToBlob({ type: 'image/jpeg', quality: job.width > 1280 ? 0.93 : 0.82 }));
  return { blob, flat };
}

/**
 * SO-5: the look's props as an output draws its props layer: rasterised on their own transparent layer (a logo fills
 * the layer first) and drawn over the slide.
 */
function drawPropsOver(
  ctx: OffscreenCanvasRenderingContext2D,
  model: PropsModel,
  scale: number,
  images: (id: string) => ImageBitmap | undefined,
): void {
  if (model.empty) return;
  const layer = new OffscreenCanvas(ctx.canvas.width, ctx.canvas.height);
  const lctx = layer.getContext('2d');
  if (!lctx) return;
  rasterProps(lctx, model, scale, images, { r: 0, g: 0, b: 0, a: 0 });
  ctx.drawImage(layer, 0, 0);
}

startHeartbeat(scope);

scope.onmessage = (ev: MessageEvent<ThumbIn>) => {
  const m = ev.data;
  if (!m || isControl(m)) return;
  if (m.t === 'init') {
    setGeometryUnits(m.finePointer === true);
    if (m.files) filesFrom = m.files;
    const nextCache = m.cacheName ?? activeCacheName;
    const nextGuest = m.guest ?? activeGuest;
    if (nextCache !== activeCacheName || nextGuest !== activeGuest) {
      activeCacheName = nextCache;
      activeGuest = nextGuest;
      clearBitmaps(smallBitmaps);
      clearBitmaps(bigBitmaps);
      fontUrls.clear();
      faces.list([]);
    }
    return;
  }
  if (m.t === 'fonts') {
    for (const f of m.fonts) fontUrls.set(f.hash, f.url);
    faces.list(m.fonts);
    return;
  }
  if (m.t === 'decoded') {
    const cb = pendingDecodes.get(m.id);
    if (cb) {
      pendingDecodes.delete(m.id);
      cb(m.bmp);
    }
    return;
  }
  if (m.t === 'motion') {
    takeApart(m.job).then(
      (s) =>
        scope.postMessage({ t: 'motion', id: m.id, ...s } satisfies ThumbOut, [
          s.base,
          ...s.parts.map((p) => p.bitmap),
        ]),
      (e) => scope.postMessage({ t: 'done', id: m.id, error: String(e) } satisfies ThumbOut),
    );
    return;
  }
  if (m.t === 'fit') {
    const answer = (fits: boolean) => scope.postMessage({ t: 'fit', id: m.id, fits } satisfies ThumbOut);
    faces.want(m.fontScope);
    fontsReady
      .then(() => answer(!withFontScope(m.fontScope, () => fitMessage(m.text))))
      .catch(() => answer(true));
    return;
  }
  render(m.job).then(
    ({ blob, flat }) =>
      scope.postMessage(
        (flat ? { t: 'done', id: m.id, blob, flat } : { t: 'done', id: m.id, blob }) satisfies ThumbOut,
      ),
    (e) => scope.postMessage({ t: 'done', id: m.id, error: String(e) } satisfies ThumbOut),
  );
};
