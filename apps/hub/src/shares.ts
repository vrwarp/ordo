/**
 * Whom decks and folders are shared with, whose they are, and what a move changes (design/34 §4.2-§4.4), for the Share
 * window. The rule and the records are access.ts's; this puts names to them and says no in plain words.
 */
import type {
  FileNews,
  HandOverRes,
  MoveEffect,
  OwnDeckRow,
  ShareCan,
  ShareReq,
  SharesRes,
  ShareTargets,
  ShareWith,
} from '@ordo/protocol';
import { ACCOUNT_CODES } from '@ordo/protocol';
import { type Grants, levelOf, mayDecks, type Viewer } from './access.ts';
import { type AccessLogEntry, logAccess } from './accesslog.ts';
import type { Principal } from './auth.ts';
import { writeTx } from './db.ts';
import { fileNews, noteChange } from './filenews.ts';
import { badRequest, gone, HttpError, notFound } from './errors.ts';
import { adminNames, teamRows } from './teams.ts';
import type { Library } from './library.ts';
import { playlistPresentationIds } from './liveview.ts';

export type Shared = 'presentation' | 'folder';
/** Who asks: for the rule, and for the log. */
export type Asker = { viewer: Viewer; principal: Principal | null; ip?: string };

type UserRow = { id: string; name: string };

const thing = (kind: Shared) => (kind === 'folder' ? 'folder' : 'deck');
const CAN: Record<ShareCan, string> = { view: 'can view', edit: 'can edit' };

export class Shares {
  private lib: Library;
  constructor(lib: Library) {
    this.lib = lib;
  }

  // ---- people and teams ----
  private user(id: string): UserRow | undefined {
    return this.lib.db.prepare(`SELECT id, name FROM users WHERE id = ?`).get(id) as UserRow | undefined;
  }
  private teamName(id: string): string | undefined {
    return (
      this.lib.db.prepare(`SELECT name FROM teams WHERE id = ?`).get(id) as { name: string } | undefined
    )?.name;
  }
  /** The person as the rule sees them; undefined: they cannot open Decks (and so no share with them), or not at all. */
  private asViewer(id: string): Viewer | undefined {
    const v = this.lib.access.person(id);
    return v && mayDecks(v) ? v : undefined;
  }
  /** Someone who can be given a deck or shown one. */
  private mustHaveDecks(id: string): UserRow {
    const u = this.user(id);
    if (!u || !this.asViewer(id))
      throw new HttpError(
        400,
        ACCOUNT_CODES.noTarget,
        'This person cannot open Decks. Ask an admin to give them access first.',
      );
    return u;
  }
  private nameOf(w: ShareWith): string {
    if (w.kind === 'booth') return 'Booth';
    if (w.kind === 'everyone') return 'Everyone in Decks';
    return (w.kind === 'user' ? this.user(w.id)?.name : this.teamName(w.id)) ?? 'Someone who is gone';
  }

  /** GET /share-targets */
  targets(): ShareTargets {
    const by = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    const { db } = this.lib;
    return {
      people: (
        db
          .prepare(
            `SELECT id, name, email FROM users WHERE state = 'active' AND (decks = 1 OR admin = 1) ORDER BY id`,
          )
          .all() as ShareTargets['people']
      ).sort(by),
      teams: teamRows(db).sort(by),
      admins: adminNames(db),
    };
  }

  // ---- the Share window ----
  /** GET …/shares. The caller may see the item (the route's guard), or has just done something with it. */
  read(v: Viewer, kind: Shared, id: string): SharesRes {
    const { access } = this.lib;
    const g = access.grants(kind, id);
    const can = levelOf(v, g);
    // No longer theirs to open: nothing about it, not even whose it is.
    if (!g || !can) return { shares: [] };
    const may = access.mayShare(v, kind, id);
    const folders = new Map<string, { id?: string; name?: string }>();
    const folder = (f: string) => {
      let known = folders.get(f);
      if (!known) {
        // Someone's deck can be in a folder they may not open: then only that it comes from a folder.
        known = access.level(v, 'folder', f) ? { id: f, name: this.lib.folders.get(f)?.name } : {};
        folders.set(f, known);
      }
      return known;
    };
    return {
      ...(g.owner ? { owner: { id: g.owner, name: g.ownerName ?? '' } } : {}),
      can,
      ...(may ? { may } : {}),
      ...(this.mayGive(v, kind, id) ? { give: true as const } : {}),
      shares:
        may === 'share'
          ? access.shareRows(kind, id).map((s) => ({
              with: s.with,
              ...('id' in s.with ? { name: this.nameOf(s.with) } : {}),
              can: s.can,
              ...(s.folder ? { folder: folder(s.folder) } : {}),
            }))
          : [],
      ...(may && g.booth ? { playlists: this.playlistsWith(kind, id, true) } : {}),
    };
  }

