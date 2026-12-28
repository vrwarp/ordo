import { OpfsStore } from '@ordo/cache';
import { isControl, startHeartbeat } from '@ordo/client';
import {
  type AssetJob,
  type AssetDetail,
  type AssetToMain,
  type AssetLiveRole,
  type AssetToRender,
  BitmapCache,
  type DrawingSwitches,
  DEFAULT_BITMAP_BUDGET,
  type DrawnSprite,
  FALLBACK_FAMILIES,
  type FontLoad,
  FontResolver,
  glyphPaintersWanted,
  loadGlyphPainters,
  withFontScope,
  type FromAsset,
  GlyphCoverage,
  type ImageLookup,
  type ContentRole,
  type JobRole,
  SRC_BITMAP,
  SRC_SCENE,
  type PictureTarget,
  type SlidePicture,
  type Reach,
  type UnderFrame,
  type ToAsset,
  type WarmJob,
  type WarmUnitsJob,
  clampSlide,
  contextMetrics,
  coversFrame,
  drawSprite,
  drawWithoutMakingPictures,
  effectsMade,
  encodePlane,
  effectWork,
  heavySlide,
  imageReach,
  installFontEnv,
  jobFontFamilies,
  lowerThirdReach,
  opaqueColor,
  PLANE_FLOATS,
  propsReach,
  registerBlankFace,
  rasterImage,
  rasterLowerThird,
  rasterProps,
  rasterSceneSprites,
  rasterSlide,
  slideJobCost,
  slidePictures,
  slideReach,
  pictureEffectWarmers,
  chartWarmers,
  setChartsAhead,
  type WarmTarget,
  type BuildPart,
  type BuildPlan,
  PARTS_PX_MAX,
  lineRect,
  planBuild,
  spriteCache,
  spriteRect,
} from '@ordo/renderer';
import {
  type FrameSplit,
  frameKey,
  frameMissing,
  frameStats,
  frameUnit,
  frameWorkBytes,
  setFrames,
  splitFrame,
  underFrame,
  underSlides,
} from '@ordo/renderer/frame.ts';
import {
  GO_ARM_STANDIN,
  pictureAspectOk,
  pictureDecodeSize,
  pictureFits,
  pictureScale,
} from '@ordo/renderer/stacks.ts';
import {
  setEffectUnits,
  UNIT_CACHE_BYTES,
  unitCache,
  unitsOfSlide,
  unitUnmade,
  unitWork,
} from '@ordo/renderer/units.ts';
import {
  drawnMediaIds,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Look,
  type Slide,
  standInSlide,
} from '@ordo/domain';
import { MOTION_HEIGHT, MOTION_WIDTH } from '@ordo/renderer/motion/size.ts';
import { DecodeError, createDecoder } from './decode.ts';
import { LATE_UNIT, REFRESH_FADE_MS } from './late.ts';
import { Cancelled, type LaneJob, Lanes, RANK, type Steps } from './lanes.ts';
import {
  type FallbackFields,
  isLiveRank,
  type JobSpan,
  monoNow,
  PICTURE_MAX_WIDTH,
  type PictureJob,
  SLICE_CAP_MS,
  unhandled,
} from './picture-contract.ts';
import { jumpFullCopy, jumpStandIn, jumpStandInSlide } from './jump-standin.ts';
import { standInContext } from './standin-canvas.ts';
import {
  type CompositeResult,
  type DecodeResult,
  type FallbackJob,
  PictureQueue,
  type Run,
  type StandInResult,
} from './picture-decode.ts';
import { PICTURE_MAX_BYTES, pictureHead, refusePicture } from './picture-head.ts';
import { OPAQUE_HEAD_BYTES, OpaqueFiles, opaqueImage } from './opaque.ts';
import { PICTURE_LIMITS, preloadPictures, sourcePicture } from './pictures.ts';
import { AwayClient, type FromPrepare } from './prepare-away.ts';
import { jobSlides, type PrepareHost, type PrepareJob, prepareSlides } from './prepare/index.ts';
import './prepare/tables.ts';
import { registerWordArtLoader } from '@ordo/renderer/text/warpLoader.ts';
import {
  setCloseRefusedPictures,
  TransientPictures,
  warpPictureCounts,
  withTransientPictures,
} from '@ordo/renderer/text/pictures.ts';
import { liveBentPictures, setLiveBentPictures } from './live-bent.ts';
import { framePictures } from './prepare/frame.ts';
import { holdInto, holdKeys, holdUnits, type UnitHold, type UnitJob, unitJob } from './prepare/units.ts';
import { type BitmapCounter, type CounterGlobals, installBitmapCounter, noCount } from './bitmap-count.ts';

// B3 WordArt: this worker draws warped text bent, its painter loaded with the slide's drawers (prepare step).
registerWordArtLoader();

/**
 * Asset worker: OPFS reads, image decoding, font loading and text rasterization at output resolution.
 * Each job produces one ImageBitmap that goes straight to the render worker (a slide whose video plays in
 * its box: a scene, a base and an optional over bitmap with the video's plane): a tight sprite of what it
 * draws at its offset in the frame, or full-frame where that saves nothing (design/27 §7.3, `drawSprite`).
 * A full-frame bitmap known to be opaque (a cover-fitted JPEG, the props logo) says so. Jobs arrive from
 * the link worker on a port and results go back on it (design/25); the main thread only sends `init` and
 * the channel ends (`ports`). Supervised: heartbeat every 250 ms to the main thread; once the link sends `watch`
 * (B1), a heartbeat to the link every `beatMs` and between two pieces of work, and a span per job (design/29 §1.6 (B1)
 * §1.3, picture-decode.ts).
 *
 * B1 pictures (picture-decode.ts, design/29 §1.6 (B1)): a picture job reads a 1920 PNG or WebP and decodes it in the
 * picture decode pool, never in the general one (`decodePoolOf`), and sends it to the render worker; it and the
 * fallbacks that stand in for pictures wait in one queue by rank, so no decode for a later cue starts while a
 * live job waits. A row above 1920x1080 is refused undecoded.
 *
 * Jobs run in raster lanes (lanes.ts, design/27 §7.5): props first, then the live cue's layers, then the
 * armed cue's, then late work, and bulk work (the pictures of the cue after the armed one, the live playlist's
 * units warmed ahead) last. Each layer is a chain of its own; synchronous work runs in short turns (a picture
 * is prepared in bands), so a slide that decodes never holds a props flip up by more than one turn. A job the
 * link cancels stops at its next turn.
 *
 * A GO never waits for drawing (design/14 "Late units", owner decision 2026-11-13): a live slide job (a jump to
 * a cue neither armed nor warmed) and a re-draw never wait for geometry units, and an armed or warm job stops
 * waiting the moment the link says its cue went live (`hurry`). The slide is drawn with what is ready, the
 * units not ready as their legacy copies this time; a late job (RANK.late) makes them, pinned with the job's
 * own, and `unitsReady` tells the link, which draws the slide again with a fade (or, with `?late=next`, leaves
 * them to its next draw). When the link sends the live playlist (`warmUnits`), its slides' units are made ahead
 * in bulk work, in cue order from the live cue, until two thirds of the unit cache (`WARM_UNITS_BYTES`);
 * every live job stops that work and it goes on afterwards.
 */

const scope = self as unknown as {
  postMessage(m: unknown): void;
  onmessage: ((ev: MessageEvent<ToAsset>) => void) | null;
  fonts?: FontFaceSet;
};

startHeartbeat(scope);

/** Bitmaps go to the render worker here. */
let port: MessagePort | null = null;
/** Jobs arrive and results go back here. */
let linkPort: MessagePort | null = null;
let width = 1920;
let height = 1080;
let token = '';
let apiPrefix = '/api/v1';
let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
/**
 * The shared canvas's one-turn rule (O1): `canvas` is used only inside a draw turn (`drawTurn`, the
 * 'draw' slice of `run`), and a draw turn ends with nothing left on it (taken, or shrunk to 1x1 to measure), so no
 * other job's draw can land on a half-drawn picture between two turns. A breach is counted (`done.canvasOutsideTurn`;
 * expected never), not thrown: the picture it makes may still be whole.
 */
let drawTurn = false;
let canvasOutsideTurn = 0;

/** Run `fn` as the draw turn of the shared canvas, checking that it leaves no picture on it. */
function inDrawTurn<T>(fn: () => T): T {
  drawTurn = true;
  try {
    return fn();
  } finally {
    drawTurn = false;
    if (canvas && !fresh && canvas.width * canvas.height > 1) noteOutsideTurn();
  }
}

function noteOutsideTurn(): void {
  if (canvasOutsideTurn++ === 0) console.error('[ordo asset] the shared canvas was used outside a draw turn');
}
/**
 * The output's drawing switches (`init`, `DrawingSwitches`: `?late=next`, `?warm=off`, `?effects=base`, and in
 * test mode `?unitTurnMs=`). `effects: 'base'` turns effect units off in this worker (`setEffectUnits(false)`,
 * C6, in `applyDrawing`): effects and decorations drawn as 62a1c3a drew them.
 */
let drawing: DrawingSwitches = {};
/** The surface was just taken (`take`): it is transparent, and needs no clear before the next draw. */
let fresh = false;
const store = new OpfsStore();

// Decoded images by hash and target size (`pictureKey`): LRU bounded by bytes (256 MiB) rather than count,
// so a photo-heavy service cannot pin a gigabyte of bitmaps (review item 26). A picture a slide draws
// unrotated is kept at its displayed device size (design/27 §7.1); any other is reduced to the output size.
// What a cue's draw holds is pinned from its preload until the draw is done (pictures.ts).
const images = new BitmapCache<ImageBitmap>(DEFAULT_BITMAP_BUDGET, 64);

/** The picture file a composite kept decoded for the next one (`letCompositeFileGo`): at most one. */
let keptCompositeFile: string | undefined;

/**
 * After a composite of picture file `hash` (drawn or cancelled): its decode is let go, unless `shared` (another
 * slide's picture names the same file): then it is kept for the next composite, and the file kept before it, if
 * another, is let go. A file not shared that was kept is let go too.
 */
function letCompositeFileGo(hash: string, shared: boolean): void {
  if (shared) {
    if (keptCompositeFile !== undefined && keptCompositeFile !== hash) images.dropFile(keptCompositeFile);
    keptCompositeFile = hash;
    return;
  }
  images.dropFile(hash);
  if (keptCompositeFile === hash) keptCompositeFile = undefined;
}
/**
 * B1 test mode: this worker's bitmap counters, installed by a test-mode `init` (production: none).
 * Its `createImageBitmap` calls look the global up when they run, so the patched one counts them.
 */
let bitmaps: BitmapCounter = noCount;
/** Which decoded files have no transparency (opaque.ts): read from their headers when they are decoded. */
const opaqueFiles = new OpaqueFiles();

// Fonts (design/27 §10): every face under a fresh internal family name, so a face that loads late (a retry,
// a font added during the service) is used by the next draw without restarting this worker. Text of every
// kind resolves families through it.
const fonts = new FontResolver({
  set: scope.fonts,
  data: async (f) => (await readFile(f.hash)).blob.arrayBuffer(),
});
installFontEnv(fonts);
// A retry that loaded a face: tell the link, which draws again the slides that fell back for it.
/** Counts the face changes: a frame's key follows it, so a frame of fallback glyphs is never copied once a face has arrived. */
let fontEpoch = 0;
fonts.onChange((c) => {
  fontEpoch++;
  if (!c.late) return;
  const { loaded, failed } = fonts.stats();
  post({ t: 'fonts', loaded, failed, ready: c.families });
});

// Font coverage (design/27 §10): the characters a job drew that no face of this worker covers, so the
// machine's own fallback face drew them. The drawing surface's text calls are noted (`measuring`) and probed
// on a 1x1 canvas of their own after the job's picture is sent; verdicts are kept until the faces change.
// The probe measures each character with the stack's faces before ordo's blank face, which every code point
// lands on as nothing, so its verdict never depends on the fonts this computer has (blankface.ts). It is
// registered once here, beside the resolver's faces and under a name no font string holds.
const blank = registerBlankFace(scope.fonts);
let probe: ((font: string, text: string) => ArrayLike<number>) | null = null;
const coverage = new GlyphCoverage((font, text) => {
  if (!probe) {
    const c = new OffscreenCanvas(1, 1).getContext('2d');
    if (!c) throw new Error('2D context unavailable'); // the probe fails: no miss is reported
    probe = contextMetrics(c);
  }
  return probe(font, text);
}, blank);
fonts.onChange(() => coverage.reset());

/**
 * Decodes at once in the B1 picture pool (design/29 §1.6 (B1)): one, so a picture decode once started is the only one
 * of its kind anybody wants (a cancelled one gives its permit back, `freeOnCancel`) and the most urgent picture waits
 * for nothing else; the general pool keeps main's two for photos.
 */
const PICTURE_DECODES = 1;

const lanes = new Lanes({
  pools: { picture: PICTURE_DECODES },
  // B1 heartbeat: every slice end and decode settle is a work event of its job (picture-decode.ts `progress`);
  // a slice over SLICE_CAP_MS is counted by its label in the job's timing (`done.overCap`, `longestLabel`).
  // Each run of a picture job goes to the link's trace too (`JobSlice`: the causal check per slice).
  onProgress: (kind, ms, info) => {
    if (info.label === 'picture-first') pictureSlices.first++;
    else if (info.label === 'picture-band') pictureSlices.band++;
    pictures.progress(info.key);
    pictures.slice(info.key, kind === 'slice' ? 'run' : 'decode', ms);
  },
});

/** The decode pool of a lane job: a picture's own, else the general one (design/29 §1.6 (B1), Track B). */
function decodePoolOf(job: { kind: string }): string | undefined {
  return job.kind === 'picture' ? 'picture' : undefined;
}

/**
 * Queue a lane job that is not a B1 picture or fallback, with its span to the link once `watch` asked for spans
 * (`JobSpan`, ADR 0017 Q115.a: a decode outside the picture pool is attributed to its lane).
 */
function push(j: LaneJob, kind: JobSpan['kind']): void {
  lanes.push({
    ...j,
    started: () => pictures.span('start', j.key, kind, j.chain),
    settled: (r) => {
      if (r.ran) pictures.span('end', j.key, kind, j.chain, r.cancelled);
    },
  });
}

/** Spin this thread for `ms` (test mode's `stall`, the watchdog's e2e): nothing else runs meanwhile. */
function block(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    /* stalled on purpose */
  }
}

/**
 * The longest a picture's hub read may take before its job reports 'unavailable' and frees the picture slot (an
 * engineering value: a GO's picture is useless after its 150 ms first draw, the fallback covers it;
 * 2 s keeps a slow NAS read of a 1920 picture). OPFS reads are local and not timed.
 */
const PICTURE_READ_TIMEOUT_MS = 2000;

/** A file that is not a picture this screen may decode (too large, not a PNG or WebP, another aspect). */
class RefusedPicture extends Error {}

/** Whether a picture bitmap is opaque (its file's header says so), noted at its decode for its delivery. */
const opaquePictures = new WeakMap<object, boolean>();

/**
 * Read and decode a B1 picture (ADR 0017 Decision 1): a 1920 PNG or WebP the link knows is in its cache,
 * read from OPFS (or the hub while the fill runs, aborted by a cancel or after PICTURE_READ_TIMEOUT_MS), its header
 * checked BEFORE the decode (`refusePicture`: never a decode of a file too large, animated, not a picture, or not of
 * the window's aspect), decoded in the picture pool at most at the window's size (a narrower window gets a bitmap
 * resized in the decode; on a wider one the render worker scales the 1920 copy to the window once, on receipt, by
 * `deliver`'s `scale`: O28). The queue checks the decoded size again (a header that lies).
 */
