import type { Dirent } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { copyFile, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import {
  type DeckUse,
  type ExtractedText,
  newId,
  type PptxRenderer,
  parseLyrics,
  type Playlist,
  type Presentation,
  type Slide,
  songFromParsed,
  standInNames,
  type Theme,
} from '@ordo/domain';
import * as realImporters from '@ordo/importers';
import type {
  Pro7Brought,
  Pro7Existing,
  Pro7Outcome,
  Pro7FontUse,
  Pro7Config,
  Pro7ImportOptions,
  Pro7MacroUse,
  Pro7MidiUse,
  Pro7Music,
  Pro7MusicUse,
  Pro7TimerUse,
  Pro7PresRef,
} from '@ordo/importers';
import { type Annotation, annotatePptx, renderWithPptxPreview } from '@ordo/pptx-render';
import { extractZip, ZIP_MAX_IN_MEMORY_BYTES } from '@ordo/importers/zip-stream.ts';
import type { Folder, Job, Pro7Again } from '@ordo/protocol';
import type { Logger } from 'pino';
import type { HubConfig } from './config.ts';
import { writeTx } from './db.ts';
import { badRequest, errorMessage, forbidden, HttpError } from './errors.ts';
import type { JobCtx, JobQueue } from './jobs.ts';
import { type Change, filedIn, type Library } from './library.ts';
import { fitPage, pdfToPngs } from './media/ffmpeg.ts';
import { ToolError } from './media/tools.ts';
import { baseName, type MediaService } from './media/service.ts';
import { GOOGLE_FONTS } from './fonts/google.ts';
import { Pro7Configuration } from './pro7Config.ts';
import { applyMusic } from './pro7Music.ts';
import { pro7FontReport } from '@ordo/local-hub/pro7Fonts.ts';
import { cpuPool, transferables, WorkerStartError } from './pool.ts';
import { renderCopyForDocument, sofficeToPdf } from './pptx/fallback.ts';
import type { DiskFloor } from './diskfloor.ts';
import { PptxImports } from './pptx/index.ts';
import type { ImportInto } from './pptx/shared.ts';
import { boxesOverPage, rebuildsFromDeck, themeOf } from './pptx/reimport.ts';
import { mediaForFile } from './pptx/mediaParts.ts';
import { logSafe } from './pptx/report.ts';
import { type DeckText, pagesOf, readDeckText } from './pptx/textRepair.ts';
import { readHead, sniff, type Store } from './store.ts';
import { fontconfigLookup, SystemFaces } from './pptx/systemFaces.ts';
import { HubTools } from './tools.ts';

export type Pro7Result = {
  presentations: Presentation[];
  playlists: Playlist[];
  /** The folders the playlists name (absent: an importer that does not say). */
  playlistFolders?: Folder[];
  media: { key: string; path: string; background?: boolean }[];
  log: { level: 'info' | 'warn' | 'error'; item?: string; message: string }[];
  protoVersion: string;
  /** The families the text uses (absent: an importer that does not say). */
  fonts?: Pro7FontUse[];
  /** Slides that fire a ProPresenter macro (absent: an importer that does not say). */
  macroUses?: Pro7MacroUse[];
  /** Slides that start or stop music without one (absent: an importer that does not say). */
  musicUses?: Pro7MusicUse[];
  /** Slides that start a timer without one (absent: an importer that does not say). */
  timerUses?: Pro7TimerUse[];
  /** Slides that send MIDI without one (absent: an importer that does not say). */
  midiUses?: Pro7MidiUse[];
  /** ProPresenter's audio playlists, when the import has them. */
  music?: Pro7Music[];
  /** ProPresenter's Configuration files, when the import has them. */
  config?: Pro7Config;
  /** The documents decoded so far (batched imports; see `importPro7Batched`). */
  refs?: Pro7PresRef[];
};
export type { Pro7ImportOptions, Pro7PresRef };
export type PptxText = {
  slideSize: { cx: number; cy: number };
  slides: { index: number; boxes: ExtractedText[] }[];
  /** Slides whose text was not read (over the per-slide limits), with why. */
  skipped?: { index: number; reason: string }[];
};
/** The parts of @ordo/importers the hub uses (injectable for tests). */
export type Importers = {
  importPro7?: (files: Map<string, Uint8Array>, opts?: Pro7ImportOptions) => Pro7Result | Promise<Pro7Result>;
  remapMediaIds?: <T>(obj: T, map: Map<string, string>) => T;
  readZip?: (buf: Uint8Array) => Promise<Map<string, Uint8Array>>;
  extractPptxText?: (buf: Uint8Array) => Promise<PptxText>;
  pptxForRendering?: (buf: Uint8Array) => Promise<{ bytes: Uint8Array; outlines: number }>;
};

const MEDIA_EXT =
  /\.(mp4|m4v|mov|webm|mkv|avi|mpg|mpeg|jpe?g|png|gif|bmp|tiff?|heic|webp|wav|mp3|aac|m4a|flac|ogg|aiff?)$/i;
const MAX_DIR_FILES = 200_000;
/**
 * Past this a file is media (spilled to disk, never read into memory) for the zip and folder readers, and a
 * single ProPresenter document past it is refused before it is read: real `.pro` files are a few kB to a
 * few MB, and `readFile` would hold the whole of anything named `.pro` (up to 2 GiB) in the hub's memory.
 */
export const MAX_INLINE_BYTES = 64 * 1024 * 1024;
/** What a NAS path may name besides a folder: a ProPresenter document, playlist, bundle or a library zip. */
export const PRO7_PATH_FILE = /\.(pro|proplaylist|probundle|zip)$/i;
/** Entries looked at beside a single document on a NAS path for its media (its folder and two levels below). */
export const PRO7_BESIDE_MAX_ENTRIES = 20_000;
const PRO7_BESIDE_DEPTH = 2;

/** The 413 for a single ProPresenter document past MAX_INLINE_BYTES (the route's and the job's words). */
export function pro7TooLarge(name: string, size: number): HttpError {
  return new HttpError(
    413,
    'too_large',
    `${name} is larger than ${Math.round(MAX_INLINE_BYTES / 1024 ** 2)} MB (${Math.ceil(size / 1024 ** 2)} MB), more than a ProPresenter document ever is: import the library's folder or a .zip of it`,
  );
}
/** Documents held in memory for one import (zip or folder); media never counts, it stays on disk. */
export const MAX_IMPORT_MEMORY_BYTES = ZIP_MAX_IN_MEMORY_BYTES;
/**
 * `.pro` documents decoded per CPU-pool task. A whole library in one task (12,000 documents, 139 MB of
 * `.pro` files) exhausts the worker's 512 MB heap (pool.ts WORKER_LIMITS); 500 documents decode in a few
 * seconds and a few tens of MB, so the heap limit keeps catching bombs without failing real libraries.
 */
export const PRO7_BATCH_DOCS = 500;

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/**
 * Resume points of a ProPresenter import, kept in the job payload after every item so a job re-queued by
 * a crash or restart skips what it already wrote instead of duplicating it.
 */
export type Pro7Progress = {
  /** importer media key -> media id */
  media: Record<string, string>;
  /** original presentation id -> saved id */
  presentations: Record<string, string>;
  /** original playlist id -> saved id */
  playlists: Record<string, string>;
  /** What was done with what the library had already (absent: a job from an older hub). */
  again?: Pro7Again;
};
export type Pro7Payload = {
  upload?: string;
  path?: string;
  name?: string;
  /** Whoever started it may change the settings: a ProPresenter Configuration is taken into them. */
  maySet?: boolean;
  /** What to do with a presentation the library has already; absent: `keep`. */
  existing?: Pro7Existing;
  done?: Pro7Progress;
};
export type DocPayload = {
  hash: string;
  name: string;
  ext: 'pdf' | 'pptx';
  /** What draws a PowerPoint's slides (default LibreOffice). */
  renderer?: PptxRenderer;
  done?: Record<number, string>;
  into?: ImportInto;
};

/**
 * Why a picture import of a PowerPoint cannot run on a hub without LibreOffice (design/27 M9): the route's 501
 * `libreoffice_unavailable` and a queued job's failure say it in these words, never with a tool's output.
 */
export const NO_LIBREOFFICE_PICTURES =
  'This hub has no LibreOffice, so PowerPoint files are imported as editable slides: import them again without "Images (LibreOffice)".';
/** A picture import whose LibreOffice stays 'broken' (`HubTools.recheck`: it is installed but does not answer). */
export const LIBREOFFICE_NOT_ANSWERING =
  'LibreOffice is not responding on this hub: try again later, or import without "Images (LibreOffice)".';
/** pptx-preview failed and nothing else can draw the deck as pictures. */
export const NO_LIBREOFFICE_PREVIEW_FALLBACK =
  'pptx-preview could not draw the deck and this hub has no LibreOffice: import it as editable slides.';
/** A PDF on a hub without pdftoppm (the route's 501 `pdf_unavailable`). */
export const NO_PDF_IMPORT =
  'This hub cannot read PDF files. Ask whoever set it up (poppler-utils is missing).';

/** At most this many titles are named in a job's result. */
const NAMED = 200;
/** An imported item's id, and where that is taken the next ones. */
const nthId = (id: string, n: number): string => (n === 1 ? id : `${id}-again-${n}`);

/** Files the importer sees: documents in memory, media as empty placeholders backed by `onDisk`. */
type ImportFiles = { files: Map<string, Uint8Array>; onDisk: Map<string, string> };

export class ImportService {
  private imp: Importers;
  /** The native PowerPoint import and its follow-up jobs (design/27, `pptx/`). */
  readonly pptx: PptxImports;
  /**
   * The server tools and what they allow (design/27 M9, `tools.ts`): looked up and asked their version once
   * per process, in the background; `GET /capabilities` reports them.
   */
  readonly tools: HubTools;
  /**
   * This computer's script faces (sub-wave 1c rule H, `pptx/systemFaces.ts`): resolved once per process at
   * start, awaited by every job that measures a table and by the client-scene check.
   */
  readonly systemFaces: SystemFaces;

  private lib: Library;
  private store: Store;
  private jobs: JobQueue;
  private media: MediaService;
  private cfg: HubConfig;
  private log: Logger;
  /** `locked`: whether imports leave a presentation alone now, because a service shows it (ORDO_HOLD_IMPORTS). */
  private config7: Pro7Configuration;
  constructor(
    lib: Library,
    store: Store,
    jobs: JobQueue,
    media: MediaService,
    cfg: HubConfig,
    log: Logger,
    locked: (presentationId: string) => boolean,
    disk?: Pick<DiskFloor, 'assertRoom'>,
    /** 0.16.0 HD-5: a service is live or in its grace (`JobPacing.holding`). */
    holding?: () => boolean,
  ) {
    this.lib = lib;
    this.config7 = new Pro7Configuration(lib);
    this.store = store;
    this.jobs = jobs;
    this.media = media;
    this.cfg = cfg;
    this.log = log;
    this.imp = (cfg.importers as Importers | undefined) ?? (realImporters as unknown as Importers);
    jobs.register<Pro7Payload>('pro7-import', (ctx) => this.pro7Job(ctx));
    jobs.register<DocPayload>('document', (ctx) => this.documentJob(ctx));
    this.tools = new HubTools(cfg, log, { tmpDir: () => store.tmpDir() });
    // This computer's script faces (rule H): resolved once, now, in the background; jobs await them.
    this.systemFaces = new SystemFaces(cfg.systemFaces ?? fontconfigLookup(), log);
    this.pptx = new PptxImports({
      lib,
      store,
      jobs,
      media,
      cfg,
      log,
      locked,
      ...(holding ? { holding } : {}),
      tools: this.tools,
      systemFaces: this.systemFaces,
      // Q53: the picture step asks the free-space floor before each picture it stores.
      ...(disk ? { disk } : {}),
    });
    // Legacy PowerPoint text boxes are re-keyed once, in the background (design/27 §11): checked at every
    // start, it queues nothing once the library is repaired.
    try {
      this.pptx.queueTextRepair();
    } catch (e) {
      log.warn({ err: errorMessage(e) }, 'the PowerPoint text repair could not be queued');
    }
  }

  theme(p?: { themeId?: string }): Theme {
    return themeOf(this.lib, p);
  }

  /** SongSelect lyrics/ChordPro text → a saved song presentation. */
  songselect(text: string, opts: { title?: string; by?: string }): Presentation {
    const clean = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    if (!clean.trim()) throw badRequest('No lyrics text');
    if (clean.length > 1_000_000) throw badRequest('Lyrics text is too long');
    const parsed = parseLyrics(clean, undefined, opts.title);
    if (!parsed.sections.length) throw badRequest('No lyric sections found');
    const p = songFromParsed(parsed, {
      title: opts.title?.trim() || undefined,
      linesPerSlide: this.lib.getSetting('general').defaultLinesPerSlide,
      theme: this.theme(),
      source: { kind: 'songselect' },
      original: { name: opts.title?.trim() || parsed.title || 'Song', text: clean },
    });
    const saved = this.lib.savePresentation(p, { create: true, by: opts.by });
    this.lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
    return saved;
  }

  // ---- ProPresenter 7 ----
  async queuePro7FromPath(path: string, maySet = false, existing: Pro7Existing = 'keep') {
    const abs = resolve(path);
    const real = await realpath(abs).catch(() => {
      throw badRequest(`The hub found nothing at ${path}.`);
    });
    const roots = await Promise.all(this.cfg.importRoots.map((r) => realpath(r).catch(() => r)));
    if (!roots.some((r) => real === r || real.startsWith(r + sep)))
      throw forbidden(`The hub may only import from ${this.cfg.importRoots.join(', ')}`);
    const st = await stat(real);
    if (st.isFile()) {
      // A file on the NAS: a ProPresenter document, playlist, bundle or library zip only, and a document
      // within the size it is read into memory at (the job checks again: the file may change meanwhile).
      if (!PRO7_PATH_FILE.test(real))
        throw new HttpError(
          415,
          'unsupported',
          'Provide a ProPresenter library folder, or a .pro, .proPlaylist, .probundle, or .zip file.',
        );
      if (st.size > MAX_INLINE_BYTES && sniff(await readHead(real))?.kind !== 'zip')
        throw pro7TooLarge(basename(real), st.size);
    } else if (!st.isDirectory()) throw badRequest(`Not a folder or a file: ${path}`);
    return this.jobs.enqueue('pro7-import', { path: real, name: baseName(real), maySet, existing }, 'light');
  }

  /**
   * A single ProPresenter document read into memory, after its size is checked (stat before readFile):
   * past MAX_INLINE_BYTES it is refused, never read.
   */
  private async readDocument(path: string, name: string): Promise<Uint8Array> {
    const st = await stat(path);
    if (st.size > MAX_INLINE_BYTES) throw pro7TooLarge(name, st.size);
    return readFile(path);
  }

  /**
   * The media files beside a single document on a NAS path (its folder and up to two levels below, at most
   * PRO7_BESIDE_MAX_ENTRIES entries looked at, dot entries skipped), as the importer's placeholders keyed
   * relative to that folder and backed by their paths on disk: the document's media are linked as a folder
   * import links them (`MediaResolver`: the exporting Mac's path suffix, else a name only one file has or
   * the one next to the document). Other documents in the folder are not imported.
   */
  private async mediaBeside(file: string, signal: AbortSignal): Promise<ImportFiles> {
    const root = resolve(file, '..');
    const files = new Map<string, Uint8Array>();
    const onDisk = new Map<string, string>();
    let seen = 0;
    const walk = async (dir: string, depth: number) => {
      let entries: Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return; // an unreadable sub-folder holds nothing we can use
      }
      for (const ent of entries) {
        if (signal.aborted) throw new Error('cancelled');
        if (++seen > PRO7_BESIDE_MAX_ENTRIES) return;
        if (ent.name.startsWith('.')) continue;
        const p = join(dir, ent.name);
        if (ent.isDirectory()) {
          if (depth < PRO7_BESIDE_DEPTH) await walk(p, depth + 1);
        } else if (ent.isFile() && MEDIA_EXT.test(ent.name)) {
          const rel = relative(root, p).split(sep).join('/');
          files.set(rel, new Uint8Array(0));
          onDisk.set(rel, p);
        }
      }
    };
    await walk(root, 0);
    return { files, onDisk };
  }

  queuePro7FromUpload(uploadPath: string, name: string, maySet = false, existing: Pro7Existing = 'keep') {
    return this.jobs.enqueue('pro7-import', { upload: uploadPath, name, maySet, existing }, 'light');
  }

  private async readDir(root: string, scratch: string, signal: AbortSignal): Promise<ImportFiles> {
    const files = new Map<string, Uint8Array>();
    const onDisk = new Map<string, string>();
    let inMemory = 0;
    const walk = async (dir: string) => {
      for (const ent of await readdir(dir, { withFileTypes: true })) {
        if (files.size >= MAX_DIR_FILES)
          throw new Error(`More than ${MAX_DIR_FILES} files in the import folder`);
        if (ent.name.startsWith('.')) continue;
        const p = join(dir, ent.name);
        if (ent.isDirectory()) await walk(p);
        else if (ent.isFile()) {
          const rel = relative(root, p).split(sep).join('/');
          const st = await stat(p);
          if (/\.(proplaylist|probundle)$/i.test(ent.name)) {
            // ProPresenter's exported bundles on the NAS are zips: expand them under their own name.
            const r = await extractZip(p, {
              dir: scratch,
              spill: (path, size) => MEDIA_EXT.test(path) || size > MAX_INLINE_BYTES,
              maxInMemoryBytes: Math.max(0, MAX_IMPORT_MEMORY_BYTES - inMemory),
              signal,
            });
            for (const [k, v] of r.files) files.set(`${rel}/${k}`, v);
            for (const [k, v] of r.onDisk) onDisk.set(`${rel}/${k}`, v);
            inMemory += r.inMemoryBytes;
            continue;
          }
          if (MEDIA_EXT.test(ent.name) || st.size > MAX_INLINE_BYTES) {
            // Only the key matters for media resolution; bytes are read from disk on upload.
            files.set(rel, new Uint8Array(0));
            onDisk.set(rel, p);
          } else {
            inMemory += st.size;
            if (inMemory > MAX_IMPORT_MEMORY_BYTES)
              throw new Error(
                `The folder holds more than ${Math.round(MAX_IMPORT_MEMORY_BYTES / 1024 ** 2)} MB of documents; import it in parts`,
              );
            files.set(rel, await readFile(p));
          }
        }
      }
    };
    await walk(root);
    return { files, onDisk };
  }

  /** Stream an uploaded zip: documents in memory (capped), media spilled to a scratch directory. */
  private async readZipUpload(upload: string, dir: string, signal: AbortSignal): Promise<ImportFiles> {
    const r = await extractZip(upload, {
      dir,
      spill: (path, size) => MEDIA_EXT.test(path) || size > MAX_INLINE_BYTES,
      maxInMemoryBytes: MAX_IMPORT_MEMORY_BYTES,
      signal,
    });
    return { files: r.files, onDisk: r.onDisk };
  }

  /**
   * Decode the library off the event loop, in batches of PRO7_BATCH_DOCS documents. The injected importer
   * (tests) runs inline; the real one runs each batch on a worker thread, falling back to inline decoding
   * (with a warning) if the worker cannot start.
   */
  private async decodePro7(files: Map<string, Uint8Array>, ctx: JobCtx<Pro7Payload>): Promise<Pro7Result> {
    const importPro7 = this.imp.importPro7!;
    const progress = (done: number, total: number) => {
      ctx.log(`decoded ${done} of ${total} document(s)`);
      ctx.progress(0.1 + (0.2 * done) / Math.max(1, total));
    };
    const inline = (f: Map<string, Uint8Array>, o: Pro7ImportOptions) => Promise.resolve(importPro7(f, o));
    if (importPro7 !== (realImporters as unknown as Importers).importPro7)
      return importPro7Batched(files, { run: inline, signal: ctx.signal, progress });
    let fellBack = false;
    return importPro7Batched(files, {
      signal: ctx.signal,
      progress,
      run: async (f, o) => {
        if (fellBack) return inline(f, o);
        try {
          return await importPro7InWorker(f, ctx.signal, o);
        } catch (e) {
          if (!(e instanceof WorkerStartError)) throw e;
          fellBack = true;
          this.log.warn({ err: e.message }, 'import worker unavailable; decoding on the main thread');
          ctx.log(`[warn] import worker unavailable (${e.message}); decoding on the main thread`);
          return inline(f, o);
        }
      },
    });
  }

  private async pro7Job(ctx: JobCtx<Pro7Payload>) {
    const { importPro7, remapMediaIds } = this.imp;
    if (!importPro7 || !remapMediaIds) throw new Error('The ProPresenter importer is not available');
    const pl = ctx.payload;
    const done: Pro7Progress = pl.done ?? { media: {}, presentations: {}, playlists: {} };
    const resumed = Object.keys(done.media).length + Object.keys(done.presentations).length;
    if (resumed) ctx.log(`resuming: ${resumed} item(s) already imported`);
    const save = () => ctx.setPayload({ ...pl, done });
    const scratch = await this.store.tmpDir();
    try {
      let files: Map<string, Uint8Array>;
      let onDisk: Map<string, string>;
      let fromFolder = false;
      if (pl.upload) {
        const head = await readHead(pl.upload);
        if (sniff(head)?.kind === 'zip') {
          ctx.log(`reading zip ${pl.name ?? ''}`);
          ({ files, onDisk } = await this.readZipUpload(pl.upload, scratch, ctx.signal));
        } else {
          ctx.log(`reading file ${pl.name ?? ''}`);
          const name = pl.name ?? 'presentation.pro';
          files = new Map([[name, await this.readDocument(pl.upload, name)]]);
          onDisk = new Map();
        }
      } else if (pl.path) {
        const st = await stat(pl.path);
        if (st.isFile()) {
          fromFolder = true;
          const head = await readHead(pl.path);
          if (sniff(head)?.kind === 'zip') {
            ctx.log(`reading zip ${pl.path}`);
            ({ files, onDisk } = await this.readZipUpload(pl.path, scratch, ctx.signal));
          } else {
            ctx.log(`reading file ${pl.path}`);
            // Under its own file name: the importer decodes the keys that end in `.pro` (`baseName` drops it).
            const name = basename(pl.path);
            // Its media come from its folder, as a folder import's do.
            ({ files, onDisk } = await this.mediaBeside(pl.path, ctx.signal));
            files.set(name, await this.readDocument(pl.path, name));
          }
        } else {
          ctx.log(`reading folder ${pl.path}`);
          ({ files, onDisk } = await this.readDir(pl.path, scratch, ctx.signal));
          fromFolder = true;
        }
      } else throw new Error('Nothing to import');
      ctx.log(`${files.size} file(s), ${onDisk.size} media file(s) on disk`);
      ctx.progress(0.1);
      const result = await this.decodePro7(files, ctx);
      // Media the zip reader kept in memory (an extension it does not know as media): written out below.
      const inline = new Map<string, Uint8Array>();
      for (const m of result.media) {
        const b = files.get(m.path);
        if (b && b.length > 0 && !onDisk.has(m.path)) inline.set(m.path, b);
      }
      files.clear();
      for (const l of result.log) ctx.log(`[${l.level}] ${l.item ? `${l.item}: ` : ''}${l.message}`);
      const say = (m: string) => ctx.log(m);
      const configuration = result.config
        ? this.config7.apply(result.config, pl.maySet === true, say)
        : undefined;
      const linked = this.config7.link(
        { ...result, music: pl.maySet === true ? result.music : undefined },
        pl.maySet === true,
        say,
      );
      // A deck that was there only for what it set off is a row of the playlist now.
      result.presentations = result.presentations.filter((p) => !linked.gone.has(p.id));
      // Once per family, not per slide; nothing is downloaded here, the import card offers it.
      const matches = result.fonts ? this.lib.fonts.drawnFonts() : [];
      const fonts = result.fonts
        ? pro7FontReport({
            fonts: result.fonts,
            presentations: result.presentations,
            library: this.lib.fonts.libraryFonts().map((f) => f.family),
            google: GOOGLE_FONTS.map((f) => f.family),
            matched: (family) => standInNames(matches, family)[0],
          })
        : undefined;
      for (const l of fonts?.log ?? []) ctx.log(`[${l.level}] ${l.message}`);

      const map = new Map<string, string>(Object.entries(done.media));
      let i = 0;
      for (const m of result.media) {
        if (ctx.signal.aborted) throw new Error('cancelled');
        i++;
        ctx.progress(0.3 + (0.4 * i) / Math.max(1, result.media.length));
        if (map.has(m.key)) continue;
        try {
          const disk = onDisk.get(m.path);
          let tmp: string;
          if (disk) {
            // Folder imports copy (the NAS folder is read-only to us); zip spills are ours to move.
            if (fromFolder) {
              tmp = this.store.tmpPath();
              await copyFile(disk, tmp);
            } else tmp = disk;
          } else if (inline.has(m.path)) {
            tmp = this.store.tmpPath();
            await writeFile(tmp, inline.get(m.path)!);
            inline.delete(m.path);
          } else {
            throw new Error('file not in the import');
          }
          const id = await mediaForFile(this.pptx.deps, tmp, {
            name: m.path,
            tags: ['pro7'],
            background: m.background === true,
          });
          map.set(m.key, id);
          done.media[m.key] = id;
          save();
        } catch (e) {
          ctx.log(`[warn] media ${m.path}: ${errorMessage(e)}`);
        }
      }

      const music = result.music
        ? applyMusic(this.lib, result.music, map, pl.maySet === true, say)
        : undefined;
      this.lib.pro7.tidy();
      const how = pl.existing ?? 'keep';
      done.again ??= { here: 0, overwritten: 0, arrangements: [], copies: [], shortened: [], playlists: [] };
      const { again } = done;
      const inPlaylists =
        how === 'overwrite' ? realImporters.arrangementsUsed(this.lib.playlists.list()) : undefined;
      const used = (id: string) => inPlaylists?.get(id);
      const presIds = new Map<string, string>(Object.entries(done.presentations));
      for (const p0 of result.presentations) {
        if (ctx.signal.aborted) throw new Error('cancelled');
        if (presIds.has(p0.id)) continue;
        try {
          const p = remapMediaIds(p0, map);
          const { id, outcome, shortened } = this.savePro7Presentation(p, how, used);
          presIds.set(p0.id, id);
          done.presentations[p0.id] = id;
          if (outcome === 'here') again.here++;
          if (outcome === 'overwritten') again.overwritten++;
          if (outcome === 'arrangement' && again.arrangements.length < NAMED)
            again.arrangements.push(p.title);
          if (outcome === 'copy' && again.copies.length < NAMED) again.copies.push(p.title);
          for (const l of shortened) ctx.log(`[warn] ${l}, lost a section`);
          again.shortened.push(...shortened.slice(0, NAMED - again.shortened.length));
          save();
          // Each is compared with what is there, and saved: the hub answers others in between.
          await setImmediate();
        } catch (e) {
          ctx.log(`[error] ${p0.title}: ${errorMessage(e)}`);
        }
      }
      ctx.progress(0.9);
      const plIds = new Map<string, string>(Object.entries(done.playlists));
      const folders = new Map((result.playlistFolders ?? []).map((f) => [f.id, f]));
      const imported = new Map(result.presentations.map((p) => [p.id, p]));
      const deckOf = (d: DeckUse): DeckUse => {
        const from = imported.get(d.presentationId);
        const into = this.lib.presentations.get(presIds.get(d.presentationId) ?? d.presentationId);
        if (!from || !into) return d;
        return realImporters.pro7DeckRef(
          d,
          from,
          into,
          this.lib.pro7.presentation(into.id)?.arrangements ?? [],
        );
      };
      for (const pl0 of result.playlists) {
        if (ctx.signal.aborted) throw new Error('cancelled');
        if (plIds.has(pl0.id)) continue;
        try {
          const p = remapMediaIds(pl0, map);
          const items = p.items.map((it) => realImporters.pro7Item(it, deckOf));
          const saved = this.savePro7Playlist({ ...p, items }, folders);
          if (saved.lost)
            ctx.log(
              `[warn] playlist "${saved.name}": changed both here and in ProPresenter; what was changed here stays`,
            );
          if (saved.lost && again.playlists.length < NAMED) again.playlists.push(saved.name);
          plIds.set(pl0.id, saved.id);
          done.playlists[pl0.id] = saved.id;
          save();
        } catch (e) {
          ctx.log(`[error] playlist ${pl0.name}: ${errorMessage(e)}`);
        }
      }
      if (pl.upload) await rm(pl.upload, { force: true });
      ctx.log(
        `imported ${presIds.size} presentation(s), ${plIds.size} playlist(s), ${map.size} media file(s)`,
      );
      const saved = <T extends { playlistId: string }>(of: readonly T[]): T[] =>
        of.flatMap((o) => {
          const playlistId = plIds.get(o.playlistId);
          return playlistId ? [{ ...o, playlistId }] : [];
        });
      const loops = saved(linked.loops);
      const sections = linked.sections && {
        ...linked.sections,
        playlists: saved(linked.sections.playlists),
      };
      const pid = presIds.size === 1 ? [...presIds.values()][0] : undefined;
      return {
        presentations: presIds.size,
        playlists: plIds.size,
        media: map.size,
        presentationId: pid,
        presentationIds: [...presIds.values()],
        protoVersion: result.protoVersion,
        log: result.log,
        again,
        ...(configuration ? { configuration } : {}),
        ...(music ? { music } : {}),
        ...(loops.length ? { loops } : {}),
        ...(sections?.playlists.length ? { sections } : {}),
        ...(fonts
          ? {
              missingFonts: fonts.missingFonts,
              missingFontsMore: fonts.missingFontsMore,
              googleFonts: fonts.googleFonts,
            }
          : {}),
      };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  /** The church's presentation that Booth has: what a library import made, and not taken over by a person since. */
  private boothsOwn(id: string): boolean {
    const { access } = this.lib;
    return !access.on || (access.church('presentation', id) && access.inBooth(id));
  }

  /**
   * Whether an import may not have this id for a presentation: it is somebody's or something else's, or it is in the
   * trash, from where it could not come back (with accounts also one that Booth could not have deleted,
   * `AccessStore.mayMakeAs`).
   */
  private presentationTaken(id: string, is: Presentation | undefined): boolean {
    if (is) return is.source?.kind !== 'pro7' || !this.boothsOwn(id);
    const { access } = this.lib;
    return !access.mayMakeAs(access.on ? { kind: 'pin' } : { kind: 'all' }, 'presentation', id);
  }

  /**
   * Save an imported presentation (design/40 §5). It is known by its ProPresenter id: what is there from an import before
   * is kept or overwritten, as was asked, and one that nobody changed in ProPresenter is left alone. Where its id is
   * taken, or a copy goes beside it, it gets the next one (`-again-2`), so that the import after this finds it again.
   */
  private savePro7Presentation(
    p: Presentation,
    how: Pro7Existing,
    used: (presentation: string) => ReadonlyMap<string, readonly string[]> | undefined,
  ): { id: string; outcome: Pro7Outcome; shortened: string[] } {
    const { lib } = this;
    const ours: { is: Presentation; brought?: Pro7Brought }[] = [];
    let free: string | undefined;
    for (let n = 1; ; n++) {
      const id = nthId(p.id, n);
      const is = lib.presentations.get(id);
      if (this.presentationTaken(id, is)) continue;
      if (is) ours.push({ is, brought: lib.pro7.presentation(id) });
      else {
        free ??= id;
        // One made while an earlier id was taken stays the one to update when that id is free again.
        if (!lib.presentations.has(nthId(p.id, n + 1))) break;
      }
    }
    const inUse = ours[0] && used(ours[0].is.id);
    const r = realImporters.placePro7Presentation(p, ours, how, new Date().toISOString().slice(0, 10), (a) =>
      Boolean(inUse?.has(a)),
    );
    const saved = writeTx(lib.db, () => {
      const saved = !r.save
        ? undefined
        : r.into
          ? lib.savePresentation(r.save, { expectedRev: r.into.rev, by: 'pro7-import' })
          : lib.savePresentation({ ...r.save, id: free! }, { create: true, by: 'pro7-import' });
      lib.pro7.keepPresentation((saved ?? r.into!).id, r.brought);
      return saved;
    });
    if (saved) lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
    return {
      id: (saved ?? r.into!).id,
      outcome: r.outcome,
      shortened: r.shortened.flatMap((a) =>
        (inUse?.get(a.id) ?? []).map((pl) => `"${p.title}": the arrangement "${a.name}", used in "${pl}"`),
      ),
    };
  }

  /**
   * Whether an import may not write a playlist with this id. A playlist has no owner, with accounts or without: it is
   * always Booth's, so nobody can have taken it over. But one in the trash would be lost if another had its id (`Trash`
   * restores over nothing), and one that somebody made with this id is not the import's.
   */
  private playlistTaken(id: string): boolean {
    if (this.lib.db.prepare(`SELECT 1 FROM trash_items WHERE kind = 'playlist' AND id = ?`).get(id))
      return true;
    if (!this.lib.playlists.has(id)) return false;
    const first = this.lib.playlistHistory.firstBy(id);
    return first !== undefined && first !== 'pro7-import';
  }

  /**
   * As `savePro7Presentation`, for a playlist: what changed in ProPresenter since the last import is taken over, and what
   * people changed in ordo stays (design/40 §5.6). A new one goes into its folder; one that is there stays where it is.
   */
  private savePro7Playlist(
    p: Playlist,
    folders: ReadonlyMap<string, Folder>,
  ): { id: string; name: string; lost: boolean } {
    const { lib } = this;
    const { playlists } = lib;
    let n = 1;
    // One made while this id was in the trash stays the one to update after the trash was emptied.
    while (
      this.playlistTaken(nthId(p.id, n)) ||
      (!playlists.has(nthId(p.id, n)) && playlists.has(nthId(p.id, n + 1)))
    )
      n++;
    const id = nthId(p.id, n);
    const { folderId, ...imported } = p;
    const { changes, lost } = writeTx(lib.db, () => {
      const existing = playlists.get(id);
      const next = existing && realImporters.updatedPro7Playlist(existing, imported, lib.pro7.playlist(id));
      const changes: Change[] = [];
      if (!existing) {
        playlists.insert({ ...imported, id }, 'pro7-import');
        if (folderId) changes.push(...lib.filing.fileImported(id, folderId, folders));
      } else if (next!.changed) playlists.update(id, next!.playlist, existing.rev, 'pro7-import');
      lib.pro7.keepPlaylist(id, imported);
      if (!existing || next!.changed) {
        const entity = playlists.must(id);
        changes.push({ kind: 'playlist', id, rev: entity.rev, entity });
      }
      return { changes, lost: next?.lost ?? false };
    });
    if (changes.length) lib.emit(changes);
    return { id, name: p.name, lost };
  }

  /**
   * The deck's annotation for pptx-preview runs on the CPU pool (a crafted deck must not hold the event
   * loop); on the main thread only when no worker can start.
   */
  private async annotateDeck(buf: Uint8Array, signal: AbortSignal): Promise<Annotation> {
    try {
      return await annotatePptxInWorker(buf, signal);
    } catch (e) {
      if (!(e instanceof WorkerStartError)) throw e;
      this.log.warn({ err: e.message }, 'cpu worker unavailable; annotating the deck on the main thread');
      return annotatePptx(buf, { signal });
    }
  }

  // ---- PPTX / PDF ----
  queueDocument(
    hash: string,
    name: string,
    ext: 'pdf' | 'pptx',
    renderer: PptxRenderer = 'libreoffice',
    into?: ImportInto,
  ) {
    const payload: DocPayload = {
      hash,
      name,
      ext,
      ...(ext === 'pptx' && renderer !== 'libreoffice' ? { renderer } : {}),
      ...(into ? { into } : {}),
    };
    return this.jobs.enqueue('document', payload, 'heavy');
  }

  private async documentJob(ctx: JobCtx<DocPayload>): Promise<{ presentationId: string; pages: number }> {
    const { hash, name, ext } = ctx.payload;
    let renderer: PptxRenderer | undefined =
      ext === 'pptx' ? (ctx.payload.renderer ?? 'libreoffice') : undefined;
    // Page images already stored by an earlier attempt of this job (crash or restart) are reused.
    const done: Record<number, string> = { ...(ctx.payload.done ?? {}) };
    if (Object.keys(done).length) ctx.log(`resuming: ${Object.keys(done).length} page(s) already stored`);
    const file = this.lib.files.getFile(hash);
    if (!file) throw new Error('The uploaded document is missing');
    const t = this.cfg.timeouts;
    const dir = await this.store.tmpDir();
    try {
      let pdf = this.store.abs(file.path);
      let text: DeckText | undefined;
      let pages: string[] | undefined;
      // M9: a job queued before the hub lost a tool fails in words (the route refuses new ones with 501).
      await this.tools.ready;
      if (ext === 'pdf' && !this.tools.has('pdftoppm')) throw new Error(NO_PDF_IMPORT);
      if (ext === 'pptx' && renderer === 'libreoffice') {
        // A 'broken' LibreOffice (a probe that timed out on a slow start) is probed again first.
        const lo = await this.tools.recheck();
        if (lo === 'absent' || lo === 'off') throw new Error(NO_LIBREOFFICE_PICTURES);
        if (lo !== 'available') throw new Error(LIBREOFFICE_NOT_ANSWERING);
      }
      if (ext === 'pptx') {
        const input = join(dir, 'slides.pptx');
        await copyFile(pdf, input);
        try {
          // pptx-scene on the CPU pool; each page gets the text of the slide it shows (design/27 §11).
          text = await readDeckText(input, dir, ctx.signal);
          ctx.log(`read the text of ${text.listed.length} slide(s)`);
        } catch (e) {
          if (ctx.signal.aborted) throw e;
          ctx.log(`[warn] text extraction failed: ${logSafe(errorMessage(e))}`);
        }
        if (renderer === 'pptx-preview') {
          ctx.log('rendering with pptx-preview');
          try {
            const work = join(dir, 'pptx-preview');
            const r = await renderWithPptxPreview(input, work, {
              chromium: this.cfg.chromium.path,
              sandbox: this.cfg.chromium.sandbox,
              timeoutMs: t.soffice,
              signal: ctx.signal,
              annotate: (deck, signal) => this.annotateDeck(deck, signal),
            });
            for (const n of r.notes.slice(0, 20)) ctx.log(`[warn] pptx-preview: ${n}`);
            ctx.log(`${r.pages.length} slide(s) drawn, ${r.styled} text run(s) corrected`);
            pages = r.pages;
          } catch (e) {
            if (ctx.signal.aborted) throw e;
            if (!this.tools.has('libreoffice')) throw new Error(NO_LIBREOFFICE_PREVIEW_FALLBACK);
            // A church needs its slides more than it needs this renderer: draw them the usual way.
            ctx.log(
              `[warn] pptx-preview failed (${logSafe(errorMessage(e))}); rendering with LibreOffice instead`,
            );
            renderer = 'libreoffice';
          }
          ctx.progress(0.3);
        }
        if (!pages) {
          // The worker-built render copy (design/27 §5): every shown slide, External relationships, macros
          // and OLE binaries gone, outlines stripped. It fails closed: LibreOffice never sees a deck as
          // uploaded (design/21), so a copy that cannot be built (no pool, a deck past the caps) fails the job.
          try {
            const r = await renderCopyForDocument(input, dir, ctx.signal);
            for (const n of r.notes.slice(0, 20)) ctx.log(`[warn] ${logSafe(n)}`);
            if (r.outlines)
              ctx.log(
                `text outlines removed from ${r.outlines} run(s): LibreOffice draws an outline on filled text as hollow letters`,
              );
          } catch (e) {
            if (ctx.signal.aborted) throw e;
            throw new Error(
              `The slides could not be prepared for LibreOffice, so the deck was not converted: ${logSafe(errorMessage(e))}`,
            );
          }
          ctx.log('converting with LibreOffice');
          try {
            pdf = await sofficeToPdf(input, dir, {
              timeoutMs: t.soffice,
              signal: ctx.signal,
              exe: this.tools.libreoffice().exe ?? '',
              nice: this.jobs.pacing?.childNice(),
            });
          } catch (e) {
            if (!(e instanceof ToolError) || !e.missing || ctx.signal.aborted) throw e;
            this.tools.markMissing('libreoffice', errorMessage(e));
            throw new Error(NO_LIBREOFFICE_PICTURES);
          }
          ctx.progress(0.3);
        }
      }
      if (!pages) {
        ctx.log('rendering pages');
        const pagesDir = join(dir, 'pages');
        const { mkdir } = await import('node:fs/promises');
        await mkdir(pagesDir);
        try {
          pages = await pdfToPngs(pdf, pagesDir, { timeoutMs: t.pdf, signal: ctx.signal });
        } catch (e) {
          if (!(e instanceof ToolError) || !e.missing || ctx.signal.aborted) throw e;
          this.tools.markMissing('pdftoppm', errorMessage(e));
          throw new Error(NO_PDF_IMPORT);
        }
      }
      if (!pages.length) throw new Error('The document has no pages');
      ctx.log(`${pages.length} page(s)`);
      const title = baseName(name);
      // The listed slide each page shows: LibreOffice leaves hidden slides out (design/27 §11).
      const shows = text ? pagesOf(renderer, text.listed, pages.length) : undefined;
      const slides: Slide[] = [];
      for (let i = 0; i < pages.length; i++) {
        if (ctx.signal.aborted) throw new Error('cancelled');
        let imageMediaId = done[i + 1];
        if (!imageMediaId || !this.lib.media.get(imageMediaId)) {
          const out = join(dir, `slide-${i + 1}.png`);
          await fitPage(pages[i]!, out, { timeoutMs: t.light, signal: ctx.signal });
          const m = await this.media.addReadyImage(out, `${title} – ${i + 1}`, {
            width: 1920,
            height: 1080,
            tags: ['document'],
          });
          imageMediaId = m.id;
          done[i + 1] = m.id;
          ctx.setPayload({ ...ctx.payload, done });
        }
        const shown = shows?.[i];
        const boxes = shown !== undefined && shown >= 0 ? text?.boxes.get(shown) : undefined;
        slides.push({
          id: newId(),
          objects: [],
          imported: {
            fileId: hash,
            page: i + 1,
            imageMediaId,
            ...(boxes?.length ? { textBoxes: boxes } : {}),
            // This page's own text, in the page's frame (uniform contain mapping): readers may use it.
            ...(text ? { textAligned: true } : {}),
          },
        });
        ctx.progress(0.3 + (0.65 * (i + 1)) / pages.length);
      }
      const sectionId = newId();
      const pres: Presentation = {
        id: newId(),
        rev: 1,
        title,
        kind: 'slides',
        meta: { tags: [] },
        sections: [{ id: sectionId, label: 'Slides', short: 'S', slides }],
        arrangements: [{ id: newId(), name: 'Default', sectionIds: [sectionId] }],
        source: { kind: ext, fileId: hash, ...(renderer ? { renderer } : {}) },
        archived: false,
        ...filedIn(this.lib, ctx.payload.into),
      };
      const saved = this.lib.savePresentation(pres, { create: true, by: `${ext}-import` });
      this.lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
      return { presentationId: saved.id, pages: pages.length };
    } finally {
      // Retries: a renderer's helper processes can still be letting go of files for a moment.
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }

  /**
   * 'Make editable' on a PowerPoint page (design/27 §11 "'Make editable' … runs the native converter for that
   * page, which removes the doubled text"; M4 item F; 1b tables-cells): while the presentation's deck is
   * stored, a legacy page or LibreOffice's page a native import stored (version 2, whatever its note: an older
   * import's table page becomes the table object) is re-imported natively (`pptx-reimport` with `slideIds:
   * [slideId]`, `reimport.ts` `rebuildsFromDeck`), its id, notes and the objects added over the page kept; a
   * page whose deck slide is LibreOffice's page again ends with its text boxes over it (`pageBoxes`). The job
   * to follow; undefined when the slide is no such page (a PDF page, a native slide, a deck no longer
   * stored): `makeEditable` lays text boxes over the picture then.
   */
  makeEditableNative(presentationId: string, slideId: string, by?: string): Job | undefined {
    const p = this.lib.presentations.must(presentationId);
    const fileId = p.source?.kind === 'pptx' ? p.source.fileId : undefined;
    if (!fileId || !this.lib.files.getFile(fileId)) return undefined;
    const slide = p.sections.flatMap((s) => s.slides).find((sl) => sl.id === slideId);
    if (!slide || !rebuildsFromDeck(slide, fileId)) return undefined;
    return this.pptx.queueReimport(presentationId, fileId, { slideIds: [slideId] }, by, true);
  }

  /** Turn an imported page's extracted text boxes into editable text objects over the page image. */
  makeEditable(presentationId: string, slideId: string, by?: string): Presentation {
    const p = this.lib.presentations.must(presentationId);
    let found: Slide | undefined;
    const theme = this.theme(p);
    const sections = p.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.map((sl) => {
        if (sl.id !== slideId) return sl;
        found = sl;
        // On a PowerPoint slide the page picture and the boxes are the import's, as every object the native
        // job writes is (design/27 §3.1, §11; `boxesOverPage`).
        return boxesOverPage(sl, theme);
      }),
    }));
    if (!found) throw badRequest('This slide is no longer in the presentation', 'not_found');
    // A slide kept as a slide file is not a door: laying boxes over its page would change its simple copy beside its file.
    if (!found.imported || found.prerender?.file)
      throw badRequest('This slide was not imported', 'not_imported');
    const saved = this.lib.savePresentation({ ...p, sections }, { expectedRev: p.rev, by });
    this.lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
    return saved;
  }
}

