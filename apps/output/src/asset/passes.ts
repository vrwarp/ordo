/** One draw of a slide, whole or as the parts of a moving scene. */
import {
  type AssetJob,
  type DrawnSprite,
  glyphPaintersWanted,
  withFontScope,
  type ImageLookup,
  type JobRole,
  type UnderFrame,
  drawWithoutMakingPictures,
  encodePlane,
  PLANE_FLOATS,
  rasterSceneSprites,
  rasterSlide,
  slidePictures,
  slideReach,
  pictureEffectWarmers,
  chartWarmers,
  type WarmTarget,
  type BuildPart,
  type BuildPlan,
  PARTS_PX_MAX,
  lineRect,
  spriteCache,
  spriteRect,
} from '@ordo/renderer';
import { frameKey, underFrame } from '@ordo/renderer/frame.ts';
import { GO_ARM_STANDIN } from '@ordo/renderer/stacks.ts';
import { unitCache, unitsOfSlide, unitUnmade } from '@ordo/renderer/units.ts';
import { LOGICAL_HEIGHT, LOGICAL_WIDTH, type Slide } from '@ordo/domain';
import { MOTION_HEIGHT, MOTION_WIDTH } from '@ordo/renderer/motion/size.ts';
import { LATE_UNIT } from '../late.ts';
import type { Steps } from '../lanes.ts';
import { type TransientPictures, withTransientPictures } from '@ordo/renderer/text/pictures.ts';
import type { UnitHold, UnitJob } from '../prepare/units.ts';
import { fontEpoch } from './fonts.ts';
import { directImages, frameOf, noteMiss, preload, prepare, sprite } from './frames.ts';
import { compositeOf, fallbackIds } from './kept.ts';
import type { Approx } from './late.ts';
import { state, type SlideJob } from './state.ts';
import { chartScratch, inDrawTurn, measure, surface, take } from './surface.ts';
import { hurried, rushed } from './waits.ts';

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
export function keptFlat(job: SlideJob): SlideJob {
  if (!job.refresh || !flatShown.has(job.key)) return job;
  return {
    ...job,
    slide: warpsLeftOut(job.slide),
    ...(job.full ? { full: warpsLeftOut(job.full) } : {}),
    ...(job.nextSlide ? { nextSlide: warpsLeftOut(job.nextSlide) } : {}),
  };
}

/** A slide job drawn in parts: the job of what lies under them, with everything known about the whole one. */
export function splitJob(whole: SlideJob, base: SlideJob): SlideJob {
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
export async function drawMoving(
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
export function noteFlat(job: SlideJob): void {
  if (glyphPaintersWanted(slideJobObjects(job)).length) {
    flatShown.delete(job.key);
    flatShown.add(job.key);
    if (flatShown.size > FLAT_SHOWN_MAX) flatShown.delete(flatShown.values().next().value!);
  } else if (!job.refresh) flatShown.delete(job.key);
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
export function motionParts(m: { slot: number; gen: number }, scale: number): SceneParts {
  const plane = new Float32Array(PLANE_FLOATS);
  const box = { x: 0, y: 0, w: LOGICAL_WIDTH, h: LOGICAL_HEIGHT, rotation: 0 };
  encodePlane({ box, fit: 'cover' }, scale, MOTION_WIDTH, MOTION_HEIGHT, plane);
  return { over: null, plane, videoSlot: m.slot, videoGen: m.gen };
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
export type Drawn = {
  main: DrawnSprite<ImageBitmap>;
  opaque?: boolean;
  scene?: SceneParts;
};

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

export async function slidePass(
  job: SlideJob,
  steps: Steps,
  out: { w: number; h: number },
  scale: number,
  how: { stop(): boolean; area: boolean; live: boolean /** Leave nothing to a late job. */; whole?: boolean },
): Promise<SlidePass> {
  const leftOut: string[] = [];
  const late =
    !how.whole && (state.drawing.late ?? LATE_UNIT) === 'fade'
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
export function armStandIn(job: SlideJob, role: JobRole | undefined): boolean {
  return (
    GO_ARM_STANDIN &&
    state.drawing.arm !== 'wait' &&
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
export function coldArm(job: SlideJob, scale: number): boolean {
  const have = (k: string) => unitCache.has('unit', k) || unitUnmade(k);
  const split = frameOf(job, scale);
  if (split && !have(frameKey(split, fontEpoch, job.fontScope))) return true;
  return unitsOfSlide(split ? split.direct : job.slide, scale, job.look).some(
    (u) => u.of !== 'prepared' && !have(u.key),
  );
}
