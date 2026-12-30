/**
 * One run of the native import, conducted (`nativeJob.ts` lists the steps and runs it): the order of steps 1-6, for
 * the hub's own parse and for a scene a browser parsed. Each part of the work keeps its own state in a file of its own
 * (`importSlides.ts`, `importFiles.ts`, `importRasters.ts`, `importPictures.ts`, `importFaces.ts`, `importPart.ts`), over
 * what they share (`importRun.ts`).
 */
import { stat } from 'node:fs/promises';
import { type Box, drawnShapeFileRefs, type Presentation } from '@ordo/domain';
import {
  bodyBoxes,
  bodyTexts,
  type Converted,
  type Draft,
  missingSlides,
  wholeSlidesFor,
} from '@ordo/importers/pptx-core.ts';
import { withoutFiles } from '@ordo/importers/pptx-ladder.ts';
import { layoutFileRefs, withoutLayoutFiles } from '@ordo/importers/pptx-layouts.ts';
import type { RasterCounts } from '@ordo/importers/pptx-raster.ts';
import type { PictureHeader, PutBackResult, RasterPutBack, SectionInfo, SlideRef } from '@ordo/pptx-scene';
import { MAX_SLIDES } from '@ordo/pptx-scene/deck.ts';
import { PPTX_SPLIT_ON } from '@ordo/pptx-scene/version.ts';
import type { Job } from '@ordo/protocol';
import { browserFontsOn } from '../config.ts';
import { writeTx } from '../db.ts';
import { errorMessage } from '../errors.ts';
import type { JobCtx } from '../jobs.ts';
import { filedIn } from '../library.ts';
import { type CpuPool, WorkerStartError } from '../pool.ts';
import type { ClientSceneTaskOutput } from './clientScene.ts';
import type { StagedFaces } from './embeddedFonts.ts';
import { isShapeFilePlaceholder, nameGeoms, storeGeomFiles } from './geoms.ts';
import { ImportFaces } from './importFaces.ts';
import { ImportFiles, spilledSize } from './importFiles.ts';
import { ImportPart } from './importPart.ts';
import { ImportPictures } from './importPictures.ts';
import { ImportRasters } from './importRasters.ts';
import { ImportRun, type Limits, type NativeJobEnv, noPool } from './importRun.ts';
import { ImportSlides } from './importSlides.ts';
import { importResult, logSafe } from './report.ts';
import {
  CONVERTER_VERSION,
  enqueuePptx,
  PPTX_JOBS,
  PPTX_LIMITS,
  type PptxDeps,
  movingOn,
  FINISH_LATER_ON,
  prerenderOn,
  type PptxLoSlide,
  type PptxNativePayload,
  type PptxNativeProgress,
  type PptxNativeResult,
  type SceneScan,
  type SceneTaskOutput,
} from './shared.ts';
import { systemOnlyScripts } from './systemFaces.ts';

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

