import {
  drawnDecorRefs,
  drawnGeomRefs,
  GEOM_FILE_MAX_BYTES,
  isGeomFileRef,
  type Look,
  type Slide,
} from '@ordo/domain';
import {
  collectWarpPictures,
  glyphPaintersWarmable,
  loadShapeDrawers,
  prepareTextPictures,
  readDecorFiles,
  readGeomFiles,
  shapeDrawersWanted,
  textPicturesWanted,
  warmGlyphPainters,
  withFontScope,
} from '@ordo/renderer';
import type { FrameUnit } from '@ordo/renderer/units.ts';
import { type TransientPictures, withTransientPictures } from '@ordo/renderer/text/pictures.ts';

/*
 * The slide prepare steps (design/27 M9 render-seams): what a worker reads, decodes or lays out before it
 * draws a slide synchronously, besides its pictures. The outputs' asset worker runs them in a job's lane
 * turns (design/27 §7.5), the operator's thumbnail worker at once, both through this registry, so a slide
 * draws the same in both. Steps run in order and each says which files it found missing: the asset worker
 * reports them with the missing pictures, and the link draws the slide again once they are cached.
 *
 * Built in: the drawers of the M9 object kinds a slide holds (loaded per kind, `shapeDrawers`), the geometry
 * files (`ShapeGeom.ref`, M6 round 2) and the decoration files (`DecorData.ref`, M9: read into the renderer's
 * small decoration-file store, which reading never loads the decoration drawer's own module for). M9 registers
 * its own (tables laid out in 8 ms slices, warp faces, vector pictures). A step reads only through its host and never from a
 * deck string as a key; it must not throw for a file that is missing or bad (a throw is a failed job), only
 * for a cancelled job (`host.check`).
 *
 * This module imports nothing of the asset worker, so the thumbnail worker (apps/operator) uses it as it is.
 */

/** What a step can do in its worker. */
export interface PrepareHost {
  /** A file's bytes by hash: undefined (or a throw) when it is not there yet. */
  read(hash: string): Promise<Blob | undefined>;
  /** Runs a synchronous slice of work in a turn of the job (the asset worker's lanes; at once elsewhere). */
  slice<T>(fn: () => T): Promise<T>;
  /** Throws when the job was cancelled (the asset worker's `Cancelled`). */
  check(): void;
  /** The clock a step cuts its work into turns by (tests; `performance.now` when absent). */
  now?(): number;
  /**
   * Whether the job must draw with what is ready now (the asset worker's hurried and rushed jobs): a step stops any
   * bounded wait it is in (the warp painter's, `shapeDrawers`) and the slide draws without it. Absent: never.
   */
  hurried?(): boolean;
  /**
   * Waits for `p`, but only until the job is cancelled, hurried or rushed (the asset worker wakes it then, from its
   * cancel, hurry and live-job messages): true when `p` settled, false when the job was woken first. A step waiting
   * through it needs no timer; absent (the bake, the thumbnail worker), a step looks every `PAINTER_POLL_MS`.
   */
  until?(p: Promise<unknown>): Promise<boolean>;
  /**
   * Whether the job makes each bent text's picture ahead (`prepareTextPictures`): an output's slide, armed, late and
   * warm jobs, whose slide is drawn again (a GO's draw copies the picture). Absent: never (a one-shot draw, the
   * bake's, a thumbnail's, the warm-up of the units of slides further on: the picture would cost a bounds pass, a
   * raster and a copy more than drawing the text, and sit in the sprite cache for a draw that does not come).
   */
  pictures?: boolean;
  /**
   * Where a job that must draw now puts the sprite cache keys of the bent texts' pictures it makes only to bound its
   * draw turn (`LIVE_BENT_DIRECT_PX`): the asset worker lets them go once the slide is drawn, so a GO's pictures never
   * fill the cache's share. Absent (a B2 composite, the bake, a thumbnail): such a job makes none and draws its bent
   * texts directly, as before (closing round: a composite is drawn at each GO, and pictures made at each GO of arm N
   * at 3840 took its memory past O34's ceiling).
   */
  transient?: string[];
  /**
   * C2 track M (switch `LIVE_BENT_PICTURES_ON`, spec-M §3.2): the job's own holder of such pictures, in place of
   * `transient`, for a slide job and a B2 composite alike: a job that must draw now pictures its heavy bent texts
   * into it, one a turn, never into the shared sprite cache, and the asset worker closes it after the draw (or on the
   * job's cancel, failure or stale end). Absent: as `transient` says.
   */
  holder?: TransientPictures;
}

