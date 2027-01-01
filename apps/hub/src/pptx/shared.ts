/**
 * Contracts shared by the M3 work items of the native PowerPoint import (README.md, design/27 §2): the job
 * kinds with their payloads, results and classes, the CPU-pool task types, the limits of design/27 §12, the
 * dependencies every pptx job receives and the converter version. Shared file: additive changes only.
 *
 * Every map in a payload is an array of pairs (design/27 §12 "Prototype safety"): job payloads are JSON and
 * their keys come from deck strings (part names). Part names are at most `PPTX_LIMITS.partName` characters.
 */
import type { SceneFontFile } from './faces.ts';
import type { MetafileKind } from '@ordo/pptx-scene/metafile/index.ts';
import type { SystemFaces, SystemScriptFace } from './systemFaces.ts';
import type { ExtractedText, ImageObject, PresentationKind } from '@ordo/domain';
import type { EasyOptions } from '@ordo/domain/prerender.ts';
import { WHOLE_BACKGROUND_ANCHORS } from '@ordo/importers/pptx-core.ts';
import type { SceneLayouts } from '@ordo/importers/pptx-layouts.ts';
import type { RasterCounts } from '@ordo/importers/pptx-raster.ts';
import type { Job } from '@ordo/protocol';
import type { ArtInfo, ConvertResult, RasterPutBack, SlideClass } from '@ordo/pptx-scene';
import type { PictureBake } from '@ordo/pptx-scene/bake.ts';
import { PPTX_IMPORT_LIMITS, type SceneScan, type SceneSlideExtra } from '@ordo/importers/pptx-scan.ts';
import type { RenderCopyPage } from '@ordo/pptx-scene/rendercopy.ts';
import type { Logger } from 'pino';
import { type HubConfig, movingOn } from '../config.ts';
import type { DiskFloor } from '../diskfloor.ts';
import type { JobClass, JobQueue } from '../jobs.ts';
import type { Library } from '../library.ts';
import type { PlanHub } from '../prerenderplan.ts';
import type { MediaService } from '../media/service.ts';
import type { Store } from '../store.ts';
import type { HubTools } from '../tools.ts';

/**
 * The converter version (`Slide.pptx.version`, `source.native.version`), the stored M9 fields the import
 * writes (`EmitOptions.m9Writes`, the per-field kill switch of design/27 §15 M9 decision 13, less the fields
 * held back until their drawers ship, `M9_HELD_BACK`) and whether it draws pictures from sheets
 * (`PPTX_SHEETS`): one definition in `@ordo/pptx-scene` (`version.ts`), which the client parse records in its
 * scene too, so the hub uses a client scene only from the converter it runs itself (`clientScene.ts`).
 */
export {
  CONVERTER_VERSION,
  M9_HELD_BACK,
  M9_WRITES,
  PPTX_SHEETS,
} from '@ordo/pptx-scene/version.ts';

/**
 * design/27 §2 and §12: what one import may read, spill, create and spend. The import core's limits
 * (`PPTX_IMPORT_LIMITS`, which the client parse keeps too) and the hub's pool's.
 */
export const PPTX_LIMITS = {
  ...PPTX_IMPORT_LIMITS,
  /**
   * The slide XML an IMPORT may take, on the hub: 1 GiB (the owner's answer of 2026-11-20, Q4.b; design/29 B6 asked for 1 GiB read
   * slide by slide). A deck that DECLARES more is refused from its central directory before any byte is read
   * (`declaredXml`, W17: "1 GB at most"). The import reads the deck's structure whole and each pool call's slide parts from the stored
   * file just before the call (`readDeckXml` 'deferred', `readSlideParts`), so what it holds is the structure
   * (`xmlWholeBytes`), the heads of the slides and one call's slides (`batchXmlBytes`). The browser keeps
   * `PPTX_IMPORT_LIMITS.xmlTotalBytes` (64 MiB) and hands a bigger deck to the hub.
   */
  xmlTotalBytes: 1024 ** 3,
  /**
   * The XML a deck read WHOLE may hold: 256 MiB (the number the hub's other documents in memory use, `ZIP_MAX_IN_MEMORY_BYTES`). The
   * steps that need every part at once keep it, and refuse a bigger deck with one clear line: the render copy of the LibreOffice
   * follow-up (`extractDeck`), the slide listing of the PowerPoint-PDF reference (`deckListing`) and the text repair
   * (`readDeckText`). It is also the bound of an import's STRUCTURE (everything but the slides: layouts, masters, themes, charts,
   * drawings, relationships, notes) and of the slides' heads, which are kept in memory while it imports.
   */
  xmlWholeBytes: 256 * 1024 ** 2,
  /**
   * XML of slides one `pptx-scene` pool call may carry (`batchEnds`): a call also holds its copies and one worker's share, so a
   * deck at the total never sends 150 huge slides at once; the import reads these slides from the stored file just before the call
   * and holds no other slide (design/29 B6).
   */
  batchXmlBytes: 64 * 1024 ** 2,
  /** Font parts extracted per deck: the embedded faces an import decodes (design/29 B12: 64 with B3 embedded fonts). */
  fonts: 64,
  /** Slides per `pptx-scene` pool task, and that task's timeout. */
  batchSlides: 150,
  batchMs: 2 * 60_000,
  /** Pool time one import may use; past it the remaining slides keep only their text (the rescue, M9). */
  importPoolMs: 15 * 60_000,
} as const;

