import { dropScopedFaces, importEmbeddedFonts } from '../pptx/embeddedFonts.ts';
import { readFile, rm } from 'node:fs/promises';
import { type Font, matchComplete, matchFor } from '@ordo/domain';
import { FONT_MATCH_JOB, FONTS_LIVE_MESSAGE, type FontMatchesRes } from '@ordo/protocol';
import type { Logger } from 'pino';
import type { HubConfig } from '../config.ts';
import { badRequest, HttpError, locked } from '../errors.ts';
import { withTimeout } from '../http.ts';
import { type JobCtx, JobDeferred, type JobQueue } from '../jobs.ts';
import type { Change, Library } from '../library.ts';
import { cpuPool, WorkerStartError } from '../pool.ts';
import { extOf, readHead, sniff, type Store } from '../store.ts';
import { type BundledResult, registerBundledFonts } from './bundled.ts';
import { fetchFamilyCss, parseFontCss, storedWeight } from './google.ts';
import { includedFontsDir } from './included.ts';
import { matchFiles } from './match.ts';
import { type FontFace, faceFromFilename, readFontFace } from './sfnt.ts';

const FONT_MIME: Record<string, string> = {
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};
const MAX_FONT_BYTES = 50 * 1024 * 1024;
/** How long a match waits before it asks again whether the service has ended. */
const MATCH_WAIT_MS = 60_000;

/**
 * In the library process, how long the files of a match that was removed or replaced stay: a Go live prepared just
 * before still names them and may start until `PREPARED_TTL_MS` (10 s, live.ts) after its copy arrived and was checked.
 */