  /** How many playlists use the deck, or a deck in the folder, that Booth has (or, just taken out, has not). */
  private playlistsWith(kind: Shared, id: string, inBooth: boolean): number {
    const { access } = this.lib;
    const all = new Set(kind === 'folder' ? access.decksIn(id) : [id]);
    const known = new Map<string, boolean>();
    const counts = (deck: string) => {
      if (!all.has(deck)) return false;
      let yes = known.get(deck);
      if (yes === undefined) known.set(deck, (yes = access.inBooth(deck) === inBooth));
      return yes;
    };
    return all.size
      ? this.lib.playlists.list().filter((p) => playlistPresentationIds(p).some(counts)).length
      : 0;
  }

  /** PUT …/shares: one share added, changed or ended. Everyone who gains or loses by it is told (`Library.emit`). */
  put(by: Asker, kind: Shared, id: string, req: ShareReq): SharesRes {
    const { lib } = this;
    const { access } = lib;
    const { viewer: v } = by;
    const { with: w, can } = req;
    const outOfBooth = w.kind === 'booth' && can === null;
    const may = access.mayShare(v, kind, id);
    if (may !== 'share' && !(may === 'unbooth' && outOfBooth)) this.refuse(v, kind, id, 'share');
    const target = 'id' in w ? w.id : '';
    const rows = access
      .shareRows(kind, id)
      .filter((s) => s.with.kind === w.kind && ('id' in s.with ? s.with.id : '') === target);
    const own = rows.find((s) => !s.folder);
    const church = access.church(kind, id);

    if (can === null) {
      const g = w.kind === 'booth' ? access.grants(kind, id) : undefined;
      // Only Booth lists songs: out of it, nobody would find it any more, its owner neither.
      if (g?.song && g.booth)
        throw conflictOf(
          ACCOUNT_CODES.lastShare,
          levelOf(v, g) === 'view'
            ? 'A song is always in Booth. Someone who can edit it can turn it back into slides.'
            : 'A song is always in Booth. Turn it back into slides first.',
        );
      const above = rows.find((s) => s.folder)?.folder;
      // Whoever only takes it out of Booth means just that: with a folder that gives it to Booth it would stay there.
      if (above && (!own || may === 'unbooth')) this.fromFolder(v, kind, w, above);
      if (!own) return this.read(v, kind, id);
      if (
        church &&
        (w.kind === 'booth' || w.kind === 'everyone') &&
        !access
          .sharesOf(kind, id)
          .some((s) => s.with.kind !== w.kind && (s.with.kind === 'booth' || s.with.kind === 'everyone'))
      )
        throw conflictOf(
          ACCOUNT_CODES.lastShare,
          `This ${thing(kind)} belongs to the church, so it stays in Booth or with everyone in Decks. Give it an owner first, or delete it.`,
        );
    } else {
      // Sharing with its owner gives nothing and takes nothing.
      if (own?.can === can || (w.kind === 'user' && access.ownerOf(kind, id) === w.id))
        return this.read(v, kind, id);
      if (w.kind !== 'booth' && access.grants(kind, id)?.song)
        throw badRequest('Songs belong to Booth. They cannot be shared in Decks.', ACCOUNT_CODES.boothsOwn);
      if (!own && w.kind === 'user') this.mustHaveDecks(w.id);
      if (!own && w.kind === 'team' && this.teamName(w.id) === undefined)
        throw badRequest('This team no longer exists.', ACCOUNT_CODES.noTarget);
    }
    const who = w.kind === 'team' ? `the team ${this.nameOf(w)}` : this.nameOf(w);
    this.change(
      by,
      {
        what: can ? 'share' : 'unshare',
        about: `a ${thing(kind)}: ${who} ${can ? CAN[can] : 'no longer has it'}`,
      },
      () => {
        access.share(kind, id, w, can);
        const about = 'id' in w ? `${w.kind}:${w.id}` : w.kind;
        return noteChange(lib.db, by.principal, { kind, id }, about, own?.can, can)
          ? { kind, id }
          : undefined;
      },
    );
    const res = this.read(v, kind, id);
    return outOfBooth ? { ...res, playlists: this.playlistsWith(kind, id, false) } : res;
  }