/**
 * 0.16.0 HD-5 (design/29 B14, X3 "finish later"): when an import's pool time runs out, the rescued slides are
 * converted later by a low-priority `pptx-finish` job, held while a playlist is live. Off: 0.15.0 (they keep their text).
 */
export const FINISH_LATER_ON = false;

/** The options of a native import: form fields of `POST /import/document`, kept in the job payload. */
export type PptxImportOptions = {
  /** 'Extend plain backgrounds to 16:9' (default on): solid backgrounds cover the whole 1920x1080 frame. */
  extendBackgrounds?: boolean;
  /** 'Import transition sounds' (default off; read by M5's media extraction). */
  transitionSounds?: boolean;
};

/** What every pptx job and service is given (constructed once per library process, `index.ts`). */
export type PptxDeps = {
  lib: Library;
  store: Store;
  jobs: JobQueue;
  media: MediaService;
  cfg: HubConfig;
  log: Logger;
  /** Whether a presentation is frozen in the live session (ADR 0007): no pptx job writes it then. */
  locked(presentationId: string): boolean;
  /**
   * 0.16.0 HD-5: whether a service is live or in its pacing grace after End service (`JobPacing.holding`, whatever
   * Phones says): the finish-later job waits while it is. Absent: never (the presentation lock still holds it).
   */
  holding?: () => boolean;
  /**
   * The server tools and what they allow (design/27 M9, `tools.ts`): LibreOffice is optional. Jobs that need
   * a tool await `tools.ready`, then never run one whose state is not 'available'.
   */
  tools: HubTools;
  /**
   * Sub-wave 1c (rule H, `systemFaces.ts`): this computer's script faces, resolved once at the hub's start;
   * every job that builds a `pptx-scene` input and the client-scene check await them. Absent (deps built by
   * hand in a test): none.
   */
  systemFaces?: SystemFaces;
  /**
   * The free-space floor (design/29 A25, W44): a job that stores a file of its own size asks it first
   * (`assertRoom`: a 507 `disk` fails the job with its usual message). Absent (deps built by hand in a test): nothing is asked.
   */
  disk?: Pick<DiskFloor, 'assertRoom'>;
};

// ── Jobs ────────────────────────────────────────────────────────────────────────────────────────────────

export const PPTX_JOBS = {
  /** The light native import: version 1 (item B). */
  native: 'pptx-native',
  /** The heavy LibreOffice follow-up: art, metafiles and page pictures, version 2 (item D). */
  lo: 'pptx-lo',
  /** 'Show PowerPoint picture': reference pictures of every slide (hidden ones too), on demand (item D). */
  reference: 'pptx-reference',
  /** The one-shot repair of legacy `imported.textBoxes` (item G). */
  textRepair: 'pptx-text-repair',
  /** 'Re-import from PowerPoint': the native import again, merged into the presentation (M4 item F). */
  reimport: 'pptx-reimport',
  /** 0.16.0 HD-5 (`FINISH_LATER_ON`): the slides an import ran out of time for, re-imported after the service. */
  finish: 'pptx-finish',
} as const;

/** Resume points of a native import (`ctx.setPayload` after each step), so a re-queued job never repeats one. */
export type PptxNativeProgress = {
  /** Picture parts already stored: [source part, media id] pairs. */
  media: [string, string][];
  /**
   * 0.16.0 HD-4: the part the first job of a split deck took (it queued the others once): a resumed run keeps it and
   * queues nothing again.
   */
  part?: { from: number; to: number; k: number; n: number };
  /**
   * The presentation's id, chosen before version 1 is saved (it exists once saved): a re-run saves under the
   * same id or finds it saved, never a second presentation.
   */
  presentationId?: string;
  /** The follow-up job, once enqueued. */
  loJobId?: string;
  /** The `document` job the deck went to when the CPU pool could not start (`PptxNativeFallback`). */
  fallbackJobId?: string;
  /**
   * Clips already ingested (their media jobs not yet queued until version 1 is saved): [`clipKey`, media
   * id] pairs (`clips.ts`). A re-run reuses them instead of storing a clip twice.
   */
  clips?: [string, string][];
};

