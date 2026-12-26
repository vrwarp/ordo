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
 */
import { MAX_SLIDES, splitParts } from '@ordo/pptx-scene/deck.ts';
import { PPTX_SPLIT_ON } from '@ordo/pptx-scene/version.ts';
import { queueFinish } from './finishJob.ts';
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Box, drawnShapeFileRefs, type Font, newId, type Presentation, type Slide } from '@ordo/domain';
import {
  bodyBoxes,
  bodyTexts,
  type Converted,
  type Draft,
  ImportCore,
  missingSlides,
  usedPlaceholders,
  wholeSlidesFor,
} from '@ordo/importers/pptx-core.ts';
import { embeddedFaceKey } from '@ordo/importers/fonts/keys.ts';
import { withoutFiles } from '@ordo/importers/pptx-ladder.ts';
import {
  keptLayouts,
  layoutFileRefs,
  numberedSlides,
  placed,
  type SceneLayouts,
  withoutLayoutFiles,
} from '@ordo/importers/pptx-layouts.ts';
import { METAFILE_DECK_LIMITS, metafileHeader, metafilesToDraw } from '@ordo/importers/pptx-metafiles.ts';
import type { RasterCounts } from '@ordo/importers/pptx-raster.ts';
import { ImportLog } from '@ordo/importers/pptx-report.ts';
import {
  type PictureHeader,
  type PutBackResult,
  pictureSize,
  type RasterPutBack,
  type SectionInfo,
  type SlideRef,
} from '@ordo/pptx-scene';
import type { PictureBake } from '@ordo/pptx-scene/bake.ts';
import {
  METAFILE_LONG,
  type MetafileKind,
  metafileSvgAt,
  recolorSvg,
} from '@ordo/pptx-scene/metafile/index.ts';
import { RASTER_RECIPE_BYTES } from '@ordo/pptx-scene/raster.ts';
import type { EmittedRasterInfo, RegisteredRaster } from '@ordo/pptx-scene/raster-emit.ts';
import { relsPartOf } from '@ordo/pptx-scene/opc.ts';
import type { Job } from '@ordo/protocol';
import { browserFontsOn } from '../config.ts';
import { writeTx } from '../db.ts';
import { errorMessage } from '../errors.ts';
import { type JobCtx, JobDeferred, type JobHandler } from '../jobs.ts';
import { baseName } from '../media/service.ts';
import { type CpuPool, cpuPool, transferables, WorkerStartError } from '../pool.ts';
import { type BakeItem, bakeMapKey, storeBakes } from './bakes.ts';
import type { ClientSceneTaskOutput } from './clientScene.ts';
import { type ClipFile, ClipImport, spillClips } from './clips.ts';
import {
  type DeckXml,
  mediaSizes,
  readDeckXml,
  readSlideParts,
  spillDeckParts,
  XmlTotalError,
} from './deckParts.ts';
import { dropScopedFaces, type StagedFaces, stageEmbeddedFonts } from './embeddedFonts.ts';
import { sceneFontFiles } from './faces.ts';
import { SCRIPT_NAMES, type SystemScriptFace, systemOnlyScripts } from './systemFaces.ts';
import { isShapeFilePlaceholder, nameGeoms, storeGeomFiles } from './geoms.ts';
import { displayNeeds, PictureBudget, type PictureItem, storePictures } from './pictures.ts';
import { anyServiceLive, rasterOffReason, type RasterMaker, rastersFor } from './rasters.ts';
import { deferForService, RASTER_KEY_PREFIX, rasterMapKey, storeRasters } from './rasterStore.ts';
import { importResult, logSafe } from './report.ts';
import { partShare, planPart, scanWindow } from './splitPart.ts';
import {
  batchEnds,
  CONVERTER_VERSION,
  enqueuePptx,
  PPTX_JOBS,
  PPTX_LIMITS,
  type PptxDeps,
  movingOn,
  FINISH_LATER_ON,
  prerenderOn,
  type PptxImportOptions,
  type PptxLoSlide,
  type PptxNativeFallback,
  type PptxNativePayload,
  type PptxNativeProgress,
  type PptxNativeResult,
  type SceneScan,
  type SceneTaskInput,
  type SceneTaskOutput,
} from './shared.ts';
import { filedIn } from '../library.ts';

// Steps 3-5 are the import core's (`@ordo/importers` `pptx-core.ts`), which the client's assembly shares:
// re-exported for the hub's tests and tools.
export { artKinds, NOTES_TOTAL_BYTES } from '@ordo/importers/pptx-core.ts';

/**
 * What the job may be given besides its deps (tests): a pool, smaller batches, pool-time budget or budget
 * of geometry files.
 */
export type NativeJobEnv = {
  pool?: Pick<CpuPool, 'run'>;
  limits?: Partial<Limits>;
  /**
   * 'Re-import from PowerPoint' (`buildNative`, `reimport.ts`): the deck slides (`SlideRef.index`) to build,
   * decided once the scan has listed the deck; undefined: every slide. Batches without one are not
   * converted, and only those slides' pictures and clips are stored.
   */
  only?: (listed: readonly SlideRef[]) => ReadonlySet<number> | undefined;
  /**
   * A re-import: the bytes of the stored slides it keeps as they are, which share the presentation's size
   * budget with the slides it builds (§3.4): added to `planImportSizes`' reserve, so the new slides go compact
   * where the merged presentation would pass it.
   */
  reserve?: number;
  /** A re-import: the bytes of the kept slides that carry a pre-render record, which share the whole-slide share (Q28.a). */
  heavyReserve?: number;
  /**
   * Reads the slide parts of a pool call from the stored deck just before the call, and again for the text rescue of a slide the
   * call could not convert (the import holds no slide between them): a test seam, `readSlideParts` by default.
   */
  readSlideParts?: (
    deck: string,
    scratch: string,
    signal: AbortSignal,
    names: Iterable<string>,
  ) => Promise<Map<string, Uint8Array>>;
  /**
   * Q57.d ('Reset slide from PowerPoint', `PptxReimportReq.rasters`): 'off' converts without the picture step of shapes (the
   * shapes within the limits come back as shapes, the ones over a limit as today's boxes or LibreOffice's art); decided once at
   * the job's start by `rastersFor`. Absent: the import's own answer.
   */
  rasters?: 'off';
  /**
   * B5 Part A ("Make shapes editable", `reimport.ts`): convert with the picture plan and write the run of this stored picture
   * of shapes as its shapes (`EmitOptions.rasterPutBack`). No picture is drawn (no browser, no picture step, nothing
   * deferred for a service beyond the re-import's lock rule); every other run's picture is left out of the built slides,
   * which the job never stores. `NativeBuild.putBack` says what became of it, per deck slide.
   */
  putBack?: RasterPutBack;
};

/**
 * Steps 1-5 of the job without the save (`buildNative`): version 1 as the job would save it, for the
 * re-import to merge into the stored presentation instead (`reimport.ts`, design/27 §11).
 */
export type NativeBuild = {
  /**
   * The presentation as version 1 is saved (sanitized, parsed, `Slide.pptx.digest` set, `source.native`,
   * `source.log`), under `PptxNativeProgress.presentationId`; only the slides `NativeJobEnv.only` asked for.
   */
  p: Presentation;
  /** The LibreOffice follow-up of its slides that wait (`pptx.pending`), by the built slides' ids. */
  lo: PptxLoSlide[];
  /** Every slide the deck lists, in order (also those `only` left out). */
  listed: SlideRef[];
  /**
   * The text of each converted slide's text bodies (its text objects, then the text baked into its art), by
   * `SlideRef.index`, read before any slide became a picture: what a legacy page's text boxes were made of.
   */
  texts: Map<number, string[]>;
  /**
   * Where those text bodies are, in the 1920x1080 contain frame a legacy page's text boxes used (what the old
   * 'Make editable' laid its text boxes at): a re-import tells a made-editable box the volunteer corrected
   * from one added in ordo by its place.
   */
  textBoxes: Map<number, { text: string; box: Box }[]>;
  /** The clips the built slides play (their media jobs are queued with the save) and every clip stored. */
  clipIds: Set<string>;
  clipsCreated: string[];
  /** Slides made compact pictures for a budget: none since M9's ladder (kept for the result's shape). */
  compact: number;
  /**
   * B3: the deck's embedded faces the build measured with, staged (`stageEmbeddedFonts`): the caller commits them
   * with its save, and discards them when it saves nothing. Absent with ORDO_EMBEDDED_FONTS off.
   */
  faces?: StagedFaces;
  /** Slides the budget ladder simplified (formatting or decorations left out, or stored minimal). */
  simplified: number;
  missingFonts: string[];
  /** Q24.b: slides stored with a pre-render record, every one kept whole (0 when this hub keeps none whole). */
  whole: number;
  /** Q24.b: whether this build kept heavy slides whole (the job's one decision, `wholeSlidesFor`). */
  keepsWhole: boolean;
  /** B2: whether this build lifted the anchors of the whole-slide plan (`movingOn`, with `keepsWhole`). */
  keepsAnchored?: boolean;
  /** Q53: what the picture step of shapes came to; absent when the deck held no shape it looked at. */
  rasters?: RasterCounts;
  /** B5 Part A: what the put-back conversion (`NativeJobEnv.putBack`) came to, by deck slide (`SlideRef.index`). */
  putBack?: Map<number, PutBackResult>;
};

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
    const file = deps.lib.getFile(pl.hash);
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

/**
 * A slide of a failed batch converted again on its own gets this long before its worker is stopped (the
 * pool's own timeout is 2 minutes for a batch of up to 150 slides).
 */
export const RETRY_SLIDE_MS = 30_000;
/** The text rescue: per slide, and for the whole import (lo-dependencies §4.5). */
export const RESCUE_SLIDE_MS = 2_000;
export const RESCUE_TOTAL_MS = 2 * 60_000;

type Limits = {
  batchSlides: number;
  batchXmlBytes: number;
  importPoolMs: number;
  geomFileBytes: number;
  batchGeomBytes: number;
  retrySlideMs: number;
  rescueSlideMs: number;
  rescueTotalMs: number;
  /** Reads a call's slide parts from the stored deck (`NativeJobEnv.readSlideParts`). */
  readSlides: NonNullable<NativeJobEnv['readSlideParts']>;
};

/** The job's limits: `PPTX_LIMITS` and the rescue's, or the smaller ones the env gives (tests). */
function jobLimits(env: NativeJobEnv): Limits {
  return {
    batchSlides: env.limits?.batchSlides ?? PPTX_LIMITS.batchSlides,
    batchXmlBytes: env.limits?.batchXmlBytes ?? PPTX_LIMITS.batchXmlBytes,
    importPoolMs: env.limits?.importPoolMs ?? PPTX_LIMITS.importPoolMs,
    geomFileBytes: env.limits?.geomFileBytes ?? PPTX_LIMITS.geomFileBytes,
    batchGeomBytes: env.limits?.batchGeomBytes ?? PPTX_LIMITS.batchGeomBytes,
    retrySlideMs: env.limits?.retrySlideMs ?? RETRY_SLIDE_MS,
    rescueSlideMs: env.limits?.rescueSlideMs ?? RESCUE_SLIDE_MS,
    rescueTotalMs: env.limits?.rescueTotalMs ?? RESCUE_TOTAL_MS,
    readSlides: env.readSlideParts ?? readSlideParts,
  };
}

/** Parts read once by the scan and never by a batch. */
const NOTES_PART = /^ppt\/(notesSlides|notesMasters)\//i;
/** A spilled picture's first bytes read for its size (a JPEG's frame header can follow large metadata). */
const SIZE_HEAD_BYTES = 64 * 1024;
const SIZE_HEAD_MAX_BYTES = 1024 * 1024;
/** Job log lines of one kind before the rest are only counted (the job log keeps 500 lines). */
const JOB_LOG_LINES = 20;
/** How often the picture resume pairs are written while pictures are stored. */
const SAVE_EVERY_MS = 1_000;

/**
 * Another batch's slide, as a batch sees it: the root alone with its show flag, so every batch lists the deck
 * exactly as the scan did (indexes and shown places), without the other slides' content. No deck bytes.
 */
const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const STUB_SHOWN = new TextEncoder().encode(`<p:sld xmlns:p="${P_NS}"/>`);
const STUB_HIDDEN = new TextEncoder().encode(`<p:sld xmlns:p="${P_NS}" show="0"/>`);
/** A picture's display need when it cannot be measured: the widest output (design/27 §4). */
const DEFAULT_NEED_PX = 3_840;

