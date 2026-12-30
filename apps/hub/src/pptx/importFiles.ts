/**
 * The deck's media files in one import: the pictures, clips and metafiles the scan named, spilled to the scratch
 * folder within the import's limits (step 2b), the metafiles ordo draws itself (step 2a), and the clips the slides keep,
 * stored (step 3b). The pictures are stored by `importPictures.ts`.
 */
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '@ordo/domain';
import type { Draft } from '@ordo/importers/pptx-core.ts';
import { METAFILE_DECK_LIMITS, metafileHeader, metafilesToDraw } from '@ordo/importers/pptx-metafiles.ts';
import { type PictureHeader, pictureSize } from '@ordo/pptx-scene';
import type { PictureBake } from '@ordo/pptx-scene/bake.ts';
import {
  METAFILE_LONG,
  type MetafileKind,
  metafileSvgAt,
  recolorSvg,
} from '@ordo/pptx-scene/metafile/index.ts';
import { PPTX_SPLIT_ON } from '@ordo/pptx-scene/version.ts';
import { errorMessage } from '../errors.ts';
import { WorkerStartError } from '../pool.ts';
import { type ClipFile, ClipImport, spillClips } from './clips.ts';
import { mediaSizes, spillDeckParts } from './deckParts.ts';
import { sceneFontFiles } from './faces.ts';
import { type ImportRun, noPool } from './importRun.ts';
import { logSafe } from './report.ts';
import { PPTX_LIMITS, type SceneScan } from './shared.ts';
import { partShare } from './splitPart.ts';

/** A spilled picture's first bytes read for its size (a JPEG's frame header can follow large metadata). */
const SIZE_HEAD_BYTES = 64 * 1024;
const SIZE_HEAD_MAX_BYTES = 1024 * 1024;
/** The longer sides a drawn metafile's SVG asks for: the least any screen draws one at, and up to a 4K screen's. */
const METAFILE_SIZES = [METAFILE_LONG, 2_880, 3_840];

export class ImportFiles {
  private readonly run: ImportRun;
  /** Media ids of the deck's clips: queued after version 1 and its follow-up, never the presentation's background. */
  clipIds = new Set<string>();
  /** The metafile parts ordo drew, and what each became. */
  readonly drawnMetafiles = new Map<string, MetafileKind>();
  /** Bytes of the clips spilled (what the layouts' pictures leave them). */
  clipBytes = 0;
  /** The clips this run created (`ClipImport.created`). */
  clipsCreated: string[] = [];

  constructor(run: ImportRun) {
    this.run = run;
  }

  /**
   * The bytes this run may extract (pictures, then clips): the import's `spillBytes`, or (HD-4) for a later part of a split
   * deck what the parts before it leave of them (`partShare` over their picture and clip bytes, `partMedia`, review
   * imp-d1-split-share), so the parts of one deck never extract more than the one import would and a part keeps what the
   * others do not use.
   */
  async spillBudget(deck: string, partMedia: readonly string[][] | undefined): Promise<number> {
    if (!PPTX_SPLIT_ON || !partMedia?.length) return PPTX_LIMITS.spillBytes;
    let sizes: Map<string, number>;
    try {
      sizes = await mediaSizes(deck, this.run.ctx.signal, partMedia.flat());
    } catch (e) {
      this.run.checkCancelled();
      throw new Error(`The deck's images could not be read: ${logSafe(errorMessage(e))}`);
    }
    const need = partMedia.map((names) => {
      let bytes = 0;
      for (const n of new Set(names)) bytes += sizes.get(n) ?? 0;
      return bytes;
    });
    return partShare(PPTX_LIMITS.spillBytes, need);
  }

