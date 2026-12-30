/**
 * The pictures of many-point shapes in one import (Q53, B5 Part A; `rasters.ts` decides who draws them, `rasterStore.ts`
 * stores them): what the converter is asked for, the recipes and counts its calls bring back, and the step that draws and
 * stores the pictures before the slides are budgeted.
 */
import type { Converted } from '@ordo/importers/pptx-core.ts';
import type { RasterCounts } from '@ordo/importers/pptx-raster.ts';
import type { PutBackResult, RasterPutBack } from '@ordo/pptx-scene';
import { RASTER_RECIPE_BYTES } from '@ordo/pptx-scene/raster.ts';
import type { EmittedRasterInfo, RegisteredRaster } from '@ordo/pptx-scene/raster-emit.ts';
import type { ImportRun } from './importRun.ts';
import { anyServiceLive, rasterOffReason, type RasterMaker, rastersFor } from './rasters.ts';
import { deferForService, RASTER_KEY_PREFIX, rasterMapKey, storeRasters } from './rasterStore.ts';
import { logSafe } from './report.ts';
import { prerenderOn, type SceneTaskInput } from './shared.ts';

export class ImportRasters {
  private readonly run: ImportRun;
  /** Q53: who draws the pictures of many-point shapes, decided once at the start (`rastersFor`); 'off' makes none. */
  maker: RasterMaker = 'off';
  /** Q53: why a hub with no maker of its own makes none ('no-maker', 'libreoffice'), for the report. */
  makerOff: 'no-maker' | 'libreoffice' | undefined;
  /** Q53: 'off' for a Reset slide (the picture step is skipped on purpose). */
  private readonly request: 'off' | undefined;
  /** B5 Part A: the stored picture of shapes a put-back conversion writes as its shapes (`NativeJobEnv.putBack`). */
  readonly putBack: RasterPutBack | undefined;
  /** B5 Part A: what became of it, by deck slide. */
  readonly putBackResults = new Map<number, PutBackResult>();
  /** Q53: the recipes of the pool's calls by their hash (each once, within `RASTER_RECIPE_BYTES.import`), dropped once stored. */
  private readonly recipes = new Map<string, RegisteredRaster>();
  private recipeBytes = 0;
  /** Q53: what the picture step came to, once it ran (`PptxNativeResult.rasters`). */
  counts: RasterCounts | undefined;
  /** Q53: the stored pictures of shapes by their key (`rasterMapKey`), read by step 4's maps. */
  kept = new Map<string, string>();
  /** Q53: what the slides' plans said, summed (`EmittedSlide.rasterInfo`). */
  private readonly stats = {
    candidates: 0,
    skipped: { text: 0, effects: 0, fill: 0, anchored: 0, other: 0 },
    reasons: new Set<string>(),
  };

  constructor(run: ImportRun, request: 'off' | undefined, putBack: RasterPutBack | undefined) {
    this.run = run;
    this.request = request;
    this.putBack = putBack;
  }

  /** The import's maker, decided once its tools are known; defers the job while a service is live. */
  decide(): void {
    // Q53: who draws the pictures of many-point shapes, decided ONCE (an import never mixes two makers): the hub's own Chromium,
    // or none (LibreOffice's art as today, or today's boxes), and never for a Reset slide.
    const makerArgs = {
      prerender: prerenderOn(this.run.deps.cfg),
      lo: this.run.lo,
      chromium: this.run.deps.tools.has('chromium'),
      poppler: this.run.deps.tools.has('pdftoppm'),
      ...(this.request === 'off' ? { request: 'off' as const } : {}),
    };
    this.maker = rastersFor(makerArgs);
    this.makerOff = rasterOffReason(makerArgs);
    // B5 Part A: a put-back conversion draws no picture, so it never waits for a service (the re-import's lock rule stands).
    if (this.putBack) {
      this.maker = 'off';
      this.makerOff = undefined;
    }
    // The picture step is DEFERRED while ANY service is live (D4): before any work, the job goes back to the queue.
    if (this.maker !== 'off' && anyServiceLive(this.run.deps))
      deferForService(this.run.ctx, this.run.deps.jobs.pacing);
  }

  /**
   * Q53: the pool call's options for the pictures of shapes: 'plan' with the maker when this hub draws them, 'detect' on a hub
   * that cannot (it counts the shapes so the report can say so, and changes nothing), none otherwise (today's call).
   */
  options(): Pick<SceneTaskInput, 'rasters' | 'rasterMaker' | 'rasterPutBack'> {
    // B5 Part A: the plan runs whatever maker this hub has; nothing is drawn (`putBackOnly`).
    if (this.putBack) return { rasters: 'plan', rasterMaker: 'page', rasterPutBack: this.putBack };
    if (this.maker !== 'off' && this.maker !== undefined) return { rasters: 'plan', rasterMaker: this.maker };
    return this.makerOff ? { rasters: 'detect' } : {};
  }

  /** Q53: one recipe of a pool call, kept within the import's recipe budget; its placeholder stands for its key in the part map. */
  collect(r: RegisteredRaster, media: Map<string, string>): void {
    media.set(r.id, rasterMapKey(r.hash));
    if (this.recipes.has(r.hash)) return;
    // Past the import's recipe budget the recipe is not kept: nothing stores its picture and the shapes are put back.
    if (this.recipeBytes + r.bytes > RASTER_RECIPE_BYTES.import) {
      this.stats.reasons.add('budget');
      return;
    }
    this.recipeBytes += r.bytes;
    this.recipes.set(r.hash, r);
  }