function decodePicture(job: PictureJob, run: Run, settled: (r: DecodeResult<ImageBitmap>) => void): void {
  let told = false;
  const tell = (r: DecodeResult<ImageBitmap>) => {
    if (told) {
      if (r.ok) r.bitmap.close();
      return;
    }
    told = true;
    settled(r);
  };
  const abort = new AbortController();
  let go = false;
  const w = width;
  const h = height;
  lanes.push({
    key: job.key,
    chain: 'picture',
    rank: isLiveRank(job.rank) ? RANK.live : RANK.armed,
    decodePool: decodePoolOf(job),
    // Q151: a cancelled picture holds neither the chain nor the decode permit for the live one behind it. Its read or
    // decode cannot be stopped: it settles beside the live one, and only then does the job's span end.
    freeOnCancel: true,
    started: () => {
      go = run.started();
    },
    onCancel: () => abort.abort(new Cancelled()),
    // Always settled, also when the lanes dropped it unstarted (cancelled while it queued): the queue's entry ends
    // then, so it holds no slot and no live count for ever (GateFix13). A run that ran has told already (a no-op).
    settled: () => tell({ ok: false, cancelled: true }),
    run: async (steps) => {
      if (!go) return;
      let decodeStartAt: number | undefined;
      const timer = setTimeout(
        () => abort.abort(new UnavailableError('image read timed out')),
        PICTURE_READ_TIMEOUT_MS,
      );
      try {
        const { blob } = await readFile(job.hash, { signal: abort.signal, maxBytes: PICTURE_MAX_BYTES });
        clearTimeout(timer);
        pictures.progress(job.key); // a read settle is a work event
        steps.check();
        const head = new Uint8Array(await blob.slice(0, OPAQUE_HEAD_BYTES).arrayBuffer());
        const ph = pictureHead(head);
        const why =
          refusePicture(blob.size, ph) ??
          (ph && !pictureAspectOk(ph.width, ph.height, w, h) ? 'not the window aspect' : null);
        if (why) throw new RefusedPicture(`image ${job.hash.slice(0, 8)}: ${why}`);
        steps.check();
        // Never above the window: a narrower window decodes at exactly its own size (the aspect check allows one
        // pixel, so the bitmap fits and covers the frame the render worker checks); never upscaled here.
        const ds = pictureDecodeSize(ph!.width, ph!.height, w, h);
        const opts: ImageBitmapOptions | undefined = ds
          ? { resizeWidth: ds.w, resizeHeight: ds.h, resizeQuality: 'high' }
          : undefined;
        const bitmap = await steps.decode(() => {
          decodeStartAt = monoNow();
          return createImageBitmap(blob, opts);
        });
        opaquePictures.set(bitmap, opaqueImage(head));
        tell({ ok: true, bitmap, decodeStartAt: decodeStartAt!, decodeEndAt: monoNow(), bytes: blob.size });
      } catch (err) {
        const reason = abort.signal.aborted ? abort.signal.reason : undefined;
        if (err instanceof Cancelled || reason instanceof Cancelled) tell({ ok: false, cancelled: true });
        else {
          const e = reason instanceof UnavailableError ? reason : err;
          tell({
            ok: false,
            error: (e as Error).message ?? String(e),
            cause:
              e instanceof MissingError
                ? 'missing'
                : e instanceof UnavailableError
                  ? 'unavailable'
                  : 'invalid',
            ...(e instanceof RefusedPicture ? { refused: true as const } : {}),
            ...(decodeStartAt !== undefined ? { decodeStartAt, decodeEndAt: monoNow() } : {}),
          });
        }
      } finally {
        clearTimeout(timer);
      }
    },
  });
}

/** d/svc 5: the scratch context the chart warmers measure text on (CPU-backed, never the shared surface). */
let chartScratchCtx: OffscreenCanvasRenderingContext2D | null | undefined;
const chartScratch = () =>
  (chartScratchCtx ??= new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }));

/** A stand-in's own canvas (Q129 a): never the shared `canvas`, which a fallback's draw may hold. */
let standInCanvas: OffscreenCanvas | null = null;

/**
 * Draw a B1 stand-in (Q129 a): the slide with text and colours only (`standInSlide`: no photo, no unit,
 * no WordArt bend), at most 1920 wide (on a wider window the render worker scales it once, on receipt, by `scale`:
 * O28), on its OWN canvas in ONE slice (no await inside), so a fallback's half-drawn frame on the shared canvas is
 * never touched. A slide that shows no text draws nothing ('empty', Q131 a). The slide's text never reaches a span, a report or an error.
 */
async function runStandIn(
  job: Extract<AssetJob, { kind: 'slide' }>,
  steps: Steps,
): Promise<StandInResult<ImageBitmap>> {
  const w = Math.min(width, PICTURE_MAX_WIDTH);
  const f = w / width;
  const h = Math.max(1, Math.round(height * f));
  const scale = w / LOGICAL_WIDTH;
  return steps.slice(() => {
    const drawStartAt = monoNow();
    const { slide, empty } = standInSlide(job.slide);
    if (empty) return { ok: true as const, empty: true as const, drawStartAt, drawEndAt: monoNow() };
    if (!standInCanvas) standInCanvas = new OffscreenCanvas(w, h);
    if (standInCanvas.width !== w || standInCanvas.height !== h) {
      standInCanvas.width = w;
      standInCanvas.height = h;
    }
    // d/svc item 3 (`STANDIN_CPU_CANVAS_ON`, `?standin=gpu` off): CPU-backed, as the shared surface.
    const c = standInContext(standInCanvas, drawing);
    if (!c) throw new Error('2D context unavailable');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, w, h);
    rasterSlide(c, slide, job.look, scale, NO_IMAGES, {
      isSong: job.isSong,
      presentationKind: job.presentationKind,
    });
    const bitmap = standInCanvas.transferToImageBitmap();
    return { ok: true as const, bitmap, drawStartAt, drawEndAt: monoNow() };
  }, 'standin');
}

/** A stand-in draws no picture. */
const NO_IMAGES: ImageLookup = () => undefined;

/** B1 C1-int: the host's test-mode chaos hooks (`ToAsset` 'chaos', main thread only); none in production. */
type AssetChaos = Omit<Extract<ToAsset, { t: 'chaos' }>, 't'>;
let chaos: AssetChaos = {};

/** A picture decode with the chaos hooks applied (none outside test mode): a delay before it, or a failure. */
function chaosDecode(job: PictureJob, run: Run, settled: (r: DecodeResult<ImageBitmap>) => void): void {
  const d = chaos.pictureDelay;
  if (d && d.stage === 'decode' && d.ms > 0) {
    const ms = d.ms;
    // A cancel during the delay reaches no lane job yet (the decode is not pushed): it ends here, never started,
    // as the lanes drop a queued job. The delay models a slow job, not one that outlives its cancel.
    setTimeout(
      () => (run.cancelled ? settled({ ok: false, cancelled: true }) : decodeOrFail(job, run, settled)),
      ms,
    );
    return;
  }
  if (d && d.stage === 'run' && d.ms > 0) {
    // Started, then held: a decode that runs and makes no progress (O15: the watchdog counts only started jobs).
    // Not started (overtaken): the decode takes its own path at once.
    if (!run.started()) decodeOrFail(job, run, settled);
    else setTimeout(() => decodeOrFail(job, run, settled), d.ms);
    return;
  }
  decodeOrFail(job, run, settled);
}

function decodeOrFail(job: PictureJob, run: Run, settled: (r: DecodeResult<ImageBitmap>) => void): void {
  const f = chaos.pictureFail;
  if (!f || (f.key !== '*' && f.key !== job.key)) {
    decodePicture(job, run, settled);
    return;
  }
  const t0 = monoNow();
  const atMs = f.atMs;
  decodePicture(job, run, (r) => {
    if (!r.ok) return settled(r);
    r.bitmap.close();
    setTimeout(
      () =>
        settled({
          ok: false,
          error: 'chaos: image failed',
          cause: 'invalid',
          decodeStartAt: r.decodeStartAt,
          decodeEndAt: monoNow(),
        }),
      Math.max(0, t0 + atMs - monoNow()),
    );
  });
}

/** Post a content message to the renderer (closing the bitmap when no render port is there any more). */
function toRender(msg: AssetToRender, bitmap: ImageBitmap): void {
  if (!port) {
    bitmap.close();
    return;
  }
  bitmaps.transferred([bitmap]);
  port.postMessage(msg, [bitmap]);
}

/**
 * The B1 picture path (picture-decode.ts): picture jobs and the fallbacks that stand in for them, by rank, with the
 * heartbeat and spans to the link once it sends `watch`.
 */
const pictures = new PictureQueue<ImageBitmap>({
  now: monoNow,
  every: (ms, fn) => {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  },
  after: (ms, fn) => {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
  post: (m) => post(m),
  decode: chaosDecode,
  deliver: (job, bitmap, role) => {
    if (!port) throw new UnavailableError('render port not connected');
    // A 1920 picture on a wider window is scaled to it once by the render worker (window width / 1920, O28); a
    // narrower window got a bitmap decoded at its own size (scale 1). Opaque only when its file says so and it covers
    // the frame.
    // The scale keeps the drawn rect inside the frame (pictureFits, the render worker's check).
    const s = pictureScale(bitmap.width, bitmap.height, width, height);
    const opaque =
      opaquePictures.get(bitmap) === true &&
      pictureFits(bitmap.width, bitmap.height, 0, 0, s, true, width, height);
    const msg: AssetToRender = {
      t: 'content',
      layer: job.layer,
      key: job.key,
      kind: SRC_BITMAP,
      bitmap,
      cueIndex: job.cue,
      what: 'picture',
      job: job.job,
      gen: job.gen,
      ...(role ? { role } : {}),
      ...(s !== 1 ? { scale: s } : {}),
      ...(opaque ? { opaque: true } : {}),
    };
    // Test mode's 'deliver' delay holds the finished picture before the renderer gets it (no cancel reaches it).
    const d = chaos.pictureDelay;
    if (d && d.stage === 'deliver' && d.ms > 0) setTimeout(() => toRender(msg, bitmap), d.ms);
    else {
      bitmaps.transferred([bitmap]);
      port.postMessage(msg, [bitmap]);
    }
  },
  fallback: (job, role, ids, r, settled) => {
    // A live slide job in its layer's chain, as main draws a jump: it answers 'done' (with its generation and job).
    fallbackIds.set(job, ids);
    let go = false;
    // Test mode's fallback delay models a SLOW slide draw, not a hung one: a work event each slice (SLICE_CAP_MS,
    // as the lanes' slice ends) while it is held, so the watchdog's HUNG (no progress for 400 ms) does not judge
    // it. A cancel during it ends the job unstarted (as the lanes drop a queued one).
    const push = (x: Parameters<typeof lanes.push>[0]) => {
      const ms = chaos.fallbackDelay;
      if (!ms) return lanes.push(x);
      const slices = setInterval(() => pictures.progress(job.key), SLICE_CAP_MS);
      setTimeout(() => {
        clearInterval(slices);
        if (r.cancelled) settled();
        else lanes.push(x);
      }, ms);
    };
    push({
      key: job.key,
      chain: `layer ${job.layer}`,
      rank: rankOf(job, role),
      gate: fonts$,
      started: () => {
        go = r.started();
      },
      // Always settled, also when the lanes dropped it before it started (cancelled at its fonts gate or behind its
      // layer's running job): else the queue's entry keeps the one fallback slot and no later fallback ever starts
      // (gate epoch 13, arm J: a GO's fallback cancelled by its picture's flip while its lane waited). A job that
      // gave its slot back (`started()` false) is already waiting again: the queue ignores this settle (GateFix13).
      settled: () => settled(),
      // Test mode's fallback failure (S7d): the draw fails as a failed slide draw does, reported to the link (O12).
      run: (steps) => {
        if (!go) return Promise.resolve();
        if (!chaos.fallbackFail) return run(job, steps, role);
        postError(job, new Error('chaos: fallback failed'));
        return Promise.resolve();
      },
    });
  },
  standIn: (job, meta, r, settled) => {
    // Its own chain (never behind the layer's fallback) and, when live, ahead of every live chain: it runs at the
    // fallback's next slice boundary. It waits for the fonts sent before it, as every text draw.
    let go = false;
    let told = false;
    const tell = (x: StandInResult<ImageBitmap>) => {
      if (told) {
        if (x.ok && 'bitmap' in x) x.bitmap.close();
        return;
      }
      told = true;
      settled(x);
    };
    lanes.push({
      key: meta.key,
      chain: `standin ${meta.layer}`,
      rank: meta.role === 'live' ? RANK.props : RANK.armed,
      gate: fonts$,
      started: () => {
        go = r.started();
      },
      // Always settled, also when the lanes dropped it unstarted: else it keeps the stand-in slot (GateFix13).
      settled: () => tell({ ok: false, cancelled: true }),
      run: async (steps) => {
        if (!go) return;
        try {
          tell(await runStandIn(job, steps));
        } catch (err) {
          if (err instanceof Cancelled) tell({ ok: false, cancelled: true });
          else tell({ ok: false, error: (err as Error).name || 'Error' });
        }
      },
    });
  },
  composite: (job, r, settled) => {
    // B2 (ADR 0018): the live set over the picture file, drawn by the slide path in the picture chain (beside a
    // fallback, never behind it), its content sent or dropped by the queue (`compositeOf`), never by `deliver`.
    // B3 (plan §4.2 fix 5): the draw job's `fontScope` (link-core `pictureFor`) rides along, so the slide path's draw
    // turn runs the composite inside `withFontScope`, as it runs the slide's fallback.
    const slideJob: FallbackJob = { ...job.draw!, key: job.key, layer: job.layer, cueIndex: job.cue };
    let go = false;
    let told = false;
    let startAt = 0;
    const tell = (x: CompositeResult) => {
      if (told) {
        if (x.ok) x.drop();
        return;
      }
      told = true;
      settled(x);
    };
    compositeOf.set(slideJob, {
      gen: job.gen,
      job: job.job,
      sink: (msg, list) =>
        tell({
          ok: true,
          drawStartAt: startAt,
          drawEndAt: monoNow(),
          send: (role) => {
            if (!port) throw new UnavailableError('render port not connected');
            msg.role = role;
            bitmaps.transferred(list);
            port.postMessage(msg, list);
          },
          drop: () => {
            for (const b of list) b.close();
          },
        }),
      fail: (err) =>
        tell({
          ok: false,
          // The name of the failure only: never the slide's text.
          error: (err as Error)?.name || 'Error',
          cause:
            err instanceof MissingError
              ? 'missing'
              : err instanceof UnavailableError
                ? 'unavailable'
                : 'invalid',
        }),
    });
    const push = () =>
      lanes.push({
        key: job.key,
        chain: 'picture',
        rank: isLiveRank(job.rank) ? RANK.live : RANK.armed,
        gate: fonts$,
        started: () => {
          go = r.started();
          if (go) startAt = monoNow();
        },
        // Always settled, also when the lanes dropped it unstarted (GateFix13): it holds no slot for ever.
        settled: () => tell({ ok: false, cancelled: true }),
        run: async (steps) => {
          if (!go) return;
          try {
            await run(slideJob, steps, job.role === 'live' ? 'live' : 'armed');
          } finally {
            // The picture file is drawn into the composite (the content the screen holds): its decoded bitmap, at the
            // window's size (33 MB at 3840), is let go rather than kept in the cache beside it (arm N at 3840 held
            // eight). A composite made again (a late clip slot, a new generation) decodes it again. A file another
            // slide's picture shares (`pictureShared`: a reveal's steps, a song over one still) is kept for the next
            // composite instead, one such file at most: N steps decode it once (perf-2).
            letCompositeFileGo(job.hash, slideJob.pictureShared === true);
          }
          // Not drawn (cancelled at a slice boundary): nothing to send.
          tell({ ok: false, cancelled: true });
        },
      });
    // Test mode's 'decode' delay (the arms' forced window, a slow picture): a composite is pushed that much later, as a
    // B1 picture's decode is (`chaosDecode`); a cancel meanwhile ends it unstarted. None outside test mode.
    const d = chaos.pictureDelay;
    if (d && d.stage === 'decode' && d.ms > 0)
      setTimeout(() => (r.cancelled ? tell({ ok: false, cancelled: true }) : push()), d.ms);
    else push();
  },
  deliverStandIn: (_job, meta, bitmap) => {
    if (!port) throw new UnavailableError('render port not connected');
    const s = pictureScale(bitmap.width, bitmap.height, width, height);
    const msg: AssetToRender = {
      t: 'content',
      layer: meta.layer,
      key: meta.key,
      kind: SRC_BITMAP,
      bitmap,
      cueIndex: meta.cue,
      standIn: { cue: meta.cue },
      what: 'standin',
      job: meta.job,
      gen: meta.gen,
      ...(s !== 1 ? { scale: s } : {}),
    };
    bitmaps.transferred([bitmap]);
    port.postMessage(msg, [bitmap]);
  },
  block,
});
/** The contract ids of the slide jobs drawn as a picture's fallback, echoed by their 'done' (contract D1). */
const fallbackIds = new WeakMap<AssetJob, FallbackFields>();
/**
 * B2: the slide jobs drawn as a composite picture (`PictureJob.draw`): their picture ids (the content says
 * `what: 'picture'`), where the drawn content goes (the picture queue sends it, holds it in an admit window or drops
 * it) and where a failure goes (the picture's report only: no 'error' and no 'done' to the link).
 */
const compositeOf = new WeakMap<
  AssetJob,
  {
    gen: number;
    job: number;
    sink: (msg: AssetToRender, list: ImageBitmap[]) => void;
    fail: (err: unknown) => void;
  }
>();

/**
 * The font loads sent so far, in order: a job waits for those sent before it (text never draws in a fallback
 * for a face that was on its way), a job sent earlier does not.
 */
let fonts$: Promise<unknown> = Promise.resolve();

function post(m: FromAsset): void {
  try {
    linkPort?.postMessage(m);
  } catch {
    /* link gone: it re-arms when it is back */
  }
}

/**
 * A file that could not be read: not cached yet and the hub did not serve it (outage, slow NAS). The link
 * retries it with backoff and never quarantines the cue for it (review 2026-11-04 item 3).
 */
class UnavailableError extends Error {}
/** The hub does not have the file (HTTP 404/410): retried slowly by the link, never a flood of errors. */
class MissingError extends UnavailableError {}

/**
 * How long a read that missed OPFS waits for the link's answer to its `want`: inside the
 * 150 ms picture clock, so a join never turns a would-be hit into a stand-in. No answer (a link without the
 * handler, a restart): the read fetches the file itself.
 */
const JOIN_WAIT_MS = 100;
let wantSeq = 0;
const wantsOut = new Map<number, (hash: string, stored: boolean) => void>();

/** Whether the fill's download of `hash` has just been stored (false: none in flight, failed, no answer, abort). */
function joinFill(hash: string, signal?: AbortSignal): Promise<boolean> {
  if (!linkPort || signal?.aborted) return Promise.resolve(false);
  const n = ++wantSeq;
  return new Promise<boolean>((resolve) => {
    const done = (stored: boolean) => {
      clearTimeout(timer);
      wantsOut.delete(n);
      signal?.removeEventListener('abort', onAbort);
      resolve(stored);
    };
    const onAbort = () => done(false);
    const timer = setTimeout(() => done(false), JOIN_WAIT_MS);
    signal?.addEventListener('abort', onAbort, { once: true });
    wantsOut.set(n, (h, stored) => done(h === hash && stored));
    post({ t: 'want', hash, n });
  });
}

/**
 * A file from OPFS, else the hub. `signal` aborts the hub read (a B1 picture's cancel or read timeout); `maxBytes`
 * refuses a file the hub says is larger without reading it (cause 'invalid', never retried).
 */
async function readFile(
  hash: string,
  o: { signal?: AbortSignal; maxBytes?: number } = {},
): Promise<{ blob: Blob; source: 'opfs' | 'network' }> {
  const b = await store.get(hash).catch(() => undefined);
  if (b && b.size > 0) return { blob: b, source: 'opfs' };
  // Not cached yet: if the link's fill is downloading it, wait for that download (one GET).
  if (await joinFill(hash, o.signal)) {
    const j = await store.get(hash).catch(() => undefined);
    if (j && j.size > 0) return { blob: j, source: 'opfs' };
  }
  if (o.signal?.aborted) throw o.signal.reason;
  // Not cached (fill still running, or not this file yet): read through the hub.
  try {
    const res = await fetch(
      `${apiPrefix}/files/${hash}${token ? `?token=${encodeURIComponent(token)}` : ''}`,
      {
        ...(o.signal ? { signal: o.signal } : {}),
      },
    );
    if (res.status === 404 || res.status === 410)
      throw new MissingError(`file ${hash.slice(0, 8)} missing on the hub (HTTP ${res.status})`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers?.get?.('content-length'));
    if (o.maxBytes && len > o.maxBytes) {
      void res.body?.cancel();
      throw new RefusedPicture(`file ${hash.slice(0, 8)}: too large`);
    }
    return { blob: await res.blob(), source: 'network' };
  } catch (err) {
    if (err instanceof MissingError || err instanceof RefusedPicture) throw err;
    if (o.signal?.aborted) throw o.signal.reason;
    throw new UnavailableError(`file ${hash.slice(0, 8)} unavailable (${(err as Error).message})`);
  }
}

/**
 * The worker's picture decoder (decode.ts): a file read from OPFS or the hub and decoded at its own size
 * (colour profile kept), or a large JPEG only at the part and scale its uses show (crop-aware decode); a
 * target resampled once into an sRGB bitmap of its device size, upscaling included, which the slide copies
 * 1:1 (design/27 §7.1: resampling and colour conversion on every draw cost 4-50 ms per full-slide picture);
 * a source reduced with high quality.
 */
const decoder = createDecoder({
  // Each file's opacity is noted from its first bytes as it is read for decoding (opaque.ts).
  read: async (hash) => {
    const r = await readFile(hash);
    await opaqueFiles.note(hash, r.blob);
    return r;
  },
  createImageBitmap: (...a: unknown[]) =>
    (createImageBitmap as (...b: unknown[]) => Promise<ImageBitmap>)(...a),
  ImageDecoder: typeof ImageDecoder === 'undefined' ? undefined : ImageDecoder,
  rasterSvg: svgFromWindow,
});

/** How long the window may take to draw an SVG for this worker before the decode fails. */
const SVG_WINDOW_MS = 15_000;
let svgSeq = 0;
const svgWaits = new Map<
  number,
  { resolve: (b: ImageBitmap) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
>();

/**
 * Ask the output's window to draw an SVG (decode.ts `rasterSvg`, design/14 "Pictures"): this worker cannot
 * decode one. The answer arrives as a `svgRaster` message on this worker's own port from the window.
 */
function svgFromWindow(hash: string, blob: Blob): Promise<ImageBitmap> {
  const id = ++svgSeq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      svgWaits.delete(id);
      reject(new Error('the window did not draw it in time'));
    }, SVG_WINDOW_MS);
    svgWaits.set(id, { resolve, reject, timer });
    scope.postMessage({ t: 'svgRaster', id, hash, blob } satisfies AssetToMain);
  });
}