/** What is about to be drawn: the slides of the job (the slide, and the next one a look shows). */
export interface PrepareJob {
  /**
   * The slide, the next slide a look shows, then (for a slide with an underlay frame, `frame.ts`) the slide's
   * under objects in slides of their own, so every file and drawer of the frame's objects is prepared like the
   * rest: the slide's units are the first slide's.
   */
  readonly slides: readonly Slide[];
  /** Device px per logical px of the drawing. */
  readonly scale: number;
  readonly look?: Look;
  /** The slide's underlay frame, made before its units (`prepareSlideUnits`): the asset worker's jobs. */
  readonly frame?: FrameUnit;
  /**
   * B3 embedded fonts: the presentation whose deck-embedded faces draw the slides (`withFontScope`). A step that
   * measures text runs its slices in that scope, so what it lays out is what the draw in the scope finds.
   */
  readonly fontScope?: string;
}

export interface PrepareStep {
  /** A name for logs and for replacing a step (a later registration of one name replaces the earlier). */
  readonly name: string;
  /** Prepares the job; resolves with the hashes of the files it needs that are not there yet. */
  run(job: PrepareJob, host: PrepareHost): Promise<readonly string[] | undefined>;
}

/** The geometry files the slides draw (`ShapeGeom.ref`), read and parsed into the renderer's store. */
export const geometryFiles: PrepareStep = {
  name: 'geometry files',
  async run(job, host) {
    const refs: string[] = [];
    for (const s of job.slides) refs.push(...drawnGeomRefs(s).filter(isGeomFileRef));
    if (!refs.length) return undefined;
    const r = await readGeomFiles(
      refs,
      async (hash) => {
        const blob = await host.read(hash);
        return !blob ? undefined : blob.size > GEOM_FILE_MAX_BYTES ? null : blob.text();
      },
      undefined,
      (fn) => host.slice(fn),
    );
    host.check();
    const missing: string[] = [];
    for (const [hash, why] of r) if (why === 'missing') missing.push(hash);
    return missing;
  },
};

/** A file read through the host: its text, null when it is past the size bound, undefined when not there yet. */
async function fileText(host: PrepareHost, hash: string): Promise<string | null | undefined> {
  const blob = await host.read(hash);
  return !blob ? undefined : blob.size > GEOM_FILE_MAX_BYTES ? null : blob.text();
}

/**
 * The decoration files the slides draw (`DecorData.ref`, M9 decorations; `drawnDecorRefs`, the decoration
 * refs of `drawnShapeFileRefs`), read and parsed into the renderer's decoration-file store as the geometry
 * files are: each parse in a turn of the job (`host.slice`). A file not there yet is reported missing, and the
 * slide is drawn again once it is cached; the decoration draws its inline parts (none: nothing) meanwhile.
 */
export const decorationFiles: PrepareStep = {
  name: 'decoration files',
  async run(job, host) {
    const refs: string[] = [];
    for (const s of job.slides) refs.push(...drawnDecorRefs(s).filter(isGeomFileRef));
    if (!refs.length) return undefined;
    const r = await readDecorFiles(
      refs,
      (hash) => fileText(host, hash),
      undefined,
      (fn) => host.slice(fn),
    );
    host.check();
    const missing: string[] = [];
    for (const [hash, why] of r) if (why === 'missing') missing.push(hash);
    return missing;
  },
};

/**
 * The longest a slide job waits for a glyph painter's module (the WordArt painter, B3), from when its load began: a
 * chunk fetch that stalls draws the text plain after that and never holds the lane (the slides after it, a GO's
 * jump) back; the load goes on and the next draw bends the text. A units step's wait (`UNIT_WAIT_MS`).
 */