  /** Step 2b: the referenced pictures spilled under generated names, within the spill budget. */
  async spillPictures(
    deck: string,
    scratch: string,
    scan: SceneScan,
    bytes: number = PPTX_LIMITS.spillBytes,
  ): Promise<Map<string, string>> {
    if (scan.picturesOver)
      this.run.warn(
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
        this.run.ctx.signal,
        bytes < PPTX_LIMITS.spillBytes ? { bytes } : {},
      );
    } catch (e) {
      this.run.checkCancelled();
      throw new Error(`The deck's images could not be read: ${logSafe(errorMessage(e))}`);
    }
    if (spilled.skippedCount)
      this.run.warn(
        'picture',
        `${spilled.skippedCount} image(s) past the ${PPTX_LIMITS.spillBytes / 1024 ** 3} GB an import may extract are not imported`,
      );
    return spilled.files;
  }

  /**
   * Step 2a: the metafiles ordo draws itself (`METAFILE_ON`, `metafileTask.ts`), each converted once on the pool: its
   * picture takes the part's place in `spilled` and `sizes`, and the batches read it as a picture (`drawnMetafiles`).
   * One the task cannot draw whole, or fails on, stays LibreOffice's. Never fails the import.
   */
  async metafiles(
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
      const declared = await mediaSizes(
        deck,
        this.run.ctx.signal,
        new Set(scan.metafiles.flatMap(([, p]) => p)),
      );
      const want = metafilesToDraw(scan, (p) => declared.get(p));
      if (!want.length) return;
      ({ files } = await spillDeckParts(deck, scratch, want, this.run.ctx.signal));
    } catch (e) {
      this.run.checkCancelled();
      this.run.ctx.log(`the deck's metafiles could not be read (${logSafe(errorMessage(e), 200)})`);
      return;
    }
    const fonts = sceneFontFiles(this.run.deps.lib.fonts.libraryFonts(), (p) => this.run.deps.store.abs(p));
    const left = new Map<string, number>();
    const start = performance.now();
    for (const [part, file] of files) {
      this.run.checkCancelled();
      const out = `${file}.drawn`;
      let why: string | undefined;
      try {
        const t0 = performance.now();
        if (t0 - start > METAFILE_DECK_LIMITS.ms) {
          left.set('limit:time', (left.get('limit:time') ?? 0) + 1);
          continue;
        }
        const got = await this.run.pool
          .run('pptx-metafile', { file, out, fonts }, { signal: this.run.ctx.signal })
          .finally(() => {
            this.run.poolMs += performance.now() - t0;
          });
        if ('unsupported' in got) why = got.unsupported;
        else {
          this.drawnMetafiles.set(part, got.kind);
          spilled.set(part, out);
          sizes.push([part, metafileHeader(got)]);
        }
      } catch (e) {
        this.run.checkCancelled();
        if (e instanceof WorkerStartError) noPool(e.message);
        why = 'error';
      }
      if (why) left.set(why, (left.get(why) ?? 0) + 1);
      await rm(file, { force: true }).catch(() => undefined);
    }
    this.run.ctx.log(
      `${this.drawnMetafiles.size} of ${files.size} metafile(s) drawn by ordo` +
        (left.size ? `; not: ${[...left].map(([k, n]) => `${n} ${logSafe(k, 60)}`).join(', ')}` : ''),
    );
  }

  /**
   * A drawn metafile's SVG for one use: at the size it is shown at (`METAFILE_SIZES`), in the blip's colours, as a file of
   * its own.
   */
  async metafileFor(
    file: string,
    need: number,
    size: PictureHeader | undefined,
    recolor?: PictureBake['recolor'],
  ): Promise<string> {
    const long = size ? need * Math.max(1, size.h / size.w) : need;
    const want = METAFILE_SIZES.find((s) => s >= long) ?? METAFILE_SIZES[METAFILE_SIZES.length - 1]!;
    if (want === METAFILE_LONG && !recolor) return file;
    const svg = metafileSvgAt(await readFile(file, 'utf8'), want);
    const out = join(this.run.scratch, `${newId()}.svg`);
    await writeFile(out, recolor ? recolorSvg(svg, recolor) : svg);
    return out;
  }

  /**
   * Step 2b: the scan's clip parts spilled within `bytesLeft` and sniffed (`clips.ts`); parts past the limits
   * are warned about here, and each slide that uses one warns again when its clips are stored.
   */
  async spillClips(
    deck: string,
    scratch: string,
    scan: SceneScan,
    bytesLeft: number,
  ): Promise<Map<string, ClipFile>> {
    if (scan.clipsOver)
      this.run.warn(
        'clip',
        `${scan.clipsOver} clip(s) past the ${PPTX_LIMITS.clips} a deck may hold are not imported: their posters are shown`,
      );
    const parts = scan.clips ?? [];
    if (!parts.length) return new Map();
    try {
      const got = await spillClips(deck, scratch, parts, bytesLeft, this.run.ctx.signal);
      for (const f of got.files.values())
        this.clipBytes += await stat(f.file).then(
          (s) => s.size,
          () => 0,
        );
      if (got.skipped)
        this.run.warn(
          'clip',
          `${got.skipped} clip(s) past the ${PPTX_LIMITS.spillBytes / 1024 ** 3} GiB an import may extract are not imported: their posters are shown`,
        );
      return got.files;
    } catch (e) {
      this.run.checkCancelled();
      this.run.warn(
        'clip',
        `the deck's clips could not be read (${logSafe(errorMessage(e))}): their posters are shown`,
      );
      return new Map();
    }
  }

  /** The pictures only the layouts show (`SceneScan.layoutPictures`), spilled within what is left, and their sizes. */
  async spillLayouts(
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
        this.run.ctx.signal,
        { parts: PPTX_LIMITS.layoutPictures, bytes },
      );
      const sizes: [string, PictureHeader][] = [];
      for (const [part, path] of files) {
        const px = await spilledSize(path);
        if (px) sizes.push([part, px]);
      }
      return { files, sizes };
    } catch {
      this.run.checkCancelled();
      return none; // the layouts are kept without these pictures
    }
  }

  /** Step 3b: every clip the drafts keep stored and put in place of its placeholder (`ClipImport`). */
  async clips(drafts: Draft[], files: Map<string, ClipFile>): Promise<void> {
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
    this.run.done.clips ??= [];
    const clips = new ClipImport(this.run.deps, {
      title: this.run.title,
      files,
      done: this.run.done.clips,
      save: this.run.save,
      warn: (msg) => this.run.warn('clip', msg),
      info: (msg) => this.run.log.add('info', msg),
      dir: this.run.scratch,
      probeMs: this.run.deps.cfg.timeouts.probe,
      signal: this.run.ctx.signal,
    });
    this.clipsCreated = clips.created;
    await clips.apply(slides);
    this.clipIds = clips.used;
    if (clips.used.size)
      this.run.ctx.log(`${clips.used.size} clip(s) stored; their media jobs follow the import`);
  }
}

/** The pixel size of a spilled picture from its first bytes (64 KB, or up to 1 MB for a JPEG). */
export async function spilledSize(file: string): Promise<{ w: number; h: number } | undefined> {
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