export { WorkerStartError };

/**
 * Run `importPro7` on the CPU pool for one batch; the `.pro` buffers that own their ArrayBuffer are
 * transferred, not copied (they are not needed again), the other files are copied.
 */
export function importPro7InWorker(
  files: Map<string, Uint8Array>,
  signal?: AbortSignal,
  opts: Pro7ImportOptions = {},
): Promise<Pro7Result> {
  const docs = [...files].filter(([k]) => isDoc(k)).map(([, v]) => v);
  return cpuPool().run('pro7', { files, opts }, { signal, transfer: transferables(docs) });
}

const isDoc = (path: string) => /\.pro$/i.test(path);
const EMPTY = new Uint8Array(0);

/**
 * Decode a library in batches of `batch` `.pro` documents, each its own `run` call (a CPU-pool task with a
 * bounded heap), then the playlists in a last call against every document decoded: logs, media
 * references (keyed by path, so a union), font families (counts summed) and playlists are merged, and the copy-of-a-document check runs
 * across batches through the `refs` each batch returns and the next receives. Only the batch's documents
 * and the playlist documents carry bytes into a task; every other file goes as an empty placeholder (the
 * media resolver needs its path only). A library of at most `batch` documents is one call, as before.
 * Entries are removed from `files` as they are sent, so the caller's copy shrinks as the import proceeds.
 */