  /** Q53: what one slide's picture plan said, summed for the report. */
  notePlan(info: Pick<EmittedRasterInfo, 'candidates' | 'skipped' | 'reasons'> | undefined): void {
    if (!info) return;
    const t = this.stats;
    t.candidates += info.candidates;
    for (const k of ['text', 'effects', 'fill', 'anchored', 'other'] as const)
      t.skipped[k] += info.skipped[k];
    for (const reason of info.reasons) t.reasons.add(reason);
  }

  /** The many-point shapes of a scene a browser parsed: a hub that cannot draw their pictures reports them. */
  noteClientScene(candidates: number | undefined): void {
    if (this.makerOff) this.stats.candidates += candidates ?? 0;
  }

  /**
   * B5 Part A: a put-back conversion keeps what each slide's put-back came to, and leaves out the pictures of every other
   * run (their placeholders are never resolved: nothing draws them, and the job never stores these slides as they are).
   */
  putBackOnly(converted: Map<number, Converted>): void {
    for (const [index, c] of converted) {
      if (c.s.putBack) this.putBackResults.set(index, c.s.putBack);
      const placeholders = new Set((c.s.rasters ?? []).map((r) => r.id));
      if (placeholders.size)
        c.s.slide.objects = c.s.slide.objects.filter(
          (o) => !(o.type === 'image' && placeholders.has(o.mediaId)),
        );
      delete c.s.rasters;
    }
    this.recipes.clear();
  }

  /**
   * Step 2d, the pictures of many-point shapes (Q53, `rasterStore.ts`): the distinct recipes the converted slides use, each drawn by
   * the hub's own headless Chromium and stored once (resume pairs in `done.media`, the recipe's hash is the dedupe key). Never
   * fails the import for one picture. A slide any of whose pictures was not made (no browser, a font no face covers, a service
   * that started, a cap) is converted again with the picture step off: it comes out exactly as an import made it before, within
   * every budget, instead of holding the hundreds of shapes a run drew into its picture.
   */
  async rasterStep(
    scratch: string,
    converted: Map<number, Converted>,
    reconvert: (indexes: readonly number[]) => Promise<void>,
  ): Promise<void> {
    const stats = this.stats;
    const wanted = new Set<string>();
    for (const c of converted.values())
      for (const r of c.s.rasters ?? []) {
        const part = c.media.get(r.id);
        if (part?.startsWith(RASTER_KEY_PREFIX)) wanted.add(part.slice(RASTER_KEY_PREFIX.length));
      }
    if (!wanted.size && !stats.candidates && !this.makerOff) return;
    const items = [...wanted].flatMap((hash) => {
      const r = this.recipes.get(hash);
      return r ? [{ key: rasterMapKey(hash), hash, recipe: r.recipe }] : [];
    });
    let res: Awaited<ReturnType<typeof storeRasters>> | undefined;
    if (items.length) {
      res = await storeRasters(this.run.deps, items, {
        dir: scratch,
        signal: this.run.ctx.signal,
        budget: this.run.pictureBudget,
        done: this.run.done.media,
        save: this.run.save,
        name: () => `${this.run.title} – shapes`.slice(0, 200),
        tags: ['pptx'],
        log: (msg) => {
          if (msg.startsWith('[warn] ')) this.run.warn('picture', logSafe(msg.slice(7), 400));
          else this.run.log.add('info', msg);
        },
      });
      for (const [key, id] of res.media) this.kept.set(key, id);
    }
    this.recipes.clear();
    // The slides one of whose pictures was not made are converted again, without the picture step.
    const again: number[] = [];
    for (const [index, c] of converted) {
      const rs = c.s.rasters ?? [];
      if (rs.some((r) => !this.kept.has(c.media.get(r.id) ?? ''))) again.push(index);
    }
    if (again.length) {
      this.run.ctx.log(
        `${again.length} slide(s) whose shape images were not created are converted again as before`,
      );
      await reconvert(again);
    }
    // The counts the report reads (`PptxNativeResult.rasters`): what the slides that kept their pictures drew into them.
    let shapes = 0;
    let words = 0;
    for (const c of converted.values())
      for (const r of c.s.rasters ?? []) {
        if (this.kept.has(c.media.get(r.id) ?? '')) {
          shapes += r.members.length;
          words += r.wordShapes ?? 0;
        }
      }
    const reasons = new Set(stats.reasons);
    for (const [, why] of res?.failed ?? []) reasons.add(why);
    const kept = wanted.size ? [...wanted].filter((h) => this.kept.has(rasterMapKey(h))).length : 0;
    this.counts = {
      candidates: stats.candidates,
      shapes,
      pictures: wanted.size,
      stored: res?.made ?? 0,
      reused: (res?.reused ?? 0) + (res?.resumed ?? 0),
      putBack: wanted.size - kept,
      words,
      ...(this.makerOff && this.maker === 'off' ? { off: this.makerOff } : {}),
      skipped: { ...stats.skipped },
      reasons: [...reasons].slice(0, 8),
    };
    if (wanted.size)
      this.run.ctx.log(
        `${kept} of ${wanted.size} shape image(s) stored (${res?.made ?? 0} drawn, ${(res?.reused ?? 0) + (res?.resumed ?? 0)} already found, ${wanted.size - kept} not made: their slides are as before)`,
      );
  }
}
