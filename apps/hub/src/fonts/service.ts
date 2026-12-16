import { dropScopedFaces } from '../pptx/embeddedFonts.ts';
import { readFile } from 'node:fs/promises';
import type { Font } from '@ordo/domain';
import type { Logger } from 'pino';
import type { HubConfig } from '../config.ts';
import { badRequest, HttpError } from '../errors.ts';
import { withTimeout } from '../http.ts';
import type { JobCtx, JobQueue } from '../jobs.ts';
import type { Library } from '../library.ts';
import { cpuPool, WorkerStartError } from '../pool.ts';
import { extOf, readHead, sniff, type Store } from '../store.ts';
import { type BundledResult, registerBundledFonts } from './bundled.ts';
import { fetchFamilyCss, parseFontCss } from './google.ts';
import { type FontFace, faceFromFilename, readFontFace } from './sfnt.ts';

const FONT_MIME: Record<string, string> = {
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};
const MAX_FONT_BYTES = 50 * 1024 * 1024;

/** Parse the font's tables on the CPU pool; inline only when no worker can be started. */
async function parseFontFace(buf: Uint8Array): Promise<FontFace> {
  try {
    return await cpuPool().run('font', { buf });
  } catch (e) {
    if (e instanceof WorkerStartError) return readFontFace(buf);
    throw e;
  }
}

export class FontService {
  /**
   * The registration of the bundled fonts started with the service (fonts/bundled.ts): undefined without
   * `cfg.fontsDir`, or when it failed (logged). Never rejects.
   */
  readonly bundled: Promise<BundledResult | undefined>;

  private lib: Library;
  private store: Store;
  private jobs: JobQueue;
  private cfg: HubConfig;
  private log: Logger;
  constructor(lib: Library, store: Store, jobs: JobQueue, cfg: HubConfig, log: Logger) {
    this.lib = lib;
    this.store = store;
    this.jobs = jobs;
    this.cfg = cfg;
    this.log = log;
    jobs.register<{ family: string }>('font-google', (ctx) => this.googleJob(ctx));
    this.bundled = cfg.fontsDir ? this.registerBundled(cfg.fontsDir) : Promise.resolve(undefined);
    this.orphansDropped = this.dropOrphanScoped();
  }

  /** The start-up sweep of deck-embedded faces whose presentation is gone (`dropOrphanScoped`). Never rejects. */
  readonly orphansDropped: Promise<number>;

