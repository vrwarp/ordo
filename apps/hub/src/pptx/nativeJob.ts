/**
 * The light `pptx-native` job (design/27 §2 steps 1-6, §5 "Two-phase save"; M3 item B): an untrusted .pptx
 * into an editable ordo presentation, version 1, before any LibreOffice process starts.
 *
 * 1. `readDeckXml(store.abs(deck))` (`deckParts.ts`) with the skip filter and caps of §12 (`PPTX_LIMITS`): XML and
 *    relationship parts in memory (≤ 32 MB each, ≤ 256 MB in all; a larger part is left out and its slide
 *    becomes picture class); every other part an empty placeholder, so relationships resolve; embeddings,
 *    `vbaProject.bin`, `customXml`, `docProps` and printer settings skipped; no nested zips. Entry names never
 *    become paths.
 * 2. Pool task `pptx-scene` (`sceneTask.ts`): first a scan (deck facts, referenced pictures, metafiles,
 *    notes, the loop flag), then the referenced pictures are spilled (a second pass over the zip, under
 *    generated names, ≤ 1 GiB, ≤ 2,000 pictures) and their pixel sizes read from their first bytes, then
 *    the slides in batches of `PPTX_LIMITS.batchSlides`: a batch's slide parts are transferred, the shared
 *    parts copied (notes parts stay behind: the scan read them). Each batch has the pool's 2-minute timeout.
 *    A batch that fails is converted again slide by slide (`RETRY_SLIDE_MS` each); a slide that still fails,
 *    one the converter could not read, and the slides past `PPTX_LIMITS.importPoolMs` of pool time get the
 *    text rescue (M9 `ladder`: pool task `pptx-scene` with `rescue: true`, `RESCUE_SLIDE_MS` per slide and
 *    `RESCUE_TOTAL_MS` in all): their text bodies as text objects, class hybrid, `missing: ['slide']`, never a
 *    picture. A pool that cannot start fails the import with a clean message: the deck is never
 *    parsed on the event loop, and LibreOffice never sees a deck as uploaded (its render copy needs the pool
 *    too). Every zip read refuses overlapping entries (`deckParts.ts`).
 * 3. Classification and the §3.4 size budgets, the budget ladder of M9 (`ladder.ts`): an object naming a
 *    shape file (an outline or an M9 decoration file) past the import's budget is left out (`withoutFiles`); a slide over 64 KB as stored takes
 *    the first level of `fitSlideBudget` that fits (its outlines re-gridded, its text formatting dropped, its
 *    decorations left out), and once the presentation passes 6 MiB the slides from there on are stored
 *    minimal (text, pictures, background; `planImportSizes`). None becomes a picture; what a level leaves out
 *    is in `Slide.pptx.missing` (class hybrid), each simplified slide noted, logged and counted (`simplified`).
 * 3b. Clips (`clips.ts`): the scan's clip parts were spilled after the pictures and sniffed (the batches
 *    emit `ImageObject.play`, `Slide.audio` and motion backgrounds with the sniffed kinds); each clip the
 *    slides keep is stored once per part and trim (trims baked), its media job not yet queued, and its
 *    placeholder replaced; a clip that cannot be imported gives a `[warn]` and leaves its poster.
 * 4. Pictures prepared and stored (`pictures.ts`, item C) for the slides that keep their objects, recorded
 *    as resume pairs: a re-queued job never prepares a stored picture again.
 * 5. Placeholders remapped (`remapMediaIds`; an image whose picture could not be stored is dropped), notes,
 *    sections (a Default arrangement in order), hidden slides, transitions and timings, `Slide.pptx`;
 *    a background picture with alpha is laid on white (a bottom image) instead of `backgroundMediaId`; one
 *    background on every slide becomes the presentation's; `sanitizePresentation`, `Slide.parse` (a slide
 *    that fails it is stored minimal, else as its text alone, with a note), `Slide.pptx.digest` over the
 *    objects exactly as stored.
 * 6. `lib.savePresentation` (version 1) and, in the same synchronous step, the heavy `pptx-lo` job for the
 *    slides that wait for LibreOffice (`pptx.pending`: hybrid, picture class, metafiles): it cannot start
 *    before version 1 exists, its digests are version 1's, and it is queued before any clip job of the deck:
 *    the clips' media jobs are queued right after it (`MediaService.queue`), never awaited. The presentation
 *    id is chosen and recorded before the save, so a re-run never saves a second presentation.
 *
 * Version 1 of a picture-class slide (one the converter classes picture: more pictures than a slide may hold)
 * has no objects, `pptx.pending` and its text in `pptx.artText`; a hybrid slide has its native objects
 * (residuals are left out until version 2) and `pptx.artText` from its art. Without LibreOffice, no budget
 * and no failure makes a picture slide (M9, plan decision 3); with it, a slide over 64 KB that the budget
 * ladder would store plain or minimal keeps LibreOffice's page instead (`ImportCore.pageForBudget`).
 *
 * **Without LibreOffice** (design/27 M9, `HubTools`: the lite image, `ORDO_LIBREOFFICE=off`): nothing waits
 * for it. The converter is told (`SceneTaskInput.libreoffice: false`, `EmitOptions.libreoffice`) and lists what
 * its art or metafile conversion would have drawn (`EmittedSlide.missing`); a converter that still plans them
 * has them dropped here and listed by the kinds of the art's reasons (`artKinds`). Such a slide is class
 * hybrid with no art object and `Slide.pptx.missing`; a picture-class slide keeps its text for search and
 * lists 'slide'. No slide is `pending`, no `pptx-lo` is queued, and the result says `libreoffice: false` and
 * how many slides have something missing. With LibreOffice each follow-up plan records those kinds
 * (`PptxLoSlide.kinds`) for a hub that loses LibreOffice later (`fallback.ts` `withoutLibreOffice`).
 *
 * **A scene parsed on the client** (`PptxNativePayload.sceneHash`, `stepsFromClientScene`), once the pool has
 * checked it (`clientScene.ts`), takes the place of step 2's batches and follows the same rules with the same
 * import core (`@ordo/importers` `pptx-core.ts`): a slide past the client's bound on outline files loses the
 * objects naming the files it was not given, and a slide the client could not read gets the text rescue here.
 * A scene the check refuses makes the job parse the deck itself; the scene file is released once version 1 is
 * saved or the import fails.
 *
 * This file is the job: how a run starts, resumes and fails, and the build without a save (`buildNative`). The steps
 * are conducted by `nativeImport.ts`, whose header names the files that do them.
 */