/** Where an imported deck goes: a folder, or set aside (archived) while someone takes slides out of it (Decks). */
export type ImportInto = { folderId?: string; archived?: true };

export type PptxNativePayload = {
  /** The stored deck: its SHA-256 (the `files` row), also `Slide.pptx.fileId`. */
  hash: string;
  /** The uploaded file name (the title comes from it). */
  name: string;
  options?: PptxImportOptions;
  into?: ImportInto;
  /** Pre-parsed `PptxClientScene` JSON stored by SHA-256 when parsed on the client. */
  sceneHash?: string;
  /**
   * Times the job found a service live while it planned pictures of shapes and deferred itself (the backoff step, Q53, D4):
   * the picture step never runs beside a service.
   */
  deferrals?: number;
  done?: PptxNativeProgress;
  /**
   * 0.16.0 HD-4 (`PPTX_SPLIT_ON`): the part of a deck over 2,000 slides this job imports: listed slides [from, to),
   * saved as "Title (part k of n)". The first part's job queues the others. Absent: the whole deck (0.15.0).
   */
  part?: { from: number; to: number; k: number; n: number };
};

/** The `pptx-native` result, which the import card shows (item H). */
export type PptxNativeResult = {
  presentationId: string;
  slides: number;
  native: number;
  hybrid: number;
  picture: number;
  /**
   * Slides made compact picture class to keep the presentation within its budget (design/27 §3.4): 0 since
   * M9's budget ladder, which makes no picture (`simplified` counts what it changed).
   */
  compact: number;
  /**
   * M9 `ladder`: slides the budget ladder simplified (formatting or decorations left out, or kept minimal as
   * the presentation's tail). Absent from older hubs' results.
   */
  simplified?: number;
  /** Slides waiting for the LibreOffice follow-up (`Slide.pptx.pending`). */
  pending: number;
  loJobId?: string;
  /** Families the deck uses that no shipped face covers: the card offers an upload (design/27 §10). */
  missingFonts: string[];
  /** The first notes of the import, sanitised; `source.log` keeps them all. */
  notes: string[];
  /**
   * M9: slides with PowerPoint elements nothing draws (`Slide.pptx.missing`): on a hub without LibreOffice,
   * what ordo cannot draw is listed instead of waiting for LibreOffice. Absent from older hubs' results.
   */
  missing?: number;
  /** M9: whether LibreOffice was there to draw what ordo cannot (`HubTools`). Absent from older results. */
  libreoffice?: boolean;
  /**
   * Q24.b: slides kept whole, each with its pre-render record (the import log says how many); present only when this
   * hub keeps heavy slides whole (`wholeSlidesFor`). Absent from older hubs' results and when it does not.
   */
  whole?: number;
  /**
   * Q53: what the picture step of shapes came to (`RasterCounts`): shapes drawn into pictures, pictures made, found and put
   * back, the words in them and why a hub could not draw them. Present only when the deck holds shapes this step looked at
   * (a hub that cannot draw them still says so). Absent from older hubs' results and for a deck with none.
   */
  rasters?: RasterCounts;
  /**
   * 0.16.0 HD-4 (W7, `PPTX_SPLIT_ON`): the first import of a deck over 2,000 slides: the slides it lists and the title of
   * every part it imports as ("Title (part k of n)"). Absent otherwise and from older hubs.
   */
  split?: { listed: number; titles: string[] };
  /**
   * 0.16.0 HD-5 (W8, `FINISH_LATER_ON`): the deck slide numbers (1-based, first and last) the import ran out of
   * conversion time for: they keep their text and the finish-later job converts them after the service. Absent otherwise.
   */
  finishLater?: { from: number; to: number };
};

/**
 * The `pptx-native` result when the CPU pool cannot start (design/27 §12 "Process"): the deck is never parsed
 * on the event loop; the whole deck went to the LibreOffice picture import (`document` job) instead.
 */
export type PptxNativeFallback = {
  fallback: 'libreoffice';
  /** The `document` job that imports the deck as pictures. */
  jobId: string;
  reason: string;
};