/** A slide's own parts (its XML and relationships part), each in a buffer of its own. */
type SlideParts = Map<string, Uint8Array>;

/** What every `pptx-scene` batch call of one import shares (`NativeImport.batch`). */
type BatchCall = {
  shared: Map<string, Uint8Array>;
  listed: readonly SlideRef[];
  base: Omit<SceneTaskInput, 'parts' | 'range'>;
  out: Map<number, Converted>;
  /** The declared bytes of slide `i`'s part (its size in the directory: the slide itself is read only for its call). */
  bytes: (i: number) => number;
  /** The own parts of the slides `indexes`, read from the stored deck now (`NativeImport.ownParts`). */
  own: (indexes: readonly number[]) => Promise<Map<number, SlideParts>>;
};

/** `v` in a buffer of its own: a part that is a view into a larger inflated buffer would keep the larger one alive. */
function ownBuffer(v: Uint8Array): Uint8Array {
  return !v.byteLength || (v.byteOffset === 0 && v.byteLength === v.buffer.byteLength)
    ? v
    : new Uint8Array(v);
}

class Cancelled extends Error {
  constructor() {
    super('cancelled');
  }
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
    const file = deps.lib.getFile(pl.hash);
    if (!file) throw new Error('The uploaded deck is missing');
    done.presentationId ??= newId();
    save();
    const job = new NativeImport(deps, pool, limits, ctx, done, save);
    const scratch = await deps.store.tmpDir();
    let result: PptxNativeResult;
    try {
      result = await job.run(deps.store.abs(file.path), scratch);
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

/** One run of the job (state shared by its steps). */
class NativeImport {
  /** The import core's steps 3-5 and their state (`@ordo/importers` `pptx-core.ts`): `source.log` and outline files. */
  private readonly core: ImportCore;
  private readonly options: PptxImportOptions;
  /** The presentation's title (0.16.0 HD-4: a part's "Title (part k of n)" once the deck is listed). */
  private title: string;
  private readonly deps: PptxDeps;
  private readonly pool: Pick<CpuPool, 'run'>;
  private readonly limits: Limits;
  /** The XML parts the read left out for their size (`readDeckXml`): a slide on one is past the reader's bounds (W9). */
  private oversized = new Set<string>();
  private readonly ctx: JobCtx<PptxNativePayload>;
  private readonly done: PptxNativeProgress;
  private readonly save: () => void;
  private readonly only: NativeJobEnv['only'];
  private poolMs = 0;
  /** 0.16.0 HD-5: whether some slide kept only its text because the import's pool time ran out. */
  timedOut = false;
  /** HD-5 (W8): the first and last listed positions the pool time ran out for (-1: none). */
  private late = { lo: -1, hi: -1 };
  /** HD-4 (W7): the first import of a split deck: how many slides the deck lists and every part's title. */
  private split: { listed: number; titles: string[] } | undefined;

  private markLate(i: number): void {
    if (this.late.lo < 0 || i < this.late.lo) this.late.lo = i;
    if (i > this.late.hi) this.late.hi = i;
  }
  /** The largest worker heap a pool call reported (the §13 budget: ≤ 256 MB). */
  private heapMb = 0;
  private jobLines = new Map<string, number>();
  private scratch = '';
  /** B3 embedded fonts: this deck's decoded faces (`Font.scope` = the presentation), measured with first. */
  private scopedFaces: Font[] = [];
  /**
   * B3 deepen: a build that saves nothing itself (`buildOnly`: a re-import, Reset slide, Make shapes editable) keeps
   * its decoded faces staged here; its caller commits them with its save or discards them. Undefined: written at once.
   */
  private staged: StagedFaces | undefined;
  private stageFaces = false;
  /** HD-4 (review live-2): a rebuild of a stored presentation (`buildOnly`), never a first import of a split deck. */
  private rebuild = false;
  /** The stored deck the calls' slides are read from. */
  private deck = '';
  /** The slide parts of the deck read slide by slide (`readDeckXml` 'deferred'), with their declared sizes. */
  private deferred = new Map<string, number>();
  /** Media ids of the deck's clips: queued after version 1 and its follow-up, never the presentation's background. */
  private clipIds = new Set<string>();
  /** The metafile parts ordo drew, and what each became. */
  private readonly drawnMetafiles = new Map<string, MetafileKind>();
  /** Bytes of the clips spilled (what the layouts' pictures leave them). */
  private clipBytes = 0;
  /** The clips this run created (`ClipImport.created`). */
  private clipsCreated: string[] = [];
  /** Baked pictures by their key in the drafts' part maps (M6, `bakes.ts`): source part and recipe. */
  private readonly bakes = new Map<string, { part: string; bake: PictureBake }>();
  /** Q53: who draws the pictures of many-point shapes, decided once at the start (`rastersFor`); 'off' makes none. */
  private maker: RasterMaker = 'off';
  /** Q53: why a hub with no maker of its own makes none ('no-maker', 'libreoffice'), for the report. */
  private makerOff: 'no-maker' | 'libreoffice' | undefined;
  /** Q53: 'off' for a Reset slide (the picture step is skipped on purpose). */
  private readonly rasterRequest: 'off' | undefined;
  /** B5 Part A: the stored picture of shapes a put-back conversion writes as its shapes (`NativeJobEnv.putBack`). */
  private readonly putBack: RasterPutBack | undefined;
  /** B5 Part A: what became of it, by deck slide. */
  private readonly putBackResults = new Map<number, PutBackResult>();
  /** Q53: the recipes of the pool's calls by their hash (each once, within `RASTER_RECIPE_BYTES.import`), dropped once stored. */
  private readonly rasterRecipes = new Map<string, RegisteredRaster>();
  private rasterRecipeBytes = 0;
  /** Q53: what the picture step came to, once it ran (`PptxNativeResult.rasters`). */
  private rasterCounts: RasterCounts | undefined;
  /** Q53: the stored pictures of shapes by their key (`rasterMapKey`), read by step 4's maps. */
  private rasterKept = new Map<string, string>();
  /** Q53: a slide converted again without the picture step (`rasterOptions` then asks for none). */
  private reconverting = false;
  /** The decoded-megapixel budget of the import: the pictures of shapes and the bakes and prepared pictures share it. */
  private readonly pictureBudget = new PictureBudget();
  /** Q53: what the slides' plans said, summed (`EmittedSlide.rasterInfo`). */
  private readonly rasterStats = {
    candidates: 0,
    skipped: { text: 0, effects: 0, fill: 0, anchored: 0, other: 0 },
    reasons: new Set<string>(),
  };
  /** Rule H: the system faces a batch measured a table with, each logged once (`systemFacesUsed`). */
  private readonly systemFacesLogged = new Set<string>();

  constructor(
    deps: PptxDeps,
    pool: Pick<CpuPool, 'run'>,
    limits: Limits,
    ctx: JobCtx<PptxNativePayload>,
    done: PptxNativeProgress,
    save: () => void,
    only?: NativeJobEnv['only'],
    reserve = 0,
    heavyReserve = 0,
    rasters?: 'off',
    putBack?: RasterPutBack,
  ) {
    this.rasterRequest = rasters;
    this.putBack = putBack;
    this.deps = deps;
    this.pool = pool;
    this.limits = limits;
    this.ctx = ctx;
    this.done = done;
    this.save = save;
    this.only = only;
    this.options = ctx.payload.options ?? {};
    // The upload's file name: one line, like every other string that reaches a list or a log.
    this.title = logSafe(baseName(ctx.payload.name), 300) || 'PowerPoint';
    // LibreOffice can draw what ordo cannot (`HubTools`): decided once the tools are known (`steps`).
    this.core = new ImportCore({
      lo: true,
      log: new ImportLog(),
      warn: (kind, msg) => this.warn(kind, msg),
      geomFileBytes: limits.geomFileBytes,
      reserve,
      heavyReserve,
    });
  }

  /**
   * 0.16.0 HD-4 (`PPTX_SPLIT_ON`): a deck listing more than 2,000 slides imports as parts of 2,000 (`splitParts`):
   * this job imports its part (the first when the payload names none, which then queues the others, once), titled
   * "Title (part k of n)". A rebuild of a stored part (`buildOnly`: Re-import, Reset slide, the HD-5 finish job)
   * takes the part its stored slides came from and queues and renames nothing (`planPart`, review live-2). The wanted
   * set is the part's window, within what `only` asked. Off, or a deck of 2,000 or fewer: `only`'s answer unchanged.
   */
  private partWant(
    listed: readonly SlideRef[],
    want: ReadonlySet<number> | undefined,
  ): ReadonlySet<number> | undefined {
    if (!PPTX_SPLIT_ON || listed.length <= MAX_SLIDES) return want;
    const pl = this.ctx.payload;
    const given = pl.part ?? this.done.part;
    const plan = planPart(listed.length, this.title, given, this.storedIndexes());
    const part = plan.part;
    if (!given && !this.rebuild) {
      for (const p of plan.queue)
        this.deps.jobs.enqueue(
          'pptx-native',
          { hash: pl.hash, name: pl.name, ...(pl.options ? { options: pl.options } : {}), part: p },
          'light',
        );
      this.done.part = part;
      this.save();
      this.split = {
        listed: listed.length,
        titles: splitParts(listed.length, this.title).map((x) => x.title),
      };
      this.log.add('info', `${listed.length} slides: imported as ${plan.queue.length + 1} presentations`);
    }
    this.title = plan.title;
    const out = new Set<number>();
    for (const r of listed)
      if (r.index >= part.from && r.index < part.to && (!want || want.has(r.index))) out.add(r.index);
    return out;
  }

  /** HD-4: a rebuild's stored slides' deck indexes (`planPart`, `scanWindow`); undefined for a first import. */
  private storedIndexes(): { indexes: number[] } | undefined {
    if (!this.rebuild) return undefined;
    const stored = this.done.presentationId
      ? this.deps.lib.presentations.get(this.done.presentationId)
      : undefined;
    const indexes: number[] = [];
    if (stored)
      for (const sec of stored.sections)
        for (const sl of sec.slides) if (typeof sl.pptx?.index === 'number') indexes.push(sl.pptx.index);
    return { indexes };
  }

  /**
   * HD-4: the window the scan reads (`SceneTaskInput.scanWindow`), known before the deck is listed: the pool task uses it
   * only for a deck over 2,000 slides. Off: none (0.15.0's call).
   */
  private scanWindow(): { from: number; to: number } | undefined {
    if (!PPTX_SPLIT_ON) return undefined;
    return scanWindow(this.ctx.payload.part ?? this.done.part, this.title, this.storedIndexes());
  }

  /**
   * The bytes this run may extract (pictures, then clips): the import's `spillBytes`, or (HD-4) for a later part of a split
   * deck what the parts before it leave of them (`partShare` over their picture and clip bytes, `partMedia`, review
   * imp-d1-split-share), so the parts of one deck never extract more than the one import would and a part keeps what the
   * others do not use.
   */
  private async spillBudget(deck: string, partMedia: readonly string[][] | undefined): Promise<number> {
    if (!PPTX_SPLIT_ON || !partMedia?.length) return PPTX_LIMITS.spillBytes;
    let sizes: Map<string, number>;
    try {
      sizes = await mediaSizes(deck, this.ctx.signal, partMedia.flat());
    } catch (e) {
      this.checkCancelled();
      throw new Error(`The deck's images could not be read: ${logSafe(errorMessage(e))}`);
    }
    const need = partMedia.map((names) => {
      let bytes = 0;
      for (const n of new Set(names)) bytes += sizes.get(n) ?? 0;
      return bytes;
    });
    return partShare(PPTX_LIMITS.spillBytes, need);
  }

  /** `source.log` (the core's). */
  private get log(): ImportLog {
    return this.core.log;
  }

  /** Whether LibreOffice draws what ordo cannot (the core's). */
  private get lo(): boolean {
    return this.core.lo;
  }

  /**
   * Q24.b: whether this import keeps heavy, eligible slides whole (the core's): decided once, when the tools are known
   * (`steps`, C-IW3), and used for the pool's parse, the check of a browser scene, the import core and the result,
   * so one import never mixes two plans.
   */
  private get whole(): boolean {
    return this.core.whole;
  }

  /** B2: whether this import's whole-slide plan lifts the anchors (the core's, decided with `whole`). */
  private get anchored(): boolean {
    return this.core.anchored === true;
  }

  /**
   * Q53: the pool call's options for the pictures of shapes: 'plan' with the maker when this hub draws them, 'detect' on a hub
   * that cannot (it counts the shapes so the report can say so, and changes nothing), none otherwise (today's call).
   */
  private rasterOptions(): Pick<SceneTaskInput, 'rasters' | 'rasterMaker' | 'rasterPutBack'> {
    if (this.reconverting) return {};
    // B5 Part A: the plan runs whatever maker this hub has; nothing is drawn (`putBackOnly`).
    if (this.putBack) return { rasters: 'plan', rasterMaker: 'page', rasterPutBack: this.putBack };
    if (this.maker !== 'off' && this.maker !== undefined) return { rasters: 'plan', rasterMaker: this.maker };
    return this.makerOff ? { rasters: 'detect' } : {};
  }

  /** Q53: one recipe of a pool call, kept within the import's recipe budget; its placeholder stands for its key in the part map. */
  private collectRaster(r: RegisteredRaster, media: Map<string, string>): void {
    media.set(r.id, rasterMapKey(r.hash));
    if (this.rasterRecipes.has(r.hash)) return;
    // Past the import's recipe budget the recipe is not kept: nothing stores its picture and the shapes are put back.
    if (this.rasterRecipeBytes + r.bytes > RASTER_RECIPE_BYTES.import) {
      this.rasterStats.reasons.add('budget');
      return;
    }
    this.rasterRecipeBytes += r.bytes;
    this.rasterRecipes.set(r.hash, r);
  }

  /** A warning in the job log (at most `JOB_LOG_LINES` per kind) and in `source.log`. */
  private warn(kind: string, msg: string): void {
    this.log.add('warn', msg);
    const n = (this.jobLines.get(kind) ?? 0) + 1;
    this.jobLines.set(kind, n);
    if (n <= JOB_LOG_LINES) this.ctx.log(`[warn] ${logSafe(msg, 400)}`);
    else if (n === JOB_LOG_LINES + 1)
      this.ctx.log(`[warn] more ${kind} warnings are in the presentation's import log`);
  }

  private checkCancelled(): void {
    if (this.ctx.signal.aborted) throw new Cancelled();
  }

  /**
   * Rule H: the job's log names each system face a table was measured with, once ('table cells in Hangul
   * measured with this computer's face wqy-zenhei.ttc').
   */
  private systemFacesUsed(used: readonly string[] | undefined): void {
    for (const u of used ?? []) {
      if (this.systemFacesLogged.has(u) || this.systemFacesLogged.size >= 8) continue;
      this.systemFacesLogged.add(u);
      const [script = '', ...file] = u.split(' ');
      const msg = `table cells in ${SCRIPT_NAMES[script] ?? 'a script'} measured with this computer's face ${logSafe(file.join(' '), 120)} (the font library has none for it)`;
      this.ctx.log(msg);
    }
  }

  /** A `pptx-scene` pool call; `timeoutMs` stops its worker sooner than the pool's own timeout. */
  private async scene(
    input: SceneTaskInput,
    transfer: ArrayBuffer[] = [],
    timeoutMs?: number,
  ): Promise<SceneTaskOutput> {
    const t0 = performance.now();
    const signal =
      timeoutMs === undefined
        ? this.ctx.signal
        : AbortSignal.any([this.ctx.signal, AbortSignal.timeout(Math.max(1, timeoutMs))]);
    try {
      const out = await this.pool.run('pptx-scene', input, { signal, transfer });
      this.heapMb = Math.max(this.heapMb, out.heapMb);
      return out;
    } finally {
      this.poolMs += performance.now() - t0;
    }
  }

  async run(deck: string, scratch: string): Promise<PptxNativeResult> {
    return this.guard(async () => {
      const t0 = performance.now();
      const result = this.saveVersion1(await this.steps(deck, scratch));
      this.ctx.log(
        `version 1 saved in ${Math.round(performance.now() - t0)} ms: ${result.native} native, ${result.hybrid} hybrid, ` +
          `${result.picture} image slide(s)${result.pending ? `, ${result.pending} waiting for LibreOffice` : ''}` +
          (result.missing ? `, ${result.missing} with something ordo cannot draw` : ''),
      );
      return result;
    });
  }

  /** ORDO_EMBEDDED_FONTS (B3): this import decodes and uses the deck's embedded faces. */
  private get embeddedOn(): boolean {
    return this.deps.cfg.embeddedFonts?.on === true;
  }

  /** The deck's embedded faces for this presentation (`embeddedFonts.ts`); a failure never fails the import. */
  private async embeddedFaces(deck: string, scratch: string): Promise<Font[]> {
    const t0 = performance.now();
    const staged = await stageEmbeddedFonts({
      deck,
      scratch,
      presentationId: this.done.presentationId!,
      lib: this.deps.lib,
      store: this.deps.store,
      pool: this.pool,
      signal: this.ctx.signal,
      locked: (id) => this.deps.locked(id),
      log: (level, line) => {
        this.ctx.log(level === 'warn' ? `[warn] ${line}` : line);
        if (level === 'warn' || /face\(s\) used/.test(line)) this.log.add(level, line);
      },
    });
    // The first import writes its faces now (a failed run drops them with its presentation); a build that saves
    // nothing itself leaves them staged for its caller.
    let faces = staged.faces;
    if (this.stageFaces) this.staged = staged;
    else faces = await staged.commit();
    try {
      this.checkCancelled();
    } catch (e) {
      await staged.discard();
      throw e;
    }
    if (faces.length) this.ctx.log(`embedded fonts read in ${Math.round(performance.now() - t0)} ms`);
    return faces;
  }

  /**
   * Steps 1-5 only (`buildNative`): nothing is saved, and the deck's embedded faces are only staged
   * (`NativeBuild.faces`): the caller commits them with its save, or discards them. A build that fails discards them.
   */
  async buildOnly(deck: string, scratch: string): Promise<NativeBuild> {
    this.stageFaces = true;
    this.rebuild = true;
    try {
      const b = await this.guard(() => this.steps(deck, scratch));
      return this.staged ? { ...b, faces: this.staged } : b;
    } catch (e) {
      await this.staged?.discard();
      throw e;
    }
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      // Clips stored without their media job (queued with version 1): never left waiting for it. Those of an
      // earlier attempt (the resume pairs) are queued by `runNative`, whatever stops the run.
      for (const id of this.clipsCreated) this.deps.media.queue(id);
      throw e;
    }
  }

  private async steps(deck: string, scratch: string): Promise<NativeBuild> {
    const { ctx } = this;
    this.scratch = scratch;
    this.deck = deck;
    // M9: whether anything will draw what ordo cannot (the probes settle within 30 s of the start). Only a
    // LibreOffice known absent or turned off means nothing will: a 'broken' one (its probe timed out on a slow
    // start) is probed again first, and while it does not answer the art still waits for it, the follow-up
    // probing it again before it gives up (`fallback.ts` `loJob`, `LO_PROBE_RETRIES`).
    const lo = await this.deps.tools.recheck();
    this.core.lo = lo !== 'absent' && lo !== 'off';
    this.core.whole = wholeSlidesFor({ prerender: prerenderOn(this.deps.cfg), lo: this.lo });
    // B2: decided with `whole`, once: the pool's parse, a browser scene's check and the import core read it.
    this.core.anchored = this.core.whole && movingOn(this.deps.cfg);
    // Q53: who draws the pictures of many-point shapes, decided ONCE (an import never mixes two makers): the hub's own Chromium,
    // or none (LibreOffice's art as today, or today's boxes), and never for a Reset slide.
    const makerArgs = {
      prerender: prerenderOn(this.deps.cfg),
      lo: this.lo,
      chromium: this.deps.tools.has('chromium'),
      poppler: this.deps.tools.has('pdftoppm'),
      ...(this.rasterRequest === 'off' ? { request: 'off' as const } : {}),
    };
    this.maker = rastersFor(makerArgs);
    this.makerOff = rasterOffReason(makerArgs);
    // B5 Part A: a put-back conversion draws no picture, so it never waits for a service (the re-import's lock rule stands).
    if (this.putBack) {
      this.maker = 'off';
      this.makerOff = undefined;
    }
    // The picture step is DEFERRED while ANY service is live (D4): before any work, the job goes back to the queue.
    if (this.maker !== 'off' && anyServiceLive(this.deps)) deferForService(ctx, this.deps.jobs.pacing);
    if (this.lo && lo !== 'available') {
      ctx.log(
        '[warn] LibreOffice does not answer yet: what ordo cannot draw waits for it, tried again later',
      );
      this.log.add('warn', 'LibreOffice is not responding yet: its images will be retried later');
    }
    if (!this.lo) {
      ctx.log('this hub has no LibreOffice: ordo draws the slides, and lists what it cannot draw');
      this.log.add('info', 'no LibreOffice on this hub: what ordo cannot draw is listed on its slides');
    }

    // B3 embedded fonts (ORDO_EMBEDDED_FONTS): the deck's faces decoded and stored BEFORE the slides are parsed, so
    // autofit and wrap measure with the faces they will be drawn with.
    if (this.embeddedOn) this.scopedFaces = await this.embeddedFaces(deck, scratch);

    if (ctx.payload.sceneHash) {
      // C4 (ORDO_BROWSER_FONTS): the keys of the faces this import measures with (those it decoded, and those an
      // earlier import stored that a passing failure kept): the scene is used only when it names exactly these.
      const embedded = browserFontsOn(this.deps.cfg) ? embeddedKeys(this.scopedFaces) : undefined;
      // A browser's scene was measured without this deck's embedded faces: the hub parses the deck itself.
      if (this.scopedFaces.length && !embedded) {
        ctx.log('the scene parsed in the browser was not used (embedded fonts): parsed here');
        this.log.add('info', 'the scene parsed in the browser was not used: the hub parsed the deck');
      } else {
        const fromClient = await this.stepsFromClientScene(deck, scratch, ctx.payload.sceneHash, embedded);
        if (fromClient) return fromClient;
      }
    }

    // 1. XML parts in memory; every other part a placeholder.
    const parts = await this.readXml(deck, scratch);
    ctx.progress(0.05);

    // 2a. The scan: deck facts, referenced pictures, notes.
    let first: SceneTaskOutput;
    const window = this.scanWindow();
    try {
      first = await this.scene({
        parts,
        pictureSizes: [],
        range: { from: 0, to: 0 },
        options: this.options,
        scan: true,
        ...(window ? { scanWindow: window } : {}),
      });
    } catch (e) {
      this.checkCancelled();
      if (e instanceof WorkerStartError) this.noPool(e.message);
      throw new Error(`The deck could not be read: ${logSafe(errorMessage(e))}`);
    }
    const scan = first.scan!;
    const listed = first.result.listed;
    if (!listed.length) throw new Error('The deck has no slides');
    // The slides' heads served the slide list; each call reads its own slides from the stored deck.
    this.dropHeads(parts, listed);
    for (const n of first.result.notes) this.log.add('info', n);
    ctx.log(`${listed.length} slide(s), ${scan.pictures.length} image(s) referenced`);
    ctx.progress(0.1);

    // 2b. Referenced pictures spilled, their sizes read; then the clips, within what the pictures left.
    const budget = await this.spillBudget(deck, first.partMedia);
    const spilled = await this.spillPictures(deck, scratch, scan, budget);
    const pictureSizes: [string, PictureHeader][] = [];
    let spilledBytes = 0;
    for (const [part, path] of spilled) {
      const px = await spilledSize(path);
      if (px) pictureSizes.push([part, px]);
      spilledBytes += await stat(path).then(
        (s) => s.size,
        () => 0,
      );
    }
    await this.metafiles(deck, scratch, scan, spilled, pictureSizes);
    const clipFiles = await this.spillClips(deck, scratch, scan, budget - spilledBytes);
    const mediaKinds: [string, 'video' | 'audio'][] = [];
    for (const [part, f] of clipFiles) if (f.kind) mediaKinds.push([part, f.kind]);

    // 2c. The slides, in batches (a re-import: only those it asks for; HD-4: only this part's).
    const want = this.partWant(listed, this.only?.(listed));
    const converted = await this.convert(parts, listed, pictureSizes, mediaKinds, want);
    // 2d. The layouts and themes for new slides, after everything the slides need: their pictures get what is left.
    const extra = this.wantsLayouts
      ? await this.spillLayouts(deck, scratch, scan, budget - spilledBytes - this.clipBytes)
      : undefined;
    if (extra) await this.layouts(parts, listed, [...pictureSizes, ...extra.sizes], converted);
    parts.clear();
    ctx.log(
      `converted in ${Math.round(this.poolMs)} ms of pool time, worker heap ${Math.round(this.heapMb)} MB`,
    );
    // Q53: the pictures of many-point shapes are drawn now, BEFORE the slides are budgeted and stored: a slide whose picture could
    // not be made is converted again without the picture step, so it is exactly the slide an import made before (never a slide
    // that holds a run's hundreds of shapes put back past every budget).
    if (this.putBack) this.putBackOnly(converted);
    else await this.rasterStep(deck, scratch, listed, pictureSizes, mediaKinds, converted);
    const texts = new Map([...converted].map(([index, c]) => [index, bodyTexts(c.s)]));
    const textBoxes = new Map([...converted].map(([index, c]) => [index, bodyBoxes(c.s)]));

    // 3. Drafts, classes and the size budgets (M9: the budget ladder; with LibreOffice a slide over 64 KB it
    // would simplify keeps its page, `ImportCore.pageForBudget`).
    const drafts = this.core.drafts(want ? listed.filter((r) => want.has(r.index)) : listed, converted, scan);
    this.core.cutWarnings(drafts);
    const simplified = this.core.budget(drafts);

    // 3b. Geometry files the kept slides name (M6 round 2, `geoms.ts`); the objects that name one that could
    // not be stored are left out (they would draw nothing where their outline is).
    await this.storeGeoms(drafts);
    await this.storeLayoutGeoms();
    this.checkCancelled();

    // 3c. Clips: stored (their media jobs queued with version 1), placeholders replaced.
    await this.clips(drafts, clipFiles);
    this.checkCancelled();

    // 4. Pictures.
    const stored = await this.pictures(
      drafts,
      new Map([...spilled, ...(extra?.files ?? [])]),
      new Map([...pictureSizes, ...(extra?.sizes ?? [])]),
    );
    ctx.progress(0.95);

    // 5. Version 1, assembled (`saveVersion1` saves it).
    const built = this.assemble(drafts, stored, first.result.sections, first.result.slideRect, scan);
    return { ...built, listed: [...listed], texts, textBoxes, compact: 0, simplified };
  }

  /**
   * A scene parsed in the uploading browser (`parsePptxScene`, `PptxNativePayload.sceneHash`) in place of
   * step 2's batches: read, parsed and checked in the pool (`clientScene.ts`: the schema with its bounds, this
   * hub's converter version, stored fields and LibreOffice, every shape file re-checked and re-hashed), then
   * the pictures and clips spilled from the stored deck as for the hub's own parse, and the import core's
   * steps 3-5. No slide is converted here but for the text rescue of a slide the client could not read
   * (`rescueClientSlides`). A refused scene, a pool that fails on it or one that is gone: undefined, and the
   * hub parses the deck itself, saying why in the job's log.
   */
  private async stepsFromClientScene(
    deck: string,
    scratch: string,
    sceneHash: string,
    embedded?: string[],
  ): Promise<NativeBuild | undefined> {
    const { ctx } = this;
    const sf = this.deps.lib.getFile(sceneHash);
    if (!sf) return undefined;
    // Rule H: the scripts this hub measures table cells in with a face only its computer has (the faces it
    // resolved at start, awaited, and the library's list; no deck read): the pool task refuses a scene with a
    // table cell in one of them.
    const only = systemOnlyScripts((await this.deps.systemFaces?.ready) ?? [], this.deps.lib.libraryFonts());
    this.checkCancelled();
    let checked: ClientSceneTaskOutput;
    try {
      checked = await this.pool.run(
        'pptx-client-scene',
        {
          file: this.deps.store.abs(sf.path),
          libreoffice: this.lo,
          ...(this.whole ? { wholeSlides: true } : {}),
          ...(this.whole && this.anchored ? { wholeAnchored: true } : {}),
          ...(this.maker !== 'off' ? { rasters: true } : {}),
          ...(only.length ? { systemOnlyScripts: only } : {}),
          // None decoded is the same answer as no list (a scene naming any face is refused either way): the task's
          // input for a deck without embedded faces stays 0.14.0's.
          ...(embedded?.length ? { embedded } : {}),
        },
        { signal: ctx.signal },
      );
    } catch (e) {
      this.checkCancelled();
      checked = { refused: `its check failed (${logSafe(errorMessage(e), 120)})` };
    }
    if ('refused' in checked) {
      ctx.log(`the scene parsed in the browser was not used (${logSafe(checked.refused, 200)}): parsed here`);
      this.log.add('info', 'the scene parsed in the browser was not used: the hub parsed the deck');
      return undefined;
    }
    const raw = checked.scene;
    // HD-4: a browser lists at most 2,000 slides; a scene at that bound may stand for a longer deck, which the hub
    // imports in parts from the file (the browser hands such a deck over: `pptx-client.ts`).
    if (PPTX_SPLIT_ON && raw.listed.length >= MAX_SLIDES) {
      ctx.log(
        'the scene parsed in the browser lists 2,000 slides: parsed here, in parts if the deck is longer',
      );
      this.log.add('info', 'the scene parsed in the browser was not used: the hub parsed the deck');
      return undefined;
    }
    const drawnFiles = new Map<string, string>();
    const drawnSizes: [string, PictureHeader][] = [];
    await this.metafiles(deck, scratch, raw.scan, drawnFiles, drawnSizes);
    if (!sameParts(raw.metafiles ?? [], this.drawnMetafiles)) {
      // Its slides hold other metafiles as pictures than the ones this hub drew.
      ctx.log('the scene parsed in the browser drew other metafiles than this hub: parsed here');
      this.log.add('info', 'the scene parsed in the browser was not used: the hub parsed the deck');
      return undefined;
    }
    ctx.log('the deck was parsed in the browser: the hub checked its scene and builds from it');
    if (embedded?.length) ctx.log(`${embedded.length} embedded face(s) matched`);

    for (const path of raw.oversized ?? [])
      this.warn('part', `${logSafe(path)} is over ${PPTX_LIMITS.xmlPartBytes / 1024 ** 2} MB: not read`);
    if (raw.fonts && !this.embeddedOn)
      this.log.add('info', `${raw.fonts} embedded font part(s) not used (embedded fonts come later)`);

    const scan = raw.scan;
    const listed = raw.listed;
    if (!listed.length) throw new Error('The deck has no slides');
    for (const n of raw.notes ?? []) this.log.add('info', n);
    ctx.log(`${listed.length} slide(s), ${scan.pictures.length} image(s) referenced (parsed on client)`);
    ctx.progress(0.1);

    const spilled = await this.spillPictures(deck, scratch, scan);
    const pictureSizes: [string, PictureHeader][] = [];
    let spilledBytes = 0;
    for (const [part, path] of spilled) {
      const px = await spilledSize(path);
      if (px) pictureSizes.push([part, px]);
      spilledBytes += await stat(path).then(
        (s) => s.size,
        () => 0,
      );
    }
    for (const [part, file] of drawnFiles) spilled.set(part, file);
    pictureSizes.push(...drawnSizes);
    const clipFiles = await this.spillClips(deck, scratch, scan, PPTX_LIMITS.spillBytes - spilledBytes);

    const want = this.only?.(listed);
    const media = new Map(raw.media.map((m) => [m.id, m.bake ? this.bakeKeyOf(m.part, m.bake) : m.part]));
    const extras = new Map(raw.extras.map((e) => [e.index, e]));
    // Q53: a scene the hub took although it holds many-point shapes (this hub cannot draw their pictures): the report says so.
    if (this.makerOff) this.rasterStats.candidates += raw.rasterCandidates ?? 0;
    // Shape files as the check re-hashed them; a slide's ref to one it dropped is removed (its shape draws
    // its geometry beside it, else its legacy form), as a batch's unusable file.
    const named = new Map<string, string>();
    for (const g of raw.geomFiles) {
      named.set(g.hash, g.hash);
      this.core.addGeomFile(g);
    }
    // A slide the client's bound on outline files left without its new files (`geomOver`: it keeps their
    // placeholders, `PptxClientScene.geomOver`) loses the objects that name them, as a batch's does (`batch`,
    // M9 `ladder`), and says so (`drafts`, `leftOut`).
    const geomOver = new Set(raw.geomOver ?? []);
    const converted = new Map<number, Converted>();
    for (const s of raw.slides ?? []) {
      if (want && !want.has(s.index)) continue;
      let geomLeft: Converted['geomLeft'];
      if (geomOver.has(s.index)) {
        const left = withoutFiles(s.slide, (ref) => !isShapeFilePlaceholder(ref));
        s.slide = left.slide;
        geomLeft = { dropped: left.dropped, unmasked: left.unmasked, missing: left.missing };
      }
      s.slide = nameGeoms(s.slide, named);
      converted.set(s.index, { s, media, extra: extras.get(s.index), ...(geomLeft ? { geomLeft } : {}) });
    }
    // A slide the client's converter could not read (`unreadable`), or one the scene lacks, keeps its text
    // if the rescue can read it, as in the hub's own parse (`convert`): never a picture for a failure.
    const failed: number[] = [];
    listed.forEach((r, i) => {
      if (want && !want.has(r.index)) return;
      const c = converted.get(r.index);
      const reasons = c?.s.classification?.reasons;
      if (c && !(Array.isArray(reasons) && reasons.includes('unreadable'))) return;
      // A slide past the reader's bounds keeps that reason through the text rescue (W9: its missing entry is `slide:detail`).
      if ((Array.isArray(reasons) && reasons.includes('detail')) || this.oversized.has(r.part))
        this.core.pastBounds.add(r.index);
      converted.delete(r.index);
      failed.push(i);
    });
    if (failed.length) {
      const mediaKinds: [string, 'video' | 'audio'][] = [];
      for (const [part, f] of clipFiles) if (f.kind) mediaKinds.push([part, f.kind]);
      await this.rescueClientSlides(deck, scratch, listed, failed, pictureSizes, mediaKinds, converted);
    }
    ctx.progress(0.6);

    const texts = new Map([...converted].map(([index, c]) => [index, bodyTexts(c.s)]));
    const textBoxes = new Map([...converted].map(([index, c]) => [index, bodyBoxes(c.s)]));

    // The size budgets as for the hub's own parse (M9: the budget ladder; with LibreOffice a slide over 64 KB
    // it would simplify keeps its page).
    const drafts = this.core.drafts(want ? listed.filter((r) => want.has(r.index)) : listed, converted, scan);
    this.core.cutWarnings(drafts);
    const simplified = this.core.budget(drafts);

    await this.storeGeoms(drafts);
    this.checkCancelled();

    await this.clips(drafts, clipFiles);
    this.checkCancelled();

    const extra =
      this.wantsLayouts && raw.layouts
        ? await this.spillLayouts(deck, scratch, scan, PPTX_LIMITS.spillBytes - spilledBytes - this.clipBytes)
        : undefined;
    if (extra) this.takeLayouts(raw.layouts!);
    await this.storeLayoutGeoms();

    const stored = await this.pictures(
      drafts,
      new Map([...spilled, ...(extra?.files ?? [])]),
      new Map([...pictureSizes, ...(extra?.sizes ?? [])]),
    );
    ctx.progress(0.95);

    const built = this.assemble(drafts, stored, raw.sections ?? [], raw.slideRect, scan);
    return { ...built, listed: [...listed], texts, textBoxes, compact: 0, simplified };
  }

  /**
   * A pool that cannot start fails the import (design/27 §12): the deck is never parsed on the event loop,
   * and LibreOffice never sees a deck as uploaded, so there is nothing safe to fall back to (the picture
   * import needs the pool for its render copy too). Nothing was saved; the import can be tried again.
   */
  private noPool(reason: string): never {
    throw new Error(
      `The hub could not start a conversion worker (${logSafe(reason)}): the deck was not imported. Try again in a moment.`,
    );
  }

  /**
   * Step 1: the deck's structure in memory (every XML part but the slides) and each slide's head, within the caps; other parts as empty
   * placeholders (`readDeckXml` 'deferred': the slides themselves are read from the stored deck when a call needs them, so a deck of up
   * to 1 GiB of slide XML imports within the memory of one call).
   */
  private async readXml(deck: string, scratch: string): Promise<Map<string, Uint8Array>> {
    let xml: DeckXml;
    try {
      xml = await readDeckXml(deck, scratch, this.ctx.signal, { slides: 'deferred' });
    } catch (e) {
      this.checkCancelled();
      // W17: a deck whose directory declares more XML than the hub reads, refused before anything was read.
      if (e instanceof XmlTotalError) {
        this.warn('size', e.message);
        throw new Error(logSafe(e.message));
      }
      const msg = errorMessage(e);
      if (/of documents/.test(msg))
        throw new Error(
          `The deck's designs, charts, drawings and slide heads hold more than ${PPTX_LIMITS.xmlWholeBytes / 1024 ** 2} MB of XML, more than an import may keep at once`,
        );
      throw new Error(`The file is not a readable PowerPoint deck: ${logSafe(msg)}`);
    }
    this.deferred = xml.deferred ?? new Map();
    // Kept as empty parts: a slide that needs one is quarantined (picture class), never dropped.
    this.oversized = new Set(xml.oversized);
    for (const path of xml.oversized)
      this.warn('part', `${logSafe(path)} is over ${PPTX_LIMITS.xmlPartBytes / 1024 ** 2} MB: not read`);
    if (xml.fonts && !this.embeddedOn)
      this.log.add('info', `${xml.fonts} embedded font part(s) not used (embedded fonts come later)`);
    // The steps that read a deck whole (the LibreOffice follow-up's render copy, the slide list of PowerPoint's own PDF, the text
    // repair) refuse a deck past `PPTX_LIMITS.xmlWholeBytes`: a follow-up that cannot run is not waited for.
    if (xml.declaredTotal > PPTX_LIMITS.xmlWholeBytes) {
      this.warn(
        'size',
        `This deck holds ${Math.round(xml.declaredTotal / 1024 ** 2)} MB of slide data: more slide data than the ${PPTX_LIMITS.xmlWholeBytes / 1024 ** 2} MB that LibreOffice's follow-up, the slide list of PowerPoint's own PDF and the text repair read at once. None of them runs for it, so what ordo cannot draw is listed on its slides.`,
      );
      this.core.lo = false;
    }
    return xml.parts;
  }

  /**
   * After the scan: the slides' heads are no longer needed (the call's own parts are read when it is made). A slide the deck does not
   * list stays as an empty part, so a relationship to it still resolves.
   */
  private dropHeads(parts: Map<string, Uint8Array>, listed: readonly SlideRef[]): void {
    const own = new Set(listed.map((r) => r.part));
    for (const k of this.deferred.keys()) {
      if (own.has(k)) parts.delete(k);
      else parts.set(k, new Uint8Array(0));
    }
  }

  /**
   * The own parts (the slide's XML and its relationships) of the slides `indexes`: a slide part within the part cap is read from the
   * stored deck now, one past it is the empty placeholder `readXml` left, and the relationships are the structure's.
   */
  private async ownParts(
    parts: Map<string, Uint8Array>,
    listed: readonly SlideRef[],
    indexes: readonly number[],
  ): Promise<Map<number, SlideParts>> {
    const names = indexes.map((i) => listed[i]!.part).filter((p) => this.deferred.has(p));
    let read = new Map<string, Uint8Array>();
    if (names.length) {
      try {
        read = await this.limits.readSlides(this.deck, this.scratch, this.ctx.signal, names);
      } catch (e) {
        this.checkCancelled();
        throw new Error(
          `The deck's slides could not be read again for their conversion: ${logSafe(errorMessage(e))}`,
        );
      }
      this.checkCancelled();
    }
    const out = new Map<number, SlideParts>();
    for (const i of indexes) {
      const part = listed[i]!.part;
      const own: SlideParts = new Map();
      const rels = relsPartOf(part);
      for (const [k, v] of [
        [part, read.get(part) ?? parts.get(part)],
        [rels, parts.get(rels)],
      ] as const)
        if (v) own.set(k, ownBuffer(v));
      out.set(i, own);
    }
    return out;
  }

  /** Step 2b: the referenced pictures spilled under generated names, within the spill budget. */
  private async spillPictures(
    deck: string,
    scratch: string,
    scan: SceneScan,
    bytes: number = PPTX_LIMITS.spillBytes,
  ): Promise<Map<string, string>> {
    if (scan.picturesOver)
      this.warn(
        'picture',
        `${scan.picturesOver} image(s) past the ${PPTX_LIMITS.pictures} a deck may hold are not imported`,
      );
    if (!scan.pictures.length) return new Map();
    let spilled: Awaited<ReturnType<typeof spillDeckParts>>;
    try {
      spilled = await spillDeckParts(
        deck,
        scratch,
        scan.pictures,
        this.ctx.signal,
        bytes < PPTX_LIMITS.spillBytes ? { bytes } : {},
      );
    } catch (e) {
      this.checkCancelled();
      throw new Error(`The deck's images could not be read: ${logSafe(errorMessage(e))}`);
    }
    if (spilled.skippedCount)
      this.warn(
        'picture',
        `${spilled.skippedCount} image(s) past the ${PPTX_LIMITS.spillBytes / 1024 ** 3} GB an import may extract are not imported`,
      );
    return spilled.files;
  }

  /**
   * Step 2b: the metafiles ordo draws itself (`METAFILE_ON`, `metafileTask.ts`), each converted once on the pool: its
   * picture takes the part's place in `spilled` and `sizes`, and the batches read it as a picture (`drawnMetafiles`).
   * One the task cannot draw whole, or fails on, stays LibreOffice's. Never fails the import.
   */
  private async metafiles(
    deck: string,
    scratch: string,
    scan: SceneScan,
    spilled: Map<string, string>,
    sizes: [string, PictureHeader][],
  ): Promise<void> {
    this.drawnMetafiles.clear();
    if (!scan.metafiles.length) return;
    let files: Map<string, string>;
    try {
      const declared = await mediaSizes(deck, this.ctx.signal, new Set(scan.metafiles.flatMap(([, p]) => p)));
      const want = metafilesToDraw(scan, (p) => declared.get(p));
      if (!want.length) return;
      ({ files } = await spillDeckParts(deck, scratch, want, this.ctx.signal));
    } catch (e) {
      this.checkCancelled();
      this.ctx.log(`the deck's metafiles could not be read (${logSafe(errorMessage(e), 200)})`);
      return;
    }
    const fonts = sceneFontFiles(this.deps.lib.libraryFonts(), (p) => this.deps.store.abs(p));
    const left = new Map<string, number>();
    const start = performance.now();
    for (const [part, file] of files) {
      this.checkCancelled();
      const out = `${file}.drawn`;
      let why: string | undefined;
      try {
        const t0 = performance.now();
        if (t0 - start > METAFILE_DECK_LIMITS.ms) {
          left.set('limit:time', (left.get('limit:time') ?? 0) + 1);
          continue;
        }
        const got = await this.pool
          .run('pptx-metafile', { file, out, fonts }, { signal: this.ctx.signal })
          .finally(() => {
            this.poolMs += performance.now() - t0;
          });
        if ('unsupported' in got) why = got.unsupported;
        else {
          this.drawnMetafiles.set(part, got.kind);
          spilled.set(part, out);
          sizes.push([part, metafileHeader(got)]);
        }
      } catch (e) {
        this.checkCancelled();
        if (e instanceof WorkerStartError) this.noPool(e.message);
        why = 'error';
      }
      if (why) left.set(why, (left.get(why) ?? 0) + 1);
      await rm(file, { force: true }).catch(() => undefined);
    }
    this.ctx.log(
      `${this.drawnMetafiles.size} of ${files.size} metafile(s) drawn by ordo` +
        (left.size ? `; not: ${[...left].map(([k, n]) => `${n} ${logSafe(k, 60)}`).join(', ')}` : ''),
    );
  }

  /**
   * A drawn metafile's SVG for one use: at the size it is shown at (`METAFILE_SIZES`), in the blip's colours, as a file of
   * its own.
   */
  private async metafileFor(
    file: string,
    need: number,
    size: PictureHeader | undefined,
    recolor?: PictureBake['recolor'],
  ): Promise<string> {
    const long = size ? need * Math.max(1, size.h / size.w) : need;
    const want = METAFILE_SIZES.find((s) => s >= long) ?? METAFILE_SIZES[METAFILE_SIZES.length - 1]!;
    if (want === METAFILE_LONG && !recolor) return file;
    const svg = metafileSvgAt(await readFile(file, 'utf8'), want);
    const out = join(this.scratch, `${newId()}.svg`);
    await writeFile(out, recolor ? recolorSvg(svg, recolor) : svg);
    return out;
  }

  /**
   * Step 2b: the scan's clip parts spilled within `bytesLeft` and sniffed (`clips.ts`); parts past the limits
   * are warned about here, and each slide that uses one warns again when its clips are stored.
   */
  private async spillClips(
    deck: string,
    scratch: string,
    scan: SceneScan,
    bytesLeft: number,
  ): Promise<Map<string, ClipFile>> {
    if (scan.clipsOver)
      this.warn(
        'clip',
        `${scan.clipsOver} clip(s) past the ${PPTX_LIMITS.clips} a deck may hold are not imported: their posters are shown`,
      );
    const parts = scan.clips ?? [];
    if (!parts.length) return new Map();
    try {
      const got = await spillClips(deck, scratch, parts, bytesLeft, this.ctx.signal);
      for (const f of got.files.values())
        this.clipBytes += await stat(f.file).then(
          (s) => s.size,
          () => 0,
        );
      if (got.skipped)
        this.warn(
          'clip',
          `${got.skipped} clip(s) past the ${PPTX_LIMITS.spillBytes / 1024 ** 3} GiB an import may extract are not imported: their posters are shown`,
        );
      return got.files;
    } catch (e) {
      this.checkCancelled();
      this.warn(
        'clip',
        `the deck's clips could not be read (${logSafe(errorMessage(e))}): their posters are shown`,
      );
      return new Map();
    }
  }

  /** Whether this run takes the file's layouts: an import does; a rebuild merges slides into a deck that has its own. */
  private get wantsLayouts(): boolean {
    return !this.rebuild && !this.only && !this.putBack;
  }

  /** The pictures only the layouts show (`SceneScan.layoutPictures`), spilled within what is left, and their sizes. */
  private async spillLayouts(
    deck: string,
    scratch: string,
    scan: SceneScan,
    bytesLeft: number,
  ): Promise<{ files: Map<string, string>; sizes: [string, PictureHeader][] }> {
    const bytes = Math.min(PPTX_LIMITS.layoutPictureBytes, bytesLeft);
    const none = { files: new Map<string, string>(), sizes: [] };
    if (!scan.layoutPictures?.length || bytes <= 0) return none;
    try {
      const { files } = await spillDeckParts(
        deck,
        await mkdtemp(join(scratch, 'layouts-')),
        scan.layoutPictures,
        this.ctx.signal,
        { parts: PPTX_LIMITS.layoutPictures, bytes },
      );
      const sizes: [string, PictureHeader][] = [];
      for (const [part, path] of files) {
        const px = await spilledSize(path);
        if (px) sizes.push([part, px]);
      }
      return { files, sizes };
    } catch {
      this.checkCancelled();
      return none; // the layouts are kept without these pictures
    }
  }

  /**
   * Step 2d: the layouts and themes of the slides' masters (`readLayouts`, one pool call of its own), kept in the import
   * core until step 5. A call that fails, or a deck whose slides used up the pool time, is an import without them.
   */
  private async layouts(
    parts: Map<string, Uint8Array>,
    listed: readonly SlideRef[],
    pictureSizes: [string, PictureHeader][],
    converted: ReadonlyMap<number, Converted>,
  ): Promise<void> {
    const indexes = [...converted.keys()];
    if (!indexes.length || this.poolMs > this.limits.importPoolMs) return;
    const send = new Map([...parts].filter(([k]) => !NOTES_PART.test(k)));
    for (const r of listed) send.set(r.part, r.hidden ? STUB_HIDDEN : STUB_SHOWN);
    try {
      const t0 = performance.now();
      const r = await this.pool
        .run(
          'pptx-layouts',
          {
            parts: send,
            pictureSizes,
            ...(this.drawnMetafiles.size ? { drawnMetafiles: [...this.drawnMetafiles] } : {}),
            range: indexes.reduce((a, i) => ({ from: Math.min(a.from, i), to: Math.max(a.to, i + 1) }), {
              from: Number.POSITIVE_INFINITY,
              to: 0,
            }),
            options: this.options,
            numbered: numberedSlides([...converted].map(([index, c]) => ({ index, slide: c.s.slide }))),
          },
          { signal: this.ctx.signal },
        )
        .finally(() => {
          this.poolMs += performance.now() - t0;
        });
      this.heapMb = Math.max(this.heapMb, r.heapMb);
      if (!r.layouts) return;
      for (const g of r.geomFiles ?? []) this.core.addGeomFile({ hash: g.hash, bytes: g.bytes });
      this.takeLayouts(r.layouts);
      this.ctx.log(`${r.layouts.layouts.length} layout(s) of ${r.layouts.themes.length} theme(s) read`);
    } catch (e) {
      this.checkCancelled();
      this.ctx.log(
        `the deck's layouts could not be read (${logSafe(errorMessage(e), 200)}): imported without them`,
      );
    }
  }

  /** The layouts read, for step 5: without what names a shape file the import's budget did not take. */
  private takeLayouts(l: SceneLayouts): void {
    const kept = placed(l, (m) => (m.bake ? this.bakeKeyOf(m.part, m.bake) : m.part));
    this.core.layouts = keptLayouts(withoutLayoutFiles(kept, (ref) => this.core.geomFiles.has(ref)));
  }

  /** Step 3b for the layouts: their shape files stored, what names one that was not left out. */
  private async storeLayoutGeoms(): Promise<void> {
    const l = this.core.layouts;
    const names = l && layoutFileRefs(l);
    if (!l || !names?.length) return;
    const r = await storeGeomFiles(this.deps.store, this.deps.lib, this.core.geomFiles, names, () => {});
    const failed = new Set(r.failed);
    if (failed.size) this.core.layouts = withoutLayoutFiles(l, (ref) => !failed.has(ref));
  }

  /** Step 3b: every clip the drafts keep stored and put in place of its placeholder (`ClipImport`). */
  private async clips(drafts: Draft[], files: Map<string, ClipFile>): Promise<void> {
    const slides = drafts
      .filter((d) => d.clips?.length)
      .map((d) => ({
        index: d.ref.index,
        slide: d.slide,
        clips: d.clips!,
        picture: d.cls === 'picture',
        notes: d.notes,
      }));
    if (!slides.length) return;
    this.done.clips ??= [];
    const clips = new ClipImport(this.deps, {
      title: this.title,
      files,
      done: this.done.clips,
      save: this.save,
      warn: (msg) => this.warn('clip', msg),
      info: (msg) => this.log.add('info', msg),
      dir: this.scratch,
      probeMs: this.deps.cfg.timeouts.probe,
      signal: this.ctx.signal,
    });
    this.clipsCreated = clips.created;
    await clips.apply(slides);
    this.clipIds = clips.used;
    if (clips.used.size)
      this.ctx.log(`${clips.used.size} clip(s) stored; their media jobs follow the import`);
  }

  /**
   * Step 2c: every slide through the pool in batches. Each call's slide parts are read from the stored deck just before it (the import
   * holds no slide of another call). A batch that fails is converted again slide by slide;
   * a slide that still fails, one the converter could not read, and the slides past the pool-time budget get
   * the text rescue (`rescue`), which reads the slides it needs again. A slide nothing could read is left out of the map
   * (`drafts`: empty, hybrid).
   */
  private async convert(
    parts: Map<string, Uint8Array>,
    listed: readonly SlideRef[],
    pictureSizes: [string, PictureHeader][],
    mediaKinds: [string, 'video' | 'audio'][] = [],
    want?: ReadonlySet<number>,
  ): Promise<Map<number, Converted>> {
    const out = new Map<number, Converted>();
    const n = listed.length;
    // The calls: up to `batchSlides` slides and `batchXmlBytes` of slide XML each (a deck of small slides is cut as it always was).
    const call = await this.batchCall(parts, listed, pictureSizes, mediaKinds, out);
    const ends = batchEnds(
      listed.map((_, i) => call.bytes(i)),
      this.limits.batchSlides,
      this.limits.batchXmlBytes,
    );
    /** Slides for the rescue (their parts are read again then). */
    const failed = new Set<number>();
    for (let k = 0, from = 0; k < ends.length; from = ends[k++]!) {
      this.checkCancelled();
      const to = ends[k]!;
      const wanted: number[] = [];
      for (let i = from; i < to; i++) if (!want || want.has(listed[i]!.index)) wanted.push(i);
      if (!wanted.length) continue;
      if (this.poolMs > this.limits.importPoolMs) {
        this.warn(
          'batch',
          `slides ${from + 1}-${to} were not converted: the import used its ${Math.round(this.limits.importPoolMs / 60_000)} minutes of conversion time, so only their text is kept`,
        );
        for (const i of wanted) {
          failed.add(i);
          this.markLate(i);
        }
        this.timedOut = true;
        continue;
      }
      const mine = await call.own(Array.from({ length: to - from }, (_, j) => from + j));
      try {
        await this.batch(call, mine, from, to);
      } catch (e) {
        this.checkCancelled();
        const why = logSafe(errorMessage(e));
        if (to - from === 1) {
          this.warn('batch', `slide ${from + 1} could not be converted (${why}): only its text is kept`);
          failed.add(from);
        } else {
          this.warn(
            'batch',
            `slides ${from + 1}-${to} could not be converted together (${why}): each is converted on its own`,
          );
          await this.oneByOne(call, mine, wanted, failed);
        }
      }
      // A slide the converter could not read (`unreadable`): its text, if the rescue can read it.
      for (const i of wanted) {
        const c = out.get(i);
        if (c?.s.classification.reasons.includes('unreadable')) {
          if (c.s.classification.reasons.includes('detail') || this.oversized.has(listed[i]!.part))
            this.core.pastBounds.add(listed[i]!.index);
          out.delete(i);
          failed.add(i);
        }
      }
      this.ctx.progress(0.1 + (0.5 * to) / n);
    }
    if (failed.size) await this.rescue(call, failed);
    return out;
  }

  /**
   * What every `pptx-scene` call of one import shares (`BatchCall`): the deck's parts but the slides' own and
   * their notes, and the options; the converted slides go to `out`. It awaits this computer's script faces
   * (rule H, `systemFaces.ts`: resolved once at the hub's start, within 10 s), so a deck imported during
   * start-up is measured as one imported later.
   */
  private async batchCall(
    parts: Map<string, Uint8Array>,
    listed: readonly SlideRef[],
    pictureSizes: [string, PictureHeader][],
    mediaKinds: [string, 'video' | 'audio'][],
    out: Map<number, Converted>,
  ): Promise<BatchCall> {
    const own = new Set<string>();
    for (const r of listed) {
      own.add(r.part);
      own.add(relsPartOf(r.part));
    }
    const shared = new Map<string, Uint8Array>();
    for (const [k, v] of parts) if (!own.has(k) && !NOTES_PART.test(k)) shared.set(k, v);
    // Table rows grow to their text, measured with the library's faces (read by the worker as needed), and a
    // script the library has no face for with this computer's (rule H).
    // This deck's embedded faces first (B3): a character the subset lacks falls through to the library's face. The font
    // matches come last, in the order of the library's list, which the operator's browser measures with.
    const fonts = sceneFontFiles([...this.scopedFaces, ...this.deps.lib.drawnFonts()], (p) =>
      this.deps.store.abs(p),
    );
    const system = (await this.deps.systemFaces?.ready) ?? [];
    this.checkCancelled();
    const base = {
      pictureSizes,
      ...(this.drawnMetafiles.size ? { drawnMetafiles: [...this.drawnMetafiles] } : {}),
      options: this.options,
      mediaKinds,
      fonts,
      ...(system.length ? { systemScriptFaces: system.map((f) => [...f] as SystemScriptFace) } : {}),
      geomBytes: this.limits.batchGeomBytes,
      ...(this.lo ? {} : { libreoffice: false }),
      ...(this.whole ? { wholeSlides: true } : {}),
      ...(this.whole && this.anchored ? { wholeAnchored: true } : {}),
      ...this.rasterOptions(),
    };
    return {
      shared,
      listed,
      base,
      out,
      bytes: (i) => this.deferred.get(listed[i]!.part) ?? parts.get(listed[i]!.part)?.byteLength ?? 0,
      own: (indexes) => this.ownParts(parts, listed, indexes),
    };
  }

  /**
   * The text rescue (`rescue`) of the slides `failed` (places in `listed`) of a client scene: those its
   * converter could not read (`unreadable`) or did not send. The deck's structure is read here and only the failed slides' own parts,
   * from the stored deck (`ownParts`), as the hub's parse has them (`convert`); what the rescue reads joins `out`, and a slide
   * still unread stays out of it (an empty slide that says so, `drafts`).
   */
  private async rescueClientSlides(
    deck: string,
    scratch: string,
    listed: readonly SlideRef[],
    failed: readonly number[],
    pictureSizes: [string, PictureHeader][],
    mediaKinds: [string, 'video' | 'audio'][],
    out: Map<number, Converted>,
  ): Promise<void> {
    let xml: DeckXml;
    try {
      xml = await readDeckXml(deck, scratch, this.ctx.signal, { slides: 'deferred' });
    } catch (e) {
      this.checkCancelled();
      this.warn(
        'batch',
        `${failed.length} slide(s) the client could not convert could not be read here (${logSafe(errorMessage(e))}): they are empty, and say so`,
      );
      return;
    }
    this.deferred = xml.deferred ?? new Map();
    this.dropHeads(xml.parts, listed);
    const call = await this.batchCall(xml.parts, listed, pictureSizes, mediaKinds, out);
    await this.rescue(call, new Set(failed));
  }

  /** The slides `wanted` of a failed batch, each converted alone (`mine`: the call's own parts, still in hand); those that fail again go to `failed`. */
  private async oneByOne(
    call: BatchCall,
    mine: Map<number, SlideParts>,
    wanted: readonly number[],
    failed: Set<number>,
  ): Promise<void> {
    for (const i of wanted) {
      this.checkCancelled();
      if (this.poolMs > this.limits.importPoolMs) {
        failed.add(i);
        this.markLate(i);
        this.timedOut = true;
        continue;
      }
      try {
        await this.batch(call, new Map([[i, mine.get(i)!]]), i, i + 1, false, this.limits.retrySlideMs);
      } catch (e) {
        this.checkCancelled();
        this.warn(
          'batch',
          `slide ${i + 1} could not be converted (${logSafe(errorMessage(e))}): only its text is kept`,
        );
        failed.add(i);
      }
    }
  }

  /**
   * The text rescue (M9 `ladder`, `@ordo/pptx-scene` `rescueDeck`): each run of consecutive failed slides in one
   * pool call of `RESCUE_SLIDE_MS` a slide (a run of at most `batchSlides` slides and `batchXmlBytes` of slide XML, read from the stored
   * deck for the call: the import kept none of them), a run that fails again slide by slide, all within
   * `RESCUE_TOTAL_MS`. A slide still unread stays out of `out` (an empty slide, `drafts`).
   */
  private async rescue(call: BatchCall, failed: ReadonlySet<number>): Promise<void> {
    const t0 = performance.now();
    const left = () => this.limits.rescueTotalMs - (performance.now() - t0);
    const indexes = [...failed].sort((a, b) => a - b);
    const runs: number[][] = [];
    let runBytes = 0;
    for (const i of indexes) {
      const last = runs[runs.length - 1];
      const bytes = call.bytes(i);
      if (
        last &&
        last[last.length - 1] === i - 1 &&
        last.length < this.limits.batchSlides &&
        runBytes + bytes <= this.limits.batchXmlBytes
      ) {
        last.push(i);
        runBytes += bytes;
      } else {
        runs.push([i]);
        runBytes = bytes;
      }
    }
    let unread = 0;
    for (const run of runs) {
      this.checkCancelled();
      const ms = Math.min(left(), this.limits.rescueSlideMs * run.length);
      if (ms <= 0) {
        unread += run.length;
        continue;
      }
      let mine: Map<number, SlideParts>;
      try {
        mine = await call.own(run);
      } catch {
        this.checkCancelled();
        unread += run.length;
        continue;
      }
      try {
        await this.batch(call, mine, run[0]!, run[run.length - 1]! + 1, true, ms);
        continue;
      } catch {
        this.checkCancelled();
        if (run.length === 1) {
          unread++;
          continue;
        }
      }
      for (const i of run) {
        this.checkCancelled();
        const one = Math.min(left(), this.limits.rescueSlideMs);
        if (one <= 0) {
          unread++;
          continue;
        }
        try {
          await this.batch(call, new Map([[i, mine.get(i)!]]), i, i + 1, true, one);
        } catch {
          this.checkCancelled();
          unread++;
        }
      }
    }
    const kept = indexes.length - unread;
    if (kept) this.ctx.log(`${kept} slide(s) that could not be converted keep their text`);
    if (unread) this.warn('batch', `${unread} slide(s) could not be read at all: they are empty, and say so`);
  }

  /**
   * One `pptx-scene` call for the slides [from, to) (`rescue`: their text alone), its slides added to
   * `call.out`. The slides' own parts in `mine` are sent as copies, so a failed call can be tried again.
   * Throws when the call fails or reads the deck's slide list differently.
   */
  private async batch(
    call: BatchCall,
    mine: Map<number, SlideParts>,
    from: number,
    to: number,
    rescue = false,
    timeoutMs?: number,
  ): Promise<void> {
    const { listed } = call;
    const n = listed.length;
    const parts = new Map(call.shared);
    for (const r of listed) parts.set(r.part, r.hidden ? STUB_HIDDEN : STUB_SHOWN);
    const sent: Uint8Array[] = [];
    for (const own of mine.values())
      for (const [k, v] of own) {
        // Placeholders share one empty buffer: never transferred (it would be detached for every batch).
        if (!v.byteLength) {
          parts.set(k, v);
          continue;
        }
        const copy = new Uint8Array(v);
        parts.set(k, copy);
        sent.push(copy);
      }
    const r = await this.scene(
      { ...call.base, parts, range: { from, to }, ...(rescue ? { rescue: true } : {}) },
      transferables(sent),
      timeoutMs,
    );
    this.systemFacesUsed(r.systemFaces);
    // Every batch must list the deck as the scan did, or its indexes would name other slides.
    const same =
      r.result.listed.length === n &&
      r.result.listed.every((x, i) => x.part === listed[i]!.part && x.shown === listed[i]!.shown);
    if (!same) throw new Error('the batch read the slide list differently');
    // A baked picture stands in the part map under its own key (M6, `bakes.ts`).
    const media = new Map(
      r.result.media.map((m) => [m.id, m.bake ? this.bakeKeyOf(m.part, m.bake) : m.part]),
    );
    const extras = new Map((r.extras ?? []).map((e) => [e.index, e]));
    // Q53: the recipes of the call (each once) and what each slide's plan said.
    for (const raster of r.result.rasters ?? []) this.collectRaster(raster, media);
    for (const sl of r.result.slides) this.noteRasterPlan(sl.rasterInfo);
    // Geometry files are named by their content in the worker (`sceneTask.ts` `nameGeomFiles`): the batch's
    // placeholders become names. The import's budget applies as batches arrive: a file past it is dropped at
    // once (step 3 leaves out what names it), and a slide the batch's own bound left without its new files
    // (`geomOver`) loses the objects that name them here.
    const names = new Map<string, string>();
    for (const g of r.geomFiles ?? []) {
      names.set(g.id, g.hash);
      this.core.addGeomFile({ hash: g.hash, bytes: g.bytes });
    }
    const geomOver = new Set(r.geomOver ?? []);
    for (const s of r.result.slides) {
      let geomLeft: Converted['geomLeft'];
      if (geomOver.has(s.index)) {
        const left = withoutFiles(s.slide, (ref) => !isShapeFilePlaceholder(ref) || names.has(ref));
        s.slide = left.slide;
        geomLeft = { dropped: left.dropped, unmasked: left.unmasked, missing: left.missing };
      }
      s.slide = nameGeoms(s.slide, names);
      call.out.set(s.index, {
        s,
        media,
        extra: extras.get(s.index),
        ...(geomLeft ? { geomLeft } : {}),
        ...(rescue ? { rescued: true } : {}),
      });
    }
  }

  /** Q53: what one slide's picture plan said, summed for the report. */
  private noteRasterPlan(
    info: Pick<EmittedRasterInfo, 'candidates' | 'skipped' | 'reasons'> | undefined,
  ): void {
    if (!info) return;
    const t = this.rasterStats;
    t.candidates += info.candidates;
    for (const k of ['text', 'effects', 'fill', 'anchored', 'other'] as const)
      t.skipped[k] += info.skipped[k];
    for (const reason of info.reasons) t.reasons.add(reason);
  }

  /** The key a bake stands under in the part maps (`bakes.ts`), recorded with its part and recipe. */
  private bakeKeyOf(part: string, bake: PictureBake): string {
    const key = bakeMapKey(part, bake);
    this.bakes.set(key, { part, bake });
    return key;
  }

  /**
   * Step 3b: the shape files the kept slides name (geometry files and M9 decoration files,
   * `drawnShapeFileRefs`), stored once each (`storeGeomFiles`). The objects that name a file that could not be
   * stored are left out (a shape whose file never arrives draws nothing, `geom/stored.ts`, `decor/files.ts`);
   * the slide keeps the rest.
   */
  private async storeGeoms(drafts: Draft[]): Promise<void> {
    const names: string[] = [];
    for (const d of drafts) if (d.cls !== 'picture') names.push(...drawnShapeFileRefs(d.slide));
    if (!names.length) return;
    const r = await storeGeomFiles(this.deps.store, this.deps.lib, this.core.geomFiles, names, (m) =>
      this.warn('geometry', m),
    );
    if (r.written) this.ctx.log(`${r.written} shape outline file(s) stored`);
    if (!r.failed.length) return;
    const failed = new Set(r.failed);
    for (const d of drafts) {
      if (d.cls === 'picture' || !drawnShapeFileRefs(d.slide).some((x) => failed.has(x))) continue;
      const left = withoutFiles(d.slide, (ref) => !failed.has(ref));
      d.slide = left.slide;
      this.core.leftOut(d, left, 'store');
    }
  }

  /**
   * Step 4: every picture the kept slides use, prepared to its display need and stored once (`storePictures`,
   * item C: deduplicated through the media hash index, one decode budget per import, resume pairs in
   * `done.media`); part → media id. Those only the layouts show come after them, from what is left of the budget.
   */
  private async pictures(
    drafts: Draft[],
    spilled: Map<string, string>,
    sizes: Map<string, PictureHeader>,
  ): Promise<Map<string, string>> {
    const byBatch = new Map<Map<string, string>, Slide[]>();
    for (const d of drafts) {
      const list = byBatch.get(d.media) ?? [];
      list.push(d.slide);
      byBatch.set(d.media, list);
    }
    const stored = await this.picturesOf(byBatch, spilled, sizes);
    const laid = this.core.layouts;
    if (!laid?.layouts.length) return stored;
    // One that a slide shows too is used as it was prepared for the slide.
    const more = new Map(
      [...laid.media].filter(
        ([, part]) => !stored.has(part) && spilled.has(this.bakes.get(part)?.part ?? part),
      ),
    );
    if (!more.size) return stored;
    const extra = await this.picturesOf(
      new Map([[more, laid.layouts.map((l) => l.slide)]]),
      spilled,
      sizes,
      true,
    );
    return new Map([...extra, ...stored]);
  }

  /** `quiet`: a layout without one of its pictures is no news of the import. */
  private async picturesOf(
    byBatch: ReadonlyMap<Map<string, string>, Slide[]>,
    spilled: Map<string, string>,
    sizes: Map<string, PictureHeader>,
    quiet = false,
  ): Promise<Map<string, string>> {
    const say = (msg: string, warn: boolean) => {
      if (quiet) this.ctx.log(`a layout's image: ${logSafe(msg, 400)}`);
      else if (warn) this.warn('picture', msg);
      else this.log.add('info', msg);
    };
    // The display need of each part: its widest use, over every batch (placeholders are per batch).
    const needs = new Map<string, number>();
    // A recoloured picture's need is measured with its source's size; a tile fills its box.
    const sizeOf = (key: string) => {
      const b = this.bakes.get(key);
      return b ? (b.bake.tile ? undefined : sizes.get(b.part)) : sizes.get(key);
    };
    for (const [media, slides] of byBatch) {
      if (!media.size) continue;
      const used = usedPlaceholders(slides);
      // A picture of shapes is not a deck part (its key is a recipe's hash, `rasterStore.ts`): it has no source file to measure.
      const list = [...media]
        .filter(([id, part]) => used.has(id) && !part.startsWith(RASTER_KEY_PREFIX))
        .map(([id, part]) => ({ id, part }));
      if (!list.length) continue;
      let got: Map<string, number>;
      try {
        got = displayNeeds(slides, list, sizeOf);
      } catch (e) {
        // Without a measured need every picture is prepared for the widest output.
        say(`image sizes could not be measured (${logSafe(errorMessage(e))})`, true);
        got = new Map(list.map((m) => [m.part, DEFAULT_NEED_PX]));
      }
      for (const m of list) if (!got.has(m.part)) got.set(m.part, DEFAULT_NEED_PX);
      for (const [part, px] of got) needs.set(part, Math.max(px, needs.get(part) ?? 0));
    }
    const items: PictureItem[] = [];
    const bakeItems: BakeItem[] = [];
    for (const [part, need] of needs) {
      const b = this.bakes.get(part);
      const file = spilled.get(b ? b.part : part);
      const kind = this.drawnMetafiles.get(b ? b.part : part);
      if (file && kind && kind !== 'raster') {
        // A metafile's shapes take a blip's colours themselves: nothing is decoded.
        const size = sizes.get(b ? b.part : part);
        items.push({ part, file: await this.metafileFor(file, need, size, b?.bake.recolor), need });
      } else if (b && file) bakeItems.push({ key: part, part: b.part, file, bake: b.bake, need });
      else if (file) items.push({ part, file, need });
      else if (!this.done.media.some(([p]) => p === part))
        say(`an image is missing from the deck (${logSafe(b ? b.part : part)})`, true);
    }
    // M6: recoloured pictures and tiled fills, baked; one that cannot be shows its source picture as it is.
    const budget = this.pictureBudget;
    const baked = await this.storeBakes(bakeItems, budget, say);
    for (const [key] of baked.failed) {
      const b = bakeItems.find((i) => i.key === key)!;
      const plain = items.find((i) => i.part === b.part);
      if (plain) plain.need = Math.max(plain.need, b.need);
      else items.push({ part: b.part, file: b.file, need: b.need });
    }
    // Q53: the pictures of many-point shapes were drawn and stored before (`rasterStep`): their keys stand in the part maps.
    const withBakes = (m: Map<string, string>) => {
      for (const [key, id] of this.rasterKept) m.set(key, id);
      for (const [key, id] of baked.media) m.set(key, id);
      for (const [key] of baked.failed) {
        const id = m.get(bakeItems.find((i) => i.key === key)!.part);
        if (id) m.set(key, id);
      }
      return m;
    };
    if (!items.length)
      return withBakes(new Map(this.done.media.filter(([, id]) => this.deps.lib.media.get(id))));
    const res = await storePictures(this.deps, items, {
      dir: this.scratch,
      timeoutMs: this.deps.cfg.timeouts.light,
      signal: this.ctx.signal,
      budget,
      done: this.done.media,
      save: this.save,
      saveEveryMs: SAVE_EVERY_MS,
      name: (part) =>
        `${this.title} – ${baseName(logSafe(partName(this.bakes.get(part)?.part ?? part), 100))}`.slice(
          0,
          200,
        ),
      tags: ['pptx'],
      log: (msg) => {
        if (msg.startsWith('[warn] ')) say(`an image could not be imported: ${msg.slice(7)}`, true);
        else say(msg, false);
      },
      progress: (n, of) => this.ctx.progress(0.6 + (0.35 * n) / Math.max(1, of)),
    });
    if (this.ctx.signal.aborted) throw new Cancelled();
    for (const part of res.metafiles)
      say(`${logSafe(part)} is a metafile under another name: not imported`, true);
    this.save();
    this.ctx.log(
      `${res.media.size} of ${items.length} image(s) stored (${res.prepared} prepared, ${res.reused} already found, ${res.resumed} resumed)`,
    );
    return withBakes(res.media);
  }

  /**
   * Step 2d, the pictures of many-point shapes (Q53, `rasterStore.ts`): the distinct recipes the converted slides use, each drawn by
   * the hub's own headless Chromium and stored once (resume pairs in `done.media`, the recipe's hash is the dedupe key). Never
   * fails the import for one picture. A slide any of whose pictures was not made (no browser, a font no face covers, a service
   * that started, a cap) is converted again with the picture step off: it comes out exactly as an import made it before, within
   * every budget, instead of holding the hundreds of shapes a run drew into its picture.
   */
  /**
   * B5 Part A: a put-back conversion keeps what each slide's put-back came to, and leaves out the pictures of every other
   * run (their placeholders are never resolved: nothing draws them, and the job never stores these slides as they are).
   */
  private putBackOnly(converted: Map<number, Converted>): void {
    for (const [index, c] of converted) {
      if (c.s.putBack) this.putBackResults.set(index, c.s.putBack);
      const placeholders = new Set((c.s.rasters ?? []).map((r) => r.id));
      if (placeholders.size)
        c.s.slide.objects = c.s.slide.objects.filter(
          (o) => !(o.type === 'image' && placeholders.has(o.mediaId)),
        );
      delete c.s.rasters;
    }
    this.rasterRecipes.clear();
  }

  private async rasterStep(
    deck: string,
    scratch: string,
    listed: readonly SlideRef[],
    pictureSizes: [string, PictureHeader][],
    mediaKinds: [string, 'video' | 'audio'][],
    converted: Map<number, Converted>,
  ): Promise<void> {
    const stats = this.rasterStats;
    const wanted = new Set<string>();
    for (const c of converted.values())
      for (const r of c.s.rasters ?? []) {
        const part = c.media.get(r.id);
        if (part?.startsWith(RASTER_KEY_PREFIX)) wanted.add(part.slice(RASTER_KEY_PREFIX.length));
      }
    if (!wanted.size && !stats.candidates && !this.makerOff) return;
    const items = [...wanted].flatMap((hash) => {
      const r = this.rasterRecipes.get(hash);
      return r ? [{ key: rasterMapKey(hash), hash, recipe: r.recipe }] : [];
    });
    let res: Awaited<ReturnType<typeof storeRasters>> | undefined;
    if (items.length) {
      res = await storeRasters(this.deps, items, {
        dir: scratch,
        signal: this.ctx.signal,
        budget: this.pictureBudget,
        done: this.done.media,
        save: this.save,
        name: () => `${this.title} – shapes`.slice(0, 200),
        tags: ['pptx'],
        log: (msg) => {
          if (msg.startsWith('[warn] ')) this.warn('picture', logSafe(msg.slice(7), 400));
          else this.log.add('info', msg);
        },
      });
      for (const [key, id] of res.media) this.rasterKept.set(key, id);
    }
    this.rasterRecipes.clear();
    // The slides one of whose pictures was not made are converted again, without the picture step.
    const again: number[] = [];
    for (const [index, c] of converted) {
      const rs = c.s.rasters ?? [];
      if (rs.some((r) => !this.rasterKept.has(c.media.get(r.id) ?? ''))) again.push(index);
    }
    if (again.length) {
      this.ctx.log(
        `${again.length} slide(s) whose shape images were not created are converted again as before`,
      );
      await this.reconvertWithoutPictures(deck, scratch, listed, again, pictureSizes, mediaKinds, converted);
    }
    // The counts the report reads (`PptxNativeResult.rasters`): what the slides that kept their pictures drew into them.
    let shapes = 0;
    let words = 0;
    for (const c of converted.values())
      for (const r of c.s.rasters ?? []) {
        if (this.rasterKept.has(c.media.get(r.id) ?? '')) {
          shapes += r.members.length;
          words += r.wordShapes ?? 0;
        }
      }
    const reasons = new Set(stats.reasons);
    for (const [, why] of res?.failed ?? []) reasons.add(why);
    const kept = wanted.size ? [...wanted].filter((h) => this.rasterKept.has(rasterMapKey(h))).length : 0;
    this.rasterCounts = {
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
      this.ctx.log(
        `${kept} of ${wanted.size} shape image(s) stored (${res?.made ?? 0} drawn, ${(res?.reused ?? 0) + (res?.resumed ?? 0)} already found, ${wanted.size - kept} not made: their slides are as before)`,
      );
  }

  /** Slides `indexes` of the stored deck converted again with the picture step off, replacing their entries in `out`. */
  private async reconvertWithoutPictures(
    deck: string,
    scratch: string,
    listed: readonly SlideRef[],
    indexes: readonly number[],
    pictureSizes: [string, PictureHeader][],
    mediaKinds: [string, 'video' | 'audio'][],
    out: Map<number, Converted>,
  ): Promise<void> {
    this.reconverting = true;
    try {
      let xml: DeckXml;
      try {
        xml = await readDeckXml(deck, scratch, this.ctx.signal, { slides: 'deferred' });
      } catch (e) {
        this.checkCancelled();
        throw new Error(
          `the deck could not be read again for the slides without images (${logSafe(errorMessage(e))})`,
        );
      }
      this.deferred = xml.deferred ?? new Map();
      this.dropHeads(xml.parts, listed);
      const call = await this.batchCall(xml.parts, listed, pictureSizes, mediaKinds, out);
      for (const index of indexes) {
        this.checkCancelled();
        const i = listed.findIndex((r) => r.index === index);
        if (i < 0) continue;
        const mine = await call.own([i]);
        await this.batch(call, mine, i, i + 1, false, this.limits.retrySlideMs);
      }
    } finally {
      this.reconverting = false;
    }
  }

  /** Step 4, baked pictures (M6, `bakes.ts`): each stored once, with resume pairs in `done.media`. */
  private async storeBakes(
    items: BakeItem[],
    budget: PictureBudget,
    say: (msg: string, warn: boolean) => void,
  ) {
    if (!items.length) return { media: new Map<string, string>(), failed: [] as [string, string][] };
    const res = await storeBakes(this.deps, this.pool, items, {
      dir: this.scratch,
      timeoutMs: this.deps.cfg.timeouts.light,
      signal: this.ctx.signal,
      budget,
      done: this.done.media,
      save: this.save,
      name: (part) =>
        `${this.title} – ${baseName(logSafe(part.slice(part.lastIndexOf('/') + 1), 100))}`.slice(0, 200),
      tags: ['pptx'],
      log: (msg) => {
        if (msg.startsWith('[warn] ')) say(logSafe(msg.slice(7), 400), true);
        else say(msg, false);
      },
      // Bakes run on the pool too: their time counts against the import's (§12: 15 minutes).
      poolTime: {
        add: (ms) => {
          this.poolMs += ms;
        },
        spent: () => this.poolMs > this.limits.importPoolMs,
      },
    });
    if (this.ctx.signal.aborted) throw new Cancelled();
    this.ctx.log(
      `${res.media.size} of ${items.length} baked image(s) stored (${res.baked} baked, ${res.reused} already found)`,
    );
    return res;
  }

  /** Step 5: version 1 assembled by the import core (`ImportCore.assemble`); `saveVersion1` saves it. */
  private assemble(
    drafts: Draft[],
    stored: Map<string, string>,
    sections: readonly SectionInfo[],
    slideRect: { x: number; y: number; w: number; h: number },
    scan: SceneScan,
  ): Omit<NativeBuild, 'listed' | 'texts' | 'textBoxes' | 'compact' | 'simplified'> {
    const { deps } = this;
    const built = this.core.assemble(drafts, stored, {
      id: this.done.presentationId!,
      title: this.title,
      hash: this.ctx.payload.hash,
      sections,
      slideRect,
      scan,
      hasAlpha: (id) => !!deps.lib.media.get(id)?.hasAlpha,
      clipIds: this.clipIds,
      libraryFamilies: [...deps.lib.libraryFonts(), ...this.scopedFaces].map((f) => f.family),
    });
    return {
      ...built,
      clipIds: this.clipIds,
      clipsCreated: this.clipsCreated,
      keepsWhole: this.whole,
      ...(this.whole && this.anchored ? { keepsAnchored: true } : {}),
      ...(this.rasterCounts ? { rasters: this.rasterCounts } : {}),
      ...(this.putBack ? { putBack: this.putBackResults } : {}),
    };
  }

  /** Step 6: save version 1 and queue the LibreOffice follow-up, then the clips' media jobs. */
  private saveVersion1(b: NativeBuild): PptxNativeResult {
    const { deps, ctx } = this;
    const hash = ctx.payload.hash;
    const { p: parsed, lo, compact, simplified, missingFonts: fonts } = b;
    const classes = parsed.sections.flatMap((s) => s.slides).map((sl) => sl.pptx?.class ?? 'native');
    // Version 1, its follow-up and the resume point in one transaction: the follow-up cannot start before
    // the save, and a process that dies in between leaves neither (a re-run imports again), never a version 1
    // whose follow-up lost its art and metafile plans.
    let loJobId: string | undefined;
    const saved = writeTx(deps.lib.db, () => {
      const v1 = deps.lib.savePresentation(
        { ...parsed, ...filedIn(deps.lib, ctx.payload.into) },
        { create: true, by: 'pptx-import' },
      );
      let after: Job | undefined;
      // Without LibreOffice nothing is pending (`provenance`), so no follow-up is ever queued.
      if (lo.length && this.lo) {
        const job = enqueuePptx(deps.jobs, PPTX_JOBS.lo, {
          presentationId: v1.id,
          hash,
          version: CONVERTER_VERSION,
          slides: lo,
        });
        loJobId = job.id;
        this.done.loJobId = loJobId;
        after = job;
      }
      // The clips' media jobs, after the follow-up (jobs of a class run in creation order): never awaited.
      for (const id of this.clipIds) after = deps.media.queue(id, after ? { after } : {}) ?? after;
      this.save();
      return v1;
    });
    deps.lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
    return {
      ...importResult({
        presentationId: saved.id,
        classes,
        compact,
        simplified,
        missing: missingSlides(parsed),
        ...(this.whole ? { whole: b.whole } : {}),
        pending: loJobId ? lo.length : 0,
        ...(loJobId ? { loJobId } : {}),
        missingFonts: fonts,
        notes: this.log.warnings(),
      }),
      libreoffice: this.lo,
      ...(b.rasters ? { rasters: b.rasters } : {}),
      ...(this.split ? { split: this.split } : {}),
      ...(FINISH_LATER_ON && this.timedOut && this.late.lo >= 0
        ? { finishLater: { from: this.late.lo + 1, to: this.late.hi + 1 } }
        : {}),
    };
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

// ── Helpers (pure) ──────────────────────────────────────────────────────────────────────────────────────

/** The longer sides a drawn metafile's SVG asks for: the least any screen draws one at, and up to a 4K screen's. */
const METAFILE_SIZES = [METAFILE_LONG, 2_880, 3_840];

/** A part's own name, without its folders. */
const partName = (part: string) => part.slice(part.lastIndexOf('/') + 1);

/** The same parts, in any order. */
function sameParts(a: readonly string[], b: ReadonlyMap<string, unknown>): boolean {
  const s = new Set(a);
  return s.size === b.size && [...s].every((p) => b.has(p));
}

/** The pixel size of a spilled picture from its first bytes (64 KB, or up to 1 MB for a JPEG). */
async function spilledSize(file: string): Promise<{ w: number; h: number } | undefined> {
  try {
    const b = await head(file, SIZE_HEAD_BYTES);
    const px = pictureSize(b);
    if (px || b.length < SIZE_HEAD_BYTES || b[0] !== 0xff || b[1] !== 0xd8) return px;
    return pictureSize(await head(file, SIZE_HEAD_MAX_BYTES));
  } catch {
    return undefined;
  }
}

async function head(file: string, n: number): Promise<Uint8Array> {
  const fh = await open(file, 'r');
  try {
    const b = new Uint8Array(n);
    const { bytesRead } = await fh.read(b, 0, n, 0);
    return b.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/**
 * C4: the keys (`embeddedFaceKey`) of the embedded faces an import measures with, or undefined when one has no
 * `embed` (not written by the embedded-font import): the scene is then refused as before.
 */
function embeddedKeys(faces: readonly Font[]): string[] | undefined {
  const out: string[] = [];
  for (const f of faces) {
    if (!f.embed) return undefined;
    out.push(
      embeddedFaceKey({
        family: f.family,
        weight: f.weight,
        style: f.style,
        hash: f.file.hash,
        fsType: f.embed.fsType,
        subset: f.embed.subset,
      }),
    );
  }
  return out.sort();
}