import { rm } from 'node:fs/promises';
import { newId, type Presentation } from '@ordo/domain';
import { missingSlides } from '@ordo/importers/pptx-core.ts';
import { errorMessage } from '../errors.ts';
import { type JobCtx, JobDeferred, type JobHandler } from '../jobs.ts';
import { type CpuPool, cpuPool } from '../pool.ts';
import { dropScopedFaces } from './embeddedFonts.ts';
import { queueFinish } from './finishJob.ts';
import { jobLimits, type Limits, type NativeJobEnv } from './importRun.ts';
import { type NativeBuild, NativeImport } from './nativeImport.ts';
import { importResult } from './report.ts';
import {
  CONVERTER_VERSION,
  enqueuePptx,
  PPTX_JOBS,
  PPTX_LIMITS,
  type PptxDeps,
  FINISH_LATER_ON,
  prerenderOn,
  type PptxLoSlide,
  type PptxNativeFallback,
  type PptxNativePayload,
  type PptxNativeProgress,
  type PptxNativeResult,
} from './shared.ts';

export type { NativeBuild, NativeJobEnv };

// Steps 3-5 are the import core's (`@ordo/importers` `pptx-core.ts`), which the client's assembly shares:
// re-exported for the hub's tests and tools.
export { artKinds, NOTES_TOTAL_BYTES } from '@ordo/importers/pptx-core.ts';

/**
 * Run steps 1-5 of the native import on `ctx.payload`'s stored deck and return what version 1 would be,
 * saving nothing (the re-import, `reimport.ts`). `ctx.payload.done.presentationId` names the presentation;
 * pictures and clips are stored as the job stores them (resume pairs in `done`, through `setPayload`). A clip
 * stored for a run that then fails gets its media job, as the job's does.
 */