/** One slide of the LibreOffice follow-up, as version 1 left it. */
export type PptxLoSlide = {
  slideId: string;
  /** `SlideRef.index`: the slide in the render copy. */
  index: number;
  shown?: number;
  /** hybrid: art; picture: a page picture; native: only metafiles to convert. */
  class: SlideClass;
  art?: ArtInfo;
  /** Metafile (EMF/WMF) pictures to convert: [part, ids of the objects that show it] pairs. */
  metafiles?: [string, string[]][];
  /** Version 1's `Slide.pptx.digest`: the patch replaces objects only while the slide still matches it. */
  digest: string;
  /**
   * Metafile pictures version 1 left out, as emitted (their `mediaId` any placeholder): once LibreOffice has
   * converted `part`, each goes in just under the object `before` names (on top when absent or gone; on top
   * with a note when the slide was edited). `metafiles` ids that name objects still on the slide get the
   * converted picture as their `mediaId` instead.
   */
  metafileObjects?: { part: string; object: ImageObject; before?: string }[];
  /**
   * Version 1's objects of `ArtInfo.replaces`, each with `digestOf([object])`: [id, digest] pairs. On a slide
   * edited meanwhile the art still replaces those that are exactly as they were.
   */
  replaced?: [string, string][];
  /**
   * M9: what the slide lacks if LibreOffice never draws it (`Slide.pptx.missing` entries, `@ordo/domain`
   * `MISSING_KINDS`): written when a hub that lost LibreOffice clears `pending` (`withoutLibreOffice`).
   * Absent in plans made before M9 (the kinds are then read from the slide's class).
   */
  kinds?: string[];
};

export type PptxLoPayload = {
  presentationId: string;
  hash: string;
  /** The `CONVERTER_VERSION` that planned it. */
  version: number;
  slides: PptxLoSlide[];
  /** Times the job found the presentation live-locked and deferred itself (the backoff step). */
  deferrals?: number;
  /**
   * Times LibreOffice (or the pool) failed for the whole copy and the job tried again later
   * (`LO_RETRIES`); past them the slides are marked `failed`.
   */
  retries?: number;
  /**
   * Times the job found LibreOffice 'broken' (`HubTools.recheck`) and deferred itself to probe it again
   * (`LO_PROBE_RETRIES`); past them the slides are marked `failed`.
   */
  probes?: number;
  /** Pictures already stored by an earlier attempt: [`<slideId>:<what>`, media id] pairs. */
  done?: [string, string][];
  /**
   * Where each stored art picture goes, in logical px: [`<slideId>:art`, box] pairs (an art picture is cropped
   * to what LibreOffice drew, so its box is known only once it is made). '' as a `done` media id: nothing.
   */
  placed?: [string, { x: number; y: number; w: number; h: number }][];
};

export type PptxReferencePayload = {
  presentationId: string;
  hash: string;
  /** Who asked (logged; the revision is saved by `pptx-reference`, which editors take over). */
  by?: string;
  /**
   * The slides (ids) switched to the picture (`Slide.pptx.show: 'picture'`) once it is stored. Absent: every
   * shown slide ('Show PowerPoint picture' for the presentation). Empty: none; the editor's 'Show original'
   * only compares the slide with the picture (item H).
   */
  showPicture?: string[];
  /** Reference pictures already stored: [`SlideRef.index`, media id] pairs. */
  done?: [number, string][];
  /** Times the job found LibreOffice 'broken' and deferred itself to probe it again (`HubTools.recheck`). */
  probes?: number;
  /** Times the job found the presentation live-locked and deferred itself (the backoff step). */
  deferrals?: number;
  /**
   * M9: the pictures come from this PDF (a stored file's SHA-256), PowerPoint's own export of the deck, drawn
   * by pdftoppm; absent: LibreOffice draws them (design/27 M9 "'Show original' without LibreOffice").
   */
  pdf?: string;
};

export type TextRepairPayload = {
  /** Presentations repaired, or skipped for good (deck gone, nothing to repair). */
  done: string[];
  /** Presentations skipped because they were live-locked: retried after End service. */
  deferred?: string[];
};

/**
 * 'Re-import from PowerPoint' (M4 item F, `reimport.ts`; design/27 §11): the presentation's stored deck
 * through the native import again, merged into the presentation as one new revision. The request fields are
 * `PptxReimportReq` (`@ordo/protocol`).
 */
