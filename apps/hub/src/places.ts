/**
 * Where a deck or folder lives (design/35): in a person's My decks, in a team, or in Booth. Moving it to another place gives
 * it away, with everything in a folder that is the mover's to give. Who may is `AccessStore.planMove`'s; this does it, in
 * one step, and undoes it for whoever did it, for ten minutes.
 */
import { randomUUID } from 'node:crypto';
import { ACCOUNT_CODES, type MoveEffect, type MoveReq, type ShareCan, UNDO_MOVE_MS } from '@ordo/protocol';
import {
  atLeast,
  type Grants,
  type ItemRecord,
  isPersons,
  teamOf,
  teamOwner,
  type Viewer,
  worksInBooth,
} from './access.ts';
import { logAccess } from './accesslog.ts';
import { writeTx } from './db.ts';
import { badRequest, HttpError } from './errors.ts';
import { noteChange, noteMove } from './filenews.ts';
import type { Change, Library } from './library.ts';
import type { Asker, Shared } from './shares.ts';

type Item = { kind: Shared; id: string };
type Was = Item & { record: ItemRecord; folder?: string; owner: string | null; now?: string };
type Undo = {
  by: string;
  at: number;
  top: Item;
  items: Was[];
  media: { id: string; was: string; now: string }[];
};
const UNDOS_MAX = 500;

/** The place of an owner, as a page names it. */
export const placeId = (owner: string | null, me?: string): string =>
  owner === null ? 'booth' : (teamOf(owner) ?? (owner === me ? 'mine' : 'other'));

/** Who may undo a move: whoever made it, a person on any of their pages, a PIN in the session it was. */
const keyOf = (by: Asker): string => {
  const p = by.principal?.kind === 'session' ? by.principal : undefined;
  return p?.person?.id ?? `session:${p?.sessionId ?? ''}`;
};

export class Places {
  private lib: Library;
  /** In memory: a restart ends the ten minutes, no more. */
  private undos = new Map<string, Undo>();
  constructor(lib: Library) {
    this.lib = lib;
  }

  nameOf(owner: string | null): string {
    if (owner === null) return 'Booth';
    const team = teamOf(owner);
    const r = this.lib.db
      .prepare(`SELECT name FROM ${team ? 'teams' : 'users'} WHERE id = ?`)
      .get(team ?? owner) as { name: string } | undefined;
    return r?.name ?? 'someone who is gone';
  }

