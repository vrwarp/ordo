import { newId } from '@ordo/domain';
import type { z } from 'zod';
import { type DB, nowIso, writeTx } from './db.ts';
import { type HttpError, conflict, gone } from './errors.ts';
import { validate } from './validate.ts';

type Row = { id: string; rev: number; json: string; created_at: string; updated_at: string };

/** What else happens when an entity is stored or goes, however it was: in the caller's transaction, if there is one. */
type EntityHooks<T> = {
  inserted?: (e: T) => void;
  /** Before the row changes; `next` is what it becomes. */
  updating?: (cur: T, next: T) => void;
  /** After the row is stored; `was`: the version before, `by`: who saved, if the caller said. */
  saved?: (e: T, was: T | undefined, by: string | undefined) => void;
  /** What is kept beside the row: `take` stores it and returns the rest, `give` puts it back. */
  aside?: { take: (e: T) => T; give: (e: T) => T };
  /** A stored row as it is read: what an older version left in it. */
  read?: (e: T) => T;
  /** Before the row goes. */
  deleting?: (id: string) => void;
  deleted?: (id: string) => void;
};

/** The 409 for a save of another version than the stored one: whoever sent it merges and saves again. */
export const changedSince = (cur: { rev?: number }): HttpError =>
  conflict('Someone else changed this after you opened it', { rev: cur.rev, current: cur });

/** A JSON entity table with id/rev/json/created_at/updated_at plus optional indexed columns. */
export class EntityTable<T extends { id: string; rev?: number }> {
  private db: DB;
  private table: string;
  private schema: z.ZodType<T>;
  private columns: (e: T) => Record<string, string | number | null>;
  private hooks: EntityHooks<T>;
  constructor(
    db: DB,
    table: string,
    schema: z.ZodType<T>,
    columns: (e: T) => Record<string, string | number | null> = () => ({}),
    hooks: EntityHooks<T> = {},
  ) {
    this.db = db;
    this.table = table;
    this.schema = schema;
    this.columns = columns;
    this.hooks = hooks;
  }

  private parse(r: Row): T {
    const e = JSON.parse(r.json) as T;
    const all = { ...e, rev: r.rev, createdAt: r.created_at, updatedAt: r.updated_at } as T;
    return this.given(this.hooks.read?.(all) ?? all);
  }
  /** With what is kept beside it as it is now, whatever a save said. */
  private given(e: T): T {
    return this.hooks.aside?.give(e) ?? e;
  }
  /** The row's JSON, without what is kept beside it. */
  private toJson(stored: T): string {
    return JSON.stringify(this.hooks.aside?.take(stored) ?? stored);
  }

  list(): T[] {
    return (this.db.prepare(`SELECT * FROM ${this.table} ORDER BY created_at, id`).all() as Row[]).map((r) =>
      this.parse(r),
    );
  }
  get(id: string): T | undefined {
    const r = this.db.prepare(`SELECT * FROM ${this.table} WHERE id = ?`).get(id) as Row | undefined;
    return r ? this.parse(r) : undefined;
  }
  must(id: string): T {
    const e = this.get(id);
    if (!e) throw this.gone();
    return e;
  }
  private gone(): Error {
    if (this.table === 'media') return gone('media item');
    return gone(this.table === 'playlist_folders' ? 'folder' : this.table.replace(/s$/, ''));
  }
  /** Whether the row is there: one lookup, nothing parsed (a presentation's JSON is up to 8 MiB). `must` without the entity. */
  mustExist(id: string): void {
    if (!this.has(id)) throw this.gone();
  }
  /** Whether the row is there (one lookup, nothing parsed). */
  has(id: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM ${this.table} WHERE id = ?`).get(id);
  }
  /** The stored version's number (one lookup, nothing parsed); undefined: no such row. */
  rev(id: string): number | undefined {
    const r = this.db.prepare(`SELECT rev FROM ${this.table} WHERE id = ?`).get(id) as
      | { rev: number }
      | undefined;
    return r?.rev;
  }

  /** The row and what `hooks` store beside it are one step: an item never exists without its owner (design/34). */
  /** `atLeast`: the version it is to have, for one a computer already has as a later one (design/42 §5). */
  insert(input: T, by?: string, atLeast = 1): T {
    return this.db.transaction(() => this.insertRow(input, by, atLeast))();
  }

  private insertRow(input: T, by: string | undefined, rev: number): T {
    const now = nowIso();
    const e = validate(this.schema, { ...input, id: input.id || newId(), rev }) as T;
    const cols = this.columns(e);
    const names = ['id', 'rev', 'json', 'created_at', 'updated_at', ...Object.keys(cols)];
    const stored = { ...e, createdAt: now, updatedAt: now };
    this.db
      .prepare(`INSERT INTO ${this.table} (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`)
      .run(e.id, rev, this.toJson(stored as T), now, now, ...Object.values(cols));
    this.hooks.inserted?.(stored as T);
    this.hooks.saved?.(stored as T, undefined, by);
    return this.given({ ...stored, rev } as T);
  }

  /** Replace with rev check. `expectedRev` undefined skips the check (server-side updates). */
  update(id: string, input: T, expectedRev?: number, by?: string, atLeast = 0): T {
    const run = () => this.updateRow(id, input, expectedRev, by, atLeast);
    return this.hooks.saved ? writeTx(this.db, run) : run();
  }

  private updateRow(
    id: string,
    input: T,
    expectedRev: number | undefined,
    by: string | undefined,
    atLeast: number,
  ): T {
    const cur = this.must(id);
    if (expectedRev !== undefined && cur.rev !== expectedRev) throw changedSince(cur);
    const rev = Math.max((cur.rev ?? 0) + 1, atLeast);
    const now = nowIso();
    const createdAt = (cur as { createdAt?: string }).createdAt ?? now;
    const e = validate(this.schema, { ...input, id, rev }) as T;
    const stored = { ...e, rev, createdAt, updatedAt: now };
    const cols = this.columns(e);
    this.hooks.updating?.(cur, stored as T);
    const sets = ['rev = ?', 'json = ?', 'updated_at = ?', ...Object.keys(cols).map((c) => `${c} = ?`)];
    this.db
      .prepare(`UPDATE ${this.table} SET ${sets.join(', ')} WHERE id = ?`)
      .run(rev, this.toJson(stored as T), now, ...Object.values(cols), id);
    this.hooks.saved?.(stored as T, cur, by);
    return this.given(stored as T);
  }

  delete(id: string): boolean {
    return writeTx(this.db, () => {
      if (!this.has(id)) return false;
      this.hooks.deleting?.(id);
      this.db.prepare(`DELETE FROM ${this.table} WHERE id = ?`).run(id);
      this.hooks.deleted?.(id);
      return true;
    });
  }
}
