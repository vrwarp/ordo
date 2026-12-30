/** What a draw needs first: its pictures, its underlay frame and its units. */
import {
  type DrawnSprite,
  type ImageLookup,
  type SlidePicture,
  type Reach,
  clampSlide,
  drawSprite,
  spriteCache,
  spriteRect,
} from '@ordo/renderer';
import { type FrameSplit, frameMissing, frameUnit, splitFrame, underSlides } from '@ordo/renderer/frame.ts';
import { drawnMediaIds, LOGICAL_WIDTH, type Look, type Slide } from '@ordo/domain';
import type { Steps } from '../lanes.ts';
import { PICTURE_LIMITS, preloadPictures } from '../pictures.ts';
import { jobSlides, type PrepareHost, type PrepareJob, prepareSlides } from '../prepare/index.ts';
import { TransientPictures } from '@ordo/renderer/text/pictures.ts';
import { liveBentPictures } from '../live-bent.ts';
import { framePictures } from '../prepare/frame.ts';
import { holdUnits, type UnitHold, type UnitJob, unitJob } from '../prepare/units.ts';
import { jobDecoder, readFile } from './files.ts';
import { fontEpoch } from './fonts.ts';
import { UnavailableError, images } from './kept.ts';
import { state, store } from './state.ts';
import { surface, take } from './surface.ts';
import { hurried, rushed, turnWait, untilWoken } from './waits.ts';

/** Sprites drawn again full-frame because their reach was short (logged, not expected; sprite.ts). */
let spriteMisses = 0;

/** Draw one layer as a tight sprite of `reach` (logical px; null: full-frame) in a frame of `out`. */
export function sprite(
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

export function noteMiss(d: DrawnSprite<ImageBitmap> | null | undefined): void {
  if (d?.missed && spriteMisses++ < 10)
    console.warn('[ordo asset] a sprite reached past its bounds and was drawn full-frame');
}

/**
 * Decode and prepare the images one cue draws (pictures.ts): one decode per file, within the cue's bitmap
 * budget (design/25 clamps), every bitmap the draw holds pinned until `release`. `uses` are the pictures
 * the draw asks for (`slidePictures`); without them every image is decoded as its source.
 */
export async function preload(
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
export function frameOf(job: FrameJob, scale: number, area = true): FrameSplit | undefined {
  if (state.drawing.frame === 'off' || state.drawing.effects === 'base') return undefined;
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
export function prepareJobOf(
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
      ...(state.drawing.frameBudgetMs ? { budgetMs: state.drawing.frameBudgetMs } : {}),
      ...scope,
    }),
    ...scope,
  };
}

/** `job.images` cut to the pictures the direct part and the next slide draw: the rest are the frame's, made one at a time. */
export function directImages(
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
export async function prepare(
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
export function jobHost(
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