  /** What is in a folder, however deep: what is the folder's owner's, and what stays behind, being somebody else's. */
  private sort(folder: string, owner: string | null, to: string | null): { take: Item[]; leave: Item[] } {
    const take: Item[] = [];
    const leave: Item[] = [];
    const seen = new Set([folder]);
    const walk = (f: string) => {
      for (const c of this.lib.access.inFolder(f)) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        // Songs are Booth's wherever they lie.
        if (c.song ? to !== null : c.owner !== owner) leave.push({ kind: c.kind, id: c.id });
        else if (!c.song) {
          take.push({ kind: c.kind, id: c.id });
          if (c.kind === 'folder') walk(c.id);
        }
      }
    };
    walk(folder);
    return { take, leave };
  }

  private ownerNow(i: Item): string | null {
    return this.lib.access.ownerOf(i.kind, i.id) ?? null;
  }

  private checkInto(kind: Shared, id: string, folder: string | undefined): void {
    if (kind === 'folder' && folder !== undefined && this.lib.access.folderInside(folder, id))
      throw badRequest('A folder cannot go into itself.', 'into_itself');
  }

  /** What the window says of a move to another place; empty: it stays in the place it lives in. */
  effect(
    v: Viewer,
    kind: Shared,
    id: string,
    to: MoveReq,
  ): Pick<MoveEffect, 'owner' | 'final' | 'others'> & {
    plan: { owner: string | null; folder?: string };
  } {
    const plan = this.lib.access.planMove(v, kind, id, to);
    this.checkInto(kind, id, plan.folder);
    const was = this.ownerNow({ kind, id });
    if (plan.owner === was) return { plan };
    const me = v.kind === 'person' ? v.id : undefined;
    const team = teamOf(plan.owner);
    const manages =
      v.kind === 'person' && (v.admin || (team !== undefined && (v.manages ?? []).includes(team)));
    const others = kind === 'folder' ? this.sort(id, was, plan.owner).leave.length : 0;
    return {
      plan,
      owner: plan.owner !== null && plan.owner === me ? { mine: true } : { name: this.nameOf(plan.owner) },
      ...(isPersons(plan.owner) || manages ? {} : { final: true as const }),
      ...(others ? { others } : {}),
    };
  }

  /** Moves it. The caller checked that no service holds it. The changes are for `Library.emit`. */
  move(by: Asker, kind: Shared, id: string, to: MoveReq): { undo: string; changes: Change[] } {
    const { lib } = this;
    const { access } = lib;
    return writeTx(lib.db, () => {
      const plan = access.planMove(by.viewer, kind, id, to);
      this.checkInto(kind, id, plan.folder);
      const top: Item = { kind, id };
      const was = this.ownerNow(top);
      const folder = access.folderOf(kind, id);
      const items: Was[] = [];
      const media: Undo['media'] = [];
      const note = (i: Item) =>
        items.push({
          ...i,
          record: access.record(i.kind, i.id)!,
          folder: access.folderOf(i.kind, i.id),
          owner: this.ownerNow(i),
        });
      note(top);
      const changes: Change[] = [];
      if (plan.owner === was) {
        changes.push(...this.refile(top, plan.folder));
        if (access.on) noteMove(lib, by, top, folder, plan.folder);
      } else {
        const { take, leave } = kind === 'folder' ? this.sort(id, was, plan.owner) : { take: [], leave: [] };
        for (const i of [...take, ...leave]) note(i);
        for (const i of leave) {
          changes.push(...this.lift(i));
          if (isPersons(this.ownerNow(i)))
            noteChange(lib.db, by.principal, i, 'place', null, placeId(plan.owner));
        }
        for (const i of [top, ...take])
          for (const m of access.give(i.kind, i.id, plan.owner))
            media.push({ id: m.id, was: m.owner, now: access.ownerOf('media', m.id)! });
        changes.push(...this.refile(top, plan.folder));
        const name = (o: string | null) =>
          isPersons(o) && o === (by.viewer.kind === 'person' ? by.viewer.id : '')
            ? 'their own'
            : this.nameOf(o);
        const n = take.filter((i) => i.kind === 'presentation').length;
        logAccess(lib.db, {
          by: by.principal,
          ip: by.ip,
          what: 'move',
          about: `a ${kind === 'folder' ? `folder with ${n === 1 ? '1 deck' : `${n} decks`}` : 'deck'}: from ${name(was)} to ${name(plan.owner)}`,
        });
      }
      for (const i of items) {
        i.owner = this.ownerNow(i);
        i.now = access.folderOf(i.kind, i.id);
      }
      const undo = randomUUID();
      const old = [...this.undos].filter(([, u]) => Date.now() - u.at > UNDO_MOVE_MS).map(([k]) => k);
      for (const k of old) this.undos.delete(k);
      if (this.undos.size >= UNDOS_MAX) this.undos.delete(this.undos.keys().next().value!);
      this.undos.set(undo, { by: keyOf(by), at: Date.now(), top, items, media });
      return { undo, changes };
    });
  }

  /** Puts a move back as it was, for whoever made it, unless it is too late or somebody changed where something is since. */
  undo(by: Asker, id: string): { decks: string[]; run: () => Change[] } {
    const u = this.undos.get(id);
    const over = () =>
      new HttpError(
        409,
        ACCOUNT_CODES.undoOver,
        'This move cannot be undone any more. Somebody who may move it can move it back.',
      );
    if (!u || u.by !== keyOf(by) || Date.now() - u.at > UNDO_MOVE_MS) throw over();
    const { lib } = this;
    const { access } = lib;
    return {
      decks: u.items.filter((i) => i.kind === 'presentation').map((i) => i.id),
      run: () =>
        writeTx(lib.db, () => {
          const known = new Set(u.items.map((i) => i.id));
          const same = (i: Was) =>
            !!access.record(i.kind, i.id) &&
            this.ownerNow(i) === i.owner &&
            access.folderOf(i.kind, i.id) === i.now &&
            (i.folder === undefined || !!access.record('folder', i.folder));
          // Something new in a folder that changed hands: it is the new place's.
          const added =
            u.top.kind === 'folder' &&
            u.items[0]!.record.owner !== u.items[0]!.owner &&
            this.sort(u.top.id, this.ownerNow(u.top), null).take.some((i) => !known.has(i.id));
          if (!u.items.every(same) || added) throw over();
          const changes: Change[] = [];
          for (const i of u.items) {
            access.putRecord(i.kind, i.id, i.record);
            changes.push(...this.refile(i, i.folder));
            lib.db
              .prepare(`DELETE FROM file_news WHERE kind = ? AND id = ? AND about IN ('place','folder')`)
              .run(i.kind, i.id);
          }
          for (const m of u.media)
            if (access.ownerOf('media', m.id) === m.now) access.setOwner('media', m.id, m.was);
          this.undos.delete(id);
          logAccess(lib.db, {
            by: by.principal,
            ip: by.ip,
            what: 'move',
            about: `a ${u.top.kind === 'folder' ? 'folder' : 'deck'}: back to where it was`,
          });
          return changes;
        }),
    };
  }

  /** PUT …/owner: given to a person, or to Booth. What a folder of a team or of Booth has in it goes along. */
  give(by: Asker, kind: Shared, id: string, to: string | null, keep: boolean, about: string): void {
    const { lib } = this;
    const { access } = lib;
    const changes = writeTx(lib.db, () => {
      const was = this.ownerNow({ kind, id });
      const changes: Change[] = [];
      const mixes = isPersons(was) && isPersons(to);
      const { take, leave } = kind === 'folder' && !mixes ? this.sort(id, was, to) : { take: [], leave: [] };
      for (const i of leave) changes.push(...this.lift(i));
      access.give(kind, id, to, keep);
      for (const i of take) access.give(i.kind, i.id, to);
      // It cannot stay in a folder of the place it leaves.
      const f = access.folderOf(kind, id);
      const lies = f === undefined ? undefined : access.record('folder', f);
      if (lies && lies.owner !== to && !(isPersons(lies.owner) && isPersons(to)))
        changes.push(...this.refile({ kind, id }, undefined));
      logAccess(lib.db, { by: by.principal, ip: by.ip, what: 'owner', about });
      return changes;
    });
    lib.emit(changes);
  }

  /**
   * Everything a team owns goes to another place, folders and all, before the team is deleted: to a team of whoever deletes
   * it, for an admin any, or to Booth. That they may delete the team, the caller asked.
   */
  moveAll(by: Asker, team: string, to: string): void {
    const { access, db } = this.lib;
    const v = by.viewer;
    const booth = to === 'booth';
    if (!booth && (to === team || !db.prepare(`SELECT 1 FROM teams WHERE id = ?`).get(to)))
      throw new HttpError(404, 'no_folder', 'This team is not there any more. Choose another place.');
    if (v.kind === 'person' && !v.admin && (booth ? !worksInBooth(v) : !v.teams.includes(to)))
      throw new HttpError(403, 'not_owner', 'Only somebody there can move things there.');
    const owner = booth ? null : teamOwner(to);
    writeTx(db, () => {
      const all = access.livesIn(teamOwner(team));
      for (const i of all) access.give(i.kind, i.id, owner);
      const n = all.filter((i) => i.kind === 'presentation').length;
      if (all.length)
        logAccess(db, {
          by: by.principal,
          ip: by.ip,
          what: 'move',
          about: `${n === 1 ? '1 deck' : `${n} decks`}: from ${this.nameOf(teamOwner(team))} to ${this.nameOf(owner)}`,
        });
    });
  }

  /** Puts it into another folder, or none, of the same place. */
  private refile(i: Item, folder: string | undefined): Change[] {
    const { lib } = this;
    const saved = lib.refile(i.kind, i.id, folder);
    return saved ? [{ kind: i.kind, id: i.id, rev: saved.rev, entity: saved }] : [];
  }

  /** Out of the folder it is in, and still with everybody who had it through that folder. */
  private lift(i: Item): Change[] {
    const { access } = this.lib;
    const own = new Map<string, ShareCan>();
    const key = (w: { kind: string; id?: string }) => `${w.kind}:${w.id ?? ''}`;
    for (const s of access.sharesOf(i.kind, i.id)) own.set(key(s.with), s.can);
    const song = !!access.grants(i.kind, i.id)?.song;
    for (const s of access.shareRows(i.kind, i.id)) {
      if (!s.folder || song) continue;
      const had = own.get(key(s.with));
      if (had === 'edit' || had === s.can) continue;
      own.set(key(s.with), s.can);
      access.share(i.kind, i.id, s.with, s.can);
    }
    return this.refile(i, undefined);
  }

  /**
   * At the start: nothing lies in a folder of another place (design/35 §7). What a person put into a folder of the church's
   * goes to their My decks, and whoever had it by that folder keeps it. How many there were.
   */
  settle(): number {
    const { lib } = this;
    if (!lib.access.on) return 0;
    let n = 0;
    writeTx(lib.db, () => {
      for (const i of lib.access.misplaced()) {
        this.lift(i);
        n++;
      }
      if (n) lib.access.bump();
    });
    return n;
  }
}