export async function importPro7Batched(
  files: Map<string, Uint8Array>,
  opts: {
    run: (files: Map<string, Uint8Array>, opts: Pro7ImportOptions) => Promise<Pro7Result>;
    signal?: AbortSignal;
    batch?: number;
    progress?: (done: number, total: number) => void;
  },
): Promise<Pro7Result> {
  const batch = opts.batch ?? PRO7_BATCH_DOCS;
  const docs = [...files.keys()].filter(isDoc).sort();
  if (docs.length <= batch) return opts.run(files, {});
  const isPlaylist = realImporters.isPlaylistCandidate;
  const others = [...files.keys()].filter((k) => !isDoc(k));
  const placeholders = new Map<string, Uint8Array>(others.map((k) => [k, EMPTY]));
  const merged: Pro7Result = { presentations: [], playlists: [], media: [], log: [], protoVersion: '' };
  const media = new Map<string, Pro7Result['media'][number]>();
  const fonts: Pro7FontUse[][] = [];
  const take = (r: Pro7Result, first: boolean) => {
    merged.presentations.push(...r.presentations);
    merged.playlists.push(...r.playlists);
    if (r.playlistFolders) merged.playlistFolders = [...(merged.playlistFolders ?? []), ...r.playlistFolders];
    // A background in any batch is one (the last call, with the playlists, knows no slides).
    for (const m of r.media)
      media.set(m.key, { ...m, background: m.background || media.get(m.key)?.background || false });
    // Every call logs the proto version first; keep it once.
    merged.log.push(...(first ? r.log : r.log.slice(1)));
    merged.protoVersion = r.protoVersion;
    merged.refs = r.refs;
    if (r.fonts) fonts.push(r.fonts);
    if (r.macroUses) merged.macroUses = [...(merged.macroUses ?? []), ...r.macroUses];
    if (r.musicUses) merged.musicUses = [...(merged.musicUses ?? []), ...r.musicUses];
    if (r.timerUses) merged.timerUses = [...(merged.timerUses ?? []), ...r.timerUses];
    if (r.midiUses) merged.midiUses = [...(merged.midiUses ?? []), ...r.midiUses];
    if (r.music) merged.music = r.music;
    if (r.config) merged.config = r.config;
  };
  let refs: Pro7PresRef[] = [];
  for (let i = 0; i < docs.length; i += batch) {
    if (opts.signal?.aborted) throw new Error('cancelled');
    const task = new Map(placeholders);
    for (const k of docs.slice(i, i + batch)) {
      task.set(k, files.get(k)!);
      files.delete(k);
    }
    const r = await opts.run(task, { refs, phase: 'documents' });
    task.clear();
    refs = r.refs ?? refs;
    take(r, i === 0);
    opts.progress?.(Math.min(docs.length, i + batch), docs.length);
  }
  if (opts.signal?.aborted) throw new Error('cancelled');
  const playlistFiles = new Map<string, Uint8Array>(
    others.map((k) => [k, isPlaylist(k) || realImporters.isPro7ConfigFile(k) ? files.get(k)! : EMPTY]),
  );
  take(await opts.run(playlistFiles, { refs, phase: 'playlists' }), false);
  merged.media = [...media.values()];
  if (fonts.length) merged.fonts = realImporters.mergePro7Fonts(fonts);
  return merged;
}

/** Extract PPTX text on the CPU pool (the XML parse of a large deck takes seconds). */
export function extractPptxTextInWorker(buf: Uint8Array, signal?: AbortSignal): Promise<PptxText> {
  return cpuPool().run('pptx', { buf }, { signal });
}

/** Annotate a deck for pptx-preview on the CPU pool (`annotatePptx`, with the pool's timeout and heap limit). */
export function annotatePptxInWorker(buf: Uint8Array, signal?: AbortSignal): Promise<Annotation> {
  return cpuPool().run('pptx-annotate', { buf }, { signal });
}