export const PAINTER_WAIT_MS = 1_000;

/**
 * How often a job waiting for a glyph painter looks whether it was cancelled or hurried (`host.check`,
 * `host.hurried`) when its host cannot wake it (`PrepareHost.until` absent: the bake, the thumbnail worker): a
 * cancelled picture stops, and a hurried one draws, within this of it, never after the whole wait.
 */
export const PAINTER_POLL_MS = 20;

/**
 * The most device pixels of bent text (WordArt drawn through its picture, the boxes' area at the job's scale) a draw
 * that must be done now (a live job, a GO's hurried or rushed one) paints directly in its one draw turn. A bent text
 * costs about 10-12 ms a million device px drawn directly (three 96 px titles of 1600 x 280, 1.34 million px at 1920:
 * 13-20 ms p95; 5.4 million at 3840: 42-64 ms, closing round), so past about two million the turn would pass
 * design/27 §13's 50 ms task with the rest of the slide: such a slide's bent texts are pictured first, one a turn of
 * the prepare step, and the draw copies them. At or under it they are drawn directly, as before (perf-4: a picture
 * costs a bounds pass and a copy more than the paint), so the GO's frame needs no extra turns: the bench slide at 1920
 * is drawn in one turn (closing review: at the round's first bound of 1,048,576 it took three picture turns and a copy,
 * about 52 ms to its frame against about 14 ms direct). Pictured at 3840 the GO's frame takes the picture turns and
 * the copy (bench sum, not an arm run: 46-68 ms of pictures plus a 26 ms first draw, about 94 ms; 44-61 ms direct in
 * one turn), under the GO hold bound (HOLD_BOUND_MS, 183.3 ms).
 */
export const LIVE_BENT_DIRECT_PX = 2_097_152;

/** The device px of the boxes of the bent texts among `objects` (their painter pictures them) at `scale`. */
export function bentTextPixels(objects: readonly unknown[], scale: number): number {
  let px = 0;
  for (const o of objects) {
    if (!textPicturesWanted([o])) continue;
    const b = (o as { box?: { w?: unknown; h?: unknown } }).box;
    const w = Number(b?.w);
    const h = Number(b?.h);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) px += w * h * scale * scale;
  }
  return px;
}

/**
 * The drawers of the M9 object kinds the slides hold (a table's, a decoration's), each module loaded the first
 * time a slide needs it (`loadShapeDrawers`, the renderer's per-kind loaders): before the synchronous draw, so a table is
 * never drawn as its legacy rect for want of its code. Only for a look that draws the slide as authored.
 *
 * The warp painter (B3 WordArt) is the one drawer a slide draws without: a job that must draw now (`host.hurried`: a
 * live job, a GO's hurried or rushed one) starts its load and never waits for it (D2-1: a GO never waits; the text
 * draws flat); any other job waits for it at most `PAINTER_WAIT_MS`, stopping at once when cancelled or hurried.
 * Once the painter is there, its per-object work (the warp's geometry) is done here, in a turn of the job, not in the
 * synchronous draw (`warmGlyphPainters`), and each bent text's picture is made, one a turn (`prepareTextPictures`), so
 * the draw copies it.
 */
