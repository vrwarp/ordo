/// <reference lib="webworker" />
import { drawnMediaIds, type Look, type Rgba, type Slide, type TextObject } from '@ordo/domain';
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
import { slidePasses } from '../lib/slidePasses.ts';
import { ANY_CHAR, createFontDemand, fontNeed } from '../lib/fontDemand.ts';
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
  /** The presentation the slide is of: its thumbnail may be kept for everyone (services/thumbStore.ts). Not read here. */
  of?: string;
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
  /** `Font.unicodeRange` of every face: which characters the file is for, to read it only for those (lib/fontDemand.ts). */
  covers?: string;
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
   * `thumbBent.worker.ts`): show it, do not keep it, so the next request loads the painter again. `whole`: every picture
   * and font the slide needs was there, so it may be given to others (design/52 §4).
   */
  | { t: 'done'; id: number; blob?: Blob; error?: string; flat?: true; whole?: true }
  | ({ t: 'motion'; id: number } & SlideParts)
  /** A font failed at first and has loaded since: thumbnails drawn before used a fallback for it. */
  | { t: 'fonts'; families: string[] }
  | { t: 'decode'; id: number; hash: string }
  | { t: 'fit'; id: number; fits: boolean };

const scope = self as unknown as DedicatedWorkerGlobalScope & { fonts?: FontFaceSet };
// No geometry units until the page says its pointer is fine (`init`).
setGeometryUnits(false);
/** A decoded file. `users`: the slides being drawn with it; one that left the cache is closed once there are none. */
type Decoded = { got: Promise<ImageBitmap | undefined>; users: number; gone?: boolean };
const smallBitmaps = new Map<string, Decoded>();
const bigBitmaps = new Map<string, Decoded>();
let decodeSeq = 1;
const pendingDecodes = new Map<number, (bmp: ImageBitmap | undefined) => void>();

function decodeViaMainThread(hash: string): Promise<ImageBitmap | undefined> {
  const id = decodeSeq++;
  return new Promise((resolve) => {
    pendingDecodes.set(id, resolve);
    scope.postMessage({ t: 'decode', id, hash } satisfies ThumbOut);
  });
}
/** Where each font file is fetched from when the service-file cache does not have it. */
const fontUrls = new Map<string, string>();

/** Where files are read from (`filesBase`, @ordo/client). */
let filesFrom = '/api/v1/files/';
/** Active Cache API store ('ordo-files' for trusted, 'ordo-guest-files' for Guest Mode). */
let activeCacheName = 'ordo-files';
/** When true, never fall back to network fetch('/api/v1/files/...') on cache miss. */
let activeGuest = false;

/** Out of the cache: closed now, or by the last slide that is being drawn with it. */
function letGo(d: Decoded): void {
  d.gone = true;
  if (!d.users) void d.got.then((b) => b?.close());
}
function done(d: Decoded): void {
  d.users--;
  if (d.gone) letGo(d);
}

function clearBitmaps(map: Map<string, Decoded>): void {
  for (const d of map.values()) letGo(d);
  map.clear();
}

/** How long the decoded files stay after the last slide was drawn: together they can be some 100 MB. */
export const BITMAPS_IDLE_MS = 30_000;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
/** A slide is drawn: the decoded files go once none has been for a while (one still drawn with them keeps its own). */
function letBitmapsRest(): void {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    clearBitmaps(smallBitmaps);
    clearBitmaps(bigBitmaps);
  }, BITMAPS_IDLE_MS);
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
/** How many of each stay decoded: 0.9 MB each for a wide picture, and 8 MB. The thumbnails drawn with them are kept apart. */
export const SMALL_KEPT = 40;
const BIG_KEPT = 8;