export type PptxReimportPayload = {
  presentationId: string;
  /** The stored deck (`Presentation.source.fileId`), checked again when the job runs. */
  hash: string;
  /** Who asked (logged; the revision is saved by `pptx-reimport`). */
  by?: string;
  /** Only these slides; absent: every slide. */
  slideIds?: string[];
  /** Slides regenerated even though edited ('Reset slide from PowerPoint'). */
  reset?: string[];
  /** Made-editable slides kept as they are. */
  keep?: string[];
  /** Q57.d ('Reset slide'): convert without the picture step (`PptxReimportReq.rasters`); only with `slideIds`. */
  rasters?: 'off';
  /** B5 Part A ("Make shapes editable", `PptxReimportReq.unpicture`): the picture and its slide; only with one `slideIds`. */
  unpicture?: { objectId: string; slideId: string };
  /**
   * 'Make editable' on a page (`imports.ts` `makeEditableNative`, `reimport.ts` `madeEditable`): a slide of
   * `slideIds` that shows LibreOffice's page and whose deck slide converts to LibreOffice's page again takes
   * the page's extracted text boxes over it, as 'Make editable' did before, instead of the page again.
   */
  pageBoxes?: boolean;
  /** The import options of the first import, when known (`source.native`); absent: the defaults. */
  options?: PptxImportOptions;
  /** Times the job found the presentation live-locked and deferred itself (the backoff step). */
  deferrals?: number;
  /**
   * The conversion's resume points (`PptxNativeProgress`: pictures and clips already stored, the
   * presentation's id), so a job re-run after a restart or a deferral never stores a picture twice.
   */
  done?: PptxNativeProgress;
};

export type PptxJobPayloads = {
  'pptx-native': PptxNativePayload;
  'pptx-lo': PptxLoPayload;
  'pptx-reference': PptxReferencePayload;
  'pptx-text-repair': TextRepairPayload;
  'pptx-reimport': PptxReimportPayload;
  'pptx-finish': PptxFinishPayload;
};
export type PptxJobKind = keyof PptxJobPayloads;

/** 0.16.0 HD-5: how long a held finish job (or the re-import it queued) waits before it asks again. */
export const FINISH_HOLD_MS = 60_000;

/** 0.16.0 HD-5: the finish-later job's payload (`finishJob.ts`). */
export type PptxFinishPayload = {
  presentationId: string;
  hash: string;
  queuedAt: number;
  deferrals?: number;
};

/**
 * The queue each job runs on. The import is light (it parses on the pool and stores prepared pictures), so
 * version 1 never waits behind a transcode; LibreOffice runs heavy, enqueued before any of the deck's clips
 * (jobs run FIFO per class, `jobs.ts`).
 */
export const PPTX_JOB_CLASS: { readonly [K in PptxJobKind]: JobClass } = {
  'pptx-native': 'light',
  'pptx-lo': 'heavy',
  'pptx-reference': 'heavy',
  'pptx-text-repair': 'light',
  'pptx-reimport': 'light',
  'pptx-finish': 'light',
};

/** Enqueue a pptx job on its class with a typed payload. */
export function enqueuePptx<K extends PptxJobKind>(
  jobs: JobQueue,
  kind: K,
  payload: PptxJobPayloads[K],
): Job {
  return jobs.enqueue(kind, payload, PPTX_JOB_CLASS[kind]);
}

// ── CPU-pool tasks (pool.ts `CpuTasks`, cpu.worker.ts) ──────────────────────────────────────────────────