  /** PUT …/owner. An admin may hand over a deck they cannot open: then the answer says nothing about it. */
  setOwner(by: Asker, kind: Shared, id: string, to: string | null): SharesRes {
    const { access } = this.lib;
    const { viewer: v } = by;
    const admin = v.kind === 'person' && v.admin;
    if (!this.exists(kind, id)) throw gone(kind);
    if (!admin && !this.mayGive(v, kind, id)) this.refuse(v, kind, id, 'give');
    const was = access.ownerOf(kind, id);
    if (was === (to ?? undefined)) return this.read(v, kind, id);
    const next = to ? this.mustHaveDecks(to) : undefined;
    if (next && !was && access.grants(kind, id)?.song)
      throw badRequest('Songs belong to Booth. They cannot be given to a person.', ACCOUNT_CODES.boothsOwn);
    // Giving away one's own keeps a way back in; an admin moves things for someone who is not asked.
    const keep = v.kind === 'person' && was === v.id;
    const from = was ? (this.user(was)?.name ?? 'someone who is gone') : 'the church';
    this.change(
      by,
      { what: 'owner', about: `a ${thing(kind)}: from ${from} to ${next?.name ?? 'the church'}` },
      () => access.give(kind, id, to, keep),
    );
    return this.read(v, kind, id);
  }

  /** Give it to another owner: the owner, or for the church's whoever looks after Booth. */
  private mayGive(v: Viewer, kind: Shared, id: string): boolean {
    const { access } = this.lib;
    if (access.mayShare(v, kind, id) !== 'share') return false;
    return access.church(kind, id)
      ? v.kind === 'all' || (v.kind === 'person' && (v.admin || v.booth !== 'none'))
      : access.may(v, kind, id, 'own');
  }

  private exists(kind: Shared, id: string): boolean {
    return kind === 'folder' ? this.lib.folders.has(id) : this.lib.presentations.has(id);
  }

  /**
   * The change and its row in the access log are one step; then whoever it concerns is told. The write lock is taken first:
   * a change that reads the whole folder before it writes would fail when a sign-in is written meanwhile. `fn` answers with
   * the item when its owner has something new to read about it: their own access is the same, so they would hear nothing.
   */
  private change(
    by: Asker,
    log: AccessLogEntry,
    fn: () => { kind: Shared; id: string } | undefined | void,
  ): void {
    const { lib } = this;
    const news = writeTx(lib.db, () => {
      const item = fn();
      logAccess(lib.db, { by: by.principal, ip: by.ip, ...log });
      return item;
    });
    const entity = news && (news.kind === 'folder' ? lib.folders : lib.presentations).get(news.id);
    lib.emit(entity ? [{ ...news!, rev: entity.rev, entity }] : []);
  }

  /** Not theirs to share or give: 404 when they may not see it, else why not. */
  private refuse(v: Viewer, kind: Shared, id: string, what: 'share' | 'give'): never {
    this.lib.access.need(v, kind, id, 'view');
    if (v.kind === 'pin')
      throw new HttpError(
        403,
        ACCOUNT_CODES.needsAccount,
        `Sign in with your own account to ${what} this ${thing(kind)}.`,
      );
    const church = this.lib.access.church(kind, id);
    throw new HttpError(
      403,
      ACCOUNT_CODES.notOwner,
      what === 'share'
        ? `Only someone who can edit this ${thing(kind)} in Decks can share it.`
        : church
          ? `This ${thing(kind)} belongs to the church. An admin or someone with Booth can give it.`
          : `Only the owner can give this ${thing(kind)}.`,
    );
  }

  private fromFolder(v: Viewer, kind: Shared, w: ShareWith, folder: string): never {
    const name = this.lib.access.level(v, 'folder', folder) ? this.lib.folders.get(folder)?.name : undefined;
    throw conflictOf(
      ACCOUNT_CODES.fromFolder,
      `${this.nameOf(w)} has this through ${
        name === undefined ? 'the folder it is in' : `the folder "${name}"`
      }. Change it on that folder, or move this ${thing(kind)} out of it.`,
      name === undefined ? undefined : { folder: { id: folder, name } },
    );
  }

  // ---- moving ----
  /** GET …/move: who gains and who loses if it goes into the folder `to` (undefined: into none), for whoever may do it. */
  moveEffect(v: Viewer, kind: Shared, id: string, to: string | undefined): MoveEffect {
    const { access } = this.lib;
    access.needMove(v, kind, id, to);
    if (kind === 'folder' && to !== undefined && access.folderInside(to, id))
      throw badRequest('A folder cannot go into itself.', 'into_itself');
    const was = access.grants(kind, id) ?? {};
    const then = access.grantsIn(kind, id, to);
    const named = access.mayShare(v, kind, id) === 'share';
    return {
      gains: this.gainers(was, then, 'can now edit', named),
      loses: this.gainers(then, was, 'can still view', named),
      ...(was.booth && !then.booth ? { playlists: this.playlistsWith(kind, id, true) } : {}),
    };
  }