/** The file decoded, held for the caller until it says `done`. */
function bitmap(
  hash: string,
  big = false,
  opts?: { cacheName?: string; guest?: boolean },
  url?: string,
): Decoded {
  const cName = opts?.cacheName ?? activeCacheName;
  const isGuest = opts?.guest ?? activeGuest;
  const key = `${cName}:${hash}`;
  const bitmaps = big ? bigBitmaps : smallBitmaps;
  let d = bitmaps.get(key);
  if (!d) {
    const got = fileBlob(hash, url, { cacheName: cName, guest: isGuest }).then(async (b) => {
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
    d = { got, users: 0 };
    bitmaps.set(key, d);
    if (bitmaps.size > (big ? BIG_KEPT : SMALL_KEPT)) {
      const first = bitmaps.entries().next().value;
      if (first) {
        bitmaps.delete(first[0]);
        letGo(first[1]);
      }
    }
  } else {
    // The last one asked for goes last: a background that many slides share stays.
    bitmaps.delete(key);
    bitmaps.set(key, d);
  }
  d.users++;
  return d;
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
  missed: (family, scope) => faces.miss(family, scope),
});
installFontEnv(fonts);
fonts.onChange((c) => {
  if (c.late) scope.postMessage({ t: 'fonts', families: c.families } satisfies ThumbOut);
});
/** The faces read: those of the slides drawn so far, a deck's embedded ones with its first thumbnail (B3). */
const faces = createFontDemand<ThumbFont>({
  sync: (list) => fonts.sync(list),
  add: (list) => fonts.add(list),
});
/** What was asked for while something was drawn and is in the library after all: read now. True: draw it again. */
async function readMissed(): Promise<boolean> {
  const missed = faces.missed();
  for (const m of missed)
    await faces.want({ families: new Set([m.family]), chars: new Set([ANY_CHAR]), scope: m.scope });
  return missed.length > 0;
}
/** How often one slide is drawn again for a font that its text did not tell of. */
const REDRAWS = 3;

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

/** A slide drawn, with its pictures at hand to draw more of it until `release`. */
type Painted = {
  canvas: OffscreenCanvas;
  bms: Map<string, ImageBitmap>;
  flat: boolean;
  /** Every file it needs could be read. */
  whole: boolean;
  release: () => void;
};

/**
 * The slide drawn on a canvas of its own. One past what a draw takes (`slidePasses`) is drawn in passes, each with its
 * pictures read for it alone, so that no more are decoded at once than for any slide; `bms` are then the last pass's.
 */
async function paint(job: ThumbJob, again = 0): Promise<Painted> {
  letBitmapsRest();
  const need = fontNeed([job.slide, job.look, job.nextSlide, job.propsNow], job.fontScope);
  await faces.want(need);
  let whole = true;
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
  const big = job.width > SMALL;
  const passes =
    (job.look?.layers.slide.mode ?? 'authored') === 'authored' ? slidePasses(job.slide) : undefined;
  let bms = new Map<string, ImageBitmap>();
  let held: Decoded[] = [];
  const release = () => {
    for (const d of held) done(d);
    held = [];
  };
  const decoded = async (hash: string) => {
    const d = bitmap(hash, big, jobFileOpts, job.urls?.[hash]);
    held.push(d);
    const b = await d.got;
    if (!b) whole = false;
    return b;
  };
  const read = async (hash: string) => {
    const b = await fileBlob(hash, undefined, jobFileOpts);
    if (!b) whole = false;
    return b;
  };
  let flat = false;
  const draw = async (one: ThumbJob, first: boolean) => {
    // The slide prepare steps (geometry files the slides draw, `ShapeGeom.ref`), run as their pictures are read.
    await prepareSlides(
      // B3: in the deck's font scope, as the draw below (the table layouts it measures).
      {
        slides: jobSlides(one),
        scale,
        look: one.look,
        ...(one.fontScope ? { fontScope: one.fontScope } : {}),
      },
      { read, slice: async (fn) => fn(), check: () => {} },
    );
    await Promise.all(
      Object.entries(one.images).map(async ([mediaId, hash]) => {
        const b = await decoded(hash);
        if (b) bms.set(mediaId, b);
      }),
    );
    if (first && one.bg) {
      const b = await decoded(one.bg);
      if (b) drawImageFit(ctx, b, { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, scale, 'cover');
    }
    // Read before the (synchronous) draw: a painter load the prepare step stopped waiting for (PAINTER_WAIT_MS) can
    // land while the picture is encoded, and the answer must say how it was drawn, not how it would be drawn now.
    flat = drewWarpFlat(one) || flat;
    withFontScope(one.fontScope, () =>
      drawSlide2D(ctx, one.slide, {
        scale,
        look: one.look,
        images: (id) => bms.get(id),
        isSong: one.isSong,
        presentationKind: one.presentationKind,
        nextSlide: one.nextSlide,
      }),
    );
  };
  try {
    if (!passes) await draw(job, true);
    else
      for (const [i, slide] of passes.entries()) {
        release();
        bms = new Map();
        const ids = new Set(drawnMediaIds(slide));
        // The last one also has what only the props draw (a logo), over it below.
        const last = i === passes.length - 1 ? new Set(passes.flatMap(drawnMediaIds)) : undefined;
        const images = Object.fromEntries(
          Object.entries(job.images).filter(([id]) => ids.has(id) || (last && !last.has(id))),
        );
        await draw({ ...job, slide, images }, i === 0);
      }
    const props = job.propsNow ?? (job.props && job.look ? samplePropsModel(job.look, job.props) : undefined);
    if (props) drawPropsOver(ctx, props, scale, (id) => bms.get(id));
  } catch (e) {
    release();
    throw e;
  }
  if (again < REDRAWS && (await readMissed())) {
    release();
    return paint(job, again + 1);
  }
  const failed = fonts.failedFamilies();
  if (failed.some((f) => need.families.has(f))) whole = false;
  return { canvas, bms, flat, whole, release };
}

/** The slide's base and its parts, each on a frame of its own. */
async function takeApart(job: ThumbJob): Promise<SlideParts> {
  // A slide past what a draw takes comes up complete on the screens (`planFrame`): so it does here.
  const plan = slidePasses(job.slide) ? null : planBuild(job.slide);
  const { canvas, bms, release } = await paint(plan ? { ...job, slide: plan.base } : job);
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
  release();
  return { base: canvas.transferToImageBitmap(), parts };
}

async function render(job: ThumbJob): Promise<{ blob: Blob; flat: boolean; whole: boolean }> {
  const { canvas, flat, whole, release } = await paint(job);
  release();
  const blob = await (job.clear && job.clear.a < 1
    ? canvas.convertToBlob({ type: 'image/png' })
    : canvas.convertToBlob({ type: 'image/jpeg', quality: job.width > 1280 ? 0.93 : 0.82 }));
  return { blob, flat, whole };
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
    const measure = () => withFontScope(m.fontScope, () => fitMessage(m.text));
    (async () => {
      await faces.want(fontNeed([m.text], m.fontScope));
      let says = measure();
      if (await readMissed()) says = measure();
      answer(!says);
    })().catch(() => answer(true));
    return;
  }
  render(m.job).then(
    ({ blob, flat, whole }) =>
      scope.postMessage({
        t: 'done',
        id: m.id,
        blob,
        ...(flat ? { flat } : whole ? { whole } : {}),
      } satisfies ThumbOut),
    (e) => scope.postMessage({ t: 'done', id: m.id, error: String(e) } satisfies ThumbOut),
  );
};