export const MATCH_RELEASE_MS = 60_000;
/** The files still to be released (`leaving`), so a restart in between does not leave them behind. */
const LEAVING_KEY = 'match_files_leaving';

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
  private serving: () => boolean;
  private releaseMs: number;
  /**
   * `serving`: a service runs, or it is not known yet that none does (a match is then not added or removed).
   * `releaseMs`: how long a match's files outlive its rows (`MATCH_RELEASE_MS`); 0 where Go live copies the library in
   * the very step it starts, so nothing prepared can name them.
   */
  constructor(
    lib: Library,
    store: Store,
    jobs: JobQueue,
    cfg: HubConfig,
    log: Logger,
    serving: () => boolean = () => false,
    releaseMs = 0,
  ) {
    this.lib = lib;
    this.store = store;
    this.jobs = jobs;
    this.cfg = cfg;
    this.log = log;
    this.serving = serving;
    this.releaseMs = releaseMs;
    jobs.register<{ family: string }>('font-google', (ctx) => this.googleJob(ctx));
    jobs.register<{ family: string }>(FONT_MATCH_JOB, (ctx) => this.matchJob(ctx));
    jobs.register<{ deck: string; fileId: string }>('font-deck', (ctx) => this.deckJob(ctx));
    this.bundled = cfg.fontsDir ? this.registerBundled(cfg.fontsDir) : Promise.resolve(undefined);
    this.orphansDropped = this.dropOrphanScoped();
    this.relabelGoogle();
    // What the last run had still to release; a service may run with it, which is not known yet.
    this.leave(JSON.parse(lib.refs.meta(LEAVING_KEY) ?? '[]') as string[]);
    this.matchesDropped = this.dropBrokenMatches();
  }

  /** No release of a match's files from now on: the next start does it. */
  stop(): void {
    clearTimeout(this.leaveTimer);
    this.leaveTimer = undefined;
    this.stopped = true;
  }
  private stopped = false;

  private chain: Promise<unknown> = Promise.resolve();
  /**
   * One at a time: storing a font file and naming it in a row, and releasing a file no row names any more. A match can
   * share its file with the real Google family or another match, so a release between the two steps would leave a row
   * without its file.
   */
  private inTurn<T>(step: () => Promise<T>): Promise<T> {
    const done = this.chain.then(step);
    this.chain = done.catch(() => undefined);
    return done;
  }

  private release(hashes: Iterable<string>): Promise<void> {
    return this.inTurn(() => this.store.releaseAll([...hashes].filter((h) => !this.leaving.has(h))));
  }

  /** Files of matches that are gone, each with the time it may be released. */
  private leaving = new Map<string, number>();
  private leaveTimer: NodeJS.Timeout | undefined;

  /**
   * Release a match's files as soon as no Go live can name them. Called in turn (`inTurn`). A release that fails does not
   * undo the change that let the files go: it is tried again later.
   */
  private async letGo(hashes: Iterable<string>): Promise<void> {
    if (this.releaseMs > 0) return this.leave(hashes);
    const list = [...hashes];
    try {
      await this.store.releaseAll(list);
    } catch (e) {
      this.releaseFailed(e);
      this.leave(list);
    }
  }

  private releaseFailed(e: unknown): void {
    this.log.warn(
      { err: (e as Error).message },
      'files of removed font matches not released; tried again later',
    );
  }

  private leave(hashes: Iterable<string>): void {
    const at = Date.now() + (this.releaseMs || MATCH_RELEASE_MS);
    for (const h of hashes) this.leaving.set(h, at);
    this.leavingChanged();
  }

  private leavingChanged(): void {
    // The timer first: a database that cannot be written does not end the releases.
    this.armRelease();
    const list = JSON.stringify([...this.leaving.keys()]);
    if (list !== (this.lib.refs.meta(LEAVING_KEY) ?? '[]')) this.lib.refs.setMeta(LEAVING_KEY, list);
  }

  private armRelease(): void {
    clearTimeout(this.leaveTimer);
    this.leaveTimer = undefined;
    if (!this.leaving.size || this.stopped) return;
    const wait = Math.max(0, Math.min(...this.leaving.values()) - Date.now());
    this.leaveTimer = setTimeout(() => void this.releaseLeft(), wait);
    this.leaveTimer.unref();
  }

  /** Release the files whose time has come. A service may draw with them, or it fails: then they wait as long again. */
  private async releaseLeft(): Promise<void> {
    let due: string[] = [];
    try {
      await this.inTurn(async () => {
        if (this.stopped) return;
        const now = Date.now();
        due = [...this.leaving].flatMap(([h, at]) => (at <= now ? [h] : []));
        if (this.serving()) return this.leave(due);
        // One a match names again meanwhile is kept by the release.
        await this.store.releaseAll(due);
        for (const h of due) this.leaving.delete(h);
        this.leavingChanged();
      });
    } catch (e) {
      if (this.stopped) return;
      this.releaseFailed(e);
      // Those a failure left half way are asked again too: releasing one that is gone does nothing.
      const at = Date.now() + (this.releaseMs || MATCH_RELEASE_MS);
      for (const h of due) this.leaving.set(h, at);
      this.armRelease();
    }
  }

  /**
   * Change the library's own faces and tell clients once: the change's rows, and the matches it hides (the family has a
   * real face now) or brings back (its last real face went).
   */
  private change(apply: () => Change[]): void {
    const before = this.lib.fonts.visibleStandIns();
    const changes = apply();
    this.emit([...changes, ...this.lib.fonts.standInChanges(before)]);
  }

  private emit(changes: Change[]): void {
    if (changes.length) this.lib.emit(changes);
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
    const gone = this.lib.fonts
      .allFonts()
      .filter(
        (f) => f.scope && (!this.lib.presentations.has(f.scope) || !this.lib.files.getFile(f.file.hash)),
      );
    if (!gone.length) return 0;
    for (const f of gone) this.lib.fonts.deleteFont(f.id);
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
   * Google faces downloaded before `storedWeight` knew their family get the weight they have now, on the same files and
   * under the same ids (a running service's copy names them). The rows are replaced, not changed: `upsertFont` finds a
   * face by its weight. One stays as it is where the library has that weight from elsewhere, such as an uploaded Bold.
   */
  private relabelGoogle(): void {
    const rows = this.lib.fonts.libraryFonts();
    const old = rows.filter((f) => {
      const weight = f.source === 'google' ? storedWeight(f.family, f.weight) : f.weight;
      return (
        weight !== f.weight &&
        !rows.some(
          (r) => r.source !== 'google' && r.family === f.family && r.style === f.style && r.weight === weight,
        )
      );
    });
    if (!old.length) return;
    this.change(() =>
      old.map((f): Change => {
        this.lib.fonts.deleteFont(f.id);
        const font = this.lib.fonts.upsertFont({ ...f, weight: storedWeight(f.family, f.weight) });
        return { kind: 'font', id: font.id, entity: font };
      }),
    );
    this.log.info({ faces: old.length }, 'Google faces stored under the weight they are drawn in');
  }

  /** The start-up sweep of matches that cannot draw whole (`dropBrokenMatches`): how many families. */
  readonly matchesDropped: number;

  /**
   * Drop every match with a damaged row or a file that is gone, the whole family: an older build does not know
   * `stand_in_fonts`, so deleting a library face on the same bytes released the file. The family is missing again and the
   * operator offers its match again; nothing is downloaded unasked. The family's other files go later (`leave`): this
   * runs before the hub knows whether a service draws with them.
   */
  private dropBrokenMatches(): number {
    const broken = new Set(
      this.lib.fonts
        .standInRows()
        .filter((r) => !r.font || !this.lib.files.getFile(r.font.file.hash))
        .map((r) => r.family),
    );
    if (!broken.size) return 0;
    this.change(() => {
      for (const family of broken) this.leave(this.lib.fonts.removeStandIns(family).map((f) => f.file.hash));
      return [];
    });
    this.log.warn({ families: [...broken] }, 'font matches with a missing file dropped');
    return broken.size;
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
    if (file.bytes > MAX_FONT_BYTES)
      throw new HttpError(413, 'too_large', 'Font files are limited to 50 MB.');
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
      if (!Number.isFinite(w) || w < 1 || w > 1000) throw badRequest('The weight is a number from 1 to 1000');
      face.weight = w;
    }
    if (fields.style === 'italic' || fields.style === 'normal') face.style = fields.style;
    return this.inTurn(async () => {
      const ref = await this.store.put(file.path, {
        ext: s.ext,
        mime: FONT_MIME[s.ext] ?? s.mime,
        dir: 'fonts',
        hash: file.hash,
        bytes: file.bytes,
      });
      return this.upsert({
        family: face.family,
        weight: face.weight,
        style: face.style,
        file: ref,
        source: 'upload',
      });
    });
  }

  /** Store a face of the library's own and tell clients. */
  private upsert(f: Omit<Font, 'id'>): Font {
    let font!: Font;
    this.change(() => {
      font = this.lib.fonts.upsertFont(f);
      return [{ kind: 'font', id: font.id, entity: font }];
    });
    return font;
  }

  async remove(id: string): Promise<Font | undefined> {
    const row = this.lib.fonts.getFont(id);
    // One face of a match says nothing: the family goes whole (`removeMatch`), also one whose files come with ordo.
    if (row?.standIn)
      throw new HttpError(
        409,
        'font_match',
        `This font draws ${row.family} as its match. Remove the match instead.`,
      );
    // Bundled faces come back at the next start and outputs rely on them (design/27 §10): not deletable.
    if (row?.source === 'bundled')
      throw new HttpError(409, 'bundled_font', 'This font is bundled with ordo and cannot be deleted.');
    // A deck-embedded face goes with its presentation only (B3 fonts; `dropScoped`).
    if (row?.scope)
      throw new HttpError(
        409,
        'embedded_font',
        'This font is embedded in a presentation and cannot be deleted separately.',
      );
    if (!row) return undefined;
    this.change(() => {
      this.lib.fonts.deleteFont(id);
      return [{ kind: 'font', id, deleted: true }];
    });
    await this.release([row.file.hash]);
    return row;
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
  copyScoped(from: string, to: string, keepOwn = false): number {
    const made: Font[] = [];
    // `keepOwn`: `to` is a deck that slides of `from` joined; a family it brought itself stays as it is.
    const own = new Set(keepOwn ? this.lib.fonts.scopedFonts(to).map((f) => f.family.toLowerCase()) : []);
    for (const f of this.lib.fonts.scopedFonts(from)) {
      if (own.has(f.family.toLowerCase())) continue;
      const { id: _id, ...rest } = f;
      made.push(this.lib.fonts.upsertFont({ ...rest, scope: to }));
    }
    if (made.length) this.lib.emit(made.map((f) => ({ kind: 'font' as const, id: f.id, entity: f })));
    return made.length;
  }

  /** The fonts in the PowerPoint of a deck that was imported while the hub was away (design/42 step 10). */
  queueDeckFonts(deck: string, fileId: string): void {
    if (this.cfg.embeddedFonts?.on && !this.lib.fonts.scopedFonts(deck).length)
      this.jobs.enqueue('font-deck', { deck, fileId }, 'light');
  }

  private async deckJob(ctx: JobCtx<{ deck: string; fileId: string }>): Promise<{ fonts: number }> {
    const { deck, fileId } = ctx.payload;
    const file = this.lib.files.getFile(fileId);
    if (!file || !this.lib.presentations.has(deck)) return { fonts: 0 };
    const scratch = await this.store.tmpDir();
    try {
      const made = await importEmbeddedFonts({
        deck: this.store.abs(file.path),
        scratch,
        presentationId: deck,
        lib: this.lib,
        store: this.store,
        pool: cpuPool(),
        signal: ctx.signal,
        log: (_level, line) => ctx.log(line),
      });
      return { fonts: made.length };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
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
      let file: { buf: Uint8Array; ext: string; mime: string } | undefined;
      if (!ref) {
        const res = await fetcher(f.url, { signal: ctx.signal });
        if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}) for ${f.family} ${f.weights[0]}`);
        const buf = new Uint8Array(await res.arrayBuffer());
        const s = sniff(buf);
        if (s?.kind !== 'font') throw new Error('Downloaded file is not a font');
        file = { buf, ext: s.ext, mime: FONT_MIME[s.ext] ?? s.mime };
      }
      const font = await this.inTurn(async () => {
        if (file) ref = await this.store.putBytes(file.buf, { ext: file.ext, mime: file.mime, dir: 'fonts' });
        byUrl.set(f.url, ref!);
        return this.upsert({
          family: f.family,
          weight: storedWeight(f.family, f.weights[0]!),
          style: f.style,
          file: ref!,
          source: 'google',
          ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
        });
      });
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
    const stale = this.lib.fonts
      .libraryFonts()
      .filter((f) => f.source === 'google' && f.family === family && !keep.has(f.id));
    if (!stale.length) return 0;
    this.change(() => {
      for (const f of stale) this.lib.fonts.deleteFont(f.id);
      return stale.map((f) => ({ kind: 'font' as const, id: f.id, deleted: true }));
    });
    await this.release(stale.map((f) => f.file.hash));
    return stale.length;
  }

  /**
   * Add the matches of `families` (POST /fonts/matches): one job per family, or the one already queued or running for
   * it; nothing for a match that is whole. The faces come from the table (`FONT_MATCHES`), never from the caller.
   */
  queueMatches(families: readonly string[]): FontMatchesRes {
    const rows = this.lib.fonts.standInFonts();
    return families.map((family) => {
      const match = matchFor(family);
      if (!match) return { family, state: 'unknown' };
      if (matchComplete(rows, match.missing)) return { family, state: 'ready' };
      const job =
        this.jobs.activeJob(FONT_MATCH_JOB, 'family', match.missing) ??
        this.jobs.enqueue(FONT_MATCH_JOB, { family: match.missing }, 'light');
      return { family, state: 'queued', job };
    });
  }

  /**
   * Remove the match of `family`, whole, and withdraw the job that is adding it; false when there is neither. Refused
   * (423) during a service, which draws with it.
   */
  removeMatch(family: string): Promise<boolean> {
    return this.inTurn(async () => {
      if (this.serving()) throw locked(FONTS_LIVE_MESSAGE);
      const missing = matchFor(family)?.missing ?? family;
      const job = this.jobs.activeJob(FONT_MATCH_JOB, 'family', missing);
      if (job) this.jobs.withdraw(job.id, { family: missing, faces: 0, removed: true });
      let gone: Font[] = [];
      this.change(() => {
        gone = this.lib.fonts.removeStandIns(family);
        return [];
      });
      await this.letGo(gone.map((f) => f.file.hash));
      return gone.length > 0 || job !== undefined;
    });
  }

  private waitForServiceEnd(): void {
    if (this.serving())
      throw new JobDeferred(
        MATCH_WAIT_MS,
        'waiting: a service is running; the font match is added after it ends',
        { forService: true },
      );
  }

  /**
   * Add one match: read or download every face, then store the files and commit all rows in one transaction and one library
   * change. Nothing is stored before the last file is here, so a failure leaves nothing. During a service it waits. A
   * real face uploaded meanwhile hides the rows (`visibleFonts`), whichever came first.
   */
  private async matchJob(ctx: JobCtx<{ family: string }>): Promise<{ family: string; faces: number }> {
    const match = matchFor(ctx.payload.family);
    if (!match) throw new Error(`There is no match for ${ctx.payload.family}`);
    const family = match.missing;
    const have = this.lib.fonts.standInFonts();
    if (matchComplete(have, family)) return { family, faces: have.filter((f) => f.family === family).length };
    this.waitForServiceEnd();
    const got = await matchFiles(match, {
      fetch: this.cfg.fetch,
      includedDir: this.cfg.matchFontsDir ?? includedFontsDir(),
      signal: ctx.signal,
      log: ctx.log,
      progress: (f) => ctx.progress(0.95 * f),
    });
    return this.inTurn(async () => {
      this.waitForServiceEnd();
      const stored = new Set<string>();
      try {
        const files = new Map<Uint8Array, Font['file']>();
        for (const f of got) {
          if (files.has(f.buf)) continue;
          if (ctx.signal.aborted) throw new Error('cancelled');
          const ref = await this.store.putBytes(f.buf, { ext: f.ext, mime: FONT_MIME[f.ext]!, dir: 'fonts' });
          stored.add(ref.hash);
          files.set(f.buf, ref);
        }
        // From here to the emit nothing awaits: this process hears of no Go live, and no row or file changes, in between.
        if (ctx.signal.aborted) throw new Error('cancelled');
        this.waitForServiceEnd();
        for (const h of stored)
          if (!this.lib.files.getFile(h)) throw new Error('A font file was removed. Try again.');
        const before = this.lib.fonts.visibleStandIns();
        const { fonts, dropped } = this.lib.fonts.replaceStandIns(
          family,
          got.map((f) => ({
            family,
            weight: f.weight,
            style: f.style,
            file: files.get(f.buf)!,
            source: f.source,
            standIn: f.standIn,
            ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
          })),
        );
        // Rows that kept their id draw with another file now; new and gone ones are `standInChanges`'.
        const after = this.lib.fonts.visibleStandIns();
        const kept = fonts.filter((f) => before.has(f.id) && after.has(f.id));
        this.emit([
          ...kept.map((f): Change => ({ kind: 'font', id: f.id, entity: f })),
          ...this.lib.fonts.standInChanges(before),
        ]);
        await this.letGo(dropped);
        ctx.log(`stored ${fonts.length} face(s), ${stored.size} file(s)`);
        return { family, faces: fonts.length };
      } catch (e) {
        await this.letGo(stored).catch(() => undefined);
        throw e;
      }
    });
  }
}
