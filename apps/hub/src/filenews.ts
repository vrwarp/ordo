/**
 * What an owner is told when somebody else changes who has their deck or folder (design/34 §4.2): whoever may edit it may
 * share and move it, nobody waits for the owner, and the owner can put it back. Kept until they say OK.
 */
import type { FileNews, FileNewsSeen, ShareCan, ShareWith } from '@ordo/protocol';
import { type Grants, isPersons, teamOf, type Viewer, worksInBooth } from './access.ts';
import { logAccess } from './accesslog.ts';
import type { Principal } from './auth.ts';
import type { DB } from './db.ts';
import type { Library } from './library.ts';

type LinkCan = NonNullable<NonNullable<FileNews['link']>['now']>;
type Item = { kind: 'presentation' | 'folder'; id: string };
type Row = Item & {
  about: string;
  was: string | null;
  now: string | null;
  by_name: string | null;
  at: number;
};

const KEY = 'kind = ? AND id = ? AND about = ?';

/** Does this person look after what `owner` has: their own, a team's they manage, or Booth's as an admin (design/35 §3)? */
function looksAfter(
  p: { id: string; admin: boolean; teams: { id: string; manager?: true }[] } | undefined,
  owner: string | null,
): boolean {
  if (!p) return false;
  if (isPersons(owner)) return p.id === owner;
  const team = teamOf(owner);
  return p.admin || (team !== undefined && p.teams.some((t) => t.id === team && t.manager));
}

/**
 * One change, in the transaction that makes it. The word of the owner, or of a manager of the team it lives in, settles it;
 * so does somebody who puts it back as it was. True: what they are told is another list now.
 */
