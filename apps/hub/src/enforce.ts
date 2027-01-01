/**
 * What the library's routes ask of the access rule beyond the one item in the path (design/34 §6): what a save names,
 * where a deck is put, what Booth may use, and whom a message may name. The rule itself and its records are access.ts's;
 * nothing here decides who may open what.
 *
 * Everything here says yes at once to the viewer `all`: a hub without accounts answers as it did before them.
 */
import {
  decksOf,
  isTemplate,
  type NewItemAccess,
  type Playlist,
  type PlaylistItem,
  type Presentation,
} from '@ordo/domain';
import { ACCOUNT_CODES, type PlaylistCheckRes } from '@ordo/protocol';
import { isPersons, mayBooth, type OwnedKind, teamOf, type Viewer, worksInBooth } from './access.ts';
import type { Drafts } from './drafts.ts';
import { badRequest, conflict, HttpError } from './errors.ts';
import { type Library, slideFilesMissing } from './library.ts';
import { mediaIdsIn, playlistPresentationIds } from './liveview.ts';
import { trashedDeck } from './places.ts';
import { type Maker, makerScope } from './reqctx.ts';

/** What Booth has, whoever sits there: what it is shown and may go live with (§4.4). */
const BOOTH: Viewer = { kind: 'pin' };
/** Whose songs and imported ProPresenter libraries are, from whichever app they are made. */
const BOOTHS_OWN: Maker = { owner: null, booth: true, everyone: false };

/** Runs `fn` as Booth: what it makes is the church's, and Booth's to use. */
export const asBooth = <T>(v: Viewer, fn: () => T): T =>
  v.kind === 'all' ? fn() : makerScope.run(BOOTHS_OWN, fn);

/** A name in a save that the saver may not see. It says nothing about which, or whether it is there at all. */
const notYours = (message: string) => new HttpError(403, ACCOUNT_CODES.notYours, message);

/**
 * A deck may name only what its saver may see, or naming a picture or a file would be a way to open it (§6 "Saving a
 * deck"). A slide's file they may not see is asked for like one the hub does not have: they send it, and have shown
 * that they have it. What the deck named before stays (`AccessStore.mayNotName`).
 */
export function checkNames(lib: Library, v: Viewer, p: Presentation, deck?: string): void {
  if (v.kind === 'all') return;
  const refs = p.sections.flatMap((s) => s.slides.flatMap((sl) => sl.prerender?.file?.ref ?? []));
  const hidden = new Set(lib.access.mayNotOpen(v, refs, deck));
  if (hidden.size) {
    const have = lib.slideFiles.have(refs);
    throw slideFilesMissing(refs.filter((r) => hidden.has(r) || !have.has(r)));
  }
  if (lib.access.mayNotName(v, JSON.stringify(p), deck).length)
    throw notYours(
      'This deck uses an image, clip, or file that you cannot open. Add the image again from your computer, or ask its owner to share it.',
    );
}

/** The id a client chose for a new item: taken for good once used, whoever's it was (`AccessStore.mayMakeAs`). */
export function checkNewId(lib: Library, v: Viewer, kind: OwnedKind, id: string): void {
  if (!lib.access.mayMakeAs(v, kind, id)) throw conflict(`This ${kind} already exists.`);
}

/**
 * Who has a deck or template a person just made, in the transaction that makes it: what they chose, else the church's default
 * (design/50 §6). What lies in a folder or belongs to a team or Booth has the access of that place, and a deck that is only
 * read for its slides (archived from the start) is nobody else's.
 */
export function openNew(lib: Library, p: Presentation, chosen?: NewItemAccess): void {
  const { access } = lib;
  if (!access.on || p.folderId || p.archived || p.kind === 'song') return;
  if (!isPersons(access.ownerOf('presentation', p.id) ?? null)) return;
  const can = chosen ?? lib.getSetting('newItems')?.[isTemplate(p) ? 'templates' : 'decks'] ?? 'mine';
  if (can !== 'mine') access.openToAll(p.id, can);
}