  /** Who has more by `b` than by `a`; `partly`: what is said of someone who has it by both, but less by `a`. */
  private gainers(a: Grants, b: Grants, partly: string, named: boolean): string[] {
    type Can = string | undefined;
    const say = (name: string, x: Can, y: Can): string[] =>
      !x && y ? [name] : x === 'view' && y && y !== 'view' ? [`${name} (${partly})`] : [];
    const list = (
      kind: 'user' | 'team',
      of: Record<string, unknown> | undefined,
      can: (id: string) => [Can, Can],
    ) =>
      Object.keys(of ?? {})
        .flatMap((id) => say(this.nameOf({ kind, id }), ...can(id)))
        .sort((m, n) => m.localeCompare(n));
    const inTeam = (g: Grants, t: string) => (g.everyone === 'edit' ? 'edit' : (g.teams?.[t] ?? g.everyone));
    const teams = list('team', b.teams, (t) => [inTeam(a, t), inTeam(b, t)]);
    // Someone may have it another way, by a team or in Booth: the rule says what they really gain.
    const people = list('user', b.users, (u) => {
      const who = this.asViewer(u);
      return who ? [levelOf(who, a), levelOf(who, b)] : [undefined, undefined];
    });
    const count = (n: number, one: string, many: string) =>
      n ? [n === 1 ? `1 ${one}` : `${n} ${many}`] : [];
    return [
      ...say('Booth', a.booth, b.booth),
      ...say('Everyone in Decks', a.everyone, b.everyone),
      ...(named
        ? [...teams, ...people]
        : [...count(teams.length, 'team', 'teams'), ...count(people.length, 'person', 'people')]),
    ];
  }

  /** GET /decks/news */
  news(v: Viewer, full: boolean): FileNews[] {
    return v.kind === 'person' ? fileNews(this.lib, v, (w) => this.nameOf(w), full) : [];
  }

  // ---- "Your decks" and handing over ----
  /**
   * GET /decks/mine: what a person may open in Decks and Booth cannot use yet, the newest first: their own decks, and those
   * somebody shares with them, with whether they can share it on or whom to ask. The church's are not among them: whoever is in Booth shares those.
   */
  mine(v: Viewer): OwnDeckRow[] {
    // Without Decks they are not theirs to open or share (`levelOf`), so there is nothing to offer.
    if (v.kind !== 'person' || !v.decks) return [];
    const row = this.lib.db.prepare(
      `SELECT id, title, updated_at AS updatedAt FROM presentations WHERE id = ? AND archived = 0`,
    );
    const { access } = this.lib;
    const others = [...(access.visible(v, 'presentation', 'decks') ?? [])].flatMap(([id, a]) =>
      a.owner?.name && !a.mine && !a.booth
        ? [{ id, owner: a.owner.name, ...(a.share ? { may: true as const } : {}) }]
        : [],
    );
    return [...access.ownNotInBooth(v.id).map((id) => ({ id })), ...others]
      .flatMap((d) => {
        const r = row.get(d.id) as OwnDeckRow | undefined;
        return r ? [{ ...r, ...d }] : [];
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** POST /people/:id/hand-over (an admin): everything of one person, suspended or not, becomes another's. */
  handOver(by: Asker, from: string, to: string): HandOverRes {
    const { lib } = this;
    const giver = this.user(from);
    if (!giver) throw notFound('This person no longer exists.');
    if (from === to) throw badRequest('Choose someone else to hand the files to.', ACCOUNT_CODES.noTarget);
    const next = this.mustHaveDecks(to);
    const n = writeTx(lib.db, () => {
      const moved = lib.access.handOver(from, to);
      lib.access.notePeople([from, to]);
      logAccess(lib.db, {
        by: by.principal,
        ip: by.ip,
        what: 'hand_over',
        about: `from ${giver.name} to ${next.name}: ${moved.decks} ${moved.decks === 1 ? 'deck' : 'decks'}, ${moved.folders} ${moved.folders === 1 ? 'folder' : 'folders'}, ${moved.media} ${moved.media === 1 ? 'image or clip' : 'images and clips'}`,
      });
      return moved;
    });
    // Not told deck by deck (thousands of them, each in full, to every browser): both read the library again.
    lib.accessChanged({ reload: [from, to] });
    return n;
  }
}

const conflictOf = (code: string, message: string, extra?: Record<string, unknown>) =>
  new HttpError(409, code, message, extra);
