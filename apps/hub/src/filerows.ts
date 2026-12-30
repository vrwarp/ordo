import { type RefIndex, HEX64 } from './collect.ts';
import { type DB, nowIso, writeTx } from './db.ts';
import type { SlideFileIndex } from './slidefiles.ts';

export type FileRow = { hash: string; bytes: number; mime: string; path: string };

/** The files the library's store holds, as rows, and who names each (Library's part; the blobs are store.ts's). */
export class FileRows {
  private readonly db: DB;
  private readonly refs: RefIndex;
  private readonly slideFiles: SlideFileIndex;

  constructor(db: DB, refs: RefIndex, slideFiles: SlideFileIndex) {
    this.db = db;
    this.refs = refs;
    this.slideFiles = slideFiles;
  }

  addFile(f: FileRow): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO files (hash, bytes, mime, path, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(f.hash, f.bytes, f.mime, f.path, nowIso());
    this.refs.unmark([f.hash]);
  }
  getFile(hash: string): FileRow | undefined {
    return this.db.prepare(`SELECT hash, bytes, mime, path FROM files WHERE hash = ?`).get(hash) as
      | FileRow
      | undefined;
  }
  allFiles(): FileRow[] {
    return this.db.prepare(`SELECT hash, bytes, mime, path FROM files ORDER BY hash`).all() as FileRow[];
  }
  /**
   * Hashes still referenced by any media or font row (a deck's faces and the matches included, hidden ones too).
   * `presentations: false`: the caller has read their JSON (`Store.releaseAll`); the references index still answers for
   * a save made since.
   */
  fileReferenced(hash: string, opts: { presentations?: boolean } = {}): boolean {
    const like = `%"${hash}"%`;
    const m = this.db.prepare(`SELECT 1 FROM media WHERE json LIKE ? LIMIT 1`).get(like);
    const f =
      this.db.prepare(`SELECT 1 FROM fonts WHERE json LIKE ? LIMIT 1`).get(like) ??
      this.db.prepare(`SELECT 1 FROM deck_fonts WHERE json LIKE ? LIMIT 1`).get(like) ??
      this.db.prepare(`SELECT 1 FROM stand_in_fonts WHERE json LIKE ? LIMIT 1`).get(like);
    const p =
      opts.presentations !== false &&
      this.db.prepare(`SELECT 1 FROM presentations WHERE json LIKE ? LIMIT 1`).get(like);
    // A kept revision or a head a presentation names, a picture row: the references index.
    return !!(m || f || p) || this.refs.referenced(hash);
  }
  /** Whether anything but a picture row names this file (collection asks it of a picture it is about to drop). */
  namedBesidePictures(hash: string): boolean {
    const like = `%"${hash}"%`;
    for (const table of ['media', 'fonts', 'deck_fonts', 'stand_in_fonts', 'presentations'])
      if (this.db.prepare(`SELECT 1 FROM ${table} WHERE json LIKE ? LIMIT 1`).get(like)) return true;
    return this.refs.referenced(hash, { pictures: false });
  }
  /**
   * A page of what the current rows name, as text, for collection's one read per run (it matches the content names in
   * it): the JSON of media, fonts and presentations and the payloads of unfinished jobs, `limit` rows after `after`.
   */
  sourcePage(
    source: 'media' | 'fonts' | 'presentations' | 'jobs',
    after: number,
    limit: number,
  ): { rowid: number; text: string }[] {
    const col = source === 'jobs' ? 'payload' : 'json';
    const where = source === 'jobs' ? `AND state IN ('queued','running')` : '';
    return this.db
      .prepare(
        `SELECT rowid AS rowid, ${col} AS text FROM ${source} WHERE rowid > ? ${where} ORDER BY rowid LIMIT ?`,
      )
      .all(after, limit) as { rowid: number; text: string }[];
  }
  /** Those of `hashes` no presentation names: one read of them all, a page at a time (the hub answers in between). */
  async unnamedByPresentations(hashes: Iterable<string>): Promise<Set<string>> {
    const left = new Set(hashes);
    for (let after = 0; left.size; ) {
      const page = this.sourcePage('presentations', after, 10);
      if (!page.length) break;
      for (const r of page) {
        for (const m of r.text.matchAll(HEX64)) left.delete(m[1]!);
        after = r.rowid;
      }
      await new Promise<void>((r) => setImmediate(r));
    }
    return left;
  }
  /**
   * Collection's one step on a file, in one synchronous transaction: `named` is asked a last time and a file that is
   * named now keeps its row and loses its mark (a save between the scan and this call wins); otherwise its row goes,
   * with a head's index rows. With `dueBefore` the file also needs its mark, as old as that: a file stored again since
   * the scan lost its mark (its clock stopped, nothing names it yet) and is kept. Returns the row when it went: the
   * caller removes the blob after.
   */
  sweepFile(
    hash: string,
    named: (hash: string) => boolean,
    mime = 'application/json',
    dueBefore?: number,
  ): FileRow | undefined {
    return writeTx(this.db, () => {
      let row: FileRow | undefined;
      const due =
        dueBefore === undefined ||
        !!this.db.prepare(`SELECT 1 FROM collect_marks WHERE hash = ? AND since <= ?`).get(hash, dueBefore);
      if (named(hash)) {
        // kept
      } else if (!due) {
        return undefined;
      } else if ((row = this.getFile(hash)) && (mime === '*' || row.mime === mime)) {
        this.slideFiles.remove(hash);
        this.deleteFileRow(hash);
      } else row = undefined;
      this.db.prepare(`DELETE FROM collect_marks WHERE hash = ?`).run(hash);
      return row;
    });
  }
  deleteFileRow(hash: string): void {
    this.db.prepare(`DELETE FROM files WHERE hash = ?`).run(hash);
  }
}
