/**
 * Who may open what (design/34 §4 and §6): the one rule, and the records it reads.
 *
 * - `levelOf(viewer, grants)` is the whole rule: what a viewer may do with an item, from the item's grants. Pure, so the
 *   live process applies it to the grants the library process put on a change, without a rule of its own.
 * - `AccessStore` reads and writes the records (owners, shares, teams, what each deck names) and answers for one item, for a
 *   list, and for a file.
 *
 * Closed unless opened: an item without records is nobody's, a file nothing visible names is not there, and a viewer who
 * may not see an item gets the same 404 as for one that never was. A hub without accounts has the viewer `all`.
 */
import type { Presentation } from '@ordo/domain';
import type { BoothLevel, ItemAccess, ItemLevel, OrdoApp, ShareCan, ShareWith } from '@ordo/protocol';
import type Database from 'better-sqlite3';
import type { DB } from './db.ts';
import { NEEDS_FORMAT, NOT_PRIVATE, PLACES_FORMAT, PRIVATE_FORMAT, writeTx } from './db.ts';
import { logAccess } from './accesslog.ts';
import { gone, HttpError } from './errors.ts';
import type { Logger } from 'pino';
import type { Principal } from './auth.ts';
import type { AccountsConfig } from './config.ts';
import { type Maker, makerScope } from './reqctx.ts';

/** The kinds of item that have an owner. A `job` belongs to whoever started it; it cannot be shared. */
export type OwnedKind = 'presentation' | 'folder' | 'media' | 'job';

export type Viewer =
  /** No accounts on this hub, or the hub itself: everything. */
  | { kind: 'all' }
  /** Nobody signed in, or an output's token: nothing. */
  | { kind: 'none' }
  /** A PIN session, whichever PIN: what is shared with Booth or with everyone. */
  | { kind: 'pin' }
  | {
      kind: 'person';
      id: string;
      decks: boolean;
      booth: BoothLevel;
      admin: boolean;
      teams: string[];
      /** Those of `teams` this person manages. */
      manages?: string[];
    };

/**
 * Whose an item is, in `owners.user_id` and in `Grants.owner` (design/35): a person's id, `team:<id>`, or nothing: Booth's.
 * Pictures kept with a deck of Booth's are `team:booth`: media of nobody is the shared list. Told apart from a person's id by
 * its prefix, so that code that only knows people finds nobody by it.
 */
const TEAM = 'team:';
export const teamOwner = (team: string): string => `${TEAM}${team}`;
/** The team an owner is; undefined: a person, or Booth. */
export const teamOf = (owner: string | null | undefined): string | undefined =>
  owner?.startsWith(TEAM) ? owner.slice(TEAM.length) : undefined;
export const BOOTH_HELD = teamOwner('booth');
/** Is it a person's own (My decks)? */
export const isPersons = (owner: string | null | undefined): owner is string => !!owner && !teamOf(owner);

/**
 * An item's own shares and those of every folder above it, added up. Sent between the hub's processes with each change,
 * never to a client (`accessOf` is what a client gets).
 */
export type Grants = {
  /** Whose it is: a person, or a team (`teamOf`); absent: Booth's. */
  owner?: string;
  ownerName?: string;
  booth?: ShareCan;
  everyone?: ShareCan;
  users?: Record<string, ShareCan>;
  teams?: Record<string, ShareCan>;
  /** A song: Booth's to change; whoever has Decks may look at it, to copy it into a deck. */
  song?: true;
  /**
   * Media that stays with the decks that name it; `for` holds what each of those decks grants. A job has a `for` too: the
   * deck it works on, so that whoever has the deck can follow what is done to it, whoever asked.
   */
  held?: true;
  for?: Grants[];
};

const RANK: Record<ItemLevel, number> = { view: 1, edit: 2, team: 3, own: 4 };
export const atLeast = (have: ItemLevel | undefined, need: ItemLevel): boolean =>
  !!have && RANK[have] >= RANK[need];
const higher = <T extends ItemLevel>(a: T | undefined, b: T | undefined): T | undefined =>
  !a ? b : !b ? a : RANK[a] >= RANK[b] ? a : b;

/**
 * What a route needs of an item. `manage`: archive it, delete it into the trash and restore it: its owner, and the people of
 * the team it lives in (level `team`). `share`: say who has it, with links too: whoever may edit it in Decks (`sharesBy`).
 */
export type Need = ItemLevel | 'manage' | 'share';

/** May this viewer open Booth at all? */
export const mayBooth = (v: Viewer): boolean =>
  v.kind === 'all' || v.kind === 'pin' || (v.kind === 'person' && v.booth !== 'none');
/** May this viewer change what Booth has? Someone who only looks (`view`) may not, in either app. */
export const worksInBooth = (v: Viewer): boolean =>
  mayBooth(v) && !(v.kind === 'person' && v.booth === 'view');
/** May this viewer open Decks at all? */
export const mayDecks = (v: Viewer): boolean =>
  v.kind === 'all' || v.kind === 'pin' || (v.kind === 'person' && v.decks);

/**
 * What a viewer may do with an item. `app` narrows it to what that app lists: Booth only what is shared with Booth,
 * whoever is signed in (§4.4), Decks a song only to look at. Without it, everything the viewer may open anywhere.
 */
export function levelOf(v: Viewer, g: Grants | undefined, app?: OrdoApp): ItemLevel | undefined {
  if (v.kind === 'all') return 'own';
  if (v.kind === 'none' || !g) return undefined;
  // Songs are Booth's: only there are they changed, whatever folder shared with somebody one lies in. Whoever has Decks may
  // look at those Booth has, to copy them into a deck (design/31 §4.8). A person's song that Booth does not have (from
  // before that was refused) is theirs in Decks, and nobody else's.
  if (g.song) {
    const mine = v.kind === 'person' && g.owner === v.id;
    if (app === 'decks' ? !mine || !!g.booth : !mine && !mayBooth(v))
      return app !== 'booth' && g.booth && mayDecks(v) ? 'view' : undefined;
  }
  let best: ItemLevel | undefined;
  const admin = v.kind === 'person' && v.admin;
  const team = teamOf(g.owner);
  // What lives in Booth is for everybody who works there to keep, and for admins to give away; what is lent to it is only
  // lent. Whoever only looks at Booth sees both.
  if (mayBooth(v)) {
    if (!worksInBooth(v)) best = g.booth || g.owner === BOOTH_HELD ? 'view' : undefined;
    else if (g.owner === BOOTH_HELD) best = admin ? 'own' : 'team';
    else if (g.booth) best = !g.owner && !g.held && g.booth === 'edit' ? (admin ? 'own' : 'team') : g.booth;
  }
  if (app !== 'booth' && mayDecks(v)) {
    if (v.kind === 'person') {
      if (g.owner === v.id) return 'own';
      if (team && v.teams.includes(team))
        best = higher<ItemLevel>(best, admin || v.manages?.includes(team) ? 'own' : 'team');
      best = higher<ItemLevel>(best, g.users?.[v.id]);
      if (g.teams) for (const t of v.teams) best = higher<ItemLevel>(best, g.teams[t]);
    }
    best = higher<ItemLevel>(best, g.everyone);
  }
  // Admins are Booth's managers: one who may see a thing of Booth's looks after it.
  if (best && admin && !g.owner && !g.held) best = 'own';
  // Held media, and a job: whoever may open the deck may look at it.
  if (!best && g.for?.some((d) => levelOf(v, d.song && mayBooth(v) ? { ...d, song: undefined } : d, app)))
    best = 'view';
  return best;
}

/**
 * What a viewer may do about whom an item is shared with: `share` everything; `unbooth` only take what is lent to Booth out
 * of it, which whoever is in Booth may, with a PIN too (§4.4); undefined: nothing. Whoever may edit it shares it, as long as
 * it is theirs to edit in Decks: what a person only lends to Booth is not Booth's to pass on. What lives in Booth is also an
 * admin's and a person's with Booth, and so is a song.
 */
export function sharesBy(v: Viewer, g: Grants | undefined): 'share' | 'unbooth' | undefined {
  if (v.kind === 'all') return 'share';
  const can = levelOf(v, g);
  if (!g || !can) return undefined;
  if (v.kind === 'person') {
    if (g.owner ? atLeast(can, 'team') : v.admin || worksInBooth(v)) return 'share';
    if (!g.song && atLeast(levelOf(v, { ...g, booth: undefined }), 'edit')) return 'share';
  }
  return g.owner && g.booth && worksInBooth(v) ? 'unbooth' : undefined;
}

/**
 * Is this deck in sight only because Booth has it, for someone who only looks at Booth? Its notes and comments are then
 * between those who made it: a musician reads the words, not what the pastor wrote beside them. A song's notes are for
 * whoever plays it.
 */
export const onlyLooks = (v: Viewer, g: Grants | undefined): boolean =>
  v.kind === 'person' &&
  v.booth === 'view' &&
  !g?.song &&
  levelOf(v, g) === 'view' &&
  !levelOf({ ...v, booth: 'none' }, g);
/** A deck as such a person gets it. */
export const withoutNotes = (p: Presentation): Presentation =>
  p.sections.some((s) => s.slides.some((x) => x.notes !== undefined))
    ? {
        ...p,
        sections: p.sections.map((s) => ({
          ...s,
          slides: s.slides.map(({ notes: _, ...x }) => x),
        })),
      }
    : p;

