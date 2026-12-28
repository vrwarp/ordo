/**
 * The trash (design/35 §5): what is deleted goes whole into tables of its own for 30 days, so that every list, search, link
 * and playlist finds it gone, and restoring brings back what was there. What hangs on a deck by its id (versions, comments,
 * links, fonts, pictures) stays where it is until the deck is deleted for good.
 *
 * Only a hub that checks access has one: without accounts there are no places, and Delete is what it was.
 */
import { randomUUID } from 'node:crypto';
import type { Presentation } from '@ordo/domain';
import { TRASH_DAYS, type TrashRow } from '@ordo/protocol';
import { type ItemRecord, isPersons, type Share, teamOf, teamOwner, type Viewer } from './access.ts';
import { logAccess } from './accesslog.ts';
import type { DB } from './db.ts';
import { PLACES_FORMAT, writeTx } from './db.ts';
import { errorMessage, HttpError, locked, notFound } from './errors.ts';
import type { Change, Library } from './library.ts';
import { rowUnlooped } from './loopsmove.ts';
import { mayInPlace, placeId } from './places.ts';
import { type LibraryApiCtx, playlistsUsingMedia, presentationsUsingMedia } from './routes.ts';
import type { Asker, Shared } from './shares.ts';
import { Sharing } from './sharing.ts';

type Item = { kind: Shared; id: string };
type Entry = {
  id: string;
  kind: TrashRow['kind'];
  item: string;
  name: string;
  place: string | null;
  by_name: string | null;
  at: number;
  extra: string | null;
};
type Kept = { kind: Shared; id: string; owner: string | null; shares: string; row: string };
type Team = {
  team: Record<string, unknown>;
  members: Record<string, unknown>[];
  roles: Record<string, unknown>[];
  shares: { kind: Shared; id: string; can: Share['can'] }[];
};
const KEPT_MS = TRASH_DAYS * 86_400_000;
const EXPIRE_EVERY_MS = 3600_000;
const TABLE = { presentation: 'presentations', folder: 'folders' } as const;