/** The window's answer to `svgFromWindow`. */
function onSvgRaster(m: { id: number; bitmap?: ImageBitmap; error?: string }): void {
  bitmaps.received(m.bitmap);
  const w = svgWaits.get(m.id);
  if (!w) {
    m.bitmap?.close();
    return;
  }
  svgWaits.delete(m.id);
  clearTimeout(w.timer);
  if (m.bitmap) w.resolve(m.bitmap);
  else w.reject(new Error(m.error ?? 'the window could not draw it'));
}

/** The decoder as a job uses it: each whole-file decode within the lanes' bound on decodes at once. */
function jobDecoder(steps: Steps): typeof decoder {
  return {
    ...decoder,
    decode: (hash, want) => steps.decode(() => decoder.decode(hash, want)),
    // Track H (H2): a large target prepared in the prepare worker while the window gave this worker a channel to it
    // (the switch on) and it answers; the file is read here (OPFS or the hub, its opacity noted, as for a decode).
    // Sent with the job's rank: the worker runs requests in rank order, and a live job's goes only to an idle worker
    // (else it is prepared here, at its own rank in the lanes, as 0.14.0: review live-1).
    ...(away?.usable
      ? {
          prepareAway: (hash: string, t: PictureTarget) =>
            away?.usable
              ? away.request(
                  readFile(hash, { maxBytes: PICTURE_MAX_BYTES }).then(async (r) => {
                    await opaqueFiles.note(hash, r.blob);
                    return r.blob;
                  }),
                  t,
                  steps.rank,
                )
              : undefined,
        }
      : {}),
  };
}

/**
 * Track H (H2): the prepare worker's client, while the window started one (`init.prepare`); absent: every target is
 * prepared here, as 0.14.0. Bitmaps it hands over are counted as received (test mode's balance).
 */
let away: AwayClient | undefined;
/** Track H (H2): the picture slices this thread ran ('picture-first', 'picture-band'), for test mode's readout. */
const pictureSlices = { first: 0, band: 0 };

function usePreparePort(p: MessagePort): void {
  const client = new AwayClient(p, { onBitmap: (b) => bitmaps.received(b) });
  p.onmessage = (e: MessageEvent<FromPrepare>) => client.onMessage(e.data);
  away = client;
  client.size(width, height);
}

async function loadFonts(list: FontLoad[]): Promise<void> {
  const r = await fonts.sync(list);
  post({ t: 'fonts', loaded: r.loaded, failed: r.failed, ready: r.ready.length ? r.ready : undefined });
}

/**
 * The surface's context, to measure text with before the surface is sized: the layouts it memoises are
 * reused by the draw, which runs on the same context. The surface is 1x1 meanwhile: after a transfer, the
 * first use of a context allocates and clears a new backing of the canvas's size (9 ms at 4K, measured by
 * bench/sprites.ts), which a sprite must not pay for the whole frame.
 */
function measuring(): OffscreenCanvasRenderingContext2D {
  if (!drawTurn) noteOutsideTurn();
  if (!canvas) {
    // A software-backed surface: bitmaps from an accelerated canvas live in this worker's GPU context
    // and turn black on screen the moment this worker dies (found by the chaos e2e). CPU-backed bitmaps
    // belong to whoever holds them, so the render worker keeps its picture through an asset restart.
    canvas = new OffscreenCanvas(1, 1);
    ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) coverage.instrument(ctx);
    fresh = true;
  }
  if (!ctx) throw new Error('2D context unavailable in the asset worker');
  return ctx;
}

/** `measuring()` with the surface shrunk to 1x1 first (between draws). */
function measure(): OffscreenCanvasRenderingContext2D {
  const c = measuring();
  if (canvas!.width !== 1 || canvas!.height !== 1) {
    canvas!.width = 1;
    canvas!.height = 1;
    fresh = true;
  }
  return c;
}

/**
 * The surface at `w` x `h` (the frame, or a tight sprite's rect), clear and untransformed. Resizing clears
 * it; so does a transfer (`take`). A surface whose picture was just taken is transparent already, and
 * clearing it again cost 0.2 ms at 1080p and 1.1 ms at 4K (Chromium 153, software), so it is not cleared.
 */