/** Who a principal is to the rule, on a hub that checks access. */
export function viewerOf(p: Principal | null): Viewer {
  if (p?.kind !== 'session') return { kind: 'none' };
  if (!p.person) return { kind: 'pin' };
  const { id, decks, booth, admin, teams } = p.person;
  return {
    kind: 'person',
    id,
    decks,
    booth,
    admin,
    teams: teams.map((t) => t.id),
    manages: teams.filter((t) => t.manager).map((t) => t.id),
  };
}

/**
 * Whose the things a session makes are (`Maker`): a person's in Decks are their own and private, whatever is made in
 * Booth is Booth's, and what a PIN makes in Decks is Booth's and everyone's, as before accounts. What goes into a folder is
 * whose the folder is (`AccessStore.made`).
 */
export function makerOf(p: Principal | null, app: OrdoApp | undefined): Maker {
  const person = p?.kind === 'session' ? p.person : undefined;
  if (person?.decks && !(app === 'booth' && (person.booth === 'prepare' || person.booth === 'run')))
    return { owner: person.id, booth: false, everyone: false };
  return { owner: null, booth: true, everyone: !person && app === 'decks' };
}

/** What the item is to a viewer, as it goes to their browser; undefined: they may not know it is there. */
export function accessOf(v: Viewer, g: Grants | undefined, app?: OrdoApp): ItemAccess | undefined {
  const can = levelOf(v, g, app);
  if (!can || !g) return can ? { can } : undefined;
  const mine = v.kind === 'person' && g.owner === v.id;
  const teams = v.kind === 'person' && g.teams ? v.teams.filter((t) => g.teams![t]) : [];
  const ours = atLeast(can, 'team');
  return {
    can,
    ...(g.owner ? { owner: { id: g.owner, name: g.ownerName ?? '' } } : {}),
    ...(mine ? { mine: true as const } : {}),
    ...((can === 'edit' || can === 'team') && sharesBy(v, g) === 'share' ? { share: true as const } : {}),
    ...(g.booth ? { booth: g.booth } : {}),
    ...(g.everyone ? { everyone: g.everyone } : {}),
    ...(teams.length ? { teams } : {}),
    ...((mine || ours) && (g.users || g.teams) ? { shared: true as const } : {}),
    ...(g.held ? { held: true as const } : {}),
  };
}

/** Does `now` give everyone at least what `was` gave? (Then nobody has to be told that they lost something.) */
export function coversGrants(now: Grants, was: Grants): boolean {
  const at = (a?: ShareCan, b?: ShareCan) => !b || atLeast(a, b);
  // In Decks a song is only looked at, by everyone: whoever had more loses it, or, once it is slides again, all of it.
  if (now.song && !was.song) return false;
  if (was.song && was.booth && !now.song && !now.everyone) return false;
  if (was.owner !== now.owner && was.owner && !now.users?.[was.owner]) return false;
  if (!at(now.booth, was.booth) || !at(now.everyone, was.everyone)) return false;
  for (const k of ['users', 'teams'] as const)
    for (const [id, can] of Object.entries(was[k] ?? {})) if (!at(now[k]?.[id], can)) return false;
  const seen = new Set((now.for ?? []).map((g) => JSON.stringify(g)));
  return (was.for ?? []).every((g) => seen.has(JSON.stringify(g)));
}

/** Media of the shared list: Booth's to manage, everyone's to use. */
const SHARED_MEDIA: Grants = { booth: 'edit', everyone: 'view' };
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
/** The deck a job works on. */
const deckIn = (payload: unknown): string | undefined => {
  const deck = (payload as { presentationId?: unknown } | null)?.presentationId;
  return typeof deck === 'string' ? deck : undefined;
};
const HEX64 = /^[0-9a-f]{64}$/;
/** How long a file someone uploaded counts as theirs to name in a deck. */
const UPLOAD_MS = 24 * 3600_000;
const UPLOADS_MAX = 20_000;
const GONE_KEPT = 5000;

type Statement = Database.Statement<unknown[], unknown>;
type OwnerRow = { user_id: string | null; name: string | null };
type ShareRowDb = { with_kind: string; with_id: string; can: ShareCan };
export type Share = { with: ShareWith; can: ShareCan };
/** What the grants of an item are read from: the tables one row at a time, or all of them at once for a list. */
type Records = {
  owner(kind: OwnedKind, id: string): OwnerRow | undefined;
  shares(kind: OwnedKind, id: string): Share[];
  folderOf(kind: OwnedKind, id: string): string | undefined;
  song(deck: string): boolean;
  decksNaming(media: string): string[];
  deckOf(job: string): string | undefined;
};
const shareOf = (r: ShareRowDb): Share => ({
  with:
    r.with_kind === 'user' || r.with_kind === 'team'
      ? { kind: r.with_kind, id: r.with_id }
      : { kind: r.with_kind as 'booth' | 'everyone' },
  can: r.can,
});
/**
 * Whose access changed with a batch of library changes, for the open sockets (library process -> live process, on the
 * same ordered channel as the changes). `reload`: people whose Decks, Booth, admin or teams changed: their sockets are
 * closed with `BYE_ACCESS`, and their apps read who they are and the whole library again. `end`: sessions that were
 * ended, and people whose sessions all were (a suspension): closed with `unauthorized`.
 */
export type AccessNotice = { reload?: string[]; end?: { sessions?: string[]; people?: string[] } };

/** An item's row as the trash and an undone move keep it: whose it is and its own shares. */
export type ItemRecord = { owner: string | null; shares: Share[] };

export type ChangedItem = { kind: OwnedKind; id: string; grants: Grants; was: Grants };

export class AccessStore {
  /**
   * Whether access is checked at all. Without accounts every viewer is `all` and nothing here refuses, unless the library
   * already holds private decks (accounts were on once): then PINs go on getting only what is shared (fail closed).
   */
  readonly on: boolean;
  private db: DB;
  /** What items granted before a change that is not announced yet (`remember`, `drain`). */
  private before = new Map<string, Grants>();
  /** Files each person just sent: proof that they have them, before a deck names them. */
  private uploads = new Map<string, number>();
  private mediaFiles?: { of: Map<string, Set<string>>; by: Map<string, string[]> };
  /** Media whose files are read again before `mediaFiles` is used. */
  private mediaChanged = new Set<string>();
  private fontFiles?: { all: Set<string>; decks: Map<string, Set<string>> };

  constructor(db: DB, accounts: boolean) {
    this.db = db;
    this.on = accounts || this.marked();
  }

  /** Who a request is from. An output's token opens no item: what outputs may fetch is not decided here. */
  viewer(p: Principal | null): Viewer {
    if (!this.on) return { kind: 'all' };
    return viewerOf(p);
  }

  /** Statements are parsed once: a snapshot asks the same few thousands of times. */
  private stmts = new Map<string, Statement>();
  private q(sql: string): Statement {
    let st = this.stmts.get(sql);
    if (!st) this.stmts.set(sql, (st = this.db.prepare(sql) as Statement));
    return st;
  }

  // ---- records ----
  private rows: Records = {
    owner: (kind, id) =>
      this.q(
        `SELECT o.user_id AS user_id, coalesce(u.name, (SELECT t.name FROM teams t WHERE 'team:' || t.id = o.user_id)) AS name
           FROM owners o LEFT JOIN users u ON u.id = o.user_id
         WHERE o.kind = ? AND o.id = ?`,
      ).get(kind, id) as OwnerRow | undefined,
    shares: (kind, id) =>
      (
        this.q(`SELECT with_kind, with_id, can FROM shares WHERE kind = ? AND id = ? ORDER BY rowid`).all(
          kind,
          id,
        ) as ShareRowDb[]
      ).map(shareOf),
    folderOf: (kind, id) => {
      const r = (
        kind === 'presentation'
          ? this.q(`SELECT folder_id AS f FROM presentations WHERE id = ?`).get(id)
          : kind === 'folder'
            ? this.q(`SELECT json_extract(json, '$.parentId') AS f FROM folders WHERE id = ?`).get(id)
            : undefined
      ) as { f: string | null } | undefined;
      return r?.f ?? undefined;
    },
    song: (deck) =>
      (this.q(`SELECT kind FROM presentations WHERE id = ?`).get(deck) as { kind: string } | undefined)
        ?.kind === 'song',
    decksNaming: (media) => this.decksNaming(media),
    deckOf: (job) =>
      (
        this.q(`SELECT json_extract(payload, '$.presentationId') AS d FROM jobs WHERE id = ?`).get(job) as
          | { d: string | null }
          | undefined
      )?.d ?? undefined,
  };

