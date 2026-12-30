/**
 * The deck's slides through the pool in one import (steps 1 and 2c): the structure read into memory, the slides
 * converted in batches with their own parts read from the stored deck just before each call, a failed batch again slide by slide,
 * the text rescue of what still fails, and the layouts for new slides. Which slides ran out of pool time is kept here.
 */
import type { Converted } from '@ordo/importers/pptx-core.ts';
import { withoutFiles } from '@ordo/importers/pptx-ladder.ts';
import {
  keptLayouts,
  numberedSlides,
  placed,
  type SceneLayouts,
  withoutLayoutFiles,
} from '@ordo/importers/pptx-layouts.ts';
import type { PictureHeader, SlideRef } from '@ordo/pptx-scene';
import { relsPartOf } from '@ordo/pptx-scene/opc.ts';
import { errorMessage } from '../errors.ts';
import { transferables } from '../pool.ts';
import { type DeckXml, readDeckXml, XmlTotalError } from './deckParts.ts';
import { sceneFontFiles } from './faces.ts';
import { isShapeFilePlaceholder, nameGeoms } from './geoms.ts';
import type { ImportFaces } from './importFaces.ts';
import type { ImportFiles } from './importFiles.ts';
import type { ImportPictures } from './importPictures.ts';
import type { ImportRasters } from './importRasters.ts';
import type { ImportRun } from './importRun.ts';
import { logSafe } from './report.ts';
import { batchEnds, PPTX_LIMITS, type SceneTaskInput } from './shared.ts';
import { SCRIPT_NAMES, type SystemScriptFace } from './systemFaces.ts';

/** Parts read once by the scan and never by a batch. */
const NOTES_PART = /^ppt\/(notesSlides|notesMasters)\//i;

/**
 * Another batch's slide, as a batch sees it: the root alone with its show flag, so every batch lists the deck
 * exactly as the scan did (indexes and shown places), without the other slides' content. No deck bytes.
 */
const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const STUB_SHOWN = new TextEncoder().encode(`<p:sld xmlns:p="${P_NS}"/>`);
const STUB_HIDDEN = new TextEncoder().encode(`<p:sld xmlns:p="${P_NS}" show="0"/>`);

/** A slide's own parts (its XML and relationships part), each in a buffer of its own. */
type SlideParts = Map<string, Uint8Array>;

/** What every `pptx-scene` batch call of one import shares (`ImportSlides.batch`). */
type BatchCall = {
  shared: Map<string, Uint8Array>;
  listed: readonly SlideRef[];
  base: Omit<SceneTaskInput, 'parts' | 'range'>;
  out: Map<number, Converted>;
  /** The declared bytes of slide `i`'s part (its size in the directory: the slide itself is read only for its call). */
  bytes: (i: number) => number;
  /** The own parts of the slides `indexes`, read from the stored deck now (`ImportSlides.ownParts`). */
  own: (indexes: readonly number[]) => Promise<Map<number, SlideParts>>;
};

/** `v` in a buffer of its own: a part that is a view into a larger inflated buffer would keep the larger one alive. */
function ownBuffer(v: Uint8Array): Uint8Array {
  return !v.byteLength || (v.byteOffset === 0 && v.byteLength === v.buffer.byteLength)
    ? v
    : new Uint8Array(v);
}

export class ImportSlides {
  private readonly run: ImportRun;
  private readonly faces: ImportFaces;
  private readonly files: ImportFiles;
  private readonly rasters: ImportRasters;
  private readonly pictures: ImportPictures;
  /** The XML parts the read left out for their size (`readDeckXml`): a slide on one is past the reader's bounds (W9). */
  private oversized = new Set<string>();
  /** 0.16.0 HD-5: whether some slide kept only its text because the import's pool time ran out. */
  timedOut = false;
  /** HD-5 (W8): the first and last listed positions the pool time ran out for (-1: none). */
  late = { lo: -1, hi: -1 };
  /** The slide parts of the deck read slide by slide (`readDeckXml` 'deferred'), with their declared sizes. */
  private deferred = new Map<string, number>();
  /** Rule H: the system faces a batch measured a table with, each logged once (`systemFacesUsed`). */
  private readonly systemFacesLogged = new Set<string>();

  constructor(
    run: ImportRun,
    faces: ImportFaces,
    files: ImportFiles,
    rasters: ImportRasters,
    pictures: ImportPictures,
  ) {
    this.run = run;
    this.faces = faces;
    this.files = files;
    this.rasters = rasters;
    this.pictures = pictures;
  }

  /** The parts left out for their size, by this read or the browser's: a slide that needs one is quarantined, never dropped. */
  takeOversized(paths: readonly string[]): void {
    this.oversized = new Set(paths);
    for (const path of paths)
      this.run.warn('part', `${logSafe(path)} is over ${PPTX_LIMITS.xmlPartBytes / 1024 ** 2} MB: not read`);
  }