/** `pptx-scene`: one batch of slides through `convertDeck` (item B, `sceneTask.ts`). */
export type SceneTaskInput = {
  /**
   * The deck's XML and relationship parts; spilled media and font parts as empty placeholders, so their
   * relationships resolve. A batch's own slide parts are transferred, the shared parts copied.
   */
  parts: Map<string, Uint8Array>;
  /**
   * Pixel sizes of spilled pictures, read from their first bytes (`@ordo/pptx-scene` `pictureSize`): [part,
   * size] pairs. Keep `alpha`: only a background known to be opaque becomes the slide background.
   */
  pictureSizes: [string, { w: number; h: number; alpha?: boolean }][];
  /** The metafile parts ordo has drawn (`metafileTask.ts`): pictures like any other. Absent: none. */
  drawnMetafiles?: [string, MetafileKind][];
  /** The batch: `SlideRef.index` in [from, to). */
  range: { from: number; to: number };
  options: PptxImportOptions;
  /**
   * The import's first call (`range` empty): also read what the job needs before the batches and no batch
   * reads (`SceneTaskOutput.scan`): referenced pictures, metafiles, notes, the show's loop flag.
   */
  scan?: boolean;
  /**
   * 0.16.0 HD-4 (`PPTX_SPLIT_ON`): with `scan`, the window of listed slides this run of a split deck imports
   * (`scanWindow`): when the deck lists more than 2,000 slides, the scan reads only these and takes what the parts
   * before it left of the import's picture and clip counts (`partShare`, `SceneTaskOutput.partMedia`). Ignored for a
   * deck of 2,000 or fewer and with the switch off.
   */
  scanWindow?: { from: number; to: number };
  /**
   * Whether each spilled clip is a video or a sound, sniffed from its bytes: [part, kind] pairs
   * (`ParseOptions.mediaKind`; pptxgenjs writes sounds under `a:videoFile`).
   */
  mediaKinds?: [string, 'video' | 'audio'][];
  /**
   * The library's font faces, read by the worker when a table's text is measured (`faces.ts`; design/27
   * §15 M6: a row grows to its text). Absent: widths are estimated.
   */
  fonts?: SceneFontFile[];
  /**
   * Sub-wave 1c (rule H, `systemFaces.ts`): this computer's faces for the scripts drawn glyph by glyph, as the
   * hub resolved them at start: a table cell in a script the library has no face for is measured with them.
   */
  systemScriptFaces?: SystemScriptFace[];
  /** Bytes of geometry files the batch may return (`PPTX_LIMITS.batchGeomBytes`; tests set less). */
  geomBytes?: number;
  /**
   * M9: false on a hub without LibreOffice (`EmitOptions.libreoffice`): the converter plans no art and no
   * metafile conversion and lists what they would have drawn (`EmittedSlide.missing`). Absent: true.
   */
  libreoffice?: boolean;
  /**
   * Q24.b: keep heavy, eligible slides whole (`wholeSlidesFor`): the converter plans them without the guard and the
   * picture limit (`ParseOptions.wholeSlides`). Absent: false, the plan of before.
   */
  wholeSlides?: boolean;
  /** B2: with `wholeSlides`, the anchors lifted (`wholeParse(true)`, `movingOn`). Absent: false. */
  wholeAnchored?: boolean;
  /**
   * Q53 (`ParseOptions.rasters`): 'plan' writes the pictures of many-point shapes and returns their recipes in
   * `result.rasters` (at most 32 MiB a call); 'detect' only counts the shapes (a hub that cannot draw them). Absent: 'off'.
   */
  rasters?: 'plan' | 'detect';
  /** Q53 (`ParseOptions.rasterMaker`): who draws the pictures; words are drawn into a picture only by 'page'. */
  rasterMaker?: 'page' | 'pdf';
  /**
   * B5 Part A (`EmitOptions.rasterPutBack`, with `rasters` 'plan'): the stored picture of shapes to write as its shapes
   * ("Make shapes editable"); checked by the task (`validPutBack`) before use.
   */
  rasterPutBack?: RasterPutBack;
  /**
   * M9 `ladder`: the text rescue of slides whose conversion failed (`@ordo/pptx-scene` `rescueDeck`): only their
   * text bodies, no geometry read. Absent: the full conversion.
   */
  rescue?: boolean;
};
export type SceneTaskOutput = {
  result: ConvertResult;
  /** Time in the task, and the worker's heap after it (the §13 budgets). */
  ms: number;
  heapMb: number;
  /** With `SceneTaskInput.scan`. */
  scan?: SceneScan;
  /**
   * 0.16.0 HD-4, with `SceneTaskInput.scanWindow` on a deck over 2,000 slides: the picture and clip parts each part
   * before this run's takes (in part order, each within what was left of the import's counts). The job reads their
   * sizes for this part's share of the spill bytes (`partShare`). Absent for part 1 and an unsplit deck.
   */
  partMedia?: string[][];
  /** Per converted slide, what `convertDeck` does not read (`transition.ts`). */
  extras?: SceneSlideExtra[];
  /**
   * The batch's geometry files, named in the worker (`geoms.ts` `geomFileOf`: re-tokenised, serialised and
   * hashed off the library's event loop): placeholder (`EmitResult.geoms` id) → SHA-256 name and JSON bytes.
   * `result.geoms` is emptied. At most `PPTX_LIMITS.batchGeomBytes` of distinct files.
   */
  geomFiles?: { id: string; hash: string; bytes: Uint8Array }[];
  /** Slides whose new geometry files would pass `PPTX_LIMITS.batchGeomBytes`: their objects naming them are left out. */
  geomOver?: number[];
  /** Rule H: the system faces a table of the batch was measured with (`'Hang wqy-zenhei.ttc'`). */
  systemFaces?: string[];
};