function surface(w: number, h: number): OffscreenCanvasRenderingContext2D {
  const c = measuring();
  if (canvas!.width !== w || canvas!.height !== h) {
    canvas!.width = w;
    canvas!.height = h;
    fresh = true;
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  if (!fresh) c.clearRect(0, 0, w, h);
  fresh = false;
  return c;
}

/** Sprites drawn again full-frame because their reach was short (logged, not expected; sprite.ts). */
let spriteMisses = 0;

/** Draw one layer as a tight sprite of `reach` (logical px; null: full-frame) in a frame of `out`. */
function sprite(
  reach: Reach,
  scale: number,
  out: { w: number; h: number },
  draw: (c: OffscreenCanvasRenderingContext2D) => void,
): DrawnSprite<ImageBitmap> {
  const d = drawSprite(surface, take, out.w, out.h, spriteRect(reach, scale, out.w, out.h), (c) =>
    draw(c as OffscreenCanvasRenderingContext2D),
  );
  noteMiss(d);
  return d;
}

function noteMiss(d: DrawnSprite<ImageBitmap> | null | undefined): void {
  if (d?.missed && spriteMisses++ < 10)
    console.warn('[ordo asset] a sprite reached past its bounds and was drawn full-frame');
}

/**
 * Decode and prepare the images one cue draws (pictures.ts): one decode per file, within the cue's bitmap
 * budget (design/25 clamps), every bitmap the draw holds pinned until `release`. `uses` are the pictures
 * the draw asks for (`slidePictures`); without them every image is decoded as its source.
 */
async function preload(
  map: Record<string, string>,
  uses: readonly SlidePicture[] | undefined,
  out: { w: number; h: number },
  steps: Steps,
): Promise<{ lookup: ImageLookup; skipped: number; missing: string[]; release: () => void }> {
  const pre = await preloadPictures(images, jobDecoder(steps), map, uses, out, PICTURE_LIMITS, steps);
  // Drawn without the image. One whose file is not there yet is reported so the link re-draws the slide
  // once the file arrives; a corrupt one is not (it would be missing again every time).
  const missing: string[] = [];
  for (const f of pre.failed)
    if (f.error instanceof UnavailableError && !missing.includes(f.hash)) missing.push(f.hash);
  return { lookup: pre.lookup, skipped: pre.skipped, missing, release: pre.release };
}

/** What a slide's frame is split from: the slide (live-clamped) or the slide before the cut (`AssetJob.full`), and its video. */
type FrameJob = {
  slide?: Slide;
  full?: Slide;
  look?: Look;
  video?: { objectId: string };
  /** B3: the presentation whose deck-embedded faces draw the slide (`withFontScope`): its frame is made with them. */
  fontScope?: string;
};

/**
 * The underlay frame split of a job's slide at `scale` (renderer `frame.ts`), undefined for a slide that fits the
 * counts, a look that does not draw it as authored, or `?frame=off`. One function for every path that prepares a
 * slide (the slide job, the late job, the remake, the warm-up), so they all work out the same split and the same
 * frame key. The slide before the cut when the job carries it (`full`), else the live-clamped slide, whose objects
 * the split then shares with the draw. `area` false leaves rule (e) out, for the draw a GO waits for (a live slide
 * job): its late job works the whole split out (`lateUnits`), off the GO's path.
 */
function frameOf(job: FrameJob, scale: number, area = true): FrameSplit | undefined {
  if (drawing.frame === 'off' || drawing.effects === 'base') return undefined;
  const base = job.full ?? (job.slide ? clampSlide(job.slide) : undefined);
  if (!base) return undefined;
  return splitFrame(base, scale, {
    ...(job.look ? { look: job.look } : {}),
    ...(job.video ? { video: { objectId: job.video.objectId } } : {}),
    ...(area ? {} : { area: false }),
  });
}

/**
 * The prepare job of a slide with its frame: the direct part first (its units), the next slide, then the frame's
 * objects in slides of their own (their files, drawers and table layouts), and the frame as a unit made before the
 * slide's own, its pictures from this worker's cache one at a time (`framePictures`). `images` is the job's
 * mediaId to file hash map.
 */
function prepareJobOf(
  job: FrameJob & { nextSlide?: Slide; images?: Record<string, string> },
  split: FrameSplit | undefined,
  scale: number,
  steps: Steps,
): PrepareJob {
  // B3: the steps that measure text (the table layouts) run in the deck's font scope, as the draw does.
  const scope = job.fontScope ? { fontScope: job.fontScope } : {};
  if (!split)
    return {
      slides: jobSlides(job as { slide?: Slide; nextSlide?: Slide }),
      scale,
      look: job.look,
      ...scope,
    };
  const pictures = framePictures({
    cache: images,
    decoder: jobDecoder(steps),
    images: job.images ?? {},
    out: { w: Math.round(LOGICAL_WIDTH * scale), h: Math.round(1080 * scale) },
    steps,
    isMissing: (e) => e instanceof UnavailableError,
    has: async (hash) => {
      const b = await store.get(hash).catch(() => undefined);
      return !!b && b.size > 0;
    },
  });
  return {
    slides: jobSlides({ slide: split.direct, nextSlide: job.nextSlide }, underSlides(split)),
    scale,
    look: job.look,
    // B3 (plan §4.2 fix 5): the frame's text in the deck's faces, as the direct part above it; the key names the scope.
    frame: frameUnit(split, {
      pictures,
      epoch: fontEpoch,
      // Test mode `?frameBudgetMs=` (W46 e2e): the budget a frame is dropped past; FRAME_BUDGET_MS otherwise.
      ...(drawing.frameBudgetMs ? { budgetMs: drawing.frameBudgetMs } : {}),
      ...scope,
    }),
    ...scope,
  };
}

/** `job.images` cut to the pictures the direct part and the next slide draw: the rest are the frame's, made one at a time. */
function directImages(
  all: Record<string, string>,
  direct: Slide,
  nextSlide: Slide | undefined,
): Record<string, string> {
  const want = new Set([...drawnMediaIds(direct), ...(nextSlide ? drawnMediaIds(nextSlide) : [])]);
  const out: Record<string, string> = {};
  for (const [id, hash] of Object.entries(all)) if (want.has(id)) out[id] = hash;
  return out;
}

/**
 * Run the slide prepare steps (prepare/index.ts: the geometry files a slide draws, `ShapeGeom.ref`, design/27
 * §3.1, and those M9 registers) for a slide job, as its pictures are decoded before it is drawn: files read
 * off this thread like a picture's, the synchronous work in the job's turns (`steps`), so a props job never
 * waits for a large file's parse. Returns the hashes not there yet: drawn with their fallback for now, and
 * reported with the missing images, so the link draws the slide again once they are cached.
 */
async function prepare(
  job: FrameJob & { nextSlide?: Slide; images?: Record<string, string> },
  scale: number,
  steps: Steps,
  how?: {
    key: string;
    stop(): boolean;
    area?: boolean;
    live?: boolean;
    composite?: boolean;
    /** The job draws after it (`run`): with `LIVE_BENT_PICTURES_ON`, it holds its transient pictures itself. */
    draws?: boolean;
  },
): Promise<{
  missing: string[];
  units: UnitHold;
  made?: UnitJob;
  split?: FrameSplit;
  transient: string[];
  holder?: TransientPictures;
}> {
  // C2 track M: a job that draws holds the pictures it makes only for its draw (closed by `run` after it).
  const holder = how?.draws && liveBentPictures() ? new TransientPictures() : undefined;
  const host = jobHost(steps, how?.key, how?.live, how?.composite, holder);
  // The geometry units it makes or finds stay pinned until the job lets them go (`keepUnits`).
  const units = holdUnits(host);
  // How it waits for units: absent, as long as `UNIT_WAIT_MS` (prepare/units.ts).
  const made = how ? unitJob(host, { stop: how.stop, afterTurn: turnWait(how.key) }) : undefined;
  try {
    const split = await steps.slice(() => frameOf(job, scale, how?.area !== false), 'frame-split');
    const pj = prepareJobOf(job, split, scale, steps);
    const missing = await prepareSlides(pj, host);
    // A frame made without a picture whose file was not there: reported with the slide's missing pictures, so the
    // link draws the slide again once it is cached (`frame.ready` then makes the frame again).
    if (pj.frame)
      for (const m of frameMissing(pj.frame.key))
        if (!m.startsWith('media:') && !missing.includes(m)) missing.push(m);
    return {
      missing,
      units,
      made,
      ...(split ? { split } : {}),
      transient: host.transient ?? [],
      ...(holder ? { holder } : {}),
    };
  } catch (err) {
    units.release();
    holder?.close();
    // Pictures of heavy bent text made for this job's draw (`transient`) before it was cancelled or failed: its draw
    // never comes, so they are let go here (the cache's share stays the armed jobs').
    for (const k of host.transient ?? []) spriteCache.delete('warp', k);
    throw err;
  }
}

/**
 * A prepare host on a job's lane turns (`steps`). With the job's `key`, a hurried or rushed job (`hurried`, `rushed`)
 * stops a step's bounded wait at once (`PrepareHost.hurried`: the warp painter's), as it stops its units step, and a
 * step's wait is woken by the job's cancel, hurry or rush (`PrepareHost.until`, through `turnWaits`: no polling). A
 * `live` job (D2-1: the cue being taken) never waits at all: it draws with what is ready.
 */
function jobHost(
  steps: Steps,
  key?: string,
  live = false,
  composite = false,
  holder?: TransientPictures,
): PrepareHost {
  return {
    read: async (hash) => (await readFile(hash)).blob,
    slice: (fn) => steps.slice(fn, 'prepare'),
    check: () => steps.check(),
    ...(key !== undefined
      ? {
          hurried: () => live || hurried.has(key) || rushed.has(key),
          until: (p) => untilWoken(key, p),
          pictures: true,
          // Closing round: a slide job that must draw now pictures heavy WordArt in turns of its own and lets the
          // pictures go after its draw; a B2 composite (drawn at each GO) draws it directly (see PrepareHost).
          // C2 track M (`LIVE_BENT_PICTURES_ON`): both hold them in the job's own holder instead (PrepareHost.holder).
          ...(holder ? { holder } : composite ? {} : { transient: [] }),
        }
      : {}),
  };
}

/**
 * Waits for `p` until the job `key` is cancelled, hurried or rushed (`endTurnWaits`): true when `p` settled first.
 * Its wake is let go when `p` settles, so a long job leaves nothing behind.
 */
function untilWoken(key: string, p: Promise<unknown>): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let set = turnWaits.get(key);
    if (!set) turnWaits.set(key, (set = new Set()));
    const waits = set;
    const finish = (settled: boolean) => {
      if (!waits.delete(end)) return;
      if (!waits.size && turnWaits.get(key) === waits) turnWaits.delete(key);
      resolve(settled);
    };
    const end = () => finish(false);
    waits.add(end);
    p.then(
      () => finish(true),
      () => finish(true),
    );
  });
}

/**
 * D2-1, a flat WordArt on screen stays flat: the slide keys whose last draw drew a warped text flat (its painter not
 * loaded yet: a live job never waits for it). A re-draw of such a slide (`AssetJob.refresh`: late units, a picture
 * that arrived late) draws its warps flat again, even once the painter is there, so the text never turns bent while
 * it is shown; the slide's next natural draw (shown or armed again) bends it. Bounded: the oldest key goes first.
 */
const flatShown = new Set<string>();
const FLAT_SHOWN_MAX = 64;

/** The objects a slide job draws (the slide, before the live clamp's cut, and the next slide a look shows). */
function slideJobObjects(job: SlideJob): unknown[] {
  const out: unknown[] = [];
  for (const s of [job.slide, job.full, job.nextSlide])
    if (s && Array.isArray(s.objects)) out.push(...s.objects);
  return out;
}

/** A slide with its texts' warps left out (drawn flat), the same slide when it has none. */
function warpsLeftOut(s: Slide): Slide {
  if (!Array.isArray(s.objects) || !s.objects.some((o) => o.type === 'text' && o.warp !== undefined))
    return s;
  return {
    ...s,
    objects: s.objects.map((o) => {
      if (o.type !== 'text' || o.warp === undefined) return o;
      const { warp: _warp, ...flat } = o;
      return flat;
    }),
  };
}

/** A re-draw of a slide shown with its WordArt flat (`flatShown`): the job with every warp left out. */
function keptFlat(job: SlideJob): SlideJob {
  if (!job.refresh || !flatShown.has(job.key)) return job;
  return {
    ...job,
    slide: warpsLeftOut(job.slide),
    ...(job.full ? { full: warpsLeftOut(job.full) } : {}),
    ...(job.nextSlide ? { nextSlide: warpsLeftOut(job.nextSlide) } : {}),
  };
}

/** A slide job drawn in parts: the job of what lies under them, with everything known about the whole one. */
function splitJob(whole: SlideJob, base: SlideJob): SlideJob {
  const cp = compositeOf.get(whole);
  if (cp) compositeOf.set(base, cp);
  const fb = fallbackIds.get(whole);
  if (fb) fallbackIds.set(base, fb);
  return base;
}

/**
 * Draw a slide's moving parts (design/36) as sprites, each in a turn of its own and drawn whole: a part has no late
 * job. Too many pixels of them together are drawn smaller, all by the same factor.
 */
async function drawMoving(
  job: SlideJob,
  plan: BuildPlan,
  into: BuildPart<ImageBitmap>[],
  steps: Steps,
  frame: { w: number; h: number },
  full: number,
  role: JobRole | undefined,
): Promise<void> {
  let px = 0;
  for (const p of plan.parts)
    px += p.box
      ? Math.min(p.box[2]! * full, frame.w) * Math.min(p.box[3]! * full, frame.h)
      : frame.w * frame.h;
  const q = Math.min(1, Math.sqrt(PARTS_PX_MAX / Math.max(px, 1)));
  const out = q < 1 ? { w: Math.round(frame.w * q), h: Math.round(frame.h * q) } : frame;
  const scale = out.w / LOGICAL_WIDTH;
  const up = full / scale;
  const now = () => role === 'live' || hurried.has(job.key) || rushed.has(job.key);
  for (const p of plan.parts) {
    const part: SlideJob = {
      ...job,
      slide: p.slide,
      nextSlide: undefined,
      video: undefined,
      full: undefined,
    };
    const pass = await slidePass(part, steps, out, scale, {
      stop: now,
      area: false,
      live: true,
      whole: true,
    });
    try {
      await steps.slice(
        () =>
          inDrawTurn(() => {
            const t0 = performance.now();
            const paint = () =>
              withFontScope(job.fontScope, () =>
                now() ? drawWithoutMakingPictures(pass.draw) : pass.draw(),
              );
            const l = p.lines;
            const own = l && withFontScope(job.fontScope, () => lineRect(measure(), l.of, l.from, l.to));
            const { main: m } = pass.holder ? withTransientPictures(pass.holder, paint) : paint();
            const [x, y, w, h] = [m.x * up, m.y * up, m.bitmap.width * up, m.bitmap.height * up];
            const box = p.box ? [...p.box, ...(own ?? [])].map((v) => v * full) : [x, y, w, h];
            into.push({ bitmap: m.bitmap, x, y, w, h, box, fx: p.fx });
            return performance.now() - t0;
          }),
        'draw',
      );
    } finally {
      pass.release();
      pass.holder?.close();
      for (const k of pass.transient) spriteCache.delete('warp', k);
      pass.units?.release();
    }
  }
}

/** After a slide job's synchronous draw: whether it drew a warped text flat (`flatShown`). */
function noteFlat(job: SlideJob): void {
  if (glyphPaintersWanted(slideJobObjects(job)).length) {
    flatShown.delete(job.key);
    flatShown.add(job.key);
    if (flatShown.size > FLAT_SHOWN_MAX) flatShown.delete(flatShown.values().next().value!);
  } else if (!job.refresh) flatShown.delete(job.key);
}

/**
 * Keys of the armed and warm jobs a GO hurried (`hurry`): their units step stops waiting at once (the unit it is
 * making is abandoned at its next turn) and they draw with what is ready. Forgotten when the job ends or is
 * cancelled: the same key sent again later (the operator came back to that cue) waits as any job of its role.
 */
const hurried = new Set<string>();
/**
 * Keys of the armed slide jobs a live job of their layer rushed: a jump to another slide while their cue stays
 * armed (click-to-go on a hidden cue before it; a cue selected, then a GO to the one before it). Each layer is one
 * chain, so the jump's live job would start only once the arm had waited its `UNIT_WAIT_MS`. Their units step
 * stops waiting at once, as a hurried job's, and they draw with what is ready, the rest left to their late job;
 * unlike a hurried job's, their cue is not live: their hold stays on the layer's armed chain and the live slide's
 * late job goes on. Forgotten when the job ends or is cancelled.
 */
const rushed = new Set<string>();
/**
 * Track G (deepen C2): armed slide jobs whose stand-in went to the render worker as armed content, by key: their
 * layer. A GO (`hurry`) to one while it runs sends `liveRole` for it on the render port, so its content there is the
 * live cue's before any later content of this port (`LayerStack.takeLive`). Forgotten when the job ends or is cancelled.
 */
const standInsSent = new Map<string, number>();
/** Armed slide jobs sent, by key: their layer (looked up only while lanes still hold the key). */
const armedSlides = new Map<string, number>();
/** Waits of unit turns (`turnWait`) by job key, ended at once by a hurry, a rush or a cancel. */
const turnWaits = new Map<string, Set<() => void>>();

/**
 * Test mode (`?unitTurnMs=`): each turn of unit making is followed by a wait of that long, so a unit takes a
 * known time to make without holding the thread (the e2e's slow units). Undefined otherwise.
 */
function turnWait(key: string): (() => Promise<void>) | undefined {
  const ms = drawing.unitTurnMs;
  if (!(typeof ms === 'number' && ms > 0)) return undefined;
  return () =>
    new Promise<void>((resolve) => {
      let set = turnWaits.get(key);
      if (!set) turnWaits.set(key, (set = new Set()));
      const waits = set;
      const end = () => {
        clearTimeout(timer);
        waits.delete(end);
        if (!waits.size && turnWaits.get(key) === waits) turnWaits.delete(key);
        resolve();
      };
      const timer = setTimeout(end, ms);
      waits.add(end);
    });
}

function endTurnWaits(keys: Iterable<string>): void {
  for (const k of keys) for (const end of [...(turnWaits.get(k) ?? [])]) end();
}

type SlideJob = Extract<AssetJob, { kind: 'slide' }>;

/**
 * A slide's late job (by slide key, one at a time): the units its draws were made without (a live or hurried job,
 * a re-draw), made in lane jobs of `RANK.late` on one chain. Its layer; the hold it pins what it makes into, the
 * slide's last draw's (`holdInto`: as long as that draw's own units, while the slide is live or armed; a draw of
 * the slide while the late job runs hands its hold on, so a part made after a re-draw is never evicted before the
 * next re-draw copies it); the parts it has still to make (`outstanding`: a draw that leaves more while it runs
 * adds them, `grew`); those made, or found unmakeable, since its last report and when that was; and whether its
 * last report went (`ended`: nothing joins it after). A live job of another slide on the layer drops it: that
 * slide left the screen (shown again, the link draws it again, which starts a new late job).
 *
 * Its hold let go by the layer's chain while it runs (`keepUnits`, repair 4): by the live chain (another slide's
 * hurried arm or fading re-draw, a restart's `units`), its slide left the screen, so it stops at its next turn
 * (`stopped`) and reports its end, the parts it did not make left to the slide's next draw; by the armed chain
 * (the next cue armed), its slide either went live by a GO to its armed cue, which the worker is not told, or left,
 * so it keeps the hold itself (`owns`) until it ends or a draw of the slide takes it over. So what it made is never
 * evicted before a re-draw copies it while it runs, and it never makes a part twice.
 */
type LateJob = {
  layer: number;
  hold: UnitHold;
  /** The prepare host of the lane job running it, whose pins go to `hold`. */
  host?: PrepareHost;
  outstanding: Set<string>;
  grew: boolean;
  fresh: string[];
  last: number;
  ended: boolean;
  /** `hold` is its own (let go by the layer's armed chain): released when it ends or hands it on. */
  owns: boolean;
  /** Its hold was let go by the layer's live chain: its slide left the screen, it makes nothing more. */
  stopped: boolean;
  /** A restart's `units` job not planned yet (`remakeUnits`): a draw of the slide meanwhile replaces it. */
  pending?: boolean;
  /**
   * Its parts are those of a draw cut without rule (e) (a live slide job, `frameOf` `area` false): the job works the
   * whole split out first, off the GO's path, and its parts are that split's (`replan`).
   */
  approx?: Approx;
  /** Track G: its parts are (also) those of a stand-in that is its job's content (`run`, `lateFor`). */
  fromStandIn?: boolean;
};
/** What a draw cut without rule (e) was: its direct part, the frame key of its split and whether the draw copied it. */
type Approx = { slide: Slide; frame?: string; copied: boolean };
const lateJobs = new Map<string, LateJob>();
/** The hold of a restart's `units` job until it is planned: pins nothing. */
const NO_HOLD: UnitHold = { keys: new Set<string>(), release: () => undefined };
/** Drop a late job from `lateJobs` (its lane job is cancelled by the caller): the hold it owns is let go. */
function dropLate(slideKey: string, late: LateJob): void {
  if (lateJobs.get(slideKey) === late) lateJobs.delete(slideKey);
  if (late.owns) {
    late.owns = false;
    late.hold.release();
  }
}
/**
 * Rounds of making one lane job of a late job takes at most (each bounded by `UNIT_WAIT_MS`). While its last round
 * made one of its parts (or found one unmakeable, or a draw added some), the late job goes on in a new lane job,
 * after the late work queued meanwhile (the slide's parts are never left unmade because rounds ran out: repair 3);
 * a round that made none of them ends it. Units it makes again that are not its parts (evicted after it made them)
 * never count (repair 4): so it goes on at most once per part, and every round makes one or ends it.
 */