/** Songs are Booth's (§4.1): made by someone with Booth, and a deck becomes one only where Booth has it. */
export function checkSong(lib: Library, v: Viewer, deck?: string): void {
  if (v.kind === 'all') return;
  if (!worksInBooth(v))
    throw new HttpError(
      403,
      ACCOUNT_CODES.boothsOwn,
      'Songs belong to Booth, where you cannot change anything.',
    );
  if (deck === undefined) return;
  if (teamOf(lib.access.ownerOf('presentation', deck)))
    throw badRequest('Songs belong to Booth. Move this deck to Booth first.', ACCOUNT_CODES.boothsOwn);
  if (!lib.access.church('presentation', deck)) lib.access.need(v, 'presentation', deck, 'own');
  if (!lib.access.inBooth(deck))
    throw badRequest('Songs belong to Booth. Share this deck with Booth first.', ACCOUNT_CODES.boothsOwn);
}

/**
 * What a save of a stored deck does besides changing its slides: moving it, archiving it, making it a song. `next` is
 * what the client sent, on the stored revision: against an older one every one of these would be somebody else's change.
 */
export function checkDeckChange(lib: Library, v: Viewer, id: string, next: Presentation): void {
  if (v.kind === 'all') return;
  const row = lib.db
    .prepare(`SELECT folder_id AS folderId, archived, kind FROM presentations WHERE id = ?`)
    .get(id) as { folderId: string | null; archived: number; kind: string } | undefined;
  if (!row) return;
  if ((next.folderId || null) !== (row.folderId || null))
    staysPut(lib, v, 'presentation', id, next.folderId || undefined);
  if ((next.archived === true) !== (row.archived === 1)) lib.access.need(v, 'presentation', id, 'manage');
  if (next.kind === 'song' && row.kind !== 'song') checkSong(lib, v, id);
}

/**
 * A save may put something into another folder of the place it lives in. Giving it to a team, or taking it from one, is
 * never a side effect of a save: that is `Places.move`, which says so first and can be undone.
 */
function staysPut(
  lib: Library,
  v: Viewer,
  kind: 'presentation' | 'folder',
  id: string,
  folder: string | undefined,
): void {
  const { owner } = lib.access.planMove(v, kind, id, { folder });
  if (owner !== (lib.access.ownerOf(kind, id) ?? null))
    throw new HttpError(
      409,
      ACCOUNT_CODES.otherPlace,
      'That folder is in another place, and moving something there gives it away. Use “Move…” in Decks.',
    );
}

/** A folder goes into another one: whose it is, and never into itself. */
export function checkFolderMove(lib: Library, v: Viewer, id: string, to: string | undefined): void {
  if (v.kind === 'all' || (to ?? undefined) === lib.access.folderOf('folder', id)) return;
  staysPut(lib, v, 'folder', id, to);
  if (to !== undefined && lib.access.folderInside(to, id))
    throw badRequest('A folder cannot go into itself.', 'into_itself');
}

/**
 * Pictures that settings name (the logo, an output's holding picture) are drawn for everyone, so they come from the shared media: one kept with a deck
 * would show it to people the deck is not shared with. What was named before stays.
 */
export function checkSharedMedia(lib: Library, v: Viewer, next: unknown, before: unknown): void {
  if (v.kind === 'all') return;
  const had = mediaIdsIn(before);
  if ([...mediaIdsIn(next)].some((m) => !had.has(m) && !lib.access.church('media', m)))
    throw notYours(
      'Only shared media can be used here. Open the image and choose "Add to shared media" first.',
    );
}

/**
 * A playlist is Booth's, and holds only what Booth has (§4.4). A deck that is not shared with Booth and one that is not
 * there are refused alike. What some playlist holds already stays, or a playlist could not be saved or copied after a deck
 * was taken out of Booth: Go live leaves it out.
 */