/** A person's or a team's own grant said as a share, to compare who has something before and after. */
export function asShares(g: Grants): Grants {
  const team = teamOf(g.owner);
  if (team) return { ...g, teams: { ...g.teams, [team]: 'edit' } };
  return g.owner ? { ...g, users: { ...g.users, [g.owner]: 'edit' } } : g;
}

/** May this viewer do this with what lives in a place, whoever's an item is? `owner` as in `owners.user_id`. */
export function mayInPlace(v: Viewer, owner: string | null, need: 'team' | 'own'): boolean {
  if (v.kind === 'all') return true;
  if (isPersons(owner)) return v.kind === 'person' && v.decks && v.id === owner;
  const team = teamOf(owner);
  if (team === undefined) {
    if (v.kind === 'pin') return need === 'team';
    return v.kind === 'person' && v.booth !== 'none' && (v.admin || (need === 'team' && worksInBooth(v)));
  }
  if (v.kind !== 'person' || !v.decks || !v.teams.includes(team)) return false;
  return atLeast(v.admin || (v.manages ?? []).includes(team) ? 'own' : 'team', need);
}

/** Is this deck in the trash? With the entry when this viewer may restore it. */
export function trashedDeck(lib: Library, v: Viewer, deck: string): { restore?: string } | undefined {
  if (!lib.access.on) return undefined;
  const r = lib.db
    .prepare(
      `SELECT t.id AS id, t.kind AS kind, t.place AS place FROM trash_items i JOIN trash t ON t.id = i.entry
        WHERE i.kind = 'presentation' AND i.id = ?`,
    )
    .get(deck) as { id: string; kind: string; place: string | null } | undefined;
  if (!r) return undefined;
  const may = r.kind === 'team' ? v.kind === 'person' && v.admin : mayInPlace(v, r.place, 'team');
  return may ? { restore: r.id } : {};
}