export function noteChange(
  db: DB,
  by: Principal | null,
  { kind, id }: Item,
  about: string,
  was: string | null | undefined,
  now: string | null | undefined,
): boolean {
  const o = db.prepare(`SELECT user_id AS id FROM owners WHERE kind = ? AND id = ?`).get(kind, id) as
    | { id: string | null }
    | undefined;
  if (!o) return false;
  const person = by?.kind === 'session' ? by.person : undefined;
  const known = db.prepare(`SELECT was FROM file_news WHERE ${KEY}`).get(kind, id, about) as
    | Pick<Row, 'was'>
    | undefined;
  const first = known ? known.was : (was ?? null);
  if (looksAfter(person, o.id) || first === (now ?? null)) {
    return db.prepare(`DELETE FROM file_news WHERE ${KEY}`).run(kind, id, about).changes > 0;
  }
  db.prepare(
    `INSERT OR REPLACE INTO file_news (kind, id, about, was, now, by_name, at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(kind, id, about, first, now ?? null, person?.name ?? null, Date.now());
  return true;
}

/** Who has what lies in a folder through it, as far as `owner` does not have it anyway. */
function reach(lib: Library, folder: string | undefined, owner: string | undefined): string {
  const {
    owner: o,
    ownerName: _name,
    ...g
  }: Partial<Grants> = (folder && lib.access.grants('folder', folder)) || {};
  return JSON.stringify({ ...g, ...(o && o !== owner ? { owner: o } : {}) });
}

/**
 * A deck or folder went from one folder into another, or out of it. In the access log when it is another person's, and when
 * the two folders are not shared with the same people.
 */
export function noteMove(
  lib: Library,
  by: { principal: Principal | null; ip?: string },
  item: Item,
  from: string | undefined,
  to: string | undefined,
): void {
  if ((from || undefined) === (to || undefined)) return;
  const { db } = lib;
  // Its people sort what a team has as they like: that is no news to its managers.
  const owner = lib.access.ownerOf(item.kind, item.id) ?? null;
  if (!isPersons(owner)) return;
  noteChange(db, by.principal, item, 'folder', from || null, to || null);
  const o = db
    .prepare(
      `SELECT u.id AS id, u.name AS name FROM owners o JOIN users u ON u.id = o.user_id WHERE o.kind = ? AND o.id = ?`,
    )
    .get(item.kind, item.id) as { id: string; name: string } | undefined;
  const own = !!o && by.principal?.kind === 'session' && by.principal.person?.id === o.id;
  if ((own || !o) && reach(lib, from, o?.id) === reach(lib, to, o?.id)) return;
  logAccess(db, {
    by: by.principal,
    ip: by.ip,
    what: 'move',
    about: `a ${item.kind === 'folder' ? 'folder' : 'deck'} of ${own ? 'their own' : (o?.name ?? 'someone who is gone')}: ${to ? 'into another folder' : 'out of its folder'}`,
  });
}

const withOf = (about: string): ShareWith => {
  const i = about.indexOf(':');
  return i < 0
    ? { kind: about as 'booth' | 'everyone' }
    : { kind: about.slice(0, i) as 'user' | 'team', id: about.slice(i + 1) };
};

/** What such a link lets people do, as long as it stands (`Sharing.stands`). */
function linkNow(lib: Library, deck: string, id: string): boolean {
  const l = lib.db
    .prepare(
      `SELECT m.user_id AS maker FROM deck_links l LEFT JOIN link_makers m ON m.link_id = l.id
        WHERE l.id = ? AND l.presentation_id = ? AND l.expires_at > ?`,
    )
    .get(id, deck, Date.now()) as { maker: string | null } | undefined;
  const maker = l?.maker ? lib.access.person(l.maker) : undefined;
  return !!maker && lib.access.may(maker, 'presentation', deck, 'share');
}

/** The news of what somebody looks after, with `owners o`. */
const KEPT_BY = `(o.user_id = @me OR o.user_id IN (SELECT value FROM json_each(@places)) OR (o.user_id IS NULL AND @admin = 1))`;
const placesOf = (v: Extract<Viewer, { kind: 'person' }>): string =>
  JSON.stringify((v.admin ? v.teams : (v.manages ?? [])).map((t) => `team:${t}`));
const teamName = (lib: Library, owner: string): string | undefined =>
  (lib.db.prepare(`SELECT name FROM teams WHERE id = ?`).get(teamOf(owner)) as { name: string } | undefined)
    ?.name;

/** What the owner has not said OK to, the newest first. `full`: a session that may also change shares, links and folders. */
export function fileNews(
  lib: Library,
  v: Extract<Viewer, { kind: 'person' }>,
  nameOf: (w: ShareWith) => string,
  full: boolean,
): FileNews[] {
  const rows = lib.db
    .prepare(
      `SELECT n.*, o.user_id AS owner FROM file_news n JOIN owners o ON o.kind = n.kind AND o.id = n.id
        WHERE ${KEPT_BY} ORDER BY n.at DESC, n.id, n.about LIMIT 200`,
    )
    .all({ me: v.id, places: placesOf(v), admin: v.admin ? 1 : 0 }) as (Row & { owner: string | null })[];
  const there = (w: ShareWith) =>
    !('id' in w) ||
    !!lib.db.prepare(`SELECT 1 FROM ${w.kind === 'team' ? 'teams' : 'users'} WHERE id = ?`).get(w.id);
  const folder = (id: string | null) =>
    id === null
      ? undefined
      : lib.access.level(v, 'folder', id)
        ? { id, name: lib.folders.get(id)?.name }
        : {};
  return rows.flatMap((r): FileNews[] => {
    const name = r.kind === 'folder' ? lib.folders.get(r.id)?.name : lib.presentations.get(r.id)?.title;
    if (name === undefined) return [];
    const base = {
      kind: r.kind,
      id: r.id,
      name,
      about: r.about,
      ...(r.by_name ? { by: r.by_name } : {}),
      at: new Date(r.at).toISOString(),
    };
    // Whose it is, when it is not the reader's own.
    if (!isPersons(r.owner))
      Object.assign(base, { of: r.owner === null ? 'Booth' : (teamName(lib, r.owner) ?? '') });
    if (r.about === 'place') {
      const place = r.now ?? 'booth';
      const name = place === 'booth' ? 'Booth' : teamName(lib, `team:${place}`);
      const may = place === 'booth' ? worksInBooth(v) : v.teams.includes(place);
      return name === undefined
        ? []
        : [{ ...base, ...(may && full ? { undo: true as const } : {}), left: { place, name } }];
    }
    if (r.about === 'folder') {
      const from = folder(r.was);
      const to = folder(r.now);
      const back =
        r.was === null ||
        (lib.folders.has(r.was) &&
          lib.access.mayAdd(v, r.was) &&
          !(r.kind === 'folder' && lib.access.folderInside(r.was, r.id)));
      return [
        {
          ...base,
          ...(back && (full || r.kind === 'presentation') ? { undo: true as const } : {}),
          move: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
        },
      ];
    }
    if (r.about.startsWith('link:')) {
      // One that ended by itself, or with its maker's access, is nothing to tell any more.
      if (r.now && !linkNow(lib, r.id, r.about.slice(5))) return [];
      return [
        {
          ...base,
          ...(r.now && full ? { undo: true as const } : {}),
          link: r.now ? { now: r.now as LinkCan } : {},
        },
      ];
    }
    const w = withOf(r.about);
    return [
      {
        ...base,
        // Somebody who is gone cannot be given it again; ending their share does nothing any more.
        ...(full && there(w) ? { undo: true as const } : {}),
        share: {
          with: w,
          ...('id' in w ? { name: nameOf(w) } : {}),
          ...(r.was ? { was: r.was as ShareCan } : {}),
          ...(r.now ? { now: r.now as ShareCan } : {}),
        },
      },
    ];
  });
}

/** OK: only by whoever looks after it, and only to what they read: a change since then stays. */
export function newsSeen(db: DB, v: Extract<Viewer, { kind: 'person' }>, s: FileNewsSeen): void {
  db.prepare(
    `DELETE FROM file_news WHERE kind = @kind AND id = @id AND about = @about AND at = @at AND EXISTS
       (SELECT 1 FROM owners o WHERE o.kind = file_news.kind AND o.id = file_news.id AND ${KEPT_BY})`,
  ).run({
    kind: s.kind,
    id: s.id,
    about: s.about,
    at: Date.parse(s.at),
    me: v.id,
    places: placesOf(v),
    admin: v.admin ? 1 : 0,
  });
}