export function checkPlaylist(lib: Library, v: Viewer, next: Playlist): void {
  if (v.kind === 'all') return;
  const { access } = lib;
  const decks = playlistPresentationIds(next).filter((d) => !access.inBooth(d));
  const media = [...mediaIdsIn(next)].filter((m) => !access.level(BOOTH, 'media', m));
  if (!decks.length && !media.length) return;
  const stored = lib.playlists.list();
  const had = new Set(stored.flatMap(playlistPresentationIds));
  const refused = decks.filter((d) => !had.has(d));
  if (refused.length) {
    const seen = refused.filter((d) => access.level(v, 'presentation', d));
    throw new HttpError(
      409,
      ACCOUNT_CODES.notInBooth,
      refused.length === 1
        ? 'This deck is not shared with Booth, so it cannot go into a playlist. Whoever can edit it can share it.'
        : `${refused.length} decks are not shared with Booth, so they cannot go into a playlist. Whoever can edit them can share them.`,
      seen.length ? { presentations: seen } : undefined,
    );
  }
  const hadMedia = mediaIdsIn(stored);
  if (media.some((m) => !hadMedia.has(m)))
    throw notYours(
      'This playlist uses an image or clip that Booth cannot open. Open it in Decks and choose "Add to shared media" first.',
    );
}

/**
 * An item of an older version with what can still be shown of it, for a playlist that is put back (undefined: nothing),
 * and how many things are gone: itself, or entries of a loop.
 */
export function itemStillThere(
  lib: Library,
  it: PlaylistItem,
  now: Playlist,
): { item?: PlaylistItem; gone: number } {
  if (it.kind === 'media') return lib.media.has(it.mediaId) ? { item: it, gone: 0 } : { gone: 1 };
  const deckThere = (deck: string) =>
    lib.presentations.has(deck) &&
    // One that the playlist has now stays, also when it was taken out of Booth: Go live says so.
    (lib.access.inBooth(deck) || playlistPresentationIds(now).includes(deck));
  if (it.kind === 'presentation') return deckThere(it.presentationId) ? { item: it, gone: 0 } : { gone: 1 };
  if (it.kind !== 'loop') return { item: it, gone: 0 };
  const entries = it.entries.filter((e) =>
    e.kind === 'presentation' ? deckThere(e.presentationId) : lib.media.has(e.mediaId),
  );
  const gone = it.entries.length - entries.length;
  return gone && !entries.length ? { gone } : { item: gone ? { ...it, entries } : it, gone };
}

/** How long Booth is told that a deck was changed from a phone (design/28 §5.2). */
const LATE_MS = 24 * 3600_000;

/**
 * `GET /playlists/:id/check`: the items Go live will leave out, the decks somebody has changed on a phone without
 * putting it in (design/28 §17.4), by their name, never which deck it is, and those a phone changed in the last day.
 */
export function playlistCheck(lib: Library, v: Viewer, p: Playlist, waiting: Drafts): PlaylistCheckRes {
  const missing = playlistMissing(lib, v, p);
  const out = new Set(missing.map((m) => m.itemId));
  const drafts: NonNullable<PlaylistCheckRes['drafts']> = [];
  const asked = new Map<string, ReturnType<Drafts['waiting']>>();
  // `itemId`: the item, or the loop's entry, that shows the deck.
  for (const it of p.items.flatMap(decksOf)) {
    if (out.has(it.id)) continue;
    let who = asked.get(it.presentationId);
    if (!who) asked.set(it.presentationId, (who = waiting.waiting(it.presentationId)));
    for (const w of who)
      drafts.push({
        itemId: it.id,
        name: w.name,
        ...(v.kind === 'person' && v.id === w.id ? { mine: true as const } : {}),
      });
  }
  const since = new Date(Date.now() - LATE_MS).toISOString();
  const late = p.items.flatMap(decksOf).flatMap((it) => {
    const by = !out.has(it.id) && lib.changedOnPhone(it.presentationId, since);
    return by ? [{ itemId: it.id, at: by.at, ...(by.name ? { name: by.name } : {}) }] : [];
  });
  return { missing, ...(drafts.length ? { drafts } : {}), ...(late.length ? { late } : {}) };
}