/**
 * The layouts and themes of the masters the slides of `range` use, for new slides (`readLayouts`, design/31 §4.7; pool
 * task `pptx-layouts`): the slides' own parts may be stubs, only their relationships are read. `numbered`: the slides that
 * show their number.
 */
export type LayoutsTaskInput = Pick<
  SceneTaskInput,
  'parts' | 'pictureSizes' | 'drawnMetafiles' | 'range' | 'options'
> & {
  numbered: number[];
};
/** None when the deck has none or they cannot be read. */
export type LayoutsTaskOutput = {
  layouts?: SceneLayouts;
  geomFiles?: SceneTaskOutput['geomFiles'];
  ms: number;
  heapMb: number;
};

/**
 * What the first `pptx-scene` call reads for the whole deck, and a slide's transition and timing: the import
 * core's types (`@ordo/importers` `pptx-scan.ts`), which a client scene carries too.
 */
export type { SceneScan, SceneSlideExtra } from '@ordo/importers/pptx-scan.ts';

/** `pptx-render-copy`: the minimal deck LibreOffice prints, written to `out` (item D, `renderCopyTask.ts`). */
export type RenderCopyTaskInput = {
  parts: Map<string, Uint8Array>;
  /** Spilled media parts the copy may keep: [part, absolute file] pairs. */
  media: [string, string][];
  pages: RenderCopyPage[];
  /** Where the worker writes the copy (.pptx), inside the job's scratch directory. */
  out: string;
  /** Slides (`SlideRef.index`) whose text boxes to read as well (`RenderCopyTaskOutput.texts`). */
  texts?: number[];
  /** Print every shown slide whole, in order, instead of `pages` (the 'Pictures (LibreOffice)' import). */
  allShown?: boolean;
  /**
   * Only plan the copy: write nothing and answer `need`, the picture parts it keeps, so the job spills only
   * those (`extractDeck`). `media` is ignored; the parts are copied to the worker, not transferred.
   */
  plan?: boolean;
};
export type RenderCopyTaskOutput = {
  pages: RenderCopyPage[];
  bytes: number;
  outlines: number;
  notes: string[];
  /** The deck's slide size in EMU: the pages are printed at 2 px per logical px from it. */
  slideSize?: { cx: number; cy: number };
  /** Text boxes of `RenderCopyTaskInput.texts` (uniform contain mapping, logical px): [index, boxes]. */
  texts?: [number, ExtractedText[]][];
  /** With `RenderCopyTaskInput.plan`: the deck's picture parts the copy keeps, each once. */
  need?: string[];
};

/** Pixels: rows top to bottom, `channels` bytes per pixel (RGB or RGBA, straight alpha). */
export type RasterImage = { width: number; height: number; channels: 3 | 4; data: Uint8Array };

/** `pptx-art`: one art slide's transparent picture from its white and black pages (item D, `art.ts`). */
export type ArtTaskInput = {
  /** The same page printed over a forced white and a forced black background; same size. */
  white: RasterImage;
  black: RasterImage;
  /**
   * The RGB colours the two pages were printed over, when not white and black (the follow-up prints the second
   * page over yellow: `@ordo/pptx-scene` `PAGE_BACKGROUNDS`). Channels where they are equal carry no alpha.
   */
  colors?: { white: readonly [number, number, number]; black: readonly [number, number, number] };
  /** The art's box on the page, in page pixels: nothing outside it is kept. */
  box: { x: number; y: number; w: number; h: number };
  /** Keep the whole box instead of cropping to the visible pixels (a converted metafile keeps its extent). */
  whole?: boolean;
  /** Also encode the PNG (`ArtTaskOutput.png`) and hand back `image` without its pixels. */
  encode?: boolean;
};
export type ArtTaskOutput = {
  /** RGBA, straight alpha, cropped to the bounding box of the pixels that are not fully transparent. */
  image: RasterImage;
  /** Where `image` sits on the page, in page pixels. */
  at: { x: number; y: number };
  /** Nothing visible survived: the art draws nothing. */
  empty: boolean;
  /** With `ArtTaskInput.encode`: `image` as a PNG (RGBA, 8 bits). */
  png?: Uint8Array;
};

/**
 * `pptx-bake` (M6, `bakeTask.ts`): a picture derived at import, a recoloured picture or a tiled fill
 * (`@ordo/pptx-scene` `bake.ts`). The source is decoded by ffmpeg before the task, at the size the bake needs.
 */