/** A row put back into its table, by the columns the table has now. */
function insert(db: DB, table: string, row: Record<string, unknown>): void {
  const has = new Set((db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name));
  const cols = Object.keys(row).filter((c) => has.has(c));
  db.prepare(
    `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
  ).run(...cols.map((c) => row[c]));
}

export class Trash {
  private ctx: LibraryApiCtx;
  private sharing: Sharing;
  constructor(ctx: LibraryApiCtx) {
    this.ctx = ctx;
    this.sharing = new Sharing(ctx.lib);
  }
  private get lib(): Library {
    return this.ctx.lib;
  }
  private q<T>(sql: string, ...args: unknown[]): T[] {
    return this.lib.db.prepare(sql).all(...args) as T[];
  }

  /** A folder and what is its owner's in it. Somebody else's deck stays theirs, and is in no folder until this one is back. */
  private within(top: Item): Item[] {
    const { access } = this.lib;
    const owner = access.ownerOf(top.kind, top.id) ?? null;
    const out: Item[] = [top];
    const seen = new Set([top.id]);
    for (let i = 0; i < out.length; i++)
      if (out[i]!.kind === 'folder')
        for (const c of access.inFolder(out[i]!.id))
          if (c.owner === owner && !seen.has(c.id)) {
            seen.add(c.id);
            out.push({ kind: c.kind, id: c.id });
          }
    return out;
  }

  /** Takes the items out of the library into an entry. In a transaction of the caller's; the changes are for `emit`. */
  private take(entry: Entry, items: readonly Item[]): Change[] {
    const { lib } = this;
    const { access, db } = lib;
    insert(db, 'trash', entry as unknown as Record<string, unknown>);
    // What is in a folder first: what it granted is told by the folders above it.
    const depth = (i: Item) => (i.kind === 'folder' ? 0 : 1);
    const order = [...items].reverse().sort((a, b) => depth(b) - depth(a));
    for (const { kind, id } of order) {
      const r = access.record(kind, id)!;
      insert(db, 'trash_items', {
        kind,
        id,
        entry: entry.id,
        owner: r.owner,
        shares: JSON.stringify(r.shares),
        row: JSON.stringify(db.prepare(`SELECT * FROM ${TABLE[kind]} WHERE id = ?`).get(id)),
      });
    }
    for (const { kind, id } of order) {
      access.gone(kind, id, true);
      db.prepare(`DELETE FROM ${TABLE[kind]} WHERE id = ?`).run(id);
    }
    access.mark(PLACES_FORMAT);
    return order.map(({ kind, id }) => ({ kind, id, deleted: true }));
  }

  private entry(by: Asker, e: Pick<Entry, 'kind' | 'item' | 'name' | 'place'>, extra?: Team): Entry {
    const p = by.principal?.kind === 'session' ? by.principal : undefined;
    return {
      id: randomUUID(),
      ...e,
      by_name: p?.person?.name ?? p?.booth?.name ?? null,
      at: Date.now(),
      extra: extra ? JSON.stringify(extra) : null,
    };
  }

  /** DELETE of a deck or folder: into the trash of the place it lives in. The route asked who may. */
  put(by: Asker, kind: Shared, id: string): string {
    const { lib } = this;
    const items = this.within({ kind, id });
    const place = lib.access.ownerOf(kind, id) ?? null;
    const name = kind === 'folder' ? lib.folders.must(id).name : lib.presentations.must(id).title;
    const entry = this.entry(by, { kind, item: id, name, place });
    const changes = writeTx(lib.db, () => {
      if (!isPersons(place))
        logAccess(lib.db, {
          by: by.principal,
          ip: by.ip,
          what: 'trash',
          about: `a ${kind === 'folder' ? 'folder' : 'deck'} of ${this.placeName(place)}`,
        });
      return this.take(entry, items);
    });
    lib.emit(changes);
    return entry.id;
  }

  /**
   * A team is deleted: with what it owns it goes into the trash, for admins to restore whole. In the transaction that then
   * deletes the team's own rows (`People.removeTeam`).
   */
  putTeam(by: Asker, id: string): Change[] {
    const { lib } = this;
    const items = lib.access.livesIn(teamOwner(id));
    const rows = (sql: string) => this.q<Record<string, unknown>>(sql, id);
    const team = rows(`SELECT * FROM teams WHERE id = ?`)[0];
    if (!team) throw notFound('Team not found');
    const entry = this.entry(
      by,
      { kind: 'team', item: id, name: String(team.name), place: teamOwner(id) },
      {
        team,
        members: rows(`SELECT * FROM team_members WHERE team_id = ?`),
        roles: rows(`SELECT * FROM team_roles WHERE team_id = ?`),
        shares: this.q(
          `SELECT kind, id, can FROM shares WHERE with_kind = 'team' AND with_id = ? AND kind IN ('presentation','folder')`,
          id,
        ),
      },
    );
    // Outer folders come before what is in them.
    const top = items.filter((i) => lib.access.folderOf(i.kind, i.id) === undefined);
    const deep = top.flatMap((i) => this.within(i));
    const known = new Set(deep.map((i) => i.id));
    return this.take(entry, [...deep, ...items.filter((i) => !known.has(i.id))]);
  }

  private placeName(place: string | null): string {
    if (place === null) return 'Booth';
    const team = teamOf(place);
    if (!team) return 'My decks';
    return (
      this.q<{ name: string }>(`SELECT name FROM teams WHERE id = ?`, team)[0]?.name ??
      this.q<{ name: string }>(`SELECT name FROM trash WHERE kind = 'team' AND item = ?`, team)[0]?.name ??
      'a team that is gone'
    );
  }

  private may(v: Viewer, e: Pick<Entry, 'kind' | 'place'>, need: 'team' | 'own'): boolean {
    // A team that is gone has no managers: admins look after it.
    return e.kind === 'team' ? v.kind === 'person' && v.admin : mayInPlace(v, e.place, need);
  }

  /** GET /trash */
  list(v: Viewer): TrashRow[] {
    const me = v.kind === 'person' ? v.id : undefined;
    return this.q<Entry & { decks: number }>(
      `SELECT t.*, (SELECT COUNT(*) FROM trash_items i WHERE i.entry = t.id AND i.kind = 'presentation') AS decks
         FROM trash t ORDER BY t.at DESC, t.id`,
    )
      .filter((e) => this.may(v, e, 'team'))
      .map((e) => ({
        id: e.id,
        kind: e.kind,
        item: e.item,
        name: e.name,
        place: placeId(e.place, me),
        placeName: this.placeName(e.place),
        ...(e.by_name ? { by: e.by_name } : {}),
        at: new Date(e.at).toISOString(),
        until: new Date(e.at + KEPT_MS).toISOString(),
        decks: e.decks,
        ...(this.may(v, e, 'own') ? { purge: true as const } : {}),
      }));
  }

  /** The entry, for whoever may do this with it; one they may not know of is not there. */
  private need(v: Viewer, id: string, need: 'team' | 'own'): Entry {
    const e = this.q<Entry>(`SELECT * FROM trash WHERE id = ?`, id)[0];
    if (!e || !this.may(v, e, 'team')) throw notFound('This is not in the trash any more.');
    if (!this.may(v, e, need))
      throw new HttpError(
        403,
        'not_owner',
        e.place === null
          ? 'Only an admin can delete this for good. It goes by itself after 30 days.'
          : `Only the managers of ${this.placeName(e.place)} can delete this for good. It goes by itself after 30 days.`,
      );
    return e;
  }
  private kept(entry: string): Kept[] {
    return this.q<Kept>(
      `SELECT kind, id, owner, shares, row FROM trash_items WHERE entry = ? ORDER BY kind, id`,
      entry,
    );
  }

  /** POST /trash/:id/restore. `reload`: people who are in a team again. */
  restore(by: Asker, id: string): { row: Pick<TrashRow, 'kind' | 'item' | 'name'>; reload: string[] } {
    const { lib } = this;
    const { access, db } = lib;
    const e = this.need(by.viewer, id, 'team');
    const { changes, reload } = writeTx(db, () => {
      const items = this.kept(id);
      const reload = e.kind === 'team' ? this.teamBack(e) : [];
      // Before anything is there again: who had nothing of it is told of it as new.
      const back: { item: Kept; folder?: string }[] = [];
      for (const it of items) {
        const kept = JSON.parse(it.row) as { json: string; folder_id?: string | null };
        const row = it.kind === 'presentation' && lib.loopsMoved ? rowUnlooped(kept) : kept;
        const entity = JSON.parse(row.json) as { folderId?: string; parentId?: string };
        const field = it.kind === 'folder' ? 'parentId' : 'folderId';
        const folder = entity[field];
        const inside = folder !== undefined && items.some((x) => x.kind === 'folder' && x.id === folder);
        if (folder !== undefined && !inside && !this.takes(folder, it.owner)) {
          delete entity[field];
          row.json = JSON.stringify(entity);
          if (it.kind === 'presentation') row.folder_id = null;
        }
        insert(db, TABLE[it.kind], row);
        back.push({ item: it });
      }
      for (const { item } of back) {
        const r: ItemRecord = { owner: item.owner, shares: JSON.parse(item.shares) as Share[] };
        access.putRecord(item.kind, item.id, r);
      }
      if (e.kind === 'team')
        for (const s of (JSON.parse(e.extra!) as Team).shares)
          if (access.record(s.kind, s.id) && teamOf(access.ownerOf(s.kind, s.id)) !== e.item)
            access.share(s.kind, s.id, { kind: 'team', id: e.item }, s.can);
      db.prepare(`DELETE FROM trash_items WHERE entry = ?`).run(id);
      db.prepare(`DELETE FROM trash WHERE id = ?`).run(id);
      if (!isPersons(e.place))
        logAccess(db, {
          by: by.principal,
          ip: by.ip,
          what: 'restore',
          about:
            e.kind === 'team'
              ? `the team ${e.name}`
              : `a ${e.kind === 'folder' ? 'folder' : 'deck'} of ${this.placeName(e.place)}`,
        });
      if (reload.length) access.notePeople(reload);
      const changes = items.map((it): Change => {
        const entity = (it.kind === 'folder' ? lib.folders : lib.presentations).must(it.id) as Pick<
          Presentation,
          'rev'
        >;
        return { kind: it.kind, id: it.id, rev: entity.rev, entity };
      });
      return { changes, reload };
    });
    lib.emit(changes);
    if (reload.length) lib.accessChanged({ reload });
    return { row: { kind: e.kind, item: e.item, name: e.name }, reload };
  }

  /** Is the folder still there for it, and in the same place? */
  private takes(folder: string, owner: string | null): boolean {
    const { access } = this.lib;
    const f = access.record('folder', folder);
    if (!f) return false;
    if (!isPersons(owner)) return f.owner === owner;
    if (!isPersons(f.owner)) return false;
    const v = access.person(owner);
    return !!v && access.mayAdd(v, folder);
  }

  private teamBack(e: Entry): string[] {
    const { db } = this.lib;
    const t = JSON.parse(e.extra!) as Team;
    const taken = this.q(`SELECT 1 FROM teams WHERE name = ? COLLATE NOCASE`, e.name).length > 0;
    insert(db, 'teams', { ...t.team, ...(taken ? { name: `${e.name} (restored)`.slice(0, 80) } : {}) });
    const here = new Set(this.q<{ id: string }>(`SELECT id FROM users`).map((u) => u.id));
    const members = t.members.filter((m) => here.has(String(m.user_id)));
    for (const m of members) insert(db, 'team_members', m);
    for (const r of t.roles) if (here.has(String(r.user_id))) insert(db, 'team_roles', r);
    return members.map((m) => String(m.user_id));
  }

  /** DELETE /trash/:id: for good, at once. */
  async purge(by: Asker, id: string): Promise<void> {
    const e = this.need(by.viewer, id, 'own');
    if (!isPersons(e.place))
      logAccess(this.lib.db, {
        by: by.principal,
        ip: by.ip,
        what: 'purge',
        about:
          e.kind === 'team'
            ? `the team ${e.name}`
            : `a ${e.kind === 'folder' ? 'folder' : 'deck'} of ${this.placeName(e.place)}`,
      });
    await this.drop(e);
  }

  /** A person is removed: what they had in the trash goes for good. */
  async dropPerson(id: string): Promise<void> {
    for (const e of this.q<Entry>(`SELECT * FROM trash WHERE place = ?`, id)) await this.drop(e);
  }

  private async drop(e: Entry): Promise<void> {
    const { lib } = this;
    const items = this.kept(e.id);
    writeTx(lib.db, () => {
      lib.db.prepare(`DELETE FROM trash_items WHERE entry = ?`).run(e.id);
      lib.db.prepare(`DELETE FROM trash WHERE id = ?`).run(e.id);
    });
    const media = new Set<string>();
    for (const it of items)
      if (it.kind === 'presentation') {
        for (const m of lib.access.heldNamed(it.id, true)) media.add(m);
        await dropDeck(this.ctx, this.sharing, it.id);
      }
    if (e.kind === 'team')
      for (const m of this.q<{ id: string }>(
        `SELECT id FROM owners WHERE kind = 'media' AND user_id = ?`,
        e.place,
      ))
        media.add(m.id);
    for (const m of media) await this.dropHeld(m);
  }

  /** A picture kept with a deck that is deleted for good goes with it, unless anything else shows it or once showed it. */
  private async dropHeld(id: string): Promise<void> {
    const { lib, store } = this.ctx;
    const m = lib.media.get(id);
    if (!m || lib.access.church('media', id)) return;
    if (this.q(`SELECT 1 FROM deck_names WHERE what = ? LIMIT 1`, id).length) return;
    // Nor while somebody's changes to another deck, not put in yet, show it (drafts.ts).
    if (
      this.q(
        `SELECT 1 FROM deck_drafts d JOIN presentations p ON p.id = d.presentation_id WHERE instr(d.json, ?) > 0 LIMIT 1`,
        JSON.stringify(id),
      ).length
    )
      return;
    if (presentationsUsingMedia(lib, id, 1).length || playlistsUsingMedia(lib, id, 1).length) return;
    lib.media.delete(id);
    lib.emit([{ kind: 'media', id, deleted: true }]);
    for (const h of [m.original.hash, m.delivery?.hash, m.poster?.hash]) await store.release(h);
  }

  /** What has been in the trash for 30 days goes for good; not during a service, unless it was forgotten. How many entries went. */
  async expire(now = Date.now()): Promise<number> {
    if (!this.lib.access.on) return 0;
    let n = 0;
    for (const e of this.q<Entry>(`SELECT * FROM trash WHERE at <= ? ORDER BY at LIMIT 200`, now - KEPT_MS)) {
      if (!this.ctx.live.known() || (this.ctx.live.mode() === 'live' && this.lib.services.recent())) break;
      await this.drop(e);
      n++;
    }
    return n;
  }
}

/** What hangs on a deck that is deleted for good, whichever way (`presentations` has no row of it any more). */
export async function dropDeck(ctx: LibraryApiCtx, sharing: Sharing, id: string): Promise<void> {
  const { lib } = ctx;
  lib.db.prepare(`DELETE FROM presentation_revisions WHERE presentation_id = ?`).run(id);
  await ctx.prerenders.forget(id);
  lib.forgetDeck(id);
  await ctx.fonts.dropScoped(id);
  sharing.dropDeck(id);
}

/** Looks once an hour. Returns how to stop. */
export function startTrash(ctx: LibraryApiCtx): () => void {
  const trash = new Trash(ctx);
  const services = async () => {
    // JSON files wait for the nightly collection, as ever (collect.ts).
    for (const h of await ctx.lib.services.expire(ctx.cfg.dataDir))
      if (ctx.lib.getFile(h)?.mime !== 'application/json') await ctx.store.release(h);
  };
  const run = () => {
    void services().catch((e) =>
      ctx.log.warn({ err: errorMessage(e) }, 'old service records could not be removed'),
    );
    void trash.expire().then(
      (n) => n && ctx.log.info({ entries: n }, 'the trash was emptied of what was in it for 30 days'),
      (e) => ctx.log.warn({ err: errorMessage(e) }, 'the trash could not be emptied'),
    );
  };
  const t = setInterval(run, EXPIRE_EVERY_MS);
  t.unref();
  return () => clearInterval(t);
}