const LATE_ROUNDS = 4;
const lateKey = (slideKey: string) => `lu|${slideKey}`;

/**
 * One lane job of `late` (see `LateJob`): make its parts in rounds, pinned into its hold, reporting them with
 * `unitsReady` at most once per `REFRESH_FADE_MS` while some remain and after each round, a part found unmakeable
 * as one drawn differently now (renderer units.ts `unitUnmade`: a decoration is then drawn directly). Its last
 * report says `ended` (all made, a round that made none of its parts, stopped, or an error; `left` the parts it did
 * not make), so the link never waits for parts no job makes. A cancelled or replaced job reports nothing. None with
 * `?late=next`: the slide's next draw copies them.
 */
async function lateUnits(job: SlideJob, late: LateJob, scale: number, steps: Steps): Promise<void> {
  // Woken by its cancel (`lateKey`), as its unit turns are; never hurried.
  const host = jobHost(steps, lateKey(job.key));
  late.host = host;
  const fade = (drawing.late ?? LATE_UNIT) === 'fade';
  const { outstanding } = late;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Report the parts ready since the last report; `end`: the late job's last report, also with none. */
  const flush = (end = false) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (late.ended || steps.cancelled) return;
    // Those made meanwhile by another job (an arm, the warm-up) are ready too, and one that could not be made
    // is drawn differently now.
    for (const k of outstanding)
      if (unitCache.has('unit', k) || unitUnmade(k)) {
        outstanding.delete(k);
        late.fresh.push(k);
      }
    const last = end || !outstanding.size;
    if (!late.fresh.length && !last) return;
    late.ended = last;
    if (fade)
      post({
        t: 'unitsReady',
        layer: job.layer,
        slideKey: job.key,
        keys: late.fresh,
        left: outstanding.size,
        ...(last ? { ended: true as const } : {}),
        ...(last && late.stopped && outstanding.size ? { stopped: true as const } : {}),
      });
    late.fresh = [];
    late.last = performance.now();
  };
  unitJob(host, {
    // Stopped (its slide left the screen): the unit it is making is abandoned at its next turn.
    stop: () => late.stopped,
    // A unit whose making failed is not tried again by its late job (one failing slowly would use up each round).
    skip: (k) => unitUnmade(k),
    onUnit: (k) => {
      if (late.ended || !outstanding.delete(k)) return;
      late.fresh.push(k);
      const since = performance.now() - late.last;
      if (!outstanding.size || since >= REFRESH_FADE_MS) flush();
      else timer ??= setTimeout(() => flush(), REFRESH_FADE_MS - since);
    },
    afterTurn: turnWait(lateKey(job.key)),
  });
  /**
   * The parts of the whole split, for a late job whose parts were those of a draw cut without rule (e): the frame
   * and the units of the direct part with it replace those of the cut draw (`late.approx`), the parts left out of
   * the draw for another reason stay. A frame the draw did not copy and that is in the cache is reported now, so
   * the slide is drawn again with it. True when the parts changed. A turn of the lane's of its own (the split is
   * worked out here for the first time: the slide's planning is a turn of the same size).
   */
  const replan = (): Promise<boolean> => steps.slice(replanned, 'replan');
  const replanned = (): boolean => {
    const was = late.approx;
    late.approx = undefined;
    if (!was) return false;
    const split = frameOf(job, scale);
    const slide = split ? split.direct : job.slide;
    if (!slide) return false;
    const have = (k: string) => unitCache.has('unit', k) || unitUnmade(k);
    const fk = split ? frameKey(split, fontEpoch, job.fontScope) : undefined;
    const want = new Set<string>();
    if (fk && !have(fk)) want.add(fk);
    // Track G: the whole split's units already made (a stand-in's parts its job made after it, `fromStandIn`); its
    // frame is reported below as before.
    const made = new Set<string>();
    for (const u of unitsOfSlide(slide, scale, job.look))
      if (u.of !== 'prepared') (have(u.key) ? made : want).add(u.key);
    // Those the cut draw asked for and the whole split does not: the objects below the direct part are the frame's.
    const old = new Set<string>(was.frame ? [was.frame] : []);
    for (const u of unitsOfSlide(was.slide, scale, job.look)) if (u.of !== 'prepared') old.add(u.key);
    let changed = false;
    for (const k of old)
      if (outstanding.has(k) && !want.has(k)) {
        outstanding.delete(k);
        // Track G: a part the stand-in drew as its legacy copy and its job made since is reported, so the re-draw
        // copies it (0.14.0's late jobs drop it with the parts the whole split leaves to the frame).
        if (late.fromStandIn && made.has(k) && !late.fresh.includes(k)) late.fresh.push(k);
        changed = true;
      }
    for (const k of want)
      if (!outstanding.has(k)) {
        outstanding.add(k);
        changed = true;
      }
    if (fk && unitCache.has('unit', fk) && !(was.copied && was.frame === fk)) {
      late.fresh.push(fk);
      changed = true;
    }
    return changed;
  };
  let more = false;
  try {
    let progressed = true;
    const going = () => outstanding.size > 0 && !late.ended && !late.stopped;
    for (
      let round = 0;
      round < LATE_ROUNDS && progressed && !late.ended && !late.stopped && (going() || late.approx);
      round++
    ) {
      // Pinned with the slide's last draw (a draw meanwhile hands its hold on).
      holdInto(host, late.hold);
      late.grew = false;
      // A draw cut without rule (e): its parts are the whole split's first, off the GO's path.
      if (late.approx) {
        late.grew = await replan();
        flush();
        if (!going()) {
          progressed = false;
          break;
        }
      }
      const left0 = outstanding.size;
      await prepareSlides(prepareJobOf(job, frameOf(job, scale), scale, steps), host);
      flush();
      // Only its own parts count: a unit made again after it was evicted is not one (repair 4).
      progressed = outstanding.size < left0 || late.grew;
    }
    more = progressed && going();
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const current = lateJobs.get(job.key) === late;
    if (more && !steps.cancelled && current) pushLate(job, late, scale);
    else {
      // Replaced by a newer late job of the slide (this one stopped): only that one reports.
      if (current) {
        lateJobs.delete(job.key);
        flush(true);
      } else late.ended = true;
      if (late.owns) {
        late.owns = false;
        late.hold.release();
      }
    }
  }
}

function pushLate(job: SlideJob, late: LateJob, scale: number): void {
  push(
    {
      key: lateKey(job.key),
      chain: 'late',
      rank: RANK.late,
      gate: fonts$,
      run: (s) => lateUnits(job, late, scale, s),
    },
    'other',
  );
}

/**
 * The parts a draw of `job` left (`left`; `hold`, that draw's units, before it is kept and the older hold let go):
 * made by its slide's late job, a new one unless one is running, which they join, its units (those made so far
 * with them) pinned into this draw's hold from now on.
 */
function lateFor(
  job: SlideJob,
  left: readonly string[],
  hold: UnitHold,
  approx?: Approx,
  fromStandIn = false,
): void {
  const running = lateJobs.get(job.key);
  // A restart's `units` job not planned yet: this draw does what it would (its parts left go to a late job).
  if (running?.pending) lateJobs.delete(job.key);
  else if (running && !running.ended && !running.stopped) {
    if (running.hold !== hold) {
      const old = running.hold;
      holdKeys(hold, old.keys);
      running.hold = hold;
      if (running.host) holdInto(running.host, hold);
      if (running.owns) {
        running.owns = false;
        old.release();
      }
    }
    for (const k of left)
      if (!running.outstanding.has(k)) {
        running.outstanding.add(k);
        running.grew = true;
      }
    // The parts of a draw cut without rule (e) are worked out again with it at the job's next round.
    if (approx) {
      running.approx = approx;
      running.grew = true;
    }
    if (fromStandIn) running.fromStandIn = true;
    return;
  }
  if (!left.length && !approx) return;
  const late: LateJob = {
    layer: job.layer,
    hold,
    outstanding: new Set(left),
    grew: false,
    fresh: [],
    last: performance.now(),
    ended: false,
    owns: false,
    stopped: false,
    ...(approx ? { approx } : {}),
    ...(fromStandIn ? { fromStandIn: true } : {}),
  };
  lateJobs.set(job.key, late);
  pushLate(job, late, width / LOGICAL_WIDTH);
}

/**
 * `units` (the link, after an asset worker restart, design/14 "Late units"): the renderer holds `job`'s slide,
 * drawn by the worker that went away, with parts left late or made and not drawn in yet. Planned here with what
 * this worker has ready pinned as the layer's hold of `role` (as a draw of it would), the rest made as by a late
 * job and reported; nothing drawn (a re-draw now would draw the parts made before as their stand-ins). Found all
 * made (the warm-up): reported at once, so the link draws it with them.
 *
 * It is the slide's late job (`late`, pending) from the message on, so a live job of another slide on the layer
 * drops it, queued or planning, as any late job (repair 4); a draw of the slide meanwhile replaces it. Planned, it
 * takes the layer's hold of `role` only while no other job took it since the message (`seq`): taken on the live
 * chain, its slide left the screen and nothing is made or kept; on the armed chain, it keeps its hold itself.
 */
async function remakeUnits(
  job: SlideJob,
  role: 'live' | 'armed',
  late: LateJob,
  seq: number,
  steps: Steps,
): Promise<void> {
  const scale = width / LOGICAL_WIDTH;
  const chain = `layer ${job.layer} ${role}`;
  const gone = () => steps.cancelled || lateJobs.get(job.key) !== late;
  if (gone()) return;
  let prep: Awaited<ReturnType<typeof prepare>>;
  try {
    prep = await prepare(job, scale, steps, { key: lateKey(job.key), stop: () => true });
  } catch (err) {
    if (lateJobs.get(job.key) === late) lateJobs.delete(job.key);
    throw err;
  }
  const taken = (heldSeq.get(chain) ?? 0) !== seq;
  if (gone() || (taken && role === 'live')) {
    prep.units.release();
    if (lateJobs.get(job.key) === late) lateJobs.delete(job.key);
    return;
  }
  late.pending = false;
  late.hold = prep.units;
  if (taken) late.owns = true;
  else keepUnits(chain, prep.units);
  const left = prep.made?.left ?? [];
  for (const k of left) late.outstanding.add(k);
  late.fresh = left.length ? [] : [...prep.units.keys];
  late.last = performance.now();
  await lateUnits(job, late, scale, steps);
}

/** The live playlist's units made ahead (`warmUnits`): the list, the next slide, and why it stopped. */
let warmList: { job: WarmUnitsJob; next: number; stopped?: 'full' | 'done' } | undefined;
const WARM_UNITS_KEY = 'warm units';
/** Warm-up stops once the unit cache holds this much (two thirds of it): the rest is the live, armed and late cues'. */
const WARM_UNITS_BYTES = Math.floor((UNIT_CACHE_BYTES * 2) / 3);

/** The warm-up's lane job queued or running and not cancelled (its number), 0 none. */
let warmQueued = 0;
let warmSeq = 0;

/** Queue the warm-up (bulk: it starts once nothing interactive is queued or running). */
/** Start loading the glyph painters the slides' texts need (the WordArt painter), without waiting for it. */
function warmPainters(slides: readonly { slide: Slide }[]): void {
  const objects: unknown[] = [];
  for (const s of slides) if (Array.isArray(s.slide?.objects)) objects.push(...s.slide.objects);
  if (glyphPaintersWanted(objects).length) void loadGlyphPainters(objects);
}

function queueWarmUnits(): void {
  const w = warmList;
  if (!w || w.stopped || drawing.warm === false || warmQueued) return;
  const n = ++warmSeq;
  warmQueued = n;
  push(
    {
      key: WARM_UNITS_KEY,
      chain: WARM_UNITS_KEY,
      rank: RANK.bulk,
      gate: fonts$,
      run: async (s) => {
        try {
          await warmUnits(w, s);
        } finally {
          if (warmQueued === n) warmQueued = 0;
        }
      },
    },
    'warm',
  );
}

/** Stop the warm-up's lane job (it stops at its next turn); `queueWarmUnits` goes on from its slide. */
function stopWarmUnits(): void {
  if (!warmQueued) return;
  warmQueued = 0;
  lanes.cancel([WARM_UNITS_KEY]);
  endTurnWaits([WARM_UNITS_KEY]);
}

/**
 * Make the units of the live playlist's slides, in cue order from the live cue, unpinned, until the unit cache
 * holds `WARM_UNITS_BYTES` (two thirds of it): after each slide, the nearer cues' units are used last, so they
 * are evicted last. A live job cancels this (`onJobMessage`) and it goes on from the slide it was at.
 */
async function warmUnits(w: NonNullable<typeof warmList>, steps: Steps): Promise<void> {
  const scale = width / LOGICAL_WIDTH;
  const full = () => unitCache.bytes('unit') >= WARM_UNITS_BYTES;
  /** Keys warmed so far, nearest cue first. */
  const kept: string[] = [];
  while (w.next < w.job.slides.length && warmList === w) {
    if (full()) {
      w.stopped = 'full';
      break;
    }
    const { cueIndex, slide, images: slideImages, fontScope } = w.job.slides[w.next]!;
    const host = jobHost(steps);
    unitJob(host, { stop: full, afterTurn: turnWait(WARM_UNITS_KEY) });
    // A raw slide is its own uncut one: a crowded slide is split here as its jobs split it (one key for every path).
    const fj = {
      slide,
      full: slide,
      look: w.job.look,
      images: slideImages,
      ...(fontScope ? { fontScope } : {}),
    };
    const split = frameOf(fj, scale);
    await prepareSlides(prepareJobOf(fj, split, scale, steps), host);
    const ready = await steps.slice(() => {
      const plan = unitsOfSlide(split ? split.direct : slide, scale, w.job.look);
      const have = plan.filter((u) => unitCache.has('unit', u.key));
      for (const u of have) kept.push(u.key);
      let made = have.length;
      let units = plan.length;
      if (split) {
        units++;
        const k = frameKey(split, fontEpoch, fontScope);
        if (unitCache.has('unit', k)) {
          made++;
          kept.push(k);
        }
      }
      for (let i = kept.length - 1; i >= 0; i--) unitCache.get('unit', kept[i]!);
      return { units, ready: made };
    }, 'warm-ready');
    w.next++;
    if (w.next >= w.job.slides.length) w.stopped = 'done';
    post({
      t: 'unitsWarmed',
      key: w.job.key,
      cueIndex,
      ...ready,
      ...(w.stopped ? { stopped: w.stopped } : {}),
      unitCacheBytes: unitCache.bytes('unit'),
      unitsMade: unitWork().made,
    });
  }
  if (w.stopped === 'full')
    post({
      t: 'unitsWarmed',
      key: w.job.key,
      cueIndex: w.job.slides[w.next]?.cueIndex ?? -1,
      units: 0,
      ready: 0,
      stopped: 'full',
      unitCacheBytes: unitCache.bytes('unit'),
      unitsMade: unitWork().made,
    });
}

/**
 * The geometry units (prepare/units.ts) held for each layer's last live and armed slide job and for the last warm
 * job: a cue's units stay pinned while it is armed or warmed (made there, so its GO does no unit work), and are
 * let go when the next job of the same kind holds its own.
 */
const heldUnits = new Map<string, UnitHold>();
/** How many holds each chain kept so far (a restart's `units` job takes its chain only while it is unchanged). */
const heldSeq = new Map<string, number>();

/**
 * Keep `hold` as `chain`'s, letting the older one go. A late job still pinning into the older one (`LateJob`): on a
 * layer's live chain it stops (its slide left the screen), on any other it keeps that hold itself until it ends.
 */