  /** Every record at once, for a list. */
  private all(): Records {
    const by = <T>(rows: T[], key: (r: T) => string) => new Map(rows.map((r) => [key(r), r]));
    const names = new Map(
      (
        this.q(`SELECT id, name FROM users UNION ALL SELECT 'team:' || id, name FROM teams`).all() as {
          id: string;
          name: string;
        }[]
      ).map((r) => [r.id, r.name]),
    );
    const owners = by(
      this.q(`SELECT kind, id, user_id FROM owners`).all() as {
        kind: string;
        id: string;
        user_id: string | null;
      }[],
      (r) => `${r.kind}:${r.id}`,
    );
    const shares = new Map<string, Share[]>();
    for (const r of this.q(
      `SELECT kind, id, with_kind, with_id, can FROM shares ORDER BY rowid`,
    ).all() as (ShareRowDb & {
      kind: string;
      id: string;
    })[]) {
      const k = `${r.kind}:${r.id}`;
      const list = shares.get(k);
      if (list) list.push(shareOf(r));
      else shares.set(k, [shareOf(r)]);
    }
    const decks = by(
      this.q(`SELECT id, folder_id AS f, kind FROM presentations`).all() as {
        id: string;
        f: string | null;
        kind: string;
      }[],
      (r) => r.id,
    );
    const folders = by(
      this.q(`SELECT id, json_extract(json, '$.parentId') AS f FROM folders`).all() as {
        id: string;
        f: string | null;
      }[],
      (r) => r.id,
    );
    const naming = new Map<string, string[]>();
    for (const r of this.q(
      `SELECT n.what AS what, n.deck AS deck FROM deck_names n JOIN owners o ON o.kind = 'media' AND o.id = n.what
       WHERE n.now = 1 AND o.user_id IS NOT NULL`,
    ).all() as { what: string; deck: string }[])
      naming.set(r.what, [...(naming.get(r.what) ?? []), r.deck]);
    return {
      owner: (kind, id) => {
        const o = owners.get(`${kind}:${id}`);
        return o && { user_id: o.user_id, name: o.user_id ? (names.get(o.user_id) ?? null) : null };
      },
      shares: (kind, id) => shares.get(`${kind}:${id}`) ?? [],
      folderOf: (kind, id) =>
        (kind === 'presentation' ? decks.get(id)?.f : kind === 'folder' ? folders.get(id)?.f : undefined) ??
        undefined,
      song: (deck) => decks.get(deck)?.kind === 'song',
      decksNaming: (media) => naming.get(media) ?? [],
      deckOf: this.rows.deckOf,
    };
  }

  sharesOf(kind: OwnedKind, id: string): Share[] {
    return this.rows.shares(kind, id);
  }
  /** The folder a deck or folder is in. */
  folderOf(kind: OwnedKind, id: string): string | undefined {
    return this.rows.folderOf(kind, id);
  }

  /**
   * What an item grants: its own shares and its folders' (§4.2). A folder's owner may change what others put in it. What
   * lives in Booth is always Booth's to edit. No owner row: undefined, which grants nothing to anyone.
   */
  grants(kind: OwnedKind, id: string, from: Records = this.rows): Grants | undefined {
    const o = from.owner(kind, id);
    if (!o) return undefined;
    const g: Grants = {};
    if (o.user_id) {
      g.owner = o.user_id;
      g.ownerName = o.name ?? '';
    }
    if (kind === 'media') {
      if (!o.user_id) return { ...SHARED_MEDIA };
      g.held = true;
      const decks = from
        .decksNaming(id)
        .map((d) => this.grants('presentation', d, from))
        .filter((d) => !!d);
      if (decks.length) g.for = decks;
      return g;
    }
    if (kind === 'job') {
      // A job on a deck is the deck owner's, whoever asked for it, and is seen for as long as the deck is.
      const deck = from.deckOf(id);
      const d = deck ? this.grants('presentation', deck, from) : undefined;
      if (d) return { ...(d.owner ? { owner: d.owner, ownerName: d.ownerName } : {}), for: [d] };
    }
    const add = (k: OwnedKind, i: string) => {
      for (const s of from.shares(k, i)) {
        if (s.with.kind === 'booth') g.booth = higher(g.booth, s.can);
        else if (s.with.kind === 'everyone') g.everyone = higher(g.everyone, s.can);
        else {
          const who = s.with.kind === 'user' ? 'users' : 'teams';
          g[who] = { ...g[who], [s.with.id]: higher(g[who]?.[s.with.id], s.can)! };
        }
      }
    };
    add(kind, id);
    if (kind === 'job') return g;
    if (!o.user_id) g.booth = 'edit';
    if (kind === 'presentation' && from.song(id)) g.song = true;
    for (const f of this.above(kind, id, from)) {
      add('folder', f.id);
      if (f.owner === g.owner || (!f.owner && !g.owner)) continue;
      // Until `Places.settle` or a move puts it right: nothing in a team's folder is somebody else's.
      const team = teamOf(f.owner);
      if (team) g.teams = { ...g.teams, [team]: 'edit' };
      else if (f.owner) g.users = { ...g.users, [f.owner]: 'edit' };
      else g.booth = 'edit';
    }
    return g;
  }

  /** The folders above an item, nearest first. One that is gone, or has no records, gives nothing; a loop ends. */
  private above(
    kind: OwnedKind,
    id: string,
    from: Records = this.rows,
  ): { id: string; owner: string | null }[] {
    const out: { id: string; owner: string | null }[] = [];
    const seen = new Set([kind === 'folder' ? id : '']);
    for (let f = from.folderOf(kind, id); f && !seen.has(f); f = from.folderOf('folder', f)) {
      seen.add(f);
      const o = from.owner('folder', f);
      if (o) out.push({ id: f, owner: o.user_id });
    }
    return out;
  }

  level(v: Viewer, kind: OwnedKind, id: string, app?: OrdoApp): ItemLevel | undefined {
    return v.kind === 'all' ? 'own' : levelOf(v, this.grants(kind, id), app);
  }

  /**
   * Which of the decks a running service holds this viewer is told of: those in sight, but a song only in Booth. That
   * everyone may copy a song does not tell them what is sung.
   */
  toldInService(v: Viewer, decks: readonly string[]): string[] {
    return decks.filter((id) => {
      const g = this.grants('presentation', id);
      return v.kind === 'all' || (!!levelOf(v, g) && (!g?.song || mayBooth(v)));
    });
  }

  /** `need` as a question. */
  may(v: Viewer, kind: OwnedKind, id: string, need: Need): boolean {
    if (need === 'share' && this.mayPass(v, kind, id)) return true;
    return atLeast(this.level(v, kind, id), levelFor(need));
  }

  /** May they edit it and say who else has it (`sharesBy`)? */
  private mayPass(v: Viewer, kind: OwnedKind, id: string): boolean {
    const g = this.grants(kind, id);
    return atLeast(levelOf(v, g), 'edit') && sharesBy(v, g) === 'share';
  }

  /** Throws unless the viewer may do this with the item: 404 when they may not see it, 403 when they may only look. */
  need(v: Viewer, kind: OwnedKind, id: string, need: Need): void {
    if (v.kind === 'all') return;
    const have = this.level(v, kind, id);
    if (!have) throw gone(kind === 'media' ? 'media item' : kind);
    const level = levelFor(need);
    if (atLeast(have, level) || (need === 'share' && this.mayPass(v, kind, id))) return;
    if (need === 'share')
      throw new HttpError(403, 'not_owner', 'Only someone who can edit this in Decks can share it.');
    if (level === 'own' || level === 'team')
      throw new HttpError(403, 'not_owner', this.whoCan(kind, id, level));
    throw new HttpError(403, 'view_only', 'You can look at this but not change it. You can make a copy.');
  }

  /** Who may do what this viewer may not, in words. */
  private whoCan(kind: OwnedKind, id: string, level: 'team' | 'own'): string {
    const o = this.rows.owner(kind, id);
    if (isPersons(o?.user_id)) return 'Only the owner can do this. You can make a copy.';
    const where = o?.name ?? 'Booth';
    if (level === 'team')
      return `This belongs to ${where}, and only its people can do this. You can make a copy.`;
    return o?.user_id && o.user_id !== BOOTH_HELD
      ? `This belongs to ${where}. Only its managers can do this. You can make a copy.`
      : 'This belongs to Booth. Only an admin can do this. You can make a copy.';
  }

  /** Throws unless the viewer may put something into this folder. A folder they may not see is not there. */
  needFolder(v: Viewer, folder: string): void {
    if (v.kind === 'all') return;
    const have = this.level(v, 'folder', folder);
    if (!have) throw new HttpError(404, 'no_folder', 'This folder no longer exists. Choose another one.');
    if (!atLeast(have, 'edit'))
      throw new HttpError(403, 'view_only', 'You can look at this folder but not put anything into it.');
  }

  /** `needFolder` as a question. */
  mayAdd(v: Viewer, folder: string): boolean {
    return atLeast(this.level(v, 'folder', folder), 'edit');
  }

  /** The same of whoever makes something now (`makerScope`): a job that ran for minutes asks again as it ends. */
  makerMayAdd(folder: string): boolean {
    if (!this.on) return true;
    const { owner } = this.maker();
    // Into the team's own folders: what is made for a team stays there.
    if (teamOf(owner)) return this.rows.owner('folder', folder)?.user_id === owner;
    const v: Viewer | undefined = owner ? this.person(owner) : { kind: 'pin' };
    return !!v && this.mayAdd(v, folder);
  }