  /** This slide is past what the reader reads: it says so, or its part was left out. */
  pastBounds(reasons: unknown, slide: string): boolean {
    return (Array.isArray(reasons) && reasons.includes('detail')) || this.oversized.has(slide);
  }

  private markLate(i: number): void {
    if (this.late.lo < 0 || i < this.late.lo) this.late.lo = i;
    if (i > this.late.hi) this.late.hi = i;
  }

  /**
   * Step 1: the deck's structure in memory (every XML part but the slides) and each slide's head, within the caps; other parts as empty
   * placeholders (`readDeckXml` 'deferred': the slides themselves are read from the stored deck when a call needs them, so a deck of up
   * to 1 GiB of slide XML imports within the memory of one call).
   */
  async readXml(deck: string, scratch: string): Promise<Map<string, Uint8Array>> {
    let xml: DeckXml;
    try {
      xml = await readDeckXml(deck, scratch, this.run.ctx.signal, { slides: 'deferred' });
    } catch (e) {
      this.run.checkCancelled();
      // W17: a deck whose directory declares more XML than the hub reads, refused before anything was read.
      if (e instanceof XmlTotalError) {
        this.run.warn('size', e.message);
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
    this.takeOversized(xml.oversized);
    if (xml.fonts && !this.faces.on)
      this.run.log.add('info', `${xml.fonts} embedded font part(s) not used (embedded fonts come later)`);
    // The steps that read a deck whole (the LibreOffice follow-up's render copy, the slide list of PowerPoint's own PDF, the text
    // repair) refuse a deck past `PPTX_LIMITS.xmlWholeBytes`: a follow-up that cannot run is not waited for.
    if (xml.declaredTotal > PPTX_LIMITS.xmlWholeBytes) {
      this.run.warn(
        'size',
        `This deck holds ${Math.round(xml.declaredTotal / 1024 ** 2)} MB of slide data: more slide data than the ${PPTX_LIMITS.xmlWholeBytes / 1024 ** 2} MB that LibreOffice's follow-up, the slide list of PowerPoint's own PDF and the text repair read at once. None of them runs for it, so what ordo cannot draw is listed on its slides.`,
      );
      this.run.core.lo = false;
    }
    return xml.parts;
  }

  /**
   * After the scan: the slides' heads are no longer needed (the call's own parts are read when it is made). A slide the deck does not
   * list stays as an empty part, so a relationship to it still resolves.
   */
  dropHeads(parts: Map<string, Uint8Array>, listed: readonly SlideRef[]): void {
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
        read = await this.run.limits.readSlides(this.run.deck, this.run.scratch, this.run.ctx.signal, names);
      } catch (e) {
        this.run.checkCancelled();
        throw new Error(
          `The deck's slides could not be read again for their conversion: ${logSafe(errorMessage(e))}`,
        );
      }
      this.run.checkCancelled();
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

  /**
   * Step 2c: every slide through the pool in batches. Each call's slide parts are read from the stored deck just before it (the import
   * holds no slide of another call). A batch that fails is converted again slide by slide;
   * a slide that still fails, one the converter could not read, and the slides past the pool-time budget get
   * the text rescue (`rescue`), which reads the slides it needs again. A slide nothing could read is left out of the map
   * (`drafts`: empty, hybrid).
   */
  async convert(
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
      this.run.limits.batchSlides,
      this.run.limits.batchXmlBytes,
    );
    /** Slides for the rescue (their parts are read again then). */
    const failed = new Set<number>();
    for (let k = 0, from = 0; k < ends.length; from = ends[k++]!) {
      this.run.checkCancelled();
      const to = ends[k]!;
      const wanted: number[] = [];
      for (let i = from; i < to; i++) if (!want || want.has(listed[i]!.index)) wanted.push(i);
      if (!wanted.length) continue;
      if (this.run.poolMs > this.run.limits.importPoolMs) {
        this.run.warn(
          'batch',
          `slides ${from + 1}-${to} were not converted: the import used its ${Math.round(this.run.limits.importPoolMs / 60_000)} minutes of conversion time, so only their text is kept`,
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
        this.run.checkCancelled();
        const why = logSafe(errorMessage(e));
        if (to - from === 1) {
          this.run.warn('batch', `slide ${from + 1} could not be converted (${why}): only its text is kept`);
          failed.add(from);
        } else {
          this.run.warn(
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
          if (this.pastBounds(c.s.classification.reasons, listed[i]!.part))
            this.run.core.pastBounds.add(listed[i]!.index);
          out.delete(i);
          failed.add(i);
        }
      }
      this.run.ctx.progress(0.1 + (0.5 * to) / n);
    }
    if (failed.size) await this.rescue(call, failed);
    return out;
  }

  /**
   * What every `pptx-scene` call of one import shares (`BatchCall`): the deck's parts but the slides' own and
   * their notes, and the options; the converted slides go to `out`. It awaits this computer's script faces
   * (rule H, `systemFaces.ts`: resolved once at the hub's start, within 10 s), so a deck imported during
   * start-up is measured as one imported later. `shapePictures`: false converts without the picture step of shapes (Q53).
   */
  private async batchCall(
    parts: Map<string, Uint8Array>,
    listed: readonly SlideRef[],
    pictureSizes: [string, PictureHeader][],
    mediaKinds: [string, 'video' | 'audio'][],
    out: Map<number, Converted>,
    shapePictures = true,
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
    const fonts = sceneFontFiles([...this.faces.scoped, ...this.run.deps.lib.fonts.drawnFonts()], (p) =>
      this.run.deps.store.abs(p),
    );
    const system = (await this.run.deps.systemFaces?.ready) ?? [];
    this.run.checkCancelled();
    const base = {
      pictureSizes,
      ...(this.files.drawnMetafiles.size ? { drawnMetafiles: [...this.files.drawnMetafiles] } : {}),
      options: this.run.options,
      mediaKinds,
      fonts,
      ...(system.length ? { systemScriptFaces: system.map((f) => [...f] as SystemScriptFace) } : {}),
      geomBytes: this.run.limits.batchGeomBytes,
      ...(this.run.lo ? {} : { libreoffice: false }),
      ...(this.run.whole ? { wholeSlides: true } : {}),
      ...(this.run.whole && this.run.anchored ? { wholeAnchored: true } : {}),
      ...(shapePictures ? this.rasters.options() : {}),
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
  async rescueClientSlides(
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
      xml = await readDeckXml(deck, scratch, this.run.ctx.signal, { slides: 'deferred' });
    } catch (e) {
      this.run.checkCancelled();
      this.run.warn(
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

  /** Slides `indexes` of the stored deck converted again with the picture step off, replacing their entries in `out`. */
  async reconvertWithoutPictures(
    deck: string,
    scratch: string,
    listed: readonly SlideRef[],
    indexes: readonly number[],
    pictureSizes: [string, PictureHeader][],
    mediaKinds: [string, 'video' | 'audio'][],
    out: Map<number, Converted>,
  ): Promise<void> {
    let xml: DeckXml;
    try {
      xml = await readDeckXml(deck, scratch, this.run.ctx.signal, { slides: 'deferred' });
    } catch (e) {
      this.run.checkCancelled();
      throw new Error(
        `the deck could not be read again for the slides without images (${logSafe(errorMessage(e))})`,
      );
    }
    this.deferred = xml.deferred ?? new Map();
    this.dropHeads(xml.parts, listed);
    const call = await this.batchCall(xml.parts, listed, pictureSizes, mediaKinds, out, false);
    for (const index of indexes) {
      this.run.checkCancelled();
      const i = listed.findIndex((r) => r.index === index);
      if (i < 0) continue;
      const mine = await call.own([i]);
      await this.batch(call, mine, i, i + 1, false, this.run.limits.retrySlideMs);
    }
  }

  /** The slides `wanted` of a failed batch, each converted alone (`mine`: the call's own parts, still in hand); those that fail again go to `failed`. */
  private async oneByOne(
    call: BatchCall,
    mine: Map<number, SlideParts>,
    wanted: readonly number[],
    failed: Set<number>,
  ): Promise<void> {
    for (const i of wanted) {
      this.run.checkCancelled();
      if (this.run.poolMs > this.run.limits.importPoolMs) {
        failed.add(i);
        this.markLate(i);
        this.timedOut = true;
        continue;
      }
      try {
        await this.batch(call, new Map([[i, mine.get(i)!]]), i, i + 1, false, this.run.limits.retrySlideMs);
      } catch (e) {
        this.run.checkCancelled();
        this.run.warn(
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
    const left = () => this.run.limits.rescueTotalMs - (performance.now() - t0);
    const indexes = [...failed].sort((a, b) => a - b);
    const runs: number[][] = [];
    let runBytes = 0;
    for (const i of indexes) {
      const last = runs[runs.length - 1];
      const bytes = call.bytes(i);
      if (
        last &&
        last[last.length - 1] === i - 1 &&
        last.length < this.run.limits.batchSlides &&
        runBytes + bytes <= this.run.limits.batchXmlBytes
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
      this.run.checkCancelled();
      const ms = Math.min(left(), this.run.limits.rescueSlideMs * run.length);
      if (ms <= 0) {
        unread += run.length;
        continue;
      }
      let mine: Map<number, SlideParts>;
      try {
        mine = await call.own(run);
      } catch {
        this.run.checkCancelled();
        unread += run.length;
        continue;
      }
      try {
        await this.batch(call, mine, run[0]!, run[run.length - 1]! + 1, true, ms);
        continue;
      } catch {
        this.run.checkCancelled();
        if (run.length === 1) {
          unread++;
          continue;
        }
      }
      for (const i of run) {
        this.run.checkCancelled();
        const one = Math.min(left(), this.run.limits.rescueSlideMs);
        if (one <= 0) {
          unread++;
          continue;
        }
        try {
          await this.batch(call, new Map([[i, mine.get(i)!]]), i, i + 1, true, one);
        } catch {
          this.run.checkCancelled();
          unread++;
        }
      }
    }
    const kept = indexes.length - unread;
    if (kept) this.run.ctx.log(`${kept} slide(s) that could not be converted keep their text`);
    if (unread)
      this.run.warn('batch', `${unread} slide(s) could not be read at all: they are empty, and say so`);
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
    const r = await this.run.scene(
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
      r.result.media.map((m) => [m.id, m.bake ? this.pictures.bakeKeyOf(m.part, m.bake) : m.part]),
    );
    const extras = new Map((r.extras ?? []).map((e) => [e.index, e]));
    // Q53: the recipes of the call (each once) and what each slide's plan said.
    for (const raster of r.result.rasters ?? []) this.rasters.collect(raster, media);
    for (const sl of r.result.slides) this.rasters.notePlan(sl.rasterInfo);
    // Geometry files are named by their content in the worker (`sceneTask.ts` `nameGeomFiles`): the batch's
    // placeholders become names. The import's budget applies as batches arrive: a file past it is dropped at
    // once (step 3 leaves out what names it), and a slide the batch's own bound left without its new files
    // (`geomOver`) loses the objects that name them here.
    const names = new Map<string, string>();
    for (const g of r.geomFiles ?? []) {
      names.set(g.id, g.hash);
      this.run.core.addGeomFile({ hash: g.hash, bytes: g.bytes });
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
      this.run.ctx.log(msg);
    }
  }

  /**
   * Step 2d: the layouts and themes of the slides' masters (`readLayouts`, one pool call of its own), kept in the import
   * core until step 5. A call that fails, or a deck whose slides used up the pool time, is an import without them.
   */
  async layouts(
    parts: Map<string, Uint8Array>,
    listed: readonly SlideRef[],
    pictureSizes: [string, PictureHeader][],
    converted: ReadonlyMap<number, Converted>,
  ): Promise<void> {
    const indexes = [...converted.keys()];
    if (!indexes.length || this.run.poolMs > this.run.limits.importPoolMs) return;
    const send = new Map([...parts].filter(([k]) => !NOTES_PART.test(k)));
    for (const r of listed) send.set(r.part, r.hidden ? STUB_HIDDEN : STUB_SHOWN);
    try {
      const t0 = performance.now();
      const r = await this.run.pool
        .run(
          'pptx-layouts',
          {
            parts: send,
            pictureSizes,
            ...(this.files.drawnMetafiles.size ? { drawnMetafiles: [...this.files.drawnMetafiles] } : {}),
            range: indexes.reduce((a, i) => ({ from: Math.min(a.from, i), to: Math.max(a.to, i + 1) }), {
              from: Number.POSITIVE_INFINITY,
              to: 0,
            }),
            options: this.run.options,
            numbered: numberedSlides([...converted].map(([index, c]) => ({ index, slide: c.s.slide }))),
          },
          { signal: this.run.ctx.signal },
        )
        .finally(() => {
          this.run.poolMs += performance.now() - t0;
        });
      this.run.heapMb = Math.max(this.run.heapMb, r.heapMb);
      if (!r.layouts) return;
      for (const g of r.geomFiles ?? []) this.run.core.addGeomFile({ hash: g.hash, bytes: g.bytes });
      this.takeLayouts(r.layouts);
      this.run.ctx.log(`${r.layouts.layouts.length} layout(s) of ${r.layouts.themes.length} theme(s) read`);
    } catch (e) {
      this.run.checkCancelled();
      this.run.ctx.log(
        `the deck's layouts could not be read (${logSafe(errorMessage(e), 200)}): imported without them`,
      );
    }
  }

  /** The layouts read, for step 5: without what names a shape file the import's budget did not take. */
  takeLayouts(l: SceneLayouts): void {
    const kept = placed(l, (m) => (m.bake ? this.pictures.bakeKeyOf(m.part, m.bake) : m.part));
    this.run.core.layouts = keptLayouts(withoutLayoutFiles(kept, (ref) => this.run.core.geomFiles.has(ref)));
  }
}