/** The items Go live will leave out, and why. */
function playlistMissing(lib: Library, v: Viewer, p: Playlist): PlaylistCheckRes['missing'] {
  const missing: PlaylistCheckRes['missing'] = [];
  for (const it of p.items.flatMap(decksOf)) {
    if (!lib.presentations.has(it.presentationId)) {
      const t = trashedDeck(lib, v, it.presentationId);
      missing.push({ itemId: it.id, ...(t ? { why: 'trash' as const, ...t } : { why: 'gone' as const }) });
    } else if (!lib.access.inBooth(it.presentationId)) {
      const g = lib.access.grants('presentation', it.presentationId);
      missing.push({
        itemId: it.id,
        why: 'not_shared',
        // Whom to ask on Sunday morning: their name, and never which deck it is.
        ...(!g?.owner
          ? {}
          : v.kind === 'person' && g.owner === v.id
            ? { yours: true as const }
            : g.ownerName
              ? {
                  owner: g.ownerName,
                  ...(lib.access.may(v, 'presentation', it.presentationId, 'share')
                    ? { may: true as const }
                    : {}),
                }
              : {}),
      });
    }
  }
  return missing;
}

/**
 * The versions of a deck or theme, to someone on a hub with accounts: who saved, without their role and the address they
 * saved from, which may be their home. What a PIN saved has no name.
 */
export function savedByName<T extends { savedBy?: string }>(v: Viewer, versions: T[]): T[] {
  if (v.kind === 'all') return versions;
  return versions.map((r) =>
    r.savedBy?.includes('@')
      ? {
          ...r,
          savedBy: / \([^()]*@[^()]*\)$/.test(r.savedBy)
            ? r.savedBy.replace(/ \([^()]*@[^()]*\)$/, '')
            : 'With a PIN',
        }
      : r,
  );
}

/** Of the decks and playlists that use something, those the caller may know of; `more`: how many others there are. */
export function namedTo<D extends { id: string }, P extends { id: string }>(
  lib: Library,
  v: Viewer,
  decks: D[],
  playlists: P[],
): { decks: D[]; playlists: P[]; more: number } {
  if (v.kind === 'all') return { decks, playlists, more: 0 };
  const seen = decks.filter((d) => lib.access.level(v, 'presentation', d.id));
  const lists = mayBooth(v) ? playlists : [];
  return {
    decks: seen,
    playlists: lists,
    more: decks.length - seen.length + playlists.length - lists.length,
  };
}

/**
 * The people's own things Booth does not have, as words a file for a helper must not hold: ids, titles and names. The
 * hub's log names an import by its job.
 */
function privateWords(lib: Library): string[] {
  const out: string[] = [];
  for (const [kind, table, name] of [
    ['presentation', 'presentations', 'title'],
    ['folder', 'folders', `json_extract(json, '$.name')`],
    ['media', 'media', 'name'],
    ['job', 'jobs', 'NULL'],
  ] as const) {
    const booths = lib.access.visible(BOOTH, kind);
    if (!booths) return [];
    for (const r of lib.db.prepare(`SELECT id, ${name} AS name FROM ${table}`).all() as {
      id: string;
      name: string | null;
    }[])
      if (!booths.has(r.id)) out.push(r.id, r.name ?? '');
  }
  return [...out, ...lib.access.goneHidden(BOOTH)];
}

/**
 * Leaves the private words out of the texts of the diagnostics file (§6): it goes to whoever helps with a problem. The
 * hub's own log lines name decks by id only, so this is for what an error or an address quotes. A title of a few letters
 * would blot out half a log; those stay, they say little.
 */
export function redactor(lib: Library): (text: string) => string {
  const words = privateWords(lib)
    .filter((w) => w.trim().length >= 5)
    .flatMap((w) => [w, JSON.stringify(w).slice(1, -1), encodeURIComponent(w)]);
  if (!words.length) return (t) => t;
  const unique = [...new Set(words)].sort((a, b) => b.length - a.length);
  const parts: RegExp[] = [];
  // In pieces: one pattern of tens of thousands of words is more than a regular expression takes.
  for (let i = 0; i < unique.length; i += 1000)
    parts.push(
      new RegExp(
        unique
          .slice(i, i + 1000)
          .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('|'),
        'g',
      ),
    );
  return (t) => parts.reduce((s, re) => s.replace(re, '[private]'), t);
}