  /**
   * Where a move takes a deck or folder and whose it is then (design/35 §4); throws unless the viewer may do it. To a folder,
   * or to the top of a place: `mine`, `booth` or a team's id; to neither: out of its folder, in the place it lives in.
   *
   * - Within My decks a folder shares what is in it, so a move is a change of who has it: the owner's, and theirs who may
   *   share it and both folders.
   * - Within a team, or Booth: its people.
   * - Into a team: only what is one's own, by somebody who is in it. Out of a team: its managers.
   */
  planMove(
    v: Viewer,
    kind: 'presentation' | 'folder',
    id: string,
    to: MoveTo,
  ): { owner: string | null; folder?: string } {
    const was = this.rows.owner(kind, id)?.user_id ?? null;
    const folder = to.folder || undefined;
    if (v.kind === 'all') return { owner: was, folder };
    this.need(v, kind, id, 'edit');
    const me = v.kind === 'person' ? v.id : undefined;
    let owner: string | null;
    if (folder !== undefined) {
      this.needFolder(v, folder);
      const f = this.rows.owner('folder', folder)?.user_id ?? null;
      owner = !isPersons(f) ? f : isPersons(was) ? was : (me ?? null);
      if (isPersons(f) && owner === null && was === null)
        throw new HttpError(403, 'not_owner', 'Sign in with your own account to move this out of Booth.');
    } else if (to.place === undefined) owner = was;
    else if (to.place === 'booth') owner = null;
    else if (to.place === 'mine') {
      if (!me) throw new HttpError(403, 'not_owner', 'Sign in with your own account to do this.');
      owner = me;
    } else owner = teamOwner(to.place);

    if (owner === was) {
      if (atLeast(this.level(v, kind, id), 'team')) return { owner, folder };
      if (!isPersons(was)) this.need(v, kind, id, 'manage');
      if (!this.mayPass(v, kind, id))
        throw new HttpError(403, 'not_owner', 'Only someone who can edit this in Decks can move it.');
      const from = this.folderOf(kind, id);
      // A folder that is gone holds nothing back.
      for (const f of [from, folder])
        if (f !== undefined && this.rows.owner('folder', f) && !this.mayPass(v, 'folder', f))
          throw new HttpError(
            403,
            'view_only',
            f === from
              ? 'You cannot change the folder this is in, so you cannot take it out of there.'
              : 'You can look at this folder but not put anything into it.',
          );
      return { owner, folder };
    }
    if (isPersons(was) ? was !== me : !atLeast(this.level(v, kind, id), 'own'))
      throw new HttpError(403, 'not_owner', this.whoCan(kind, id, 'own'));
    if (kind === 'presentation' && this.rows.song(id))
      throw new HttpError(400, 'songs_are_booths', 'Songs belong to Booth, so this one stays there.');
    const team = teamOf(owner);
    if (team && !this.q(`SELECT 1 FROM teams WHERE id = ?`).get(team))
      throw new HttpError(404, 'no_folder', 'This team is not there any more. Choose another place.');
    if (team && !(v.kind === 'person' && v.teams.includes(team)))
      throw new HttpError(403, 'not_owner', 'Only somebody in this team can move things there.');
    if (owner === null && !worksInBooth(v))
      throw new HttpError(
        403,
        'not_owner',
        'Only somebody with Booth can move things there. You can share it.',
      );
    return { owner, folder };
  }

  /** Booth's own item, or shared media: nobody else's. */
  church(kind: OwnedKind, id: string): boolean {
    const o = this.rows.owner(kind, id);
    return !!o && !o.user_id;
  }
  ownerOf(kind: OwnedKind, id: string): string | undefined {
    return this.rows.owner(kind, id)?.user_id ?? undefined;
  }
  /** Who owns how much, for People: numbers, never which. Whoever owns nothing is not in it. */
  owned(): Map<string, { files: number; media: number }> {
    const rows = this.q(
      `SELECT user_id AS id, SUM(kind <> 'media') AS files, SUM(kind = 'media') AS media FROM owners
         WHERE user_id IS NOT NULL AND user_id NOT LIKE 'team:%' AND kind <> 'job'
           AND NOT (kind = 'media' AND id IN (SELECT id FROM (${this.stayers}))) GROUP BY user_id`,
    ).all() as { id: string; files: number; media: number }[];
    return new Map(rows.map(({ id, files, media }) => [id, { files, media }]));
  }
  /** Is the deck shared with Booth (itself or by its folder)? What a playlist may hold and Go live may take. */
  inBooth(deck: string): boolean {
    return !this.on || !!this.grants('presentation', deck)?.booth;
  }

  // ---- lists ----
  /** Every item of a kind this viewer may see in an app, with what it is to them. `undefined`: all, unfiltered. */
  visible(v: Viewer, kind: OwnedKind, app?: OrdoApp): Map<string, ItemAccess> | undefined {
    if (v.kind === 'all') return undefined;
    const out = new Map<string, ItemAccess>();
    if (v.kind === 'none') return out;
    const from = this.all();
    for (const { id } of this.q(`SELECT id FROM owners WHERE kind = ?`).all(kind) as { id: string }[]) {
      const a = accessOf(v, this.grants(kind, id, from), app);
      if (a) out.set(id, a);
    }
    return out;
  }

  // ---- making, sharing, deleting ----
  /** The maker for what is being made now (see `makerScope`). */
  private maker(): Maker {
    if (!this.on) return { owner: null, booth: true, everyone: true };
    const m = makerScope.getStore();
    if (!m) throw new Error('an item was made outside a request (no maker): refusing to guess whose it is');
    return m;
  }

  /**
   * Records whose a new item is, in the transaction that makes it. What is made in a folder of a team or of Booth is theirs,
   * and what Booth makes in a folder lent to it is whose the folder is. Songs are always Booth's, and never shared with all
   * of Decks.
   */
  made(kind: OwnedKind, id: string, song = false, m: Maker = this.maker()): void {
    let owner = m.owner;
    const f =
      !song && (kind === 'presentation' || kind === 'folder') ? this.rows.folderOf(kind, id) : undefined;
    const lies = f !== undefined ? this.rows.owner('folder', f) : undefined;
    if (lies && (!isPersons(lies.user_id) || !isPersons(owner))) owner = lies.user_id;
    if (owner !== m.owner) m = { owner, booth: !owner, everyone: false };
    this.q(`INSERT OR REPLACE INTO owners (kind, id, user_id) VALUES (?, ?, ?)`).run(kind, id, owner);
    this.q(`DELETE FROM shares WHERE kind = ? AND id = ?`).run(kind, id);
    this.q(`DELETE FROM gone_items WHERE kind = ? AND id = ?`).run(kind, id);
    if (kind !== 'media') {
      if (m.booth) this.putShare(kind, id, { kind: 'booth' }, 'edit');
      if (m.everyone && !song) this.putShare(kind, id, { kind: 'everyone' }, 'edit');
    }
    this.markPrivate(kind, id);
  }

  /**
   * The maker for a job as it runs, perhaps after a restart: of the deck it works on (what it adds to a person's deck is
   * that person's, whoever asked), else of whoever queued it.
   */
  jobMaker(job: string, payload: unknown): Maker | undefined {
    const deck = deckIn(payload);
    const m = (deck ? this.makerOf('presentation', deck) : undefined) ?? this.makerOf('job', job);
    // The church's job on a deck that is gone has no shares of its own (`madeJob`): what it makes is Booth's.
    return m && !m.owner && !m.everyone ? { ...m, booth: true } : m;
  }

  /** Whose a new job is: the deck's it works on, else of whoever's request or job queued it. */
  madeJob(job: string, payload: unknown): void {
    const deck = deckIn(payload);
    const o = deck ? this.rows.owner('presentation', deck) : undefined;
    this.made('job', job, false, o && { owner: o.user_id, booth: false, everyone: false });
  }

  /**
   * May media that is stored already stand for the same bytes sent again? Only the shared list's, or the maker's own:
   * another person's says that they have the file, and goes when they delete it.
   */
  mayReuse(media: string): boolean {
    if (!this.on) return true;
    const o = this.rows.owner('media', media);
    return !!o && (!o.user_id || o.user_id === this.maker().owner);
  }

  /** Is this media the maker's own to change, not only to use: a person's import leaves the shared list as it is. */
  ownedByMaker(media: string): boolean {
    return !this.on || (this.ownerOf('media', media) ?? null) === this.maker().owner;
  }

  /** Who made a stored item, as a maker again. */
  makerOf(kind: OwnedKind, id: string): Maker | undefined {
    const o = this.rows.owner(kind, id);
    if (!o) return undefined;
    const s = this.sharesOf(kind, id);
    return {
      owner: o.user_id,
      booth: s.some((x) => x.with.kind === 'booth'),
      everyone: s.some((x) => x.with.kind === 'everyone'),
    };
  }

  private putShare(kind: OwnedKind, id: string, w: ShareWith, can: ShareCan): void {
    this.q(
      `INSERT INTO shares (kind, id, with_kind, with_id, can) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (kind, id, with_kind, with_id) DO UPDATE SET can = excluded.can`,
    ).run(kind, id, w.kind, 'id' in w ? w.id : '', can);
  }

  /** Add, change or (`null`) end one share. The caller checked who may, and announces it (`remember`, `drain`). */
  share(kind: 'presentation' | 'folder', id: string, w: ShareWith, can: ShareCan | null): void {
    this.rememberTree(kind, id);
    if (can) this.putShare(kind, id, w, can);
    else
      this.q(`DELETE FROM shares WHERE kind = ? AND id = ? AND with_kind = ? AND with_id = ?`).run(
        kind,
        id,
        w.kind,
        'id' in w ? w.id : '',
      );
    this.markPrivate(kind, id);
  }