export async function buildNative(
  deps: PptxDeps,
  ctx: JobCtx<PptxNativePayload>,
  env: NativeJobEnv = {},
): Promise<NativeBuild> {
  const limits = jobLimits(env);
  const pl = ctx.payload;
  const done: PptxNativeProgress = { ...pl.done, media: [...(pl.done?.media ?? [])] };
  const save = () => ctx.setPayload({ ...pl, done: { ...done, media: [...done.media] } });
  try {
    if (!done.presentationId) throw new Error('no presentation to build for');
    const file = deps.lib.files.getFile(pl.hash);
    if (!file) throw new Error('The PowerPoint file is no longer stored');
    const job = new NativeImport(
      deps,
      env.pool ?? cpuPool(),
      limits,
      ctx,
      done,
      save,
      env.only,
      env.reserve,
      env.heavyReserve,
      env.rasters,
      env.putBack,
    );
    const scratch = await deps.store.tmpDir();
    try {
      return await job.buildOnly(deps.store.abs(file.path), scratch);
    } finally {
      await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  } catch (e) {
    queueStoredClips(deps, done);
    throw e;
  }
}

/**
 * Queue the media jobs of the clips an import stored (its resume pairs, `PptxNativeProgress.clips`), for an
 * import that stops before version 1: a failed or cancelled run, or a job abandoned after repeated crashes
 * (the kind's give-up). `MediaService.queue` only queues an item still waiting for its job, so a clip already
 * queued or processed is left alone.
 */
export function queueStoredClips(deps: Pick<PptxDeps, 'media'>, done: PptxNativeProgress | undefined): void {
  const pairs = Array.isArray(done?.clips) ? done.clips : [];
  for (const pair of pairs.slice(0, PPTX_LIMITS.clips * 2)) {
    const id = Array.isArray(pair) ? pair[1] : undefined;
    if (typeof id === 'string') deps.media.queue(id);
  }
}

export function nativeJob(deps: PptxDeps, env: NativeJobEnv = {}): JobHandler<PptxNativePayload> {
  const limits = jobLimits(env);
  return (ctx) => runNative(deps, env.pool ?? cpuPool(), limits, ctx);
}

async function runNative(
  deps: PptxDeps,
  pool: Pick<CpuPool, 'run'>,
  limits: Limits,
  ctx: JobCtx<PptxNativePayload>,
): Promise<PptxNativeResult | PptxNativeFallback> {
  const pl = ctx.payload;
  const done: PptxNativeProgress = { ...pl.done, media: [...(pl.done?.media ?? [])] };
  const save = () => ctx.setPayload({ ...pl, done: { ...done, media: [...done.media] } });
  if (done.fallbackJobId)
    return { fallback: 'libreoffice', jobId: done.fallbackJobId, reason: 'the CPU pool could not start' };
  try {
    if (done.presentationId) {
      const saved = deps.lib.presentations.get(done.presentationId);
      if (saved) {
        const resumed = resumedResult(deps, ctx, saved, done, save);
        await releaseScene(deps, pl.sceneHash);
        return resumed;
      }
    }
    const file = deps.lib.files.getFile(pl.hash);
    if (!file) throw new Error('The uploaded deck is missing');
    done.presentationId ??= newId();
    save();
    const job = new NativeImport(deps, pool, limits, ctx, done, save);
    const scratch = await deps.store.tmpDir();
    let result: PptxNativeResult;
    try {
      result = await job.importAndSave(deps.store.abs(file.path), scratch);
    } finally {
      await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
    await releaseScene(deps, pl.sceneHash);
    // 0.16.0 HD-5 (W8): slides past the pool-time budget kept their text; they are finished later, after the service.
    if (FINISH_LATER_ON && job.timedOut) {
      queueFinish(deps, result.presentationId, pl.hash);
      ctx.log(
        'some slides ran out of conversion time: they keep their text now and are finished after the service',
      );
    }
    return result;
  } catch (e) {
    // Every way a run stops before version 1 (the deck gone, no scratch folder, a failed step, a cancel):
    // the clips an earlier attempt stored (the resume pairs) get their media jobs, never left waiting for
    // one. `MediaService.queue` leaves a clip already queued or processed alone.
    queueStoredClips(deps, done);
    // A deferred job (a service is live, Q53) runs again: its scene is still needed.
    if (!(e instanceof JobDeferred)) await releaseScene(deps, pl.sceneHash);
    // B3: the embedded faces a failed import stored for a presentation it never saved are its to remove.
    if (
      !(e instanceof JobDeferred) &&
      done.presentationId &&
      !deps.lib.presentations.get(done.presentationId)
    )
      await dropScopedFaces(deps, done.presentationId, new Set());
    throw e;
  }
}

/**
 * A client scene is kept only while its import may still need it (a run that a restart resumes): once version
 * 1 is saved, or the import failed, it is released (it holds every slide's text and speaker notes, and no
 * presentation names it). A file that something references is kept (`Store.release`).
 */
async function releaseScene(deps: PptxDeps, sceneHash: string | undefined): Promise<void> {
  if (!sceneHash) return;
  try {
    await deps.store.release(sceneHash);
  } catch (e) {
    deps.log.warn({ err: errorMessage(e) }, 'pptx-native: the client scene could not be released');
  }
}

/**
 * A job re-run after version 1 was saved: its result. Version 1, its follow-up and `done.loJobId` are written
 * in one transaction, so the follow-up exists; a payload from before that (no `loJobId`) gets one planned from
 * the stored slides.
 */
function resumedResult(
  deps: PptxDeps,
  ctx: JobCtx<PptxNativePayload>,
  saved: Presentation,
  done: PptxNativeProgress,
  save: () => void,
): PptxNativeResult {
  const slides = saved.sections.flatMap((s) => s.slides);
  const pending = slides.filter((s) => s.pptx?.pending);
  if (pending.length && !done.loJobId) {
    const lo: PptxLoSlide[] = pending.map((s) => ({
      slideId: s.id,
      index: s.pptx!.index,
      ...(s.pptx!.shown !== undefined ? { shown: s.pptx!.shown } : {}),
      class: s.pptx!.class,
      digest: s.pptx!.digest ?? '',
    }));
    done.loJobId = enqueuePptx(deps.jobs, PPTX_JOBS.lo, {
      presentationId: saved.id,
      hash: ctx.payload.hash,
      version: CONVERTER_VERSION,
      slides: lo,
    }).id;
    save();
  }
  ctx.log('resumed: version 1 was already saved');
  return {
    ...importResult({
      presentationId: saved.id,
      classes: slides.map((s) => s.pptx?.class ?? 'native'),
      compact: 0,
      missing: missingSlides(saved),
      ...(prerenderOn(deps.cfg) ? { whole: slides.filter((s) => s.prerender).length } : {}),
      pending: pending.length,
      ...(done.loJobId ? { loJobId: done.loJobId } : {}),
      missingFonts: [],
      notes: ['resumed after a restart: version 1 was already saved'],
    }),
    libreoffice: deps.tools.has('libreoffice'),
  };
}