export const shapeDrawers: PrepareStep = {
  name: 'shape drawers',
  async run(job, host) {
    if ((job.look?.layers.slide.mode ?? 'authored') !== 'authored') return undefined;
    const objects: unknown[] = [];
    for (const s of job.slides) if (Array.isArray(s.objects)) objects.push(...s.objects);
    const wanted = shapeDrawersWanted(objects);
    if (wanted.length) {
      // Only the warp painter's load may be given up: a drawer the slide cannot be drawn without is waited for. `needed`
      // settles once those drawers have (the painter's load started beside them, never awaited: a zero wait); `done`
      // once the painter's has too, or its bound ran out. A job that must draw now waits for `needed` only.
      const needed = settles(loadShapeDrawers(objects, { painterWaitMs: 0 }));
      const load = loadShapeDrawers(objects, { painterWaitMs: PAINTER_WAIT_MS });
      const done = settles(load);
      for (;;) {
        host.check();
        const hurried = host.hurried?.() === true;
        // A job that must draw now draws the text flat (the frame and unit keys say so); the load goes on.
        if (hurried && needed.settled) return undefined;
        const target = hurried ? needed : done;
        if (host.until) await host.until(target.promise);
        else {
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            target.promise,
            new Promise<void>((r) => {
              timer = setTimeout(r, PAINTER_POLL_MS);
            }),
          ]);
          clearTimeout(timer);
        }
        if (done.settled) break;
      }
      await load;
      host.check();
    }
    if (glyphPaintersWarmable(objects)) await host.slice(() => warmGlyphPainters(objects));
    // WordArt pictured ahead (deepen round 2): each bent text drawn into its picture in a turn of its own, so the
    // slide's draw copies it. A job that must draw now makes none (its draw draws the text directly, as before),
    // unless its bent texts are past what one draw turn paints directly (`LIVE_BENT_DIRECT_PX`, closing round: the
    // first GO to a slide of heavy WordArt at 3840 that no armed job prepared) and its host lets such pictures go after
    // the draw (`transient`): then it pictures them too, one a turn, and its draw turn copies them.
    if (!host.pictures || !textPicturesWanted(objects)) return undefined;
    const heavy =
      (!!host.holder || !!host.transient) && bentTextPixels(objects, job.scale) > LIVE_BENT_DIRECT_PX;
    for (const o of objects) {
      host.check();
      if (!heavy && host.hurried?.()) return undefined;
      // C2 track M (deepen 1): a job that must draw now whose holder takes no more pictures (its count cap reached, or
      // closed) stops here: the texts left are drawn directly in its draw turn anyway, and a bounds pass for each, a
      // turn apiece, would only delay its frame (an untrusted deck of many bent texts).
      if (host.holder && host.hurried?.() && !host.holder.room(0)) return undefined;
      if (!textPicturesWanted([o])) continue;
      const make = () => withFontScope(job.fontScope, () => prepareTextPictures([o], job.scale));
      await host.slice(() => {
        if (!host.hurried?.()) return make();
        if (host.holder) return withTransientPictures(host.holder, make);
        return host.transient ? collectWarpPictures(host.transient, make) : make();
      });
    }
    return undefined;
  },
};

/** A promise that never rejects, and whether it has settled. */
function settles(p: Promise<unknown>): { promise: Promise<void>; settled: boolean } {
  const out = { promise: Promise.resolve(), settled: false };
  const end = () => {
    out.settled = true;
  };
  out.promise = p.then(end, end);
  return out;
}

const steps: PrepareStep[] = [shapeDrawers, geometryFiles, decorationFiles];

/** Add a step after the registered ones (or in place of one of its name); returns its unregistration. */
export function registerPrepareStep(step: PrepareStep): () => void {
  const at = steps.findIndex((s) => s.name === step.name);
  if (at >= 0) steps[at] = step;
  else steps.push(step);
  return () => {
    const i = steps.indexOf(step);
    if (i >= 0) steps.splice(i, 1);
  };
}

/** The registered steps, in order. */
export function prepareSteps(): readonly PrepareStep[] {
  return [...steps];
}

/**
 * Run every registered step for `job`, in order (each after the previous one, so a later step can use what an
 * earlier one read): the hashes the steps found missing, each once.
 */
export async function prepareSlides(job: PrepareJob, host: PrepareHost): Promise<string[]> {
  const missing = new Set<string>();
  for (const step of [...steps]) {
    host.check();
    const m = await step.run(job, host);
    for (const h of m ?? []) missing.add(h);
  }
  return [...missing];
}

/**
 * The slides of a job with an optional next slide, as the steps take them; `under`, the slides a frame's objects are
 * cut into (`frame.ts` `underSlides`), after them.
 */
export function jobSlides(job: { slide?: Slide; nextSlide?: Slide }, under: readonly Slide[] = []): Slide[] {
  const out: Slide[] = [];
  if (job.slide) out.push(job.slide);
  if (job.nextSlide) out.push(job.nextSlide);
  out.push(...under);
  return out;
}