/** One run of the job: its parts, and the order of its steps. */
export class NativeImport {
  private readonly run: ImportRun;
  private readonly faces: ImportFaces;
  private readonly part: ImportPart;
  private readonly files: ImportFiles;
  private readonly rasters: ImportRasters;
  private readonly pictures: ImportPictures;
  private readonly slides: ImportSlides;
  private readonly only: NativeJobEnv['only'];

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
    this.run = new ImportRun(deps, pool, limits, ctx, done, save, reserve, heavyReserve);
    this.faces = new ImportFaces(this.run);
    this.part = new ImportPart(this.run);
    this.files = new ImportFiles(this.run);
    this.rasters = new ImportRasters(this.run, rasters, putBack);
    this.pictures = new ImportPictures(this.run, this.files, this.rasters);
    this.slides = new ImportSlides(this.run, this.faces, this.files, this.rasters, this.pictures);
    this.only = only;
  }

  /** 0.16.0 HD-5: whether some slide kept only its text because the import's pool time ran out. */
  get timedOut(): boolean {
    return this.slides.timedOut;
  }

  async importAndSave(deck: string, scratch: string): Promise<PptxNativeResult> {
    return this.guard(async () => {
      const t0 = performance.now();
      const result = this.saveVersion1(await this.steps(deck, scratch));
      this.run.ctx.log(
        `version 1 saved in ${Math.round(performance.now() - t0)} ms: ${result.native} native, ${result.hybrid} hybrid, ` +
          `${result.picture} image slide(s)${result.pending ? `, ${result.pending} waiting for LibreOffice` : ''}` +
          (result.missing ? `, ${result.missing} with something ordo cannot draw` : ''),
      );
      return result;
    });
  }

  /**
   * Steps 1-5 only (`buildNative`): nothing is saved, and the deck's embedded faces are only staged
   * (`NativeBuild.faces`): the caller commits them with its save, or discards them. A build that fails discards them.
   */
  async buildOnly(deck: string, scratch: string): Promise<NativeBuild> {
    this.faces.stageFaces = true;
    this.part.rebuild = true;
    try {
      const b = await this.guard(() => this.steps(deck, scratch));
      return this.faces.staged ? { ...b, faces: this.faces.staged } : b;
    } catch (e) {
      await this.faces.staged?.discard();
      throw e;
    }
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      // Clips stored without their media job (queued with version 1): never left waiting for it. Those of an
      // earlier attempt (the resume pairs) are queued by `runNative`, whatever stops the run.
      for (const id of this.files.clipsCreated) this.run.deps.media.queue(id);
      throw e;
    }
  }

  private async steps(deck: string, scratch: string): Promise<NativeBuild> {
    const { ctx } = this.run;
    this.run.scratch = scratch;
    this.run.deck = deck;
    // M9: whether anything will draw what ordo cannot (the probes settle within 30 s of the start). Only a
    // LibreOffice known absent or turned off means nothing will: a 'broken' one (its probe timed out on a slow
    // start) is probed again first, and while it does not answer the art still waits for it, the follow-up
    // probing it again before it gives up (`fallback.ts` `loJob`, `LO_PROBE_RETRIES`).
    const lo = await this.run.deps.tools.recheck();
    this.run.core.lo = lo !== 'absent' && lo !== 'off';
    this.run.core.whole = wholeSlidesFor({ prerender: prerenderOn(this.run.deps.cfg), lo: this.run.lo });
    // B2: decided with `whole`, once: the pool's parse, a browser scene's check and the import core read it.
    this.run.core.anchored = this.run.core.whole && movingOn(this.run.deps.cfg);
    // Q53: the pictures of many-point shapes: who draws them, and the wait for a live service.
    this.rasters.decide();
    if (this.run.lo && lo !== 'available') {
      ctx.log(
        '[warn] LibreOffice does not answer yet: what ordo cannot draw waits for it, tried again later',
      );
      this.run.log.add('warn', 'LibreOffice is not responding yet: its images will be retried later');
    }
    if (!this.run.lo) {
      ctx.log('this hub has no LibreOffice: ordo draws the slides, and lists what it cannot draw');
      this.run.log.add('info', 'no LibreOffice on this hub: what ordo cannot draw is listed on its slides');
    }

    // B3 embedded fonts (ORDO_EMBEDDED_FONTS): the deck's faces decoded and stored BEFORE the slides are parsed, so
    // autofit and wrap measure with the faces they will be drawn with.
    if (this.faces.on) await this.faces.read(deck, scratch);

    if (ctx.payload.sceneHash) {
      // C4 (ORDO_BROWSER_FONTS): the keys of the faces this import measures with (those it decoded, and those an
      // earlier import stored that a passing failure kept): the scene is used only when it names exactly these.
      const embedded = browserFontsOn(this.run.deps.cfg) ? this.faces.keys() : undefined;
      // A browser's scene was measured without this deck's embedded faces: the hub parses the deck itself.
      if (this.faces.scoped.length && !embedded) {
        ctx.log('the scene parsed in the browser was not used (embedded fonts): parsed here');
        this.run.log.add('info', 'the scene parsed in the browser was not used: the hub parsed the deck');
      } else {
        const fromClient = await this.stepsFromClientScene(deck, scratch, ctx.payload.sceneHash, embedded);
        if (fromClient) return fromClient;
      }
    }

    // 1. XML parts in memory; every other part a placeholder.
    const parts = await this.slides.readXml(deck, scratch);
    ctx.progress(0.05);

    // 2a. The scan: deck facts, referenced pictures, notes.
    let first: SceneTaskOutput;
    const window = this.part.window();
    try {
      first = await this.run.scene({
        parts,
        pictureSizes: [],
        range: { from: 0, to: 0 },
        options: this.run.options,
        scan: true,
        ...(window ? { scanWindow: window } : {}),
      });
    } catch (e) {
      this.run.checkCancelled();
      if (e instanceof WorkerStartError) noPool(e.message);
      throw new Error(`The deck could not be read: ${logSafe(errorMessage(e))}`);
    }
    const scan = first.scan!;
    const listed = first.result.listed;
    if (!listed.length) throw new Error('The deck has no slides');
    // The slides' heads served the slide list; each call reads its own slides from the stored deck.
    this.slides.dropHeads(parts, listed);
    for (const n of first.result.notes) this.run.log.add('info', n);
    ctx.log(`${listed.length} slide(s), ${scan.pictures.length} image(s) referenced`);
    ctx.progress(0.1);

    // 2b. Referenced pictures spilled, their sizes read; then the clips, within what the pictures left.
    const budget = await this.files.spillBudget(deck, first.partMedia);
    const spilled = await this.files.spillPictures(deck, scratch, scan, budget);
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
    await this.files.metafiles(deck, scratch, scan, spilled, pictureSizes);
    const clipFiles = await this.files.spillClips(deck, scratch, scan, budget - spilledBytes);
    const mediaKinds: [string, 'video' | 'audio'][] = [];
    for (const [part, f] of clipFiles) if (f.kind) mediaKinds.push([part, f.kind]);

    // 2c. The slides, in batches (a re-import: only those it asks for; HD-4: only this part's).
    const want = this.part.want(listed, this.only?.(listed));
    const converted = await this.slides.convert(parts, listed, pictureSizes, mediaKinds, want);
    // 2d. The layouts and themes for new slides, after everything the slides need: their pictures get what is left.
    const extra = this.wantsLayouts
      ? await this.files.spillLayouts(deck, scratch, scan, budget - spilledBytes - this.files.clipBytes)
      : undefined;
    if (extra) await this.slides.layouts(parts, listed, [...pictureSizes, ...extra.sizes], converted);
    parts.clear();
    ctx.log(
      `converted in ${Math.round(this.run.poolMs)} ms of pool time, worker heap ${Math.round(this.run.heapMb)} MB`,
    );
    // Q53: the pictures of many-point shapes are drawn now, BEFORE the slides are budgeted and stored: a slide whose picture could
    // not be made is converted again without the picture step, so it is exactly the slide an import made before (never a slide
    // that holds a run's hundreds of shapes put back past every budget).
    if (this.rasters.putBack) this.rasters.putBackOnly(converted);
    else
      await this.rasters.rasterStep(scratch, converted, (again) =>
        this.slides.reconvertWithoutPictures(
          deck,
          scratch,
          listed,
          again,
          pictureSizes,
          mediaKinds,
          converted,
        ),
      );
    const texts = new Map([...converted].map(([index, c]) => [index, bodyTexts(c.s)]));
    const textBoxes = new Map([...converted].map(([index, c]) => [index, bodyBoxes(c.s)]));

    // 3. Drafts, classes and the size budgets (M9: the budget ladder; with LibreOffice a slide over 64 KB it
    // would simplify keeps its page, `ImportCore.pageForBudget`).
    const drafts = this.run.core.drafts(
      want ? listed.filter((r) => want.has(r.index)) : listed,
      converted,
      scan,
    );
    this.run.core.cutWarnings(drafts);
    const simplified = this.run.core.budget(drafts);

    // 3b. Geometry files the kept slides name (M6 round 2, `geoms.ts`); the objects that name one that could
    // not be stored are left out (they would draw nothing where their outline is).
    await this.storeGeoms(drafts);
    await this.storeLayoutGeoms();
    this.run.checkCancelled();

    // 3c. Clips: stored (their media jobs queued with version 1), placeholders replaced.
    await this.files.clips(drafts, clipFiles);
    this.run.checkCancelled();

    // 4. Pictures.
    const stored = await this.pictures.store(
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
    const { ctx } = this.run;
    const sf = this.run.deps.lib.files.getFile(sceneHash);
    if (!sf) return undefined;
    // Rule H: the scripts this hub measures table cells in with a face only its computer has (the faces it
    // resolved at start, awaited, and the library's list; no deck read): the pool task refuses a scene with a
    // table cell in one of them.
    const only = systemOnlyScripts(
      (await this.run.deps.systemFaces?.ready) ?? [],
      this.run.deps.lib.fonts.libraryFonts(),
    );
    this.run.checkCancelled();
    let checked: ClientSceneTaskOutput;
    try {
      checked = await this.run.pool.run(
        'pptx-client-scene',
        {
          file: this.run.deps.store.abs(sf.path),
          libreoffice: this.run.lo,
          ...(this.run.whole ? { wholeSlides: true } : {}),
          ...(this.run.whole && this.run.anchored ? { wholeAnchored: true } : {}),
          ...(this.rasters.maker !== 'off' ? { rasters: true } : {}),
          ...(only.length ? { systemOnlyScripts: only } : {}),
          // None decoded is the same answer as no list (a scene naming any face is refused either way): the task's
          // input for a deck without embedded faces stays 0.14.0's.
          ...(embedded?.length ? { embedded } : {}),
        },
        { signal: ctx.signal },
      );
    } catch (e) {
      this.run.checkCancelled();
      checked = { refused: `its check failed (${logSafe(errorMessage(e), 120)})` };
    }
    if ('refused' in checked) {
      ctx.log(`the scene parsed in the browser was not used (${logSafe(checked.refused, 200)}): parsed here`);
      this.run.log.add('info', 'the scene parsed in the browser was not used: the hub parsed the deck');
      return undefined;
    }
    const raw = checked.scene;
    // HD-4: a browser lists at most 2,000 slides; a scene at that bound may stand for a longer deck, which the hub
    // imports in parts from the file (the browser hands such a deck over: `pptx-client.ts`).
    if (PPTX_SPLIT_ON && raw.listed.length >= MAX_SLIDES) {
      ctx.log(
        'the scene parsed in the browser lists 2,000 slides: parsed here, in parts if the deck is longer',
      );
      this.run.log.add('info', 'the scene parsed in the browser was not used: the hub parsed the deck');
      return undefined;
    }
    const drawnFiles = new Map<string, string>();
    const drawnSizes: [string, PictureHeader][] = [];
    await this.files.metafiles(deck, scratch, raw.scan, drawnFiles, drawnSizes);
    if (!sameParts(raw.metafiles ?? [], this.files.drawnMetafiles)) {
      // Its slides hold other metafiles as pictures than the ones this hub drew.
      ctx.log('the scene parsed in the browser drew other metafiles than this hub: parsed here');
      this.run.log.add('info', 'the scene parsed in the browser was not used: the hub parsed the deck');
      return undefined;
    }
    ctx.log('the deck was parsed in the browser: the hub checked its scene and builds from it');
    if (embedded?.length) ctx.log(`${embedded.length} embedded face(s) matched`);

    for (const path of raw.oversized ?? [])
      this.run.warn('part', `${logSafe(path)} is over ${PPTX_LIMITS.xmlPartBytes / 1024 ** 2} MB: not read`);
    if (raw.fonts && !this.faces.on)
      this.run.log.add('info', `${raw.fonts} embedded font part(s) not used (embedded fonts come later)`);

    const scan = raw.scan;
    const listed = raw.listed;
    if (!listed.length) throw new Error('The deck has no slides');
    for (const n of raw.notes ?? []) this.run.log.add('info', n);
    ctx.log(`${listed.length} slide(s), ${scan.pictures.length} image(s) referenced (parsed on client)`);
    ctx.progress(0.1);

    const spilled = await this.files.spillPictures(deck, scratch, scan);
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
    const clipFiles = await this.files.spillClips(deck, scratch, scan, PPTX_LIMITS.spillBytes - spilledBytes);

    const want = this.only?.(listed);
    const media = new Map(
      raw.media.map((m) => [m.id, m.bake ? this.pictures.bakeKeyOf(m.part, m.bake) : m.part]),
    );
    const extras = new Map(raw.extras.map((e) => [e.index, e]));
    // Q53: a scene the hub took although it holds many-point shapes (this hub cannot draw their pictures): the report says so.
    this.rasters.noteClientScene(raw.rasterCandidates);
    // Shape files as the check re-hashed them; a slide's ref to one it dropped is removed (its shape draws
    // its geometry beside it, else its legacy form), as a batch's unusable file.
    const named = new Map<string, string>();
    for (const g of raw.geomFiles) {
      named.set(g.hash, g.hash);
      this.run.core.addGeomFile(g);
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
      if ((Array.isArray(reasons) && reasons.includes('detail')) || this.slides.oversized.has(r.part))
        this.run.core.pastBounds.add(r.index);
      converted.delete(r.index);
      failed.push(i);
    });
    if (failed.length) {
      const mediaKinds: [string, 'video' | 'audio'][] = [];
      for (const [part, f] of clipFiles) if (f.kind) mediaKinds.push([part, f.kind]);
      await this.slides.rescueClientSlides(
        deck,
        scratch,
        listed,
        failed,
        pictureSizes,
        mediaKinds,
        converted,
      );
    }
    ctx.progress(0.6);

    const texts = new Map([...converted].map(([index, c]) => [index, bodyTexts(c.s)]));
    const textBoxes = new Map([...converted].map(([index, c]) => [index, bodyBoxes(c.s)]));

    // The size budgets as for the hub's own parse (M9: the budget ladder; with LibreOffice a slide over 64 KB
    // it would simplify keeps its page).
    const drafts = this.run.core.drafts(
      want ? listed.filter((r) => want.has(r.index)) : listed,
      converted,
      scan,
    );
    this.run.core.cutWarnings(drafts);
    const simplified = this.run.core.budget(drafts);

    await this.storeGeoms(drafts);
    this.run.checkCancelled();

    await this.files.clips(drafts, clipFiles);
    this.run.checkCancelled();

    const extra =
      this.wantsLayouts && raw.layouts
        ? await this.files.spillLayouts(
            deck,
            scratch,
            scan,
            PPTX_LIMITS.spillBytes - spilledBytes - this.files.clipBytes,
          )
        : undefined;
    if (extra) this.slides.takeLayouts(raw.layouts!);
    await this.storeLayoutGeoms();

    const stored = await this.pictures.store(
      drafts,
      new Map([...spilled, ...(extra?.files ?? [])]),
      new Map([...pictureSizes, ...(extra?.sizes ?? [])]),
    );
    ctx.progress(0.95);

    const built = this.assemble(drafts, stored, raw.sections ?? [], raw.slideRect, scan);
    return { ...built, listed: [...listed], texts, textBoxes, compact: 0, simplified };
  }

  /** Whether this run takes the file's layouts: an import does; a rebuild merges slides into a deck that has its own. */
  private get wantsLayouts(): boolean {
    return !this.part.rebuild && !this.only && !this.rasters.putBack;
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
    const r = await storeGeomFiles(
      this.run.deps.store,
      this.run.deps.lib,
      this.run.core.geomFiles,
      names,
      (m) => this.run.warn('geometry', m),
    );
    if (r.written) this.run.ctx.log(`${r.written} shape outline file(s) stored`);
    if (!r.failed.length) return;
    const failed = new Set(r.failed);
    for (const d of drafts) {
      if (d.cls === 'picture' || !drawnShapeFileRefs(d.slide).some((x) => failed.has(x))) continue;
      const left = withoutFiles(d.slide, (ref) => !failed.has(ref));
      d.slide = left.slide;
      this.run.core.leftOut(d, left, 'store');
    }
  }

  /** Step 3b for the layouts: their shape files stored, what names one that was not left out. */
  private async storeLayoutGeoms(): Promise<void> {
    const l = this.run.core.layouts;
    const names = l && layoutFileRefs(l);
    if (!l || !names?.length) return;
    const r = await storeGeomFiles(
      this.run.deps.store,
      this.run.deps.lib,
      this.run.core.geomFiles,
      names,
      () => {},
    );
    const failed = new Set(r.failed);
    if (failed.size) this.run.core.layouts = withoutLayoutFiles(l, (ref) => !failed.has(ref));
  }

  /** Step 5: version 1 assembled by the import core (`ImportCore.assemble`); `saveVersion1` saves it. */
  private assemble(
    drafts: Draft[],
    stored: Map<string, string>,
    sections: readonly SectionInfo[],
    slideRect: { x: number; y: number; w: number; h: number },
    scan: SceneScan,
  ): Omit<NativeBuild, 'listed' | 'texts' | 'textBoxes' | 'compact' | 'simplified'> {
    const { deps } = this.run;
    const built = this.run.core.assemble(drafts, stored, {
      id: this.run.done.presentationId!,
      title: this.run.title,
      hash: this.run.ctx.payload.hash,
      sections,
      slideRect,
      scan,
      hasAlpha: (id) => !!deps.lib.media.get(id)?.hasAlpha,
      clipIds: this.files.clipIds,
      libraryFamilies: [...deps.lib.fonts.libraryFonts(), ...this.faces.scoped].map((f) => f.family),
    });
    return {
      ...built,
      clipIds: this.files.clipIds,
      clipsCreated: this.files.clipsCreated,
      keepsWhole: this.run.whole,
      ...(this.run.whole && this.run.anchored ? { keepsAnchored: true } : {}),
      ...(this.rasters.counts ? { rasters: this.rasters.counts } : {}),
      ...(this.rasters.putBack ? { putBack: this.rasters.putBackResults } : {}),
    };
  }

  /** Step 6: save version 1 and queue the LibreOffice follow-up, then the clips' media jobs. */
  private saveVersion1(b: NativeBuild): PptxNativeResult {
    const { deps, ctx } = this.run;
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
      if (lo.length && this.run.lo) {
        const job = enqueuePptx(deps.jobs, PPTX_JOBS.lo, {
          presentationId: v1.id,
          hash,
          version: CONVERTER_VERSION,
          slides: lo,
        });
        loJobId = job.id;
        this.run.done.loJobId = loJobId;
        after = job;
      }
      // The clips' media jobs, after the follow-up (jobs of a class run in creation order): never awaited.
      for (const id of this.files.clipIds) after = deps.media.queue(id, after ? { after } : {}) ?? after;
      this.run.save();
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
        ...(this.run.whole ? { whole: b.whole } : {}),
        pending: loJobId ? lo.length : 0,
        ...(loJobId ? { loJobId } : {}),
        missingFonts: fonts,
        notes: this.run.log.warnings(),
      }),
      libreoffice: this.run.lo,
      ...(b.rasters ? { rasters: b.rasters } : {}),
      ...(this.part.split ? { split: this.part.split } : {}),
      ...(FINISH_LATER_ON && this.slides.timedOut && this.slides.late.lo >= 0
        ? { finishLater: { from: this.slides.late.lo + 1, to: this.slides.late.hi + 1 } }
        : {}),
    };
  }
}

/** The same parts, in any order. */
function sameParts(a: readonly string[], b: ReadonlyMap<string, unknown>): boolean {
  const s = new Set(a);
  return s.size === b.size && [...s].every((p) => b.has(p));
}