  /**
   * A deck becomes a song, in the transaction that saves it: Booth has it by a share of its own from now on, as much as it
   * had. Songs are listed in Booth only, so one that Booth had by its folder would be lost with the folder.
   */
  becameSong(id: string): void {
    const g = this.grants('presentation', id);
    if (!g || this.sharesOf('presentation', id).some((s) => s.with.kind === 'booth')) return;
    const can = g.booth ?? (g.owner ? undefined : 'edit');
    if (can) this.putShare('presentation', id, { kind: 'booth' }, can);
  }

  /** Give an item to a person, a team, or Booth (`null`); its shares stay, but that with whoever has it now. */
  setOwner(kind: OwnedKind, id: string, to: string | null): void {
    if (kind === 'presentation' || kind === 'folder') this.rememberTree(kind, id);
    else this.remember(kind, id);
    this.q(`UPDATE owners SET user_id = ? WHERE kind = ? AND id = ?`).run(to, kind, id);
    const team = teamOf(to);
    if (kind !== 'media' && team)
      this.q(`DELETE FROM shares WHERE kind = ? AND id = ? AND with_kind = 'team' AND with_id = ?`).run(
        kind,
        id,
        team,
      );
    this.markPrivate(kind, id);
  }

  /** Whose an item is and its own shares, to be put back as they were (`putRecord`). */
  record(kind: OwnedKind, id: string): ItemRecord | undefined {
    const o = this.rows.owner(kind, id);
    return o && { owner: o.user_id, shares: this.rows.shares(kind, id) };
  }
  /** Puts it back; a share with somebody who is gone meanwhile is left out. */
  putRecord(kind: 'presentation' | 'folder', id: string, r: ItemRecord): void {
    this.rememberTree(kind, id);
    this.q(`INSERT OR REPLACE INTO owners (kind, id, user_id) VALUES (?, ?, ?)`).run(kind, id, r.owner);
    this.q(`DELETE FROM shares WHERE kind = ? AND id = ?`).run(kind, id);
    this.q(`DELETE FROM gone_items WHERE kind = ? AND id = ?`).run(kind, id);
    for (const s of r.shares) {
      const there =
        !('id' in s.with) ||
        this.q(`SELECT 1 FROM ${s.with.kind === 'team' ? 'teams' : 'users'} WHERE id = ?`).get(s.with.id);
      if (there) this.putShare(kind, id, s.with, s.can);
    }
    this.markPrivate(kind, id);
  }

  /** A media item is out of the trash, whose it was. */
  mediaBack(id: string, owner: string | null): void {
    this.q(`INSERT OR REPLACE INTO owners (kind, id, user_id) VALUES ('media', ?, ?)`).run(id, owner);
    this.q(`DELETE FROM gone_items WHERE kind = 'media' AND id = ?`).run(id);
    this.forgetFiles('media', id);
    this.markPrivate('media', id);
  }

  /** What lies directly in a folder, with whose it is. */
  inFolder(
    folder: string,
  ): { kind: 'presentation' | 'folder'; id: string; owner: string | null; song: boolean }[] {
    return this.q(
      `SELECT x.kind AS kind, x.id AS id, x.song AS song, o.user_id AS owner FROM
         (SELECT 'folder' AS kind, id, 0 AS song FROM folders WHERE json_extract(json, '$.parentId') = ?1
          UNION ALL SELECT 'presentation', id, kind = 'song' FROM presentations WHERE folder_id = ?1) x
         JOIN owners o ON o.kind = x.kind AND o.id = x.id ORDER BY x.kind, x.id`,
    )
      .all({ 1: folder })
      .map((r) => {
        const row = r as { kind: 'presentation' | 'folder'; id: string; owner: string | null; song: number };
        return { ...row, song: row.song === 1 };
      });
  }

  /** Everything a team (or a person, or `null`: Booth) owns, but its media, jobs and Booth's songs. */
  livesIn(owner: string | null): { kind: 'presentation' | 'folder'; id: string }[] {
    return this.q(
      `SELECT kind, id FROM owners WHERE user_id IS ? AND kind IN ('presentation','folder')
         AND NOT (kind = 'presentation' AND EXISTS (SELECT 1 FROM presentations p WHERE p.id = owners.id AND p.kind = 'song'))
       ORDER BY kind, id`,
    ).all(owner) as { kind: 'presentation' | 'folder'; id: string }[];
  }

  /** Items that lie in a folder of somebody else's place: in a team's or Booth's, or theirs in a person's. */
  misplaced(): { kind: 'presentation' | 'folder'; id: string }[] {
    return this.q(
      `SELECT x.kind AS kind, x.id AS id FROM
         (SELECT 'folder' AS kind, id, json_extract(json, '$.parentId') AS f FROM folders
          UNION ALL SELECT 'presentation', id, folder_id FROM presentations WHERE kind <> 'song') x
         JOIN owners o ON o.kind = x.kind AND o.id = x.id
         JOIN owners p ON p.kind = 'folder' AND p.id = x.f
        WHERE o.user_id IS NOT p.user_id
          AND (coalesce(o.user_id, 'team:') LIKE 'team:%' OR coalesce(p.user_id, 'team:') LIKE 'team:%')`,
    ).all() as { kind: 'presentation' | 'folder'; id: string }[];
  }

  /**
   * Pictures kept with a deck go where the deck goes, unless a deck that lives elsewhere names them too (`was`: only those of
   * this owner).
   */
  heldFollow(deck: string, was?: string | null): { id: string; owner: string }[] {
    const o = this.rows.owner('presentation', deck);
    if (!o) return [];
    const to = o.user_id ?? BOOTH_HELD;
    const from = was === null ? BOOTH_HELD : was;
    const out: { id: string; owner: string }[] = [];
    for (const m of this.heldNamed(deck)) {
      const has = this.ownerOf('media', m)!;
      if (has === to || (from !== undefined && has !== from)) continue;
      if (
        this.decksNaming(m, false).some((d) => {
          const other = d === deck ? undefined : this.rows.owner('presentation', d);
          return other && other.user_id !== o.user_id;
        })
      )
        continue;
      this.setOwner('media', m, to);
      out.push({ id: m, owner: has });
    }
    return out;
  }

  /**
   * Pictures a person put on decks of teams and Booth, and that no other deck shows. They are the person's while they are
   * here, and stay with those decks when they go: nobody has to hand them over (design/35 §3).
   */
  private readonly stayers =
    `SELECT o.id AS id, o.user_id AS owner, MIN(coalesce(d.user_id, 'team:booth')) AS stays
      FROM owners o JOIN deck_names n ON n.what = o.id AND n.now = 1
      JOIN owners d ON d.kind = 'presentation' AND d.id = n.deck
     WHERE o.kind = 'media' AND o.user_id IS NOT NULL AND o.user_id NOT LIKE 'team:%'
     GROUP BY o.id HAVING SUM(coalesce(d.user_id, 'team:booth') NOT LIKE 'team:%') = 0`;
  private leaveBehind(person: string): void {
    for (const m of this.q(`SELECT id, stays FROM (${this.stayers}) WHERE owner = ?`).all(person) as {
      id: string;
      stays: string;
    }[])
      this.setOwner('media', m.id, m.stays);
  }

  // ---- the Share window, moving, handing over ----
  /** What a viewer may do about whom an item is shared with (`sharesBy`). */
  mayShare(v: Viewer, kind: 'presentation' | 'folder', id: string): 'share' | 'unbooth' | undefined {
    return sharesBy(v, this.grants(kind, id));
  }

  /** Every share an item has, its own first, then what each folder above gives, a folder's owner included. */
  shareRows(kind: 'presentation' | 'folder', id: string): (Share & { folder?: string })[] {
    const owner = this.ownerOf(kind, id);
    return [
      ...this.rows.shares(kind, id),
      ...this.above(kind, id).flatMap((f) =>
        [
          ...(f.owner ? [{ with: { kind: 'user' as const, id: f.owner }, can: 'edit' as const }] : []),
          ...this.rows.shares('folder', f.id),
        ]
          .filter((s) => s.with.kind !== 'user' || s.with.id !== owner)
          .map((s) => ({ ...s, folder: f.id })),
      ),
    ];
  }

  /** What an item would grant in another folder (undefined: in none), as somebody else's. */
  grantsIn(
    kind: 'presentation' | 'folder',
    id: string,
    folder: string | undefined,
    owner: string | null = this.rows.owner(kind, id)?.user_id ?? null,
  ): Grants {
    const here = (k: OwnedKind, i: string) => k === kind && i === id;
    const folderOf = (k: OwnedKind, i: string) => (here(k, i) ? folder : this.rows.folderOf(k, i));
    const ownerOf = (k: OwnedKind, i: string) =>
      here(k, i) ? { user_id: owner, name: null } : this.rows.owner(k, i);
    // What gave Booth its own decks goes with them out of it.
    const was = this.rows.owner(kind, id)?.user_id ?? null;
    const shares = (k: OwnedKind, i: string) => {
      const all = this.rows.shares(k, i);
      return here(k, i) && was === null && owner !== null ? all.filter((s) => s.with.kind !== 'booth') : all;
    };
    return this.grants(kind, id, { ...this.rows, folderOf, owner: ownerOf, shares }) ?? {};
  }