function keepUnits(chain: string, hold: UnitHold): void {
  const old = heldUnits.get(chain);
  heldUnits.set(chain, hold);
  heldSeq.set(chain, (heldSeq.get(chain) ?? 0) + 1);
  if (!old || old === hold) return;
  const live = chain.endsWith(' live');
  for (const [k, late] of lateJobs) {
    if (late.hold !== old || late.ended || late.stopped || late.owns) continue;
    if (live) {
      late.stopped = true;
      endTurnWaits([lateKey(k)]);
    } else {
      late.owns = true;
      return;
    }
  }
  old.release();
}

/** Missing families a 'done' message reports: as many as the link keeps (FromAsset, protocol health). */
const MAX_FONT_FALLBACKS = 20;
/** Characters without a face a 'done' message reports. */
const MAX_UNCOVERED = 32;

function fontFallbacks(job: AssetJob): string[] | undefined {
  const missing = jobFontFamilies(job, { fallbacks: false }).filter(
    (f) => !fonts.isLoaded(f) && !FALLBACK_FAMILIES.has(f),
  );
  return missing.length ? missing.slice(0, MAX_FONT_FALLBACKS) : undefined;
}

/** What an SRC_SCENE answer carries besides its base bitmap (design/27 §7.2). */
type SceneParts = {
  over: DrawnSprite<ImageBitmap> | null;
  plane: Float32Array;
  videoSlot: number;
  videoGen: number;
};

/**
 * The moving side of a generated background's still (design/32): the motion worker's slot over the whole frame,
 * fitted as the still is (`cover`), so its first picture lies exactly on the still.
 */
function motionParts(m: { slot: number; gen: number }, scale: number): SceneParts {
  const plane = new Float32Array(PLANE_FLOATS);
  const box = { x: 0, y: 0, w: LOGICAL_WIDTH, h: LOGICAL_HEIGHT, rotation: 0 };
  encodePlane({ box, fit: 'cover' }, scale, MOTION_WIDTH, MOTION_HEIGHT, plane);
  return { over: null, plane, videoSlot: m.slot, videoGen: m.gen };
}

/** The surface's picture; the surface is left transparent for the next draw. */
function take(): ImageBitmap {
  const b = canvas!.transferToImageBitmap();
  fresh = true;
  return b;
}

/**
 * A slide job with `video` (design/27 §7.2, SCENE.md item E): the base (objects up to the playing one,
 * with its poster, and the upper ones that stay clear of the video) and the over (upper objects that
 * overlap it), split by `splitScene` with measured text bounds, and the plane from the object's box, crop,
 * flips, rotation, mask and opacity at this output's scale with the clip's size. Base and over draw the
 * pictures `preload` prepared for the whole slide (`slidePictures`), asked for with the same targets as the
 * slide drawn as one bitmap, and pinned until both are drawn; the poster's size, for a clip of unknown size,
 * comes from the source its prepared bitmap was made from (`sourceSize`). Undefined when the slide is not
 * a scene (a lyric-only or hidden look, the object is gone): it is then one bitmap with the poster, as
 * before. Base and over are each a tight sprite of what they draw (`rasterSceneSprites`).
 */
function sceneParts(
  job: Extract<AssetJob, { kind: 'slide' }>,
  out: { w: number; h: number },
  scale: number,
  lookup: ImageLookup,
  late: ((key: string) => void) | undefined,
  under?: UnderFrame,
): (SceneParts & { base: DrawnSprite<ImageBitmap> }) | undefined {
  const v = job.video;
  if (!v) return undefined;
  const opts = {
    nextSlide: job.nextSlide,
    isSong: job.isSong,
    presentationKind: job.presentationKind,
    clip: { w: v.w, h: v.h },
    ...(late ? { late } : {}),
    // The underlay frame is below the video: the scene's base takes it, never its over.
    ...(under ? { under } : {}),
  };
  const frame = { width: out.w, height: out.h };
  const s = rasterSceneSprites(
    measure(),
    surface,
    take,
    frame,
    job.slide,
    job.look,
    scale,
    lookup,
    v.objectId,
    opts,
  );
  noteMiss(s?.base);
  noteMiss(s?.over);
  return s && { base: s.base, over: s.over, plane: s.plane, videoSlot: v.slot, videoGen: v.gen };
}

/**
 * A layer drawn: its picture (a tight sprite or full-frame), whether that full-frame picture is opaque, and
 * for a scene the over and the plane.
 */
type Drawn = {
  main: DrawnSprite<ImageBitmap>;
  opaque?: boolean;
  scene?: SceneParts;
};

/**
 * A job's synchronous draw, from measuring its reach to the picture taken (the draw calls are rastered by
 * `transferToImageBitmap`): its time on the worker's thread, which health reports as `rasterMs`
 * (design/27 §13), and the text it drew, for `coverage`.
 */
type DrawTiming = { ms: number; text: ReturnType<GlyphCoverage['end']> | null };

function timed<T>(d: DrawTiming, fn: () => T): T {
  const t = performance.now();
  coverage.begin();
  try {
    return fn();
  } finally {
    d.text = coverage.end();
    d.ms += performance.now() - t;
  }
}

/**
 * A slide job's work up to its draw: its prepare steps (geometry files; a masked picture prepared with its mask's
 * paths; the slide's reach and drawing budget worked out with them; then its geometry units, pinned, waiting for them
 * until `how.stop`), its pictures preloaded, and the draw. `how.area` false: cut by the counts alone (no rule (e): its
 * late job works the rest out, `lateUnits`); `how.live`: the cue being taken (D2-1: no step waits at all). Shared by
 * a slide job's one pass and, for a cold armed slide (track G, `armStandIn`), its stand-in's. What it holds (units,
 * pictures, transient WordArt pictures) is the caller's to let go once it resolves; a pass that fails lets it go.
 */
type SlidePass = {
  draw: () => Drawn;
  units: UnitHold;
  made: UnitJob | undefined;
  /** The bent texts' pictures a job that must draw now made only to bound its draw turn: let go after it. */
  transient: readonly string[];
  /** C2 track M: the same, held by the job itself (`LIVE_BENT_PICTURES_ON`): closed after the draw turn. */
  holder: TransientPictures | undefined;
  /** The slide it draws: its direct part when the slide has an underlay frame. */
  drawn: Slide;
  /** A draw cut without rule (e): its late job works the whole split out (`lateUnits`). */
  approx: Approx | undefined;
  release: () => void;
  skipped: number;
  missing: string[];
  /**
   * Units the raster left out until they are made (C2b, `SlideDrawOptions.late`: a decoration past DECOR_SPRITE drawn
   * at once is one task of up to about 115 ms at 3840), filled by the draw: they go to the late job and fade in. With
   * `?late=next` nothing fades in, so nothing is left out: such a decoration is drawn at once (repair 3).
   */
  leftOut: string[];
};

async function slidePass(
  job: SlideJob,
  steps: Steps,
  out: { w: number; h: number },
  scale: number,
  how: { stop(): boolean; area: boolean; live: boolean /** Leave nothing to a late job. */; whole?: boolean },
): Promise<SlidePass> {
  const leftOut: string[] = [];
  const late =
    !how.whole && (drawing.late ?? LATE_UNIT) === 'fade'
      ? (key: string) => {
          if (!leftOut.includes(key)) leftOut.push(key);
        }
      : undefined;
  const prep = await prepare(job, scale, steps, {
    key: job.key,
    stop: how.stop,
    area: how.area,
    live: how.live,
    composite: compositeOf.has(job),
    draws: true,
  });
  // The preload, once made: released here if a turn after it is cancelled (its pins are the draw's to release).
  let pres: { release(): void } | undefined;
  try {
    const geoms = prep.missing;
    // A slide with an underlay frame (`frame.ts`) is drawn as its direct part, the frame copied under it: the
    // frame's pictures are the frame's (one at a time), the preload holds the direct part's.
    const split = prep.split;
    const sj: SlideJob = split
      ? { ...job, slide: split.direct, images: directImages(job.images, split.direct, job.nextSlide) }
      : job;
    const under = split ? underFrame(split, fontEpoch, job.fontScope) : undefined;
    let approx: Approx | undefined;
    if (!how.area && (split || unitsOfSlide(sj.slide, scale, sj.look).length)) {
      const fk = split ? frameKey(split, fontEpoch, job.fontScope) : undefined;
      approx = {
        slide: sj.slide,
        ...(fk ? { frame: fk } : {}),
        copied: !!fk && !(prep.made?.left ?? []).includes(fk),
      };
    }
    const pre = await preload(sj.images, slidePictures(sj.slide, { scale, look: sj.look }), out, steps);
    pres = pre;
    const opts = {
      nextSlide: sj.nextSlide,
      isSong: sj.isSong,
      presentationKind: sj.presentationKind,
      ...(late ? { late } : {}),
      ...(under ? { under } : {}),
    };
    // Deepen round 2 (d2-MEM item 3, `EFFECTS_AHEAD_ON`): each picture's effect layers made in a turn of its own,
    // where the draw below will ask for them (its sprite's rect), so the draw turn (a hurried GO's) copies them.
    // A scene (a playing video) draws other sprites: not made ahead.
    if (!sj.video) {
      let at: WarmTarget | undefined;
      const target = (): WarmTarget =>
        (at ??= inDrawTurn(() => {
          const r = spriteRect(
            slideReach(measure(), sj.slide, { scale, look: sj.look, ...opts }),
            scale,
            out.w,
            out.h,
          );
          return r ? { w: r.w, h: r.h, x: r.x, y: r.y } : { w: out.w, h: out.h };
        }));
      for (const warm of pictureEffectWarmers(sj.slide, sj.look, scale, pre.lookup, target))
        await steps.slice(warm, 'picture-effects');
      // d/svc 5 (`CHARTS_AHEAD_ON`, `?charts=inturn` off): each chart laid out in a turn of its own; the draw paints.
      for (const warm of chartWarmers(sj.slide, scale, chartScratch)) await steps.slice(warm, 'chart-layout');
    }
    const draw = (): Drawn => {
      const scene = sceneParts(sj, out, scale, pre.lookup, late, under);
      if (scene) return { main: scene.base, scene };
      const reach = slideReach(measure(), sj.slide, { scale, look: sj.look, ...opts });
      return {
        main: sprite(reach, scale, out, (c) => rasterSlide(c, sj.slide, sj.look, scale, pre.lookup, opts)),
      };
    };
    return {
      draw,
      units: prep.units,
      made: prep.made,
      transient: prep.transient,
      holder: prep.holder,
      drawn: sj.slide,
      approx,
      release: pre.release,
      skipped: pre.skipped,
      missing: geoms.length ? [...pre.missing, ...geoms] : pre.missing,
      leftOut,
    };
  } catch (err) {
    pres?.release();
    prep.units.release();
    for (const k of prep.transient) spriteCache.delete('warp', k);
    prep.holder?.close();
    throw err;
  }
}

/**
 * Track G (`GO_ARM_STANDIN`, off with `?arm=wait`): whether an armed slide job draws and sends a stand-in before
 * its units (`run`). Not a composite (drawn at each GO), a B1 picture's fallback, a re-draw, nor a job a GO or a
 * rush already took (it draws at once as it is).
 */
function armStandIn(job: SlideJob, role: JobRole | undefined): boolean {
  return (
    GO_ARM_STANDIN &&
    drawing.arm !== 'wait' &&
    (role ?? 'armed') === 'armed' &&
    !job.refresh &&
    !job.moves &&
    !compositeOf.has(job) &&
    !fallbackIds.has(job) &&
    !hurried.has(job.key) &&
    !rushed.has(job.key)
  );
}

/**
 * Track G: whether an armed slide's plan copies a unit (or its underlay frame) not in the cache: cold, it sends a
 * stand-in first; warm (the warm-up or an earlier job made them all), it is drawn once as before. Worked out as the
 * units step's `left` is, from the slide as authored (a shape whose geometry is not read yet may plan no unit: the
 * slide is then drawn once, 0.14.0's path).
 */
function coldArm(job: SlideJob, scale: number): boolean {
  const have = (k: string) => unitCache.has('unit', k) || unitUnmade(k);
  const split = frameOf(job, scale);
  if (split && !have(frameKey(split, fontEpoch, job.fontScope))) return true;
  return unitsOfSlide(split ? split.direct : job.slide, scale, job.look).some(
    (u) => u.of !== 'prepared' && !have(u.key),
  );
}

/**
 * Draw a job in its lane (`steps`): pictures are read and decoded off this thread and prepared in turns,
 * then the layer is measured, drawn as a sprite, taken and sent in one turn. Every size is the one the job
 * started with, so a resize arriving meanwhile cannot mix two. A cancelled job (`Cancelled`) sends nothing.
 *
 * Track G (design/14 "Late units", `armStandIn`): a cold armed slide first draws and sends a stand-in, as a live job
 * would (no unit waits, cut by the counts, no WordArt picture made in its draw), then makes its units and sends its
 * full copy (the same key, role armed: a silent swap in the render stacks). A GO (`hurry`) or a rush after the
 * stand-in was sent draws nothing more: the stand-in is the job's content, and every unit it drew as a legacy copy
 * goes to its late job (made since or not), so its parts fade in as a hurried job's do.
 */