export type BakeTaskInput = {
  /** The source picture, RGBA (`channels` 4), straight alpha. */
  source: RasterImage;
  bake: PictureBake;
  /** A tile's output size (the box at its display need); without a tile the output is the source's size. */
  out?: { width: number; height: number };
  /** The source's format (`clrChange`'s tolerance depends on it): png, jpeg, gif, webp, bmp, tiff. */
  format: string;
};
export type BakeTaskOutput = {
  /** The derived picture as a PNG (RGBA, or RGB when every pixel is opaque). */
  png: Uint8Array;
  width: number;
  height: number;
  /** Some pixel is not opaque. */
  alpha: boolean;
};

/** `pptx-metafile` (`metafileTask.ts`): a metafile part drawn by ordo. */
export type MetafileTaskInput = {
  /** The spilled part, and where its picture is written. */
  file: string;
  out: string;
  /** The library's faces, for the outlines of its words. */
  fonts: SceneFontFile[];
};
export type MetafileTaskOutput =
  | { kind: MetafileKind; mime: 'image/svg+xml' | 'image/png' | 'image/jpeg'; width: number; height: number }
  /** What ordo does not draw in it: the part stays LibreOffice's. */
  | { unsupported: string };

/** A stub's error: the work item that will implement it (README.md). */
export function notYet(item: string, what: string): Error {
  return new Error(`${what} is not implemented yet (M3 item ${item})`);
}

/**
 * Where the calls of a deck end: `sizes[i]` is the XML of slide i, a call holds at most `maxSlides` slides and at most `maxBytes`
 * of XML (a slide whose own XML passes it goes alone), and every call has at least one slide. The ends are exclusive indexes, the
 * last is `sizes.length`. For a deck whose slides are small the ends are the multiples of `maxSlides`, as the fixed step was.
 */
export function batchEnds(sizes: readonly number[], maxSlides: number, maxBytes: number): number[] {
  const ends: number[] = [];
  let from = 0;
  while (from < sizes.length) {
    let to = from + 1;
    let bytes = sizes[from]!;
    while (to < sizes.length && to - from < maxSlides && bytes + sizes[to]! <= maxBytes)
      bytes += sizes[to++]!;
    ends.push(to);
    from = to;
  }
  return ends;
}

// ── Q24.b: the pre-render record (the one writer is `planRecord`) ───────────────────────────────────────

/**
 * Whether this hub's switch keeps heavy slides whole (`HubConfig.prerender.on`, ORDO_PRERENDER: store-2's C-S2-1), read
 * from the configuration and never from the domain constant (`PRERENDER_ON`), so one hub answers one way for every job:
 * the import, a re-import and the LibreOffice follow-up.
 */
export function prerenderOn(cfg: HubConfig): boolean {
  return cfg.prerender.on === true;
}

export { movingOn } from '../config.ts';

/** Whether a media file moves, as the hub's media row says (a video); undefined for a file it does not know. */
export function mediaMotion(lib: Pick<Library, 'media'>): (mediaId: string) => boolean | undefined {
  return (id) => {
    const kind = lib.media.get(id)?.kind;
    return kind === undefined ? undefined : kind === 'video';
  };
}

/** What a save plans a deck's records with (`planOnSave`). */
export const planHub = (cfg: HubConfig, lib: Pick<Library, 'media'>): PlanHub => ({
  pictures: cfg.prerender?.on === true,
  moving: movingOn(cfg),
  isMotion: mediaMotion(lib),
});

/**
 * The options of `planRecord` at a site with no import core of its own (a re-import's merge, the LibreOffice follow-up's
 * patch): the kind of presentation and, where the importer's side passes it (`WHOLE_BACKGROUND_ANCHORS` 'motion', Q25.c.b),
 * `isMotion` (every site passes it, or every own background is an anchor and the record of such a slide is removed).
 * `clipIds`: the clips of the import the slide was just built by, a motion whatever the media row says.
 */
export function recordOptions(
  kind: PresentationKind | undefined,
  motion: (mediaId: string) => boolean | undefined,
  clipIds?: ReadonlySet<string>,
  moving = false,
): EasyOptions {
  const isMotion = (id: string) => (clipIds?.has(id) ? true : motion(id));
  return {
    ...(kind ? { kind } : {}),
    ...(WHOLE_BACKGROUND_ANCHORS === 'motion' ? { isMotion } : {}),
    // B2: the hub's answer (`movingOn`), always explicit, so the domain constant never decides for a hub.
    anchored: moving === true,
  };
}