  /** Is this folder the other one, or somewhere inside it? */
  folderInside(folder: string, other: string): boolean {
    return folder === other || this.above('folder', folder).some((f) => f.id === other);
  }

  /** The decks in a folder and in the folders inside it. */
  decksIn(folder: string): string[] {
    return (
      this.q(
        `WITH RECURSIVE f(id) AS (SELECT ? UNION SELECT c.id FROM folders c JOIN f ON json_extract(c.json, '$.parentId') = f.id)
           SELECT p.id AS id FROM presentations p JOIN f ON p.folder_id = f.id`,
      ).all(folder) as { id: string }[]
    ).map((r) => r.id);
  }

  /** A person's own decks that Booth cannot use, for "Your decks". */
  ownNotInBooth(person: string): string[] {
    const from = this.all();
    return (
      this.q(`SELECT id FROM owners WHERE user_id = ? AND kind = 'presentation'`).all(person) as {
        id: string;
      }[]
    )
      .map((r) => r.id)
      .filter((id) => !this.grants('presentation', id, from)?.booth);
  }

  /**
   * An item goes to another person, a team, or Booth (`null`), with the pictures kept with it. `keep`: whoever had it may
   * still edit it (given away), else it leaves them (moved). Folders: `Places` takes what is in them along.
   */
  give(
    kind: 'presentation' | 'folder',
    id: string,
    to: string | null,
    keep = false,
  ): { id: string; owner: string }[] {
    const was = this.rows.owner(kind, id)?.user_id ?? null;
    if (was === to) return [];
    this.setOwner(kind, id, to);
    if (to === null) this.share(kind, id, { kind: 'booth' }, 'edit');
    else {
      if (was === null && !keep) this.share(kind, id, { kind: 'booth' }, null);
      if (isPersons(to)) this.share(kind, id, { kind: 'user', id: to }, null);
    }
    const team = teamOf(was);
    if (keep && was)
      this.share(kind, id, team ? { kind: 'team', id: team } : { kind: 'user', id: was }, 'edit');
    return kind === 'presentation' ? this.heldFollow(id, was) : [];
  }

  /**
   * Everything one person owns becomes another's, their jobs too (a deck on its way). There may be thousands, so what each
   * item granted is not remembered: the caller reloads both people (`Library.accessChanged`). Everyone else keeps what
   * they had, and sees the former owner's name until they next read the library in full.
   */
  handOver(from: string, to: string): { decks: number; folders: number; media: number } {
    const move = (kind: OwnedKind) =>
      this.q(`UPDATE owners SET user_id = ? WHERE user_id = ? AND kind = ?`).run(to, from, kind).changes;
    this.leaveBehind(from);
    const n = { decks: move('presentation'), folders: move('folder'), media: move('media') };
    move('job');
    this.q(`UPDATE trash SET place = ? WHERE place = ?`).run(to, from);
    this.q(`UPDATE trash_items SET owner = ? WHERE owner = ?`).run(to, from);
    // A share with the owner says nothing; left behind, it would come back when they give the item away.
    this.q(
      `DELETE FROM shares WHERE with_kind = 'user' AND with_id = ?
         AND EXISTS (SELECT 1 FROM owners o WHERE o.kind = shares.kind AND o.id = shares.id AND o.user_id = ?)`,
    ).run(to, to);
    return n;
  }

  /**
   * A team is deleted: its shares go. Call it before its members' rows go: it returns who was in it, for
   * `Library.accessChanged({ reload })`. No item is left without anyone: a person's has its owner, and the church's is
   * always shared with Booth or everyone.
   */
  dropTeam(id: string): string[] {
    this.rememberSharesWith('team', id);
    this.q(`DELETE FROM shares WHERE with_kind = 'team' AND with_id = ?`).run(id);
    return (
      this.q(`SELECT user_id AS id FROM team_members WHERE team_id = ?`).all(id) as { id: string }[]
    ).map((r) => r.id);
  }

  /** Before the shares with a team or person go: whoever owns these items hears that they are not shared any more. */
  private rememberSharesWith(who: 'team' | 'user', id: string): void {
    const rows = this.q(
      `SELECT kind, id FROM shares WHERE with_kind = ? AND with_id = ? AND kind IN ('presentation','folder')`,
    ).all(who, id) as { kind: 'presentation' | 'folder'; id: string }[];
    for (const r of rows) this.rememberTree(r.kind, r.id);
  }

  /** A person is removed: what others shared with them goes. Refused while they own anything: hand it over first. */
  dropPerson(id: string): void {
    this.leaveBehind(id);
    if (this.q(`SELECT 1 FROM owners WHERE user_id = ? AND kind <> 'job' LIMIT 1`).get(id))
      throw new HttpError(
        409,
        'has_files',
        'This person still has decks, folders, or images. Transfer them to someone else first.',
      );
    this.rememberSharesWith('user', id);
    this.q(`DELETE FROM shares WHERE with_kind = 'user' AND with_id = ?`).run(id);
    // Nor by what others have in the trash.
    this.q(
      `UPDATE trash_items SET shares = (SELECT json_group_array(json(s.value)) FROM json_each(shares) s
          WHERE json_extract(s.value, '$.with.id') IS NOT ?1) WHERE instr(shares, ?1) > 0`,
    ).run({ 1: id });
    // An import of theirs still on its way fails, for good: its row says so, or the next start would find it without an owner
    // and give it to the church (`adopt`). Work on a deck or picture that is there goes on: it is somebody else's by now.
    this.q(
      `UPDATE jobs SET state = 'failed', error = 'Whoever started this no longer has an account.', updated_at = ?
         WHERE state IN ('queued','running') AND id IN (SELECT id FROM owners WHERE user_id = ? AND kind = 'job')
           AND json_extract(payload, '$.presentationId') IS NULL AND json_extract(payload, '$.mediaId') IS NULL`,
    ).run(new Date().toISOString(), id);
    this.q(`DELETE FROM owners WHERE user_id = ? AND kind = 'job'`).run(id);
  }

  /**
   * An item is deleted: its records go, and what it granted is kept so that those who had it can be told. `trashed`: what the
   * deck names is kept too, for when it is restored; without an owner's row it opens nothing.
   */
  gone(kind: OwnedKind, id: string, trashed = false): void {
    const g = this.grants(kind, id);
    if (kind === 'presentation') for (const m of this.heldNamed(id)) this.remember('media', m);
    if (kind === 'folder') this.rememberTree(kind, id);
    if (g && this.on && kind !== 'job') {
      this.q(`INSERT OR REPLACE INTO gone_items (kind, id, grants, at) VALUES (?, ?, ?, ?)`).run(
        kind,
        id,
        JSON.stringify(g),
        Date.now(),
      );
      this.q(
        // Never a folder's: whoever made one with its id could open what was in it (`mayMakeAs`).
        `DELETE FROM gone_items WHERE kind <> 'folder' AND rowid NOT IN
           (SELECT rowid FROM gone_items WHERE kind <> 'folder' ORDER BY rowid DESC LIMIT ?)`,
      ).run(GONE_KEPT);
    }
    for (const t of ['owners', 'shares']) this.q(`DELETE FROM ${t} WHERE kind = ? AND id = ?`).run(kind, id);
    if (kind === 'presentation' && !trashed) {
      this.forgetNames(id);
    }
  }

  /** What a deck names, once it is deleted for good. */
  forgetNames(deck: string): void {
    this.q(`DELETE FROM deck_names WHERE deck = ?`).run(deck);
    this.q(`DELETE FROM deck_names_done WHERE deck = ?`).run(deck);
  }

  /** The ids of deleted decks, folders and media this viewer never had. */
  goneHidden(v: Viewer): string[] {
    return (this.q(`SELECT id, grants FROM gone_items`).all() as { id: string; grants: string }[])
      .filter((r) => !levelOf(v, JSON.parse(r.grants) as Grants))
      .map((r) => r.id);
  }

  /** What a deleted item granted, for telling exactly those who could see it. */
  goneGrants(kind: OwnedKind, id: string): Grants | undefined {
    const r = this.q(`SELECT grants FROM gone_items WHERE kind = ? AND id = ?`).get(kind, id) as
      | { grants: string }
      | undefined;
    return r ? (JSON.parse(r.grants) as Grants) : undefined;
  }

  /** Whether Booth may read what a past service has of a deck: it has the deck, or had it as its own when it was deleted. */
  wasBooths(deck: string): boolean {
    if (!this.on) return true;
    if (this.grants('presentation', deck)) return this.inBooth(deck);
    const g = this.goneGrants('presentation', deck);
    return !!g?.booth && !g.owner;
  }

  // ---- telling who gains and who loses ----
  private key = (kind: OwnedKind, id: string) => `${kind}:${id}`;