async function run(job: AssetJob, steps: Steps, role?: JobRole): Promise<void> {
  const t0 = performance.now();
  // C2 track M (spec-M §3.3b): with the switch, a WordArt picture the sprite cache refuses is closed after its copy.
  setCloseRefusedPictures(liveBentPictures());
  let build: BuildPlan | null = null;
  if (job.kind === 'slide') {
    const own = job;
    job = keptFlat(job);
    build = own.moves ? planBuild(job.slide) : null;
    if (build) job = splitJob(own, { ...job, slide: build.base });
  }
  const w = width;
  const h = height;
  const out = { w, h };
  const scale = w / LOGICAL_WIDTH;
  let skipped = 0;
  let missing: string[] = [];
  let release: (() => void) | undefined;
  let units: UnitHold | undefined;
  let unitsMade: UnitJob | undefined;
  /** The bent texts' pictures a job that must draw now made only to bound its draw turn: let go after it. */
  let transient: readonly string[] = [];
  /** C2 track M: the same, held by the job itself (`LIVE_BENT_PICTURES_ON`): closed after the draw turn. */
  let holder: TransientPictures | undefined;
  /** The slide a slide job draws: its direct part when the slide has an underlay frame. */
  let drawn: Slide | undefined;
  /** A draw cut without rule (e): its late job works the whole split out (`lateUnits`). */
  let approx: Approx | undefined;
  /** Units the raster left out until they are made (`SlidePass.leftOut`). */
  let leftOut: string[] = [];
  /** Track G: the stand-in this job sent (its draw, its units' hold, what it left to a late job). */
  let standIn:
    | {
        ms: number;
        timing: DrawTiming;
        made: ReturnType<typeof effectsMade> | undefined;
        left: string[];
        approx: Approx | undefined;
        drawn: Slide;
        skipped: number;
        missing: string[];
      }
    | undefined;
  /** The stand-in's units, pinned until a later hold has them (let go in `finally` otherwise). */
  let standInHold: UnitHold | undefined;
  /** Track G: a GO or a rush came after the stand-in was sent: it is the job's content, nothing more is drawn. */
  let standInFinal = false;
  /** The slide's moving parts, drawn before it (design/36); null once they are sent with it. */
  let parts: BuildPart<ImageBitmap>[] | null = null;
  /** d/svc 4b: a jump's stand-in was sent: the full copy follows as a refresh that fades in (`jumpFullCopy`). */
  let jumped = false;
  try {
    let draw: () => Drawn;
    if (job.kind === 'slide') {
      const sj = job;
      if (build) {
        parts = [];
        await drawMoving(sj, build, parts, steps, out, scale, role);
      }
      // d/svc 4b (`JUMP_STANDIN_ON`, `?jump=whole` off): a GO to a cold cue sends its text and colours first, in one
      // slice with no picture read, as the live content; its full copy below fades in over it.
      if (
        jumpStandIn(
          {
            kind: 'slide',
            role,
            refresh: !!sj.refresh,
            // A slide whose objects come and go has no quick copy: it would show what has not come up yet.
            composite: compositeOf.has(sj) || !!sj.moves,
            fallback: fallbackIds.has(sj),
            cold: true,
          },
          drawing,
        ) &&
        (await steps.slice(() => coldArm(sj, scale), 'jump-check'))
      ) {
        await steps.slice(
          () =>
            inDrawTurn(() => {
              // The part the full copy draws at once (a slide past the counts: its top objects, not the live
              // clamp's bottom cut), d/svc deepen 2: the live draw's split, rule (e) left out (svc-d2-standin-area).
              const { slide, empty } = standInSlide(
                jumpStandInSlide(sj.slide, (area) => frameOf(sj, scale, area)),
              );
              if (empty) return 0;
              const opts = { isSong: sj.isSong, presentationKind: sj.presentationKind };
              // Measured and painted with the deck's embedded faces, as the full copy that fades in over it
              // and the armed stand-in are (review live-7): the text never changes face or wrapping at the fade.
              const d: Drawn = withFontScope(sj.fontScope, () => {
                const reach = slideReach(measure(), slide, { scale, look: sj.look, ...opts });
                return {
                  main: sprite(reach, scale, out, (c) =>
                    rasterSlide(c, slide, sj.look, scale, NO_IMAGES, opts),
                  ),
                };
              });
              jumped = true;
              return deliver(sj, d, t0, 'live');
            }),
          'jump-standin',
        );
        // Test mode `?standinHoldMs=` (stand-in 3b e2e): the full copy waits, so the stand-in stays the live content.
        if (jumped && drawing.standinHoldMs) await new Promise((r) => setTimeout(r, drawing.standinHoldMs));
      }
      if (armStandIn(sj, role) && (await steps.slice(() => coldArm(sj, scale), 'arm-check'))) {
        const p = await slidePass(sj, steps, out, scale, { stop: () => true, area: false, live: true });
        standInHold = p.units;
        release = p.release;
        transient = p.transient;
        holder = p.holder;
        const timing: DrawTiming = { ms: 0, text: null };
        let made: ReturnType<typeof effectsMade> | undefined;
        const ms = await steps.slice(
          () =>
            inDrawTurn(() => {
              const before = effectWork();
              // Drawn as a live job's: the WordArt pictures made ahead copied, none made inline.
              const paint = () =>
                withFontScope(sj.fontScope, () => timed(timing, () => drawWithoutMakingPictures(p.draw)));
              // C2 track M: the draw copies the pictures its job holds; they are closed once it is taken (below).
              const d = holder ? withTransientPictures(holder, paint) : paint();
              noteFlat(sj);
              made = effectsMade(before, effectWork(), scale);
              release?.();
              release = undefined;
              // Armed, unless a GO took the job while its stand-in was prepared (then it is the GO's content).
              const as = contentRole(sj, role);
              const sent = deliver(sj, d, t0, as);
              if (as === 'armed') standInsSent.set(sj.key, sj.layer);
              holder?.close();
              return sent;
            }),
          'draw',
        );
        for (const k of transient) spriteCache.delete('warp', k);
        transient = [];
        holder?.close();
        holder = undefined;
        const left = [...(p.made?.left ?? [])];
        for (const k of p.leftOut) if (!left.includes(k)) left.push(k);
        standIn = {
          ms,
          timing,
          made,
          left,
          approx: p.approx,
          drawn: p.drawn,
          skipped: p.skipped,
          missing: p.missing,
        };
        standInFinal = hurried.has(sj.key) || rushed.has(sj.key);
      }
      if (standInFinal) {
        draw = () => {
          throw new Error('a stand-in that is the content is not drawn again');
        };
      } else {
        // Only an armed job waits for its units, until its cue goes live (`hurry`); a live job and a re-draw never
        // do. A live job is cut by the counts alone (no rule (e): its late job works the rest out, `lateUnits`).
        const waits = (role ?? 'armed') === 'armed';
        const p = await slidePass(sj, steps, out, scale, {
          stop: () => !waits || hurried.has(sj.key) || rushed.has(sj.key),
          area: role !== 'live',
          live: role === 'live',
        });
        units = p.units;
        unitsMade = p.made;
        transient = p.transient;
        holder = p.holder;
        drawn = p.drawn;
        approx = p.approx;
        release = p.release;
        skipped = p.skipped;
        missing = p.missing;
        leftOut = p.leftOut;
        draw = p.draw;
      }
    } else if (job.kind === 'image') {
      const img = await sourcePicture(images, jobDecoder(steps), job.hash, out, steps);
      release = img.release;
      const moving = job.motion ? motionParts(job.motion, scale) : undefined;
      draw = () => ({
        scene: moving,
        main: sprite(imageReach(img.bitmap, job.fit), scale, out, (c) =>
          rasterImage(c, img.bitmap, job.fit, scale),
        ),
        // A cover or stretch fit of a file without transparency fills the frame opaquely.
        opaque: job.fit !== 'contain' && opaqueFiles.opaque(job.hash) && coversFrame(scale, w, h),
      });
    } else if (job.kind === 'lowerThird') {
      draw = () => {
        const reach = lowerThirdReach(measure(), job.text, job.look, scale);
        return { main: sprite(reach, scale, out, (c) => rasterLowerThird(c, job.text, job.look, scale)) };
      };
    } else {
      const pre = await preload(job.images, undefined, out, steps);
      release = pre.release;
      draw = () => {
        const reach = propsReach(measure(), job.model, scale);
        return {
          main: sprite(reach, scale, out, (c) =>
            rasterProps(c, job.model, scale, pre.lookup, job.look.clearColor),
          ),
          // The logo's backdrop is the clear colour over the whole frame.
          opaque: !!job.model.logo && opaqueColor(job.look.clearColor) && coversFrame(scale, w, h),
        };
      };
    }
    // Measured, drawn, taken and sent in one turn: nothing can cancel it half-way.
    let timing: DrawTiming = { ms: 0, text: null };
    let made: ReturnType<typeof effectsMade> | undefined;
    const composite = compositeOf.has(job);
    const sliceMs = standInFinal
      ? 0
      : await steps.slice(
          () =>
            inDrawTurn(() => {
              // Track G: a GO or a rush came after the stand-in was sent (checked in the draw's own turn, so none can
              // come between): the stand-in is the content, nothing more is drawn.
              if (standIn && (hurried.has(job.key) || rushed.has(job.key))) {
                standInFinal = true;
                release?.();
                release = undefined;
                return 0;
              }
              const turnAt = testMode && composite ? performance.now() : 0;
              const before = effectWork();
              // B3: a slide of a deck with embedded faces measures and draws with them (its synchronous turn only).
              // perf-4: a draw that must be done now (live, hurried, rushed) copies the WordArt pictures made ahead but
              // makes none inline: an object without one is drawn directly.
              const now = role === 'live' || hurried.has(job.key) || rushed.has(job.key);
              const paint = () =>
                withFontScope(job.kind === 'slide' ? job.fontScope : undefined, () =>
                  timed(timing, now ? () => drawWithoutMakingPictures(draw) : draw),
                );
              // C2 track M: the draw copies the pictures its job holds; they are closed once it is taken (below).
              const d = holder ? withTransientPictures(holder, paint) : paint();
              // D2-1: whether its WordArt was drawn flat, read in the same turn as the draw (a painter can land between
              // turns): its re-draws keep it so while it is shown (`flatShown`).
              if (job.kind === 'slide') noteFlat(job);
              // The effect sprites this draw had to make (none when they were cached): content, not the computer.
              made = effectsMade(before, effectWork(), scale);
              release?.();
              release = undefined;
              const sent = deliver(jumped ? jumpFullCopy(job) : job, d, t0, contentRole(job, role), parts);
              parts = null;
              // Taken (the content's bitmap holds its pixels): the job's transient pictures are let go in this turn.
              holder?.close();
              if (turnAt) {
                if (compositeDraws.length >= COMPOSITE_DRAWS_KEPT) compositeDraws.shift();
                compositeDraws.push(performance.now() - turnAt);
              }
              return sent;
              // One turn on the shared canvas by design: never split while `canvas` is shared (O1); the
              // turn checks that it leaves nothing on it (`inDrawTurn`).
            }),
          'draw',
        );
    let ms = sliceMs;
    // The units it was drawn without (their legacy copies drawn, or left out by the raster): made by its late
    // job, pinned with its own (handed on before the layer's older hold is let go).
    let left: string[];
    if (standIn && standInFinal) {
      // The stand-in is the content: its draw is the job's, every unit it drew as a legacy copy is a late part (made
      // since or not), pinned with the units the job found or made after it.
      ({ ms, timing, made, approx, drawn, skipped, missing } = standIn);
      left = [...standIn.left];
      if (units && standInHold) {
        holdKeys(units, standInHold.keys);
        standInHold.release();
      } else units = standInHold;
      standInHold = undefined;
    } else {
      left = [...(unitsMade?.left ?? [])];
      for (const k of leftOut) if (!left.includes(k)) left.push(k);
    }
    // Drawn: its units stay pinned while it is its layer's last job of its role (live or armed): a hurried job's
    // cue is live, and a re-draw's is live when it fades in (`refreshFadeMs`), else armed.
    const held =
      role === 'late'
        ? job.kind === 'slide' && job.refreshFadeMs
          ? 'live'
          : 'armed'
        : hurried.has(job.key)
          ? 'live'
          : (role ?? 'armed');
    const hold = units;
    // B2: a composite holds no layer's units and has no late job (its units are let go below once it is drawn).
    if (!compositeOf.has(job)) {
      if (hold && job.kind === 'slide') lateFor(job, left, hold, approx, standInFinal);
      if (units && job.kind === 'slide') keepUnits(`layer ${job.layer} ${held}`, units);
      units = undefined;
    }
    // The stand-in's units, now that the full copy's hold has them.
    standInHold?.release();
    standInHold = undefined;
    // A slide whose content is past the raster budget by its drawing estimate (memoised by the draw, with the
    // effect sprites it made): health reports its time apart from the alarm's.
    const heavy =
      job.kind === 'slide' &&
      heavySlide({ ...slideJobCost(drawn ?? job.slide, job.look), effectsMade: made }, w, h);
    // The picture is on its way: its text is probed for coverage in slices of their own, so a props job can
    // run between them, and the job is reported done (a cancel meanwhile only skips the probe).
    let uncovered = '';
    try {
      uncovered = await probeCoverage(timing, steps);
    } catch (err) {
      if (!(err instanceof Cancelled)) throw err;
    }
    done(job, ms, timing, steps, skipped, missing, uncovered, heavy, left.length);
  } catch (err) {
    if (err instanceof Cancelled) return;
    postError(job, err);
  } finally {
    release?.();
    units?.release();
    standInHold?.release();
    for (const p of (parts as BuildPart<ImageBitmap>[] | null) ?? []) p.bitmap.close();
    for (const k of transient) spriteCache.delete('warp', k);
    holder?.close();
    hurried.delete(job.key);
    rushed.delete(job.key);
    standInsSent.delete(job.key);
  }
}

/** Characters probed per slice for coverage (about 1.5 ms for new Han characters on this container). */
const PROBE_CHARS = 32;
/** Probe slices per job at most; what is left is probed in the last one. */
const PROBE_SLICES = 256;

/**
 * The characters of a job's text no face covers, probed in slices of PROBE_CHARS after it was sent. Nothing
 * has a verdict before the blank face has loaded (once, as the worker starts): a job drawn before then waits
 * for it, so its characters are still reported; a blank face that could not load reports nothing.
 */
async function probeCoverage(timing: DrawTiming, steps: Steps): Promise<string> {
  const text = timing.text;
  if (!text?.size) return '';
  if (!(await blank.loaded)) return '';
  // Characters seen before have their verdicts: lookups only, no slice.
  if (coverage.probeSome(text, 0)) return coverage.misses(text, MAX_UNCOVERED);
  for (let i = 0; i < PROBE_SLICES; i++)
    if (await steps.slice(() => coverage.probeSome(text, PROBE_CHARS), 'probe')) break;
  return steps.slice(() => coverage.misses(text, MAX_UNCOVERED), 'probe-misses');
}

/**
 * O84 (Q198): the role a drawn job's content carries to the render worker's stacks: 'live' for the live cue's job, a
 * hurried one (its cue went live while it ran) and a re-draw that fades in over the live copy; 'armed' otherwise (the
 * same rule as the layer's hold of its units, `run`).
 */
function contentRole(job: AssetJob, role: JobRole | undefined): ContentRole {
  if (role === 'live' || hurried.has(job.key)) return 'live';
  if (role === 'late') return job.kind === 'slide' && job.refreshFadeMs ? 'live' : 'armed';
  return 'armed';
}

/** Send a drawn job to the render worker; returns the job's time from its start to the send. */
function deliver(
  job: AssetJob,
  d: Drawn,
  t0: number,
  role: ContentRole,
  parts: BuildPart<ImageBitmap>[] | null = null,
): number {
  const { main, scene } = d;
  const bitmap = main.bitmap;
  const over = scene?.over?.bitmap ?? null;
  const cueIndex = job.kind === 'slide' ? job.cueIndex : job.kind === 'image' ? job.cueIndex : undefined;
  const msg: AssetToRender = {
    t: 'content',
    layer: job.layer,
    key: job.key,
    kind: scene ? SRC_SCENE : SRC_BITMAP,
    bitmap,
    cueIndex,
    refresh: job.kind === 'slide' || job.kind === 'image' ? job.refresh : undefined,
    role,
  };
  if (job.kind === 'slide' && job.refresh && job.refreshFadeMs) msg.refreshFadeMs = job.refreshFadeMs;
  // B1: a picture's fallback says so (its `what`, job and generation: pictureHeld and the flip ring echo them).
  const fb = fallbackIds.get(job);
  if (fb) {
    msg.what = 'fallback';
    msg.job = fb.job;
    msg.gen = fb.gen;
  }
  // B2: a composite picture is the picture's content (its ids); the picture queue sends it (`compositeOf`).
  const cp = compositeOf.get(job);
  if (cp) {
    msg.what = 'picture';
    msg.job = cp.job;
    msg.gen = cp.gen;
  }
  if (main.tight) {
    msg.x = main.x;
    msg.y = main.y;
  } else if (d.opaque) msg.opaque = true;
  if (scene) {
    msg.over = over;
    if (scene.over?.tight) {
      msg.overX = scene.over.x;
      msg.overY = scene.over.y;
    }
    msg.plane = scene.plane;
    msg.videoSlot = scene.videoSlot;
    msg.videoGen = scene.videoGen;
  }
  const list = over ? [bitmap, over] : [bitmap];
  if (parts) {
    msg.parts = parts;
    for (const p of parts) list.push(p.bitmap);
  }
  if (cp) {
    cp.sink(msg, list);
    return performance.now() - t0;
  }
  if (!port) {
    for (const b of list) b.close();
    throw new UnavailableError('render port not connected');
  }
  bitmaps.transferred(list);
  port.postMessage(msg, list);
  return performance.now() - t0;
}

/**
 * Say to the link that a job failed. A picture's fallback echoes its generation and job number (O12: the link counts
 * and logs a failed fallback draw; without them it could not tell it from another job of the same key).
 */
function postError(job: AssetJob, err: unknown): void {
  const cp = compositeOf.get(job);
  if (cp) {
    cp.fail(err);
    return;
  }
  const d = err instanceof DecodeError ? err : undefined;
  const ids = fallbackIds.get(job);
  post({
    t: 'error',
    layer: job.layer,
    key: job.key,
    error: (err as Error).message || String(err),
    hash: d?.hash,
    source: d?.source,
    cause:
      err instanceof MissingError ? 'missing' : err instanceof UnavailableError ? 'unavailable' : 'invalid',
    ...(ids ? { gen: ids.gen, job: ids.job } : {}),
  });
}

