/** One job from its start to its answer. */
import {
  type AssetJob,
  type AssetDetail,
  type AssetToRender,
  withFontScope,
  type ContentRole,
  type JobRole,
  SRC_BITMAP,
  SRC_SCENE,
  type WarmJob,
  coversFrame,
  drawWithoutMakingPictures,
  effectsMade,
  effectWork,
  heavySlide,
  imageReach,
  lowerThirdReach,
  opaqueColor,
  propsReach,
  rasterImage,
  rasterLowerThird,
  rasterProps,
  rasterSlide,
  slideJobCost,
  slidePictures,
  slideReach,
  type BuildPart,
  type BuildPlan,
  planBuild,
  spriteCache,
} from '@ordo/renderer';
import { bannerPlace } from '@ordo/renderer/banner.ts';
import { frameStats, frameWorkBytes } from '@ordo/renderer/frame.ts';
import { unitCache, unitWork } from '@ordo/renderer/units.ts';
import { LOGICAL_WIDTH, type Slide, standInSlide } from '@ordo/domain';
import { DecodeError } from '../decode.ts';
import { Cancelled, type Steps } from '../lanes.ts';
import { jumpFullCopy, jumpStandIn, jumpStandInSlide } from '../jump-standin.ts';
import { PICTURE_LIMITS, preloadPictures, sourcePicture } from '../pictures.ts';
import {
  setCloseRefusedPictures,
  type TransientPictures,
  warpPictureCounts,
  withTransientPictures,
} from '@ordo/renderer/text/pictures.ts';
import { liveBentPictures } from '../live-bent.ts';
import { holdKeys, type UnitHold, type UnitJob } from '../prepare/units.ts';
import { jobDecoder } from './files.ts';
import { fontFallbacks, probeCoverage } from './fonts.ts';
import { directImages, frameOf, preload, prepare, sprite } from './frames.ts';
import {
  MissingError,
  NO_IMAGES,
  UnavailableError,
  compositeOf,
  fallbackIds,
  images,
  opaqueFiles,
} from './kept.ts';
import { lateFor, type Approx } from './late.ts';
import {
  armStandIn,
  coldArm,
  drawMoving,
  keptFlat,
  motionParts,
  noteFlat,
  slidePass,
  splitJob,
  type Drawn,
} from './passes.ts';
import { pictures } from './pictures.ts';
import { post, state } from './state.ts';
import { canvasOutsideTurn, inDrawTurn, measure, timed, type DrawTiming } from './surface.ts';
import { hurried, keepUnits, rushed, standInsSent } from './waits.ts';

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
export async function run(job: AssetJob, steps: Steps, role?: JobRole): Promise<void> {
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
  const w = state.width;
  const h = state.height;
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
          state.drawing,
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
        if (jumped && state.drawing.standinHoldMs)
          await new Promise((r) => setTimeout(r, state.drawing.standinHoldMs));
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
        const place = bannerPlace(measure(), job.text, job.look, scale, job.words);
        const reach = lowerThirdReach(measure(), job.text, job.look, scale, place);
        return {
          main: sprite(reach, scale, out, (c) => rasterLowerThird(c, job.text, job.look, scale, place)),
        };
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
              const turnAt = state.testMode && composite ? performance.now() : 0;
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
  if (!state.port) {
    for (const b of list) b.close();
    throw new UnavailableError('render port not connected');
  }
  state.bitmaps.transferred(list);
  state.port.postMessage(msg, list);
  return performance.now() - t0;
}

/**
 * Say to the link that a job failed. A picture's fallback echoes its generation and job number (O12: the link counts
 * and logs a failed fallback draw; without them it could not tell it from another job of the same key).
 */
export function postError(job: AssetJob, err: unknown): void {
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
export async function warmUp(wj: WarmJob, steps: Steps): Promise<void> {
  const t0 = performance.now();
  const out = { w: state.width, h: state.height };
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

/** C2 track M, test mode: the B2 composites' draw turns (ms), the last `COMPOSITE_DRAWS_KEPT`. */
const compositeDraws: number[] = [];
const COMPOSITE_DRAWS_KEPT = 1024;

/** Test mode's detail beside the bitmap counters (`AssetDetail`, C2 track M). */
export function assetDetail(): AssetDetail {
  const s = spriteCache.stats() ?? { evicted: {}, refused: 0, highWater: 0 };
  const d = [...compositeDraws].sort((a, b) => a - b);
  const q = (f: number) => (d.length ? d[Math.min(d.length - 1, Math.floor(f * d.length))]! : 0);
  return {
    sprites: { ...s, bytes: spriteCache.bytes() },
    warp: warpPictureCounts(),
    composites: { n: d.length, p50: q(0.5), p95: q(0.95), max: d.at(-1) ?? 0 },
  };
}