  /** Note what an item grants now, before something that may change it. */
  remember(kind: OwnedKind, id: string): void {
    if (!this.on) return;
    const k = this.key(kind, id);
    const was = this.before.get(k) ?? this.grants(kind, id) ?? {};
    this.before.set(k, was);
    this.note(kind, id, was);
  }
  private note(kind: OwnedKind | 'person', id: string, was: Grants): void {
    this.q(`INSERT OR IGNORE INTO access_untold (kind, id, was) VALUES (?, ?, ?)`).run(
      kind,
      id,
      JSON.stringify(was),
    );
  }
  /** These people are told to read everything again after this change (`Library.accessChanged`). In its transaction. */
  notePeople(ids: readonly string[]): void {
    if (this.on) for (const id of ids) this.note('person', id, {});
  }
  /**
   * All of it has been told. In the transaction of the library's next sequence number. Not while something missed waits to
   * be told (`takeMissed`): what the start itself says must not cross it out.
   */
  told(): void {
    if (this.on && !this.missed?.length) this.q(`DELETE FROM access_untold`).run();
  }
  /** What an earlier process did not come to tell, read at the start (`settle`). */
  private missed?: { kind: OwnedKind | 'person'; id: string; was: string }[];
  /** Takes it up again: its items are told by the next `drain`. Answers whose apps read again, or undefined: nothing was missed. */
  takeMissed(): string[] | undefined {
    const rows = this.missed;
    this.missed = undefined;
    if (!rows?.length) return undefined;
    for (const r of rows)
      if (r.kind !== 'person') this.before.set(this.key(r.kind, r.id), JSON.parse(r.was) as Grants);
    return rows.filter((r) => r.kind === 'person').map((r) => r.id);
  }

  /** The same for everything that follows a deck's or folder's shares: folders inside, decks, the media they hold. */
  rememberTree(kind: 'presentation' | 'folder', id: string, seen = new Set<string>()): void {
    if (!this.on || seen.has(this.key(kind, id))) return;
    seen.add(this.key(kind, id));
    if (kind === 'presentation') for (const m of this.heldNamed(id)) this.remember('media', m);
    this.remember(kind, id);
    if (kind !== 'folder') return;
    const q = (sql: string) => this.q(sql).all(id) as { id: string }[];
    for (const f of q(`SELECT id FROM folders WHERE json_extract(json, '$.parentId') = ?`))
      this.rememberTree('folder', f.id, seen);
    for (const p of q(`SELECT id FROM presentations WHERE folder_id = ?`))
      this.rememberTree('presentation', p.id, seen);
  }

  /** What changed for anyone since `remember`, and forgets it. Someone losing something ends every stored `since`. */
  drain(): ChangedItem[] {
    if (!this.before.size) return [];
    const out: ChangedItem[] = [];
    let lost = false;
    for (const [k, was] of this.before) {
      const i = k.indexOf(':');
      const kind = k.slice(0, i) as OwnedKind;
      const id = k.slice(i + 1);
      const grants = this.grants(kind, id);
      // Gone meanwhile: its own deletion is told.
      if (!grants || JSON.stringify(grants) === JSON.stringify(was)) continue;
      if (!coversGrants(grants, was)) lost = true;
      this.markPrivate(kind, id, grants);
      out.push({ kind, id, grants, was });
    }
    this.before.clear();
    if (lost) this.bump();
    return out;
  }

  /** Someone's place in the rule when no request of theirs is there; undefined: gone or suspended. */
  person(id: string): Viewer | undefined {
    const u = this.q(`SELECT decks, booth, admin FROM users WHERE id = ? AND state = 'active'`).get(id) as
      | { decks: number; booth: string; admin: number }
      | undefined;
    if (!u) return undefined;
    const teams = this.q(
      `SELECT m.team_id AS id, coalesce(r.manager, 0) AS manager FROM team_members m
         LEFT JOIN team_roles r ON r.team_id = m.team_id AND r.user_id = m.user_id WHERE m.user_id = ?`,
    ).all(id) as { id: string; manager: number }[];
    return {
      kind: 'person',
      id,
      decks: u.decks === 1 || u.admin === 1,
      booth: u.booth === 'run' || u.booth === 'prepare' || u.booth === 'view' ? u.booth : 'none',
      admin: u.admin === 1,
      teams: teams.map((t) => t.id),
      manages: teams.filter((t) => t.manager === 1).map((t) => t.id),
    };
  }

  /**
   * A copy of the library older than this sequence is not brought up to date by changes: it may hold what its reader has
   * lost since (`Library.changesSince`).
   */
  since(): number {
    const r = this.q(`SELECT value FROM meta WHERE key = 'access_seq'`).get() as
      | { value: string }
      | undefined;
    return r ? Number(r.value) : 0;
  }
  /** From the next library sequence on (called before the change is announced). */
  bump(): void {
    this.q(
      `INSERT OR REPLACE INTO meta (key, value) VALUES
         ('access_seq', COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'library_seq'), 0) + 1)`,
    ).run();
  }

  // ---- what decks name: media and files ----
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

  /** A saved deck: what it names now, and that it once named what it no longer does (its history still shows it). */
  recordNames(deck: string, rev: number, json: string): void {
    if (!this.on) return;
    const names = JSON.stringify([...this.namesIn(json)]);
    // Media kept with this deck, before and after: who may see them follows who may see the decks that name them.
    for (const r of this.q(
      `SELECT id FROM owners WHERE kind = 'media' AND user_id IS NOT NULL AND id IN
         (SELECT what FROM deck_names WHERE deck = ? AND now = 1 UNION SELECT value FROM json_each(?))`,
    ).all(deck, names) as { id: string }[])
      this.remember('media', r.id);
    this.q(`UPDATE deck_names SET now = 0 WHERE deck = ? AND now = 1`).run(deck);
    this.q(
      `INSERT INTO deck_names (deck, what, now) SELECT ?, value, 1 FROM json_each(?) WHERE true
         ON CONFLICT (deck, what) DO UPDATE SET now = 1`,
    ).run(deck, names);
    this.q(`INSERT OR REPLACE INTO deck_names_done (deck, rev) VALUES (?, ?)`).run(deck, rev);
  }

  private decksNaming(what: string, now = true): string[] {
    return (
      this.q(`SELECT deck FROM deck_names WHERE what = ?${now ? ' AND now = 1' : ''}`).all(what) as {
        deck: string;
      }[]
    ).map((r) => r.deck);
  }

  /** Media kept with their decks (not in the shared list) that this deck names now; `once`: or named in an older version. */
  heldNamed(deck: string, once = false): string[] {
    return (
      this.q(
        `SELECT n.what AS id FROM deck_names n JOIN owners o ON o.kind = 'media' AND o.id = n.what
           WHERE n.deck = ?${once ? '' : ' AND n.now = 1'} AND o.user_id IS NOT NULL`,
      ).all(deck) as { id: string }[]
    ).map((r) => r.id);
  }

  /**
   * What a save would name that this person may not see: a deck may not become a way to open it. What the deck named
   * before is its own (someone who edits a shared deck does not lose its pictures).
   */
  mayNotName(v: Viewer, json: string, deck?: string): string[] {
    if (v.kind === 'all') return [];
    const had = this.namedBy(deck);
    const gone = this.q(
      `SELECT value AS v FROM json_each(?) WHERE EXISTS (SELECT 1 FROM gone_items WHERE kind = 'media' AND id = value)`,
    ).all(JSON.stringify([...stringsIn(json)])) as { v: string }[];
    return [...new Set([...this.namesIn(json), ...gone.map((r) => r.v)])].filter(
      (n) => !had.has(n) && !(HEX64.test(n) ? this.mayOpenFile(v, n) : this.mayNameMedia(v, n)),
    );
  }

  /** Everything a deck names or once named. */
  private namedBy(deck: string | undefined): Set<string> {
    if (!deck) return new Set();
    const rows = this.q(`SELECT what FROM deck_names WHERE deck = ?`).all(deck) as { what: string }[];
    return new Set(rows.map((r) => r.what));
  }

  /** Media in sight, itself or in an older version of a deck in sight. Deleted media counts as what it was. */
  private mayNameMedia(v: Viewer, id: string): boolean {
    return (
      !!levelOf(v, this.grants('media', id) ?? this.goneGrants('media', id)) ||
      this.decksNaming(id, false).some((d) => this.level(v, 'presentation', d))
    );
  }

  /** Those of these files that this viewer may not name in this deck (`mayNotName`, for a save's slide files). */
  mayNotOpen(v: Viewer, files: readonly string[], deck?: string): string[] {
    if (v.kind === 'all' || !files.length) return [];
    const had = this.namedBy(deck);
    return [...new Set(files)].filter((h) => !had.has(h) && !this.mayOpenFile(v, h));
  }

