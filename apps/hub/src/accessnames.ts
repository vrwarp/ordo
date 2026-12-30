/**
 * Which decks name which media and files, which files media and fonts have, and who just sent a file: what the store asks
 * before it says whether a viewer may open one (`AccessStore.mayOpenFile`). It decides nothing itself.
 */
import type Database from 'better-sqlite3';
import type { Viewer } from './accessrule.ts';
import type { DB } from './db.ts';

export type Statement = Database.Statement<unknown[], unknown>;
/**
 * Every string of a JSON text short enough to be an id or a file's name, as it is written: keys and words come along and
 * match nothing. Not by field name, so a field that names media in a way nobody thought of is found too; and scanned, not
 * parsed (a deck is up to some 12 MiB).
 */
export function stringsIn(json: string, out = new Set<string>()): Set<string> {
  for (let i = json.indexOf('"'); i !== -1; ) {
    let end = i;
    let slashes: number;
    do {
      end = json.indexOf('"', end + 1);
      if (end === -1) return out;
      slashes = 0;
      while (json.charCodeAt(end - 1 - slashes) === 92) slashes++;
    } while (slashes % 2 === 1);
    if (end - i > 1 && end - i <= 201) out.add(json.slice(i + 1, end));
    i = json.indexOf('"', end + 1);
  }
  return out;
}
export const HEX64 = /^[0-9a-f]{64}$/;
/** How long a file someone uploaded counts as theirs to name in a deck. */
const UPLOAD_MS = 24 * 3600_000;
const UPLOADS_MAX = 20_000;

export class AccessNames {
  /** Files each person just sent: proof that they have them, before a deck names them. */
  private uploads = new Map<string, number>();
  private mediaFiles?: { of: Map<string, Set<string>>; by: Map<string, string[]> };
  /** Media whose files are read again before `mediaFiles` is used. */
  private mediaChanged = new Set<string>();
  private fontFiles?: { all: Set<string>; decks: Map<string, Set<string>> };

  private db: DB;
  private q: (sql: string) => Statement;

  constructor(db: DB, q: (sql: string) => Statement) {
    this.db = db;
    this.q = q;
  }

  /**
   * Media and files a presentation's JSON names, with what its slide files (heads) draw. A file's name counts whether the
   * hub has the file or not: that it has one is not for a save to tell, and a name written down before the file comes
   * would open it later.
   */
  namesIn(json: string): Set<string> {
    const known = (list: Iterable<string>) => {
      const all = [...list];
      const media = this.q(
        `SELECT value AS v FROM json_each(?) WHERE EXISTS (SELECT 1 FROM media WHERE id = value)`,
      ).all(JSON.stringify(all.filter((x) => !HEX64.test(x)))) as { v: string }[];
      return [...all.filter((x) => HEX64.test(x)), ...media.map((r) => r.v)];
    };
    const out = new Set(known(stringsIn(json)));
    for (const h of [...out]) {
      if (!HEX64.test(h)) continue;
      const head = this.q(`SELECT uses FROM slide_heads WHERE hash = ?`).get(h) as
        | { uses: string }
        | undefined;
      if (!head) continue;
      const inside = stringsIn(head.uses);
      for (const p of this.q(`SELECT page FROM slide_head_pages WHERE head = ?`).all(h) as {
        page: string;
      }[])
        inside.add(p.page);
      for (const x of known(inside)) out.add(x);
    }
    return out;
  }

  decksNaming(what: string, now = true): string[] {
    return (
      this.q(`SELECT deck FROM deck_names WHERE what = ?${now ? ' AND now = 1' : ''}`).all(what) as {
        deck: string;
      }[]
    ).map((r) => r.deck);
  }

  /** Everything a deck names or once named. */
  namedBy(deck: string | undefined): Set<string> {
    if (!deck) return new Set();
    const rows = this.q(`SELECT what FROM deck_names WHERE deck = ?`).all(deck) as { what: string }[];
    return new Set(rows.map((r) => r.what));
  }

  /** Someone sent this file: they have it, so they may name and open it. */
  uploaded(v: Viewer, hash: string, now = Date.now()): void {
    if (v.kind !== 'person' && v.kind !== 'pin') return;
    if (this.uploads.size >= UPLOADS_MAX) {
      for (const [k, at] of this.uploads) if (now - at > UPLOAD_MS) this.uploads.delete(k);
      if (this.uploads.size >= UPLOADS_MAX) this.uploads.delete(this.uploads.keys().next().value!);
    }
    this.uploads.set(`${v.kind === 'person' ? v.id : ''}:${hash}`, now);
  }

  /** Did this viewer send this file, not long ago? */
  sent(v: Viewer, hash: string, now: number): boolean {
    const at = this.uploads.get(`${v.kind === 'person' ? v.id : ''}:${hash}`);
    return at !== undefined && now - at < UPLOAD_MS;
  }

  /** Media or fonts changed: what files they have is read again, when it is next asked (the change may be undone). */
  forget(kind: 'media' | 'font', id: string | undefined, on: boolean): void {
    if (kind === 'font') this.fontFiles = undefined;
    else if (id === undefined) this.mediaFiles = undefined;
    else if (on) this.mediaChanged.add(id);
  }

  filesOfMedia(): Map<string, Set<string>> {
    const known = (this.mediaFiles ??= { of: new Map(), by: new Map() });
    const { of, by } = known;
    const read = (id: string, json: string | undefined) => {
      for (const h of by.get(id) ?? []) of.get(h)?.delete(id);
      const files = json === undefined ? [] : [...stringsIn(json)].filter((x) => HEX64.test(x));
      if (files.length) by.set(id, files);
      else by.delete(id);
      for (const h of files) {
        const s = of.get(h);
        if (s) s.add(id);
        else of.set(h, new Set([id]));
      }
    };
    if (!by.size)
      for (const r of this.q(`SELECT id, json FROM media`).all() as { id: string; json: string }[])
        read(r.id, r.json);
    else
      for (const id of this.mediaChanged)
        read(
          id,
          (this.q(`SELECT json FROM media WHERE id = ?`).get(id) as { json: string } | undefined)?.json,
        );
    // Inside a transaction what was read may still be undone: it is read once more after it.
    if (!this.db.inTransaction) this.mediaChanged.clear();
    return of;
  }

  fonts(): { all: Set<string>; decks: Map<string, Set<string>> } {
    if (this.fontFiles) return this.fontFiles;
    const all = new Set<string>();
    const decks = new Map<string, Set<string>>();
    const hashes = (json: string) => [...stringsIn(json)].filter((x) => HEX64.test(x));
    for (const t of ['fonts', 'stand_in_fonts'])
      for (const r of this.q(`SELECT json FROM ${t}`).all() as { json: string }[])
        for (const h of hashes(r.json)) all.add(h);
    for (const r of this.q(`SELECT presentation_id AS d, json FROM deck_fonts`).all() as {
      d: string;
      json: string;
    }[])
      for (const h of hashes(r.json)) decks.set(h, (decks.get(h) ?? new Set()).add(r.d));
    this.fontFiles = { all, decks };
    return this.fontFiles;
  }
}