  /**
   * Drop the deck-embedded faces whose presentation no longer exists, and release their files when nothing else
   * names them (B3 fonts). Run once at start, before any job: no import is under way then, so a scoped row without
   * its presentation is left over from a build before 0.14 that deleted the presentation without knowing its faces
   * (a rollback, then this build again), or from an import cut short by a stop. A scoped row whose file is gone goes
   * too: a 0.13.0 build does not know `deck_fonts`, so deleting a library face on the very same bytes released the
   * file (the deck then draws with the library's faces, as on 0.13.0, until it is imported again). The rows go
   * synchronously; the files are released after. Whatever ORDO_EMBEDDED_FONTS says: the rows are the presentations'.
   */
  private async dropOrphanScoped(): Promise<number> {
    const gone = this.lib
      .allFonts()
      .filter((f) => f.scope && (!this.lib.presentations.has(f.scope) || !this.lib.getFile(f.file.hash)));
    if (!gone.length) return 0;
    for (const f of gone) this.lib.deleteFont(f.id);
    this.lib.emit(gone.map((f) => ({ kind: 'font' as const, id: f.id, deleted: true })));
    this.log.info({ faces: gone.length }, 'deck-embedded faces of deleted presentations dropped');
    try {
      for (const h of new Set(gone.map((f) => f.file.hash))) await this.store.release(h);
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'files of dropped deck-embedded faces not released');
    }
    return gone.length;
  }

  /**
   * Wait for the registration of the bundled fonts (`bundled`), at most `ms` (0 or less: do not wait). Past the
   * bound it returns anyway and says so: the hub then answers with the list it has, which is only partial on a
   * fresh data folder or after an image with new fonts. Never rejects.
   */
  async settled(ms: number): Promise<void> {
    if (!(ms > 0)) return;
    await withTimeout(this.bundled, ms, () =>
      this.log.warn({ ms }, 'bundled fonts not registered in time; the hub answers anyway'),
    );
  }

  /** Register the bundled faces installed below `dir` (idempotent; see fonts/bundled.ts). Never rejects. */
  registerBundled(dir: string): Promise<BundledResult | undefined> {
    return registerBundledFonts(dir, { lib: this.lib, store: this.store, log: this.log }).catch((e) => {
      this.log.error({ dir, err: (e as Error).message }, 'bundled fonts not registered');
      return undefined;
    });
  }

  /**
   * Add an uploaded font file. Family/weight/style come from the font's name and OS/2 tables; form fields
   * override them; the filename is the last resort.
   */
  async addUpload(
    file: { path: string; hash: string; bytes: number },
    filename: string,
    fields: { family?: string; weight?: string | number; style?: string },
  ): Promise<Font> {
    if (file.bytes > MAX_FONT_BYTES) throw new HttpError(413, 'too_large', 'Font files are limited to 50 MB');
    const s = sniff(await readHead(file.path));
    if (s?.kind !== 'font')
      throw new HttpError(415, 'unsupported_font', `${filename}: not a TTF, OTF, WOFF or WOFF2 font`);
    const ext = extOf(filename);
    if (ext && !(ext in FONT_MIME))
      throw new HttpError(415, 'extension_mismatch', `${filename}: unexpected extension`);
    let face: FontFace;
    try {
      face = await parseFontFace(await readFile(file.path));
    } catch (e) {
      this.log.info({ file: filename, err: (e as Error).message }, 'font tables unreadable; using filename');
      face = faceFromFilename(filename);
    }
    if (fields.family?.trim()) face.family = fields.family.trim();
    if (fields.weight !== undefined && fields.weight !== '') {
      const w = Number(fields.weight);
      if (!Number.isFinite(w) || w < 1 || w > 1000) throw badRequest('weight must be 1..1000');
      face.weight = w;
    }
    if (fields.style === 'italic' || fields.style === 'normal') face.style = fields.style;
    const ref = await this.store.put(file.path, {
      ext: s.ext,
      mime: FONT_MIME[s.ext] ?? s.mime,
      dir: 'fonts',
      hash: file.hash,
      bytes: file.bytes,
    });
    const font = this.lib.upsertFont({
      family: face.family,
      weight: face.weight,
      style: face.style,
      file: ref,
      source: 'upload',
    });
    this.lib.emit([{ kind: 'font', id: font.id, entity: font }]);
    return font;
  }

  async remove(id: string): Promise<Font | undefined> {
    // Bundled faces come back at the next start and outputs rely on them (design/27 §10): not deletable.
    const row = this.lib.getFont(id);
    if (row?.source === 'bundled')
      throw new HttpError(409, 'bundled_font', 'This font is bundled with ordo and cannot be deleted');
    // A deck-embedded face goes with its presentation only (B3 fonts; `dropScoped`).
    if (row?.scope)
      throw new HttpError(409, 'embedded_font', 'This font is embedded in a presentation and goes with it');
    const f = this.lib.deleteFont(id);
    if (!f) return undefined;
    this.lib.emit([{ kind: 'font', id, deleted: true }]);
    await this.store.release(f.file.hash);
    return f;
  }

  /**
   * Delete a presentation's deck-embedded faces (its deletion, or a re-import's faces it no longer has: those not in
   * `keep`) and release their files when nothing else names them (a file shared with a library upload or another
   * deck stays). Whatever ORDO_EMBEDDED_FONTS says: the rows are the presentation's.
   */
  async dropScoped(presentationId: string, keep: ReadonlySet<string> = new Set()): Promise<number> {
    return dropScopedFaces({ lib: this.lib, store: this.store }, presentationId, keep);
  }

  /**
   * Give presentation `to` (a duplicate of `from`) its own rows of `from`'s deck-embedded faces, on the same files (no
   * new bytes; each file stays while any row names it). Keys of the copy then count them as the source's do.
   */
  copyScoped(from: string, to: string): number {
    const made: Font[] = [];
    for (const f of this.lib.scopedFonts(from)) {
      const { id: _id, ...rest } = f;
      made.push(this.lib.upsertFont({ ...rest, scope: to }));
    }
    if (made.length) this.lib.emit(made.map((f) => ({ kind: 'font' as const, id: f.id, entity: f })));
    return made.length;
  }

  queueGoogle(family: string) {
    const fam = family.trim();
    if (!fam || fam.length > 100 || !/^[\w .'-]+$/u.test(fam)) throw badRequest('Invalid font family name');
    return this.jobs.enqueue('font-google', { family: fam }, 'light');
  }

  private async googleJob(ctx: JobCtx<{ family: string }>): Promise<{ fonts: string[] }> {
    const fetcher = this.cfg.fetch;
    const css = await fetchFamilyCss(fetcher, ctx.payload.family, (m) => ctx.log(m));
    const faces = parseFontCss(css);
    if (!faces.length) throw new Error('No font faces in the Google Fonts response');
    ctx.log(`${faces.length} face(s) for ${faces[0]!.family}`);
    const byUrl = new Map<string, Awaited<ReturnType<Store['putBytes']>>>();
    const out: string[] = [];
    const family = faces[0]!.family;
    let i = 0;
    for (const f of faces) {
      if (ctx.signal.aborted) throw new Error('cancelled');
      const u = new URL(f.url);
      if (u.protocol !== 'https:' || u.hostname !== 'fonts.gstatic.com')
        throw new Error(`Refusing font URL ${u.hostname}`);
      let ref = byUrl.get(f.url);
      if (!ref) {
        const res = await fetcher(f.url, { signal: ctx.signal });
        if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}) for ${f.family} ${f.weights[0]}`);
        const buf = new Uint8Array(await res.arrayBuffer());
        const s = sniff(buf);
        if (s?.kind !== 'font') throw new Error('Downloaded file is not a font');
        ref = await this.store.putBytes(buf, { ext: s.ext, mime: FONT_MIME[s.ext] ?? s.mime, dir: 'fonts' });
        byUrl.set(f.url, ref);
      }
      const font = this.lib.upsertFont({
        family: f.family,
        weight: f.weights[0]!,
        style: f.style,
        file: ref,
        source: 'google',
        ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
      });
      this.lib.emit([{ kind: 'font', id: font.id, entity: font }]);
      out.push(font.id);
      ctx.progress(++i / faces.length);
    }
    const removed = await this.dropStaleGoogle(family, new Set(out));
    ctx.log(
      `stored ${out.length} face(s), ${byUrl.size} file(s)${removed ? `; removed ${removed} earlier face(s)` : ''}`,
    );
    return { fonts: out };
  }

  /**
   * Remove the family's Google faces this download did not write: the latin-only faces of downloads made
   * before subsets were kept, and subsets Google no longer serves (design/27 §10).
   */
  private async dropStaleGoogle(family: string, keep: Set<string>): Promise<number> {
    const stale = this.lib
      .libraryFonts()
      .filter((f) => f.source === 'google' && f.family === family && !keep.has(f.id));
    if (!stale.length) return 0;
    for (const f of stale) this.lib.deleteFont(f.id);
    this.lib.emit(stale.map((f) => ({ kind: 'font' as const, id: f.id, deleted: true })));
    for (const h of new Set(stale.map((f) => f.file.hash))) await this.store.release(h);
    return stale.length;
  }
}