  /**
   * May this viewer make a new item with this id? One that was used is taken for good, except for whoever could have
   * deleted it (undoing that brings it back): the answer to anyone else is the same as for one that is still there. A
   * folder's id is nobody's while something still says it lies in that folder: its maker could open all of it.
   */
  mayMakeAs(v: Viewer, kind: OwnedKind, id: string): boolean {
    // With accounts or without: what is in the trash could not come back (design/40 §6).
    if (this.q(`SELECT 1 FROM trash_items WHERE kind = ? AND id = ?`).get(kind, id)) return false;
    if (v.kind === 'all') return true;
    if (this.rows.owner(kind, id)) return false;
    if (
      kind === 'folder' &&
      this.q(
        `SELECT 1 FROM presentations WHERE folder_id = ?
           UNION ALL SELECT 1 FROM folders WHERE json_extract(json, '$.parentId') = ? LIMIT 1`,
      ).get(id, id)
    )
      return false;
    const was = this.goneGrants(kind, id);
    return !was || atLeast(levelOf(v, was), 'team');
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

  /** May this viewer open a content file? Only when something they may see names it, or they sent it themselves. */
  mayOpenFile(v: Viewer, hash: string, now = Date.now()): boolean {
    if (v.kind === 'all') return true;
    if (v.kind === 'none') return false;
    const sent = this.uploads.get(`${v.kind === 'person' ? v.id : ''}:${hash}`);
    if (sent !== undefined && now - sent < UPLOAD_MS) return true;
    const fonts = this.fonts();
    if (fonts.all.has(hash)) return true;
    for (const m of this.filesOfMedia().get(hash) ?? []) {
      if (this.level(v, 'media', m)) return true;
      // An older version of a deck shows media it no longer names.
      for (const d of this.decksNaming(m, false)) if (this.level(v, 'presentation', d)) return true;
    }
    const decks = new Set([...(fonts.decks.get(hash) ?? []), ...this.decksNaming(hash, false)]);
    // Older versions too, also those saved before names were recorded: `file_refs` has every version's slide files, but
    // not the pages of their heads.
    for (const r of this.q(
      `SELECT presentation_id AS id FROM prerenders WHERE hash = ?1
         UNION SELECT presentation_id FROM file_refs WHERE hash = ?1
         UNION SELECT r.presentation_id FROM slide_head_pages p JOIN file_refs r ON r.hash = p.head WHERE p.page = ?1`,
    ).all({ 1: hash }) as { id: string }[])
      decks.add(r.id);
    for (const d of decks) if (this.level(v, 'presentation', d)) return true;
    return false;
  }

  /** Media or fonts changed: what files they have is read again, when it is next asked (the change may be undone). */
  forgetFiles(kind: 'media' | 'font', id?: string): void {
    if (kind === 'font') this.fontFiles = undefined;
    else if (id === undefined) this.mediaFiles = undefined;
    else if (this.on) this.mediaChanged.add(id);
  }

  private filesOfMedia(): Map<string, Set<string>> {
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

  private fonts(): { all: Set<string>; decks: Map<string, Set<string>> } {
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

  // ---- the start of the library ----
  /**
   * Whose everything is that has no record yet: on the first start with these tables, and after an older build ran. All
   * of it is the church's (§7 "Moving over"): decks and folders shared with everyone and Booth, songs with Booth. Never
   * once the library holds private decks: then a missing record is a fault, and stays closed. Returns how many are left.
   * An import still waiting is the church's too; a job on a deck needs no record of its own to run (`jobMaker`).
   */
  adopt(): number {
    const tables = [
      ['presentation', 'presentations'],
      ['folder', 'folders'],
      ['media', 'media'],
    ] as const;
    let left = 0;
    writeTx(this.db, () => {
      const marked = this.marked();
      for (const [kind, table] of tables) {
        const ids = this.q(
          `SELECT id${kind === 'presentation' ? ', kind AS k' : ''} FROM ${table} t
             WHERE NOT EXISTS (SELECT 1 FROM owners o WHERE o.kind = ? AND o.id = t.id)`,
        ).all(kind) as { id: string; k?: string }[];
        if (marked) left += ids.length;
        else
          for (const r of ids)
            this.made(kind, r.id, r.k === 'song', { owner: null, booth: true, everyone: true });
      }
      if (marked) return;
      for (const r of this.q(
        `SELECT id FROM jobs j WHERE state IN ('queued','running') AND json_extract(payload, '$.presentationId') IS NULL
           AND NOT EXISTS (SELECT 1 FROM owners o WHERE o.kind = 'job' AND o.id = j.id)`,
      ).all() as { id: string }[])
        this.made('job', r.id, false, { owner: null, booth: true, everyone: true });
    });
    return left;
  }

  /**
   * Puts right what an earlier build, or a stop at the wrong moment, left behind: songs that no list shows, and private
   * things in a library without the mark. After `indexNames`: pictures are shared by the decks that name them.
   */
  settle(): void {
    if (!this.on) return;
    writeTx(this.db, () => {
      this.missed = this.q(`SELECT kind, id, was FROM access_untold`).all() as NonNullable<
        AccessStore['missed']
      >;
      let found = this.missed.length > 0;
      for (const { id } of this.q(
        `SELECT p.id AS id FROM presentations p WHERE p.kind = 'song' AND NOT EXISTS
           (SELECT 1 FROM shares s WHERE s.kind = 'presentation' AND s.id = p.id AND s.with_kind = 'booth')`,
      ).all() as { id: string }[]) {
        const had = this.inBooth(id);
        this.becameSong(id);
        found ||= !had && this.inBooth(id);
      }
      // What nobody owned lives in Booth (design/35 §7): it is Booth's to edit, also what only everyone had until now.
      const booths = this.q(
        `INSERT INTO shares (kind, id, with_kind, with_id, can)
           SELECT kind, id, 'booth', '', 'edit' FROM owners WHERE user_id IS NULL AND kind IN ('presentation','folder')
         ON CONFLICT (kind, id, with_kind, with_id) DO UPDATE SET can = 'edit' WHERE can <> 'edit'`,
      ).run().changes;
      if (booths)
        logAccess(this.db, {
          what: 'moved_to_booth',
          about: `${booths === 1 ? '1 deck or folder that nobody owned belongs' : `${booths} decks and folders that nobody owned belong`} to Booth now`,
        });
      found ||= booths > 0;
      // 0.21.0 kept songs from Decks: what a page there has of the library is without them.
      found ||= !!this.q(
        `SELECT 1 FROM presentations WHERE kind = 'song' AND NOT EXISTS (SELECT 1 FROM meta WHERE key = 'songs_in_decks')`,
      ).get();
      this.q(`INSERT OR IGNORE INTO meta (key, value) VALUES ('songs_in_decks', '1')`).run();
      // Nobody was told: whoever asks for changes reads everything.
      if (found) this.bump();
      if (this.marked()) return;
      const from = this.all();
      for (const o of this.q(
        `SELECT kind, id FROM owners WHERE user_id IS NOT NULL OR kind <> 'media'`,
      ).all() as {
        kind: OwnedKind;
        id: string;
      }[])
        this.markPrivate(o.kind, o.id, this.grants(o.kind, o.id, from));
    });
  }

  /** Decks whose names were not recorded at their current version (accounts were off, or an older build ran). */
  indexNames(): number {
    if (!this.on) return 0;
    const rows = this.q(
      `SELECT p.id AS id, p.rev AS rev FROM presentations p LEFT JOIN deck_names_done d ON d.deck = p.id
         WHERE d.rev IS NULL OR d.rev <> p.rev`,
    ).all() as { id: string; rev: number }[];
    const read = this.q(`SELECT json FROM presentations WHERE id = ?`);
    for (let i = 0; i < rows.length; i += 200)
      writeTx(this.db, () => {
        for (const r of rows.slice(i, i + 200))
          this.recordNames(r.id, r.rev, (read.get(r.id) as { json: string }).json);
      });
    return rows.length;
  }

  marked(): boolean {
    const has = (key: string) => !!this.q(`SELECT 1 FROM meta WHERE key = ?`).get(key);
    return has(NEEDS_FORMAT) && !has(NOT_PRIVATE);
  }

  /** The first item a PIN may not open: from now on an older build must not open this library (`refuseNewerDb`). */
  private markPrivate(kind: OwnedKind, id: string, g?: Grants): void {
    if (!this.on || kind === 'job') return;
    // A build that knows only people as owners would lose what is a team's.
    if (kind !== 'media' && teamOf(this.rows.owner(kind, id)?.user_id)) this.mark(PLACES_FORMAT);
    if (this.marked()) return;
    if (levelOf({ kind: 'pin' }, g ?? this.grants(kind, id))) return;
    this.mark(PRIVATE_FORMAT);
  }

  /** From now on only a build that knows this format opens the library. */
  mark(format: number): void {
    this.q(`DELETE FROM meta WHERE key = ?`).run(NOT_PRIVATE);
    this.q(
      `INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value
         WHERE CAST(value AS INTEGER) < CAST(excluded.value AS INTEGER)`,
    ).run({ 1: NEEDS_FORMAT, 2: String(format) });
  }
}

/** What each need takes at least (`share`: or `mayPass`). */
const levelFor = (need: Need): ItemLevel => (need === 'manage' || need === 'share' ? 'team' : need);

/** Where to: a folder, or the top of a place: `mine`, `booth`, or a team's id. */
export type MoveTo = { folder?: string; place?: string };

/** What a start says about accounts, once: a setting that is wrong, and a library that keeps access without them. */
export function logAccounts(
  accounts: AccountsConfig,
  lib: { access: AccessStore; unowned: number },
  log: Pick<Logger, 'info' | 'warn' | 'error'>,
): void {
  if (accounts.warning) log.warn({}, accounts.warning);
  if (accounts.on) log.info({ google: !!accounts.google }, 'accounts are on');
  else if (lib.access.on)
    log.warn(
      {},
      'this library has private decks but accounts are off: PINs open only what is shared with Booth or everyone, and nobody can sign in to their own decks',
    );
  if (lib.unowned)
    log.error({ items: lib.unowned }, 'decks, folders or media have no owner recorded; nobody can open them');
}