/** Say to the link that a job was sent, with its lane timing and the characters no face covers. */
function done(
  job: AssetJob,
  ms: number,
  timing: DrawTiming,
  steps: Steps,
  skipped: number,
  missing: string[],
  uncovered: string,
  heavy: boolean,
  unitsLeft = 0,
): void {
  // B2: a composite reports through its picture report (the queue), never a 'done' of its own.
  if (compositeOf.has(job)) return;
  const t = steps.timing();
  post({
    t: 'done',
    layer: job.layer,
    key: job.key,
    // B1: a fallback's generation and job number, echoed (the link discards a result of another generation).
    ...(fallbackIds.has(job) ? { gen: fallbackIds.get(job)!.gen, job: fallbackIds.get(job)!.job } : {}),
    ms,
    rasterMs: round(timing.ms),
    heavy: heavy || undefined,
    fontFallbacks: fontFallbacks(job),
    uncovered: uncovered || undefined,
    skippedImages: skipped || undefined,
    missingImages: missing.length ? missing : undefined,
    lane: t.lane,
    waitMs: round(t.waitMs),
    busyMs: round(t.busyMs),
    longestMs: round(t.longestMs),
    // B1 slice cap (Q128 a, O1): the longest slice's step, the slices over SLICE_CAP_MS, and the beat timer's worst
    // lateness since the last report (the thread's longest stretch without a yield; measurements, never a kill).
    ...(t.longestLabel ? { longestLabel: t.longestLabel } : {}),
    ...(t.overCap ? { overCap: t.overCap } : {}),
    lateMs: round(pictures.takeLateness()),
    ...(canvasOutsideTurn ? { canvasOutsideTurn } : {}),
    unitsLeft: unitsLeft || undefined,
    unitsMade: unitWork().made,
    unitCacheBytes: unitCache.bytes('unit'),
    ...framesTelemetry(),
  });
}

/** The underlay frames' counts for a `done` message: absent while this worker has made, dropped or held none. */
function framesTelemetry(): { frames?: { made: number; over: number; workBytes: number } } {
  const f = frameStats();
  const workBytes = frameWorkBytes();
  return f.made || f.over || workBytes ? { frames: { made: f.made, over: f.over, workBytes } } : {};
}

const round = (ms: number) => Math.round(ms * 100) / 100;

/**
 * Bulk work (design/27 §7.5): prepare the pictures of the cue after the armed one into the cache, as its
 * slide job will ask for them, so that arming it after the next GO only draws. Failures are left to that
 * job, which reports them.
 */
async function warmUp(wj: WarmJob, steps: Steps): Promise<void> {
  const t0 = performance.now();
  const out = { w: width, h: height };
  const scale = out.w / LOGICAL_WIDTH;
  let decodes = 0;
  if (wj.slide) {
    // Its prepare steps first, as its slide job runs them: a masked picture is prepared cut to its mask, and
    // its geometry units are made and stay pinned until the next warm job (arming it then makes none). A GO to
    // its cue meanwhile stops its waiting (`hurry`): the live job draws at once and its late job goes on.
    const prep = await prepare(wj, scale, steps, { key: wj.key, stop: () => hurried.has(wj.key) });
    keepUnits('warm', prep.units);
    // The direct part's pictures are the cue's; a frame's are made one at a time inside the step above.
    const direct = prep.split ? prep.split.direct : wj.slide;
    const pre = await preloadPictures(
      images,
      jobDecoder(steps),
      prep.split ? directImages(wj.images, direct, wj.nextSlide) : wj.images,
      slidePictures(direct, { scale, look: wj.look }),
      out,
      PICTURE_LIMITS,
      steps,
    );
    decodes += pre.decodes;
    pre.release();
  }
  for (const hash of wj.sources ?? []) {
    steps.check();
    const cached = images.has(hash);
    try {
      (await sourcePicture(images, jobDecoder(steps), hash, out, steps)).release();
      if (!cached) decodes++;
    } catch (err) {
      if (err instanceof Cancelled) throw err;
    }
  }
  const t = steps.timing();
  post({
    t: 'warmed',
    key: wj.key,
    ms: round(performance.now() - t0),
    waitMs: round(t.waitMs),
    busyMs: round(t.busyMs),
    longestMs: round(t.longestMs),
    decodes,
  });
}

/** A job's rank in the lanes: props first, then the live cue's layers, then the armed cue's, then re-draws. */
function rankOf(job: AssetJob, role: JobRole | undefined): number {
  if (job.kind === 'props') return RANK.props;
  return role === 'live' ? RANK.live : role === 'late' ? RANK.late : RANK.armed;
}

function onJobMessage(m: ToAsset): void {
  switch (m.t) {
    case 'fonts': {
      const list = m.fonts;
      fonts$ = fonts$.then(
        () => loadFonts(list),
        () => loadFonts(list),
      );
      fonts$.catch((err) => console.error('[ordo asset] fonts', err));
      return;
    }
    case 'job': {
      const job = m.job;
      if (m.role === 'live') {
        // The slides this layer showed before left the screen: their late units are not made now.
        const gone: string[] = [];
        for (const [k, l] of lateJobs)
          if (l.layer === job.layer && k !== job.key) {
            dropLate(k, l);
            gone.push(lateKey(k));
          }
        if (gone.length) {
          lanes.cancel(gone);
          endTurnWaits(gone);
        }
        // A GO stops the warm-up: it goes on once the live work is done (bulk waits for it).
        if (warmQueued) {
          stopWarmUnits();
          queueWarmUnits();
        }
        // A jump while another cue of the layer stays armed: the armed job it would start after stops waiting for
        // units (`rushed`), so the jump is drawn within a unit turn, not after the arm's UNIT_WAIT_MS.
        const pending = new Set(Object.values(lanes.keys()).flat());
        for (const k of armedSlides.keys()) if (!pending.has(k)) armedSlides.delete(k);
        const rush = lanes
          .ahead(`layer ${job.layer}`, RANK.live)
          .filter((k) => k !== job.key && armedSlides.get(k) === job.layer);
        for (const k of rush) rushed.add(k);
        endTurnWaits(rush);
      }
      if (job.kind === 'slide' && (m.role ?? 'armed') === 'armed') armedSlides.set(job.key, job.layer);
      // B1: a picture's fallback (`fallback` ids) waits in the picture queue by its rank (picture-decode.ts).
      if (m.fallback && job.kind === 'slide') {
        pictures.fallback(job, m.role ?? 'live', m.fallback);
        return;
      }
      // Each layer is a chain: its content reaches the renderer in the order its stacks expect.
      push(
        {
          key: job.key,
          chain: `layer ${job.layer}`,
          rank: rankOf(job, m.role),
          gate: fonts$,
          run: (steps) => run(job, steps, m.role),
        },
        job.kind === 'slide' ? 'slide' : job.kind === 'image' ? 'image' : 'other',
      );
      return;
    }
    case 'warm': {
      const wj = m.warm;
      push(
        {
          key: wj.key,
          chain: 'warm',
          rank: RANK.bulk,
          gate: fonts$,
          run: (s) => warmUp(wj, s).finally(() => hurried.delete(wj.key)),
        },
        'warm',
      );
      return;
    }
    case 'warmUnits':
      // D2-1 warm-up: a live playlist with WordArt loads its painter now, so its cues are rarely drawn flat for want
      // of it (a live job never waits for it). Code only; nothing is drawn.
      warmPainters(m.warm.slides);
      warmList = { job: m.warm, next: 0 };
      stopWarmUnits();
      queueWarmUnits();
      return;
    case 'units': {
      // After an asset worker restart: a held slide's parts made again before it is drawn again.
      const job = m.job;
      const running = lateJobs.get(job.key);
      if (job.kind !== 'slide' || (running && !running.ended && !running.stopped)) return;
      // Its slide's late job from now on (pending until planned): a live job of another slide drops it.
      const late: LateJob = {
        layer: job.layer,
        hold: NO_HOLD,
        outstanding: new Set(),
        grew: false,
        fresh: [],
        last: performance.now(),
        ended: false,
        owns: false,
        stopped: false,
        pending: true,
      };
      lateJobs.set(job.key, late);
      const role = m.role;
      const seq = heldSeq.get(`layer ${job.layer} ${role}`) ?? 0;
      push(
        {
          key: lateKey(job.key),
          chain: 'late',
          rank: RANK.late,
          gate: fonts$,
          run: (s) => remakeUnits(job, role, late, seq, s),
        },
        'other',
      );
      return;
    }
    case 'hurry': {
      // Only jobs still queued or running: a hurry that arrives after its job is forgotten.
      const pending = new Set(Object.values(lanes.keys()).flat());
      const keys = m.keys.filter((k) => pending.has(k));
      for (const k of keys) {
        hurried.add(k);
        // Track G (deepen C2): its stand-in, already on the render worker as armed content, is the GO's now.
        const layer = standInsSent.get(k);
        if (layer !== undefined && port) {
          standInsSent.delete(k);
          port.postMessage({ t: 'liveRole', layer, key: k } satisfies AssetLiveRole);
        }
      }
      endTurnWaits(keys);
      return;
    }
    case 'cancel':
      pictures.cancel(m.keys);
      lanes.cancel(m.keys);
      endTurnWaits(m.keys);
      for (const k of m.keys) {
        hurried.delete(k);
        rushed.delete(k);
        standInsSent.delete(k);
      }
      return;
    case 'prune':
      images.prune(new Set(m.keep));
      return;
    // B1 pictures (picture-decode.ts): a picture job, the heartbeat and spans, and test mode's stall.
    case 'picture':
      pictures.picture(m.job);
      return;
    case 'watch':
      pictures.watch(m.gen, m.beatMs, m.sliceMs);
      return;
    case 'wanted':
      wantsOut.get(m.n)?.(m.hash, m.stored);
      return;
    case 'standIn':
      pictures.standIn(m.job, m.meta);
      return;
    case 'rerank':
      pictures.rerank(m.items);
      return;
    case 'admit':
      pictures.admit(m.goAt, m.windowMs, m.go);
      return;
    case 'ping':
      // The watchdog's ping (Q146): answered at this turn with a pong; reading it at all proves the thread turns.
      pictures.ping(m.gen, m.seq);
      return;
    // Main-thread messages (scope.onmessage handles them): named so that a new member fails the build here.
    // `stall` and `chaos` are the host's chaos hooks (test mode only): never honoured from the link port.
    case 'stall':
    case 'chaos':
    case 'bitmapCounts':
    case 'init':
    case 'ports':
    case 'resize':
    case 'svgRaster':
    case 'prepareGone':
      return;
    default:
      unhandled(m);
      return;
  }
}

/** The output's drawing switches (`init`). */
function applyDrawing(d: DrawingSwitches): void {
  drawing = {
    ...(d.late === 'next' || d.late === 'fade' ? { late: d.late } : {}),
    ...(d.warm === false ? { warm: false } : {}),
    ...(d.effects === 'base' ? { effects: 'base' as const } : {}),
    ...(d.frame === 'off' ? { frame: 'off' as const } : {}),
    ...(d.arm === 'wait' ? { arm: 'wait' as const } : {}),
    ...(d.standin === 'gpu' ? { standin: 'gpu' as const } : {}),
    ...(d.jump === 'whole' || d.jump === 'standin' ? { jump: d.jump } : {}),
    ...(d.charts === 'inturn' ? { charts: 'inturn' as const } : {}),
    ...(typeof d.unitTurnMs === 'number' && d.unitTurnMs > 0
      ? { unitTurnMs: Math.min(d.unitTurnMs, 5000) }
      : {}),
    ...(typeof d.frameBudgetMs === 'number' && d.frameBudgetMs > 0
      ? { frameBudgetMs: Math.min(d.frameBudgetMs, 60_000) }
      : {}),
    ...(typeof d.standinHoldMs === 'number' && d.standinHoldMs > 0
      ? { standinHoldMs: Math.min(d.standinHoldMs, 10_000) }
      : {}),
  };
  if (drawing.warm === false) stopWarmUnits();
  // C6: `?effects=base` draws effects and decorations as 62a1c3a did (geometry units only); each init sets it.
  setEffectUnits(drawing.effects !== 'base');
  // `?frame=off` draws a slide past a count cut as before the underlay frame; `?effects=base` promises 62a1c3a's drawing.
  setFrames(drawing.frame !== 'off' && drawing.effects !== 'base');
  // d/svc 5: `?charts=inturn` lays charts out in the draw turn (0.15.0).
  setChartsAhead(drawing.charts !== 'inturn');
}

/** The page's test mode (`init`): gates the `stall` chaos hook. */
let testMode = false;

/** C2 track M, test mode: the B2 composites' draw turns (ms), the last `COMPOSITE_DRAWS_KEPT`. */
const compositeDraws: number[] = [];
const COMPOSITE_DRAWS_KEPT = 1024;

/** Test mode's detail beside the bitmap counters (`AssetDetail`, C2 track M). */
function assetDetail(): AssetDetail {
  const s = spriteCache.stats() ?? { evicted: {}, refused: 0, highWater: 0 };
  const d = [...compositeDraws].sort((a, b) => a - b);
  const q = (f: number) => (d.length ? d[Math.min(d.length - 1, Math.floor(f * d.length))]! : 0);
  return {
    sprites: { ...s, bytes: spriteCache.bytes() },
    warp: warpPictureCounts(),
    composites: { n: d.length, p50: q(0.5), p95: q(0.95), max: d.at(-1) ?? 0 },
  };
}

scope.onmessage = (ev) => {
  const m = ev.data;
  if (isControl(m)) return;
  switch (m.t) {
    case 'init':
      if (m.port) port = m.port;
      width = m.width;
      height = m.height;
      token = m.token;
      apiPrefix = m.apiPrefix;
      applyDrawing(m.drawing ?? {});
      testMode = m.testMode === true;
      if (testMode && bitmaps === noCount)
        bitmaps = installBitmapCounter(globalThis as unknown as CounterGlobals);
      // Track H (H2): a channel to the prepare worker only while the window's switch is on; without one, none.
      if (m.prepare) usePreparePort(m.prepare);
      else away = undefined;
      // C2 track M: test mode counts the sprite cache's evictions too (production counts nothing), and takes
      // `?bent=` (`drawing.liveBent`) over LIVE_BENT_PICTURES_ON.
      if (testMode) spriteCache.countStats();
      if (testMode && typeof m.drawing?.liveBent === 'boolean') setLiveBentPictures(m.drawing.liveBent);
      return;
    case 'bitmapCounts':
      // Test mode's readout: the counters and the bitmaps the caches hold, counted from the caches (the bent texts'
      // pictures among them: bitmaps of the sprite cache's 'warp' share, B3 WordArt).
      scope.postMessage({
        t: 'bitmapCounts',
        id: m.id,
        counts: bitmaps.counts(),
        cached: images.size + unitCache.count('unit') + spriteCache.count('warp'),
        ...(away ? { away: { ...away.stats } } : {}),
        pictureSlices: { ...pictureSlices },
        ...(testMode ? { detail: assetDetail() } : {}),
      } satisfies AssetToMain);
      return;
    case 'stall':
      // Test mode's chaos hook (host.ts stallAsset, the watchdog's e2e): only from the main thread, only in test mode.
      if (testMode) pictures.stall(m.ms);
      return;
    case 'chaos':
      // The e2e arms' picture hooks: only from the main thread, only in test mode.
      if (testMode) {
        const { t: _t, ...hooks } = m;
        chaos = { ...chaos, ...hooks };
      }
      return;
    case 'ports':
      // Only the channels whose other end restarted come (wire-plan.ts): a fresh asset worker gets both; after a
      // render restart only `render` comes, and the link channel (its jobs in flight) stays.
      try {
        if (m.render) port?.close();
        if (m.link) linkPort?.close();
      } catch {
        /* closed */
      }
      if (m.render) port = m.render;
      if (m.link) {
        linkPort = m.link;
        linkPort.onmessage = (e: MessageEvent<ToAsset>) => onJobMessage(e.data);
      }
      // The switches this worker draws with, for the link's diagnostics.
      post({ t: 'drawing', switches: drawing });
      return;
    case 'resize':
      width = m.width;
      height = m.height;
      away?.size(width, height);
      return;
    case 'prepareGone':
      // Review live-1: the window saw the prepare worker die; what waits on it falls back now, not after 2 s.
      away?.gone();
      return;
    case 'svgRaster':
      onSvgRaster(m);
      return;
    default:
      onJobMessage(m);
  }
};
