import type { Presentation, Slide } from '@ordo/domain';
import type { AccessMap, Folder, ItemAccess } from '@ordo/protocol';
import { mayEdit, mayManage, mayOwn, mayPass } from '../lib/access.ts';

/**
 * What Decks lists: slide decks and announcement loops, never songs (design/31 W2), except one's own that Booth does not
 * have: it would be in no list at all, and only its owner can turn it back into slides or share it.
 */
export const isDeck = (p: Presentation, a?: ItemAccess): boolean =>
  p.kind !== 'song' || (!!a?.mine && !a.booth);

/** The slide a deck's card shows: its first one that is not hidden. */
export function coverSlide(p: Presentation): Slide | undefined {
  for (const s of p.sections) for (const sl of s.slides) if (!sl.hidden) return sl;
  return p.sections[0]?.slides[0];
}

export const slideCount = (p: Presentation): number =>
  p.sections.reduce((n, s) => n + s.slides.filter((x) => !x.hidden).length, 0);

const time = (p: Presentation) => Date.parse(p.updatedAt ?? p.createdAt ?? '') || 0;

/** The decks of a folder (every folder when undefined), newest change first; or the archived ones. */
export function listDecks(all: readonly Presentation[], folderId?: string, archived = false): Presentation[] {
  return all
    .filter(
      (p) => isDeck(p) && !!p.archived === archived && (folderId === undefined || p.folderId === folderId),
    )
    .sort((a, b) => time(b) - time(a));
}

/** "just now", "3 hours ago", "2 days ago", else the date. */
export function ago(iso: string | undefined, now = Date.now()): string {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const min = Math.round((now - t) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** The coming Sunday (today when it is one), as a local date. */
export function comingSunday(now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return d;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The name of a deck used again (design/31 W12): a date in the old name, however it is written ("[26.08.21]",
 * "2026-08-21"), becomes the coming date of the same weekday, in the same form; a name without one gets the date
 * of the coming Sunday after it.
 */
export function nameForNextUse(title: string, now = new Date()): string {
  const m = /(\d{4}|\d{2})([.\-/])(\d{1,2})\2(\d{1,2})/.exec(title);
  if (m) {
    const y = m[1]!.length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
    const old = new Date(y, Number(m[3]) - 1, Number(m[4]));
    if (old.getMonth() === Number(m[3]) - 1) {
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      next.setDate(next.getDate() + ((old.getDay() - next.getDay() + 7) % 7));
      // Used again on its own day, or ahead of it: the week after.
      if (next.getTime() <= old.getTime()) {
        next.setTime(old.getTime());
        next.setDate(next.getDate() + 7);
      }
      const yy = m[1]!.length === 2 ? pad(next.getFullYear() % 100) : String(next.getFullYear());
      return title.replace(m[0], [yy, pad(next.getMonth() + 1), pad(next.getDate())].join(m[2]!));
    }
  }
  const s = comingSunday(now);
  const label = s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${title.replace(/ \([A-Z][a-z]{2} \d{1,2}\)$/, '')} (${label})`;
}

// ---- a hub with accounts (design/34 §4.2): where decks and folders are listed ----

/**
 * One entry of the side list. `all` is a PIN session's only one: it has no decks of its own, and sees what Booth or
 * everyone has.
 */
export type Place = 'mine' | 'shared' | 'booth' | 'everyone' | 'all' | 'archive' | `team:${string}`;

/** Who looks: a person, with their teams and whether they may open Booth; undefined: a PIN session. */
export type Reader = { booth: boolean; teams: readonly { id: string; name: string }[] };

/** A folder in one place's tree: its depth there, and every deck in it and in the folders inside it. */
export type FolderRow = { folder: Folder; access: ItemAccess; depth: number; decks: Presentation[] };
export type Shelf = { place: Place; name: string; decks: Presentation[]; folders: FolderRow[] };

export type HomeLists = {
  shelves: Shelf[];
  archive: Presentation[];
  /** Every deck of the shelves, newest first: what the search looks in. */
  decks: Presentation[];
  /** The folders this person may see, by id. */
  folders: ReadonlyMap<string, Folder>;
  access: AccessMap;
};

/**
 * Whether an item is listed in a place. My decks, a team, Booth and Everyone hold all that is there, my own included;
 * Shared with me holds what came to me in no other way than by someone's share, a team's too, so that nothing I may open
 * is in no place at all.
 */
export function isIn(place: Place, a: ItemAccess, reader: Reader | undefined): boolean {
  switch (place) {
    case 'all':
      return true;
    case 'mine':
      return !!a.mine;
    case 'everyone':
      return !!a.everyone;
    case 'booth':
      return !!a.booth;
    case 'shared':
      return !a.mine && !a.everyone && (!!a.owner || !(a.booth && reader?.booth));
    case 'archive':
      return false;
    default:
      return !!a.teams?.includes(place.slice(5));
  }
}

/** The places of the side list, in order. */
export const placesOf = (reader: Reader | undefined): { place: Place; name: string }[] =>
  reader
    ? [
        { place: 'mine', name: 'My decks' },
        { place: 'shared', name: 'Shared with me' },
        ...reader.teams.map((t) => ({ place: `team:${t.id}` as const, name: t.name })),
        ...(reader.booth ? [{ place: 'booth' as const, name: 'Booth' }] : []),
        { place: 'everyone', name: 'Everyone' },
      ]
    : [{ place: 'all', name: 'All decks' }];

/** Of a folder that takes something new: said when others have it, as what goes into it is theirs to open too. */
export const folderShares = (a: ItemAccess): string | undefined =>
  marksOf(a).includes('private')
    ? undefined
    : `Anyone with access to this folder can open the decks inside${a.booth ? ', and so can Booth: they can be used in a service' : ''}`;

/** An item the hub has not described yet is one this page has just made (lib/access.ts `accessTo`). */
const NEW: ItemAccess = { can: 'own', mine: true };
export const deckAccess = (l: Pick<HomeLists, 'access'>, id: string): ItemAccess =>
  l.access.presentations[id] ?? NEW;
export const folderAccess = (l: Pick<HomeLists, 'access'>, id: string): ItemAccess =>
  l.access.folders[id] ?? NEW;

const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** The folders above a deck or folder that this person may see, nearest first; a loop ends. */
export function foldersAbove(folders: ReadonlyMap<string, Folder>, from: string | undefined): Folder[] {
  const out: Folder[] = [];
  let f = from ? folders.get(from) : undefined;
  while (f && !out.includes(f)) {
    out.push(f);
    f = f.parentId ? folders.get(f.parentId) : undefined;
  }
  return out;
}

/**
 * Everything Home shows, in one pass over the library: thousands of decks, read again only when a deck, a folder or
 * someone's access changed.
 */
export function homeLists(
  lib: { presentations: readonly Presentation[]; folders: readonly Folder[]; access: AccessMap },
  reader: Reader | undefined,
): HomeLists {
  const { access } = lib;
  const folders = new Map(lib.folders.map((f) => [f.id, f]));
  const all = lib.presentations
    .filter((p) => isDeck(p, access.presentations[p.id]))
    .map((p) => ({ p, at: time(p) }))
    .sort((a, b) => b.at - a.at)
    .map((x) => x.p);
  const decks = all.filter((p) => !p.archived);
  const shelves = placesOf(reader).map((s): Shelf => ({ ...s, decks: [], folders: [] }));
  const inFolder = new Map<string, Presentation[]>();
  for (const p of decks) {
    const a = deckAccess(lib, p.id);
    for (const s of shelves) if (isIn(s.place, a, reader)) s.decks.push(p);
    if (p.folderId)
      for (const f of foldersAbove(folders, p.folderId)) {
        const list = inFolder.get(f.id);
        if (list) list.push(p);
        else inFolder.set(f.id, [p]);
      }
  }
  const sorted = [...folders.values()].sort(byName);
  for (const s of shelves) {
    const here = new Map(
      sorted.filter((f) => isIn(s.place, folderAccess(lib, f.id), reader)).map((f) => [f.id, f]),
    );
    const inside = new Map<string | undefined, Folder[]>();
    for (const f of here.values()) {
      // Inside a folder that is not listed here, or that is gone: at the top.
      const under = f.parentId && here.has(f.parentId) ? f.parentId : undefined;
      inside.set(under, [...(inside.get(under) ?? []), f]);
    }
    const add = (f: Folder, depth: number) => {
      if (!here.delete(f.id)) return;
      s.folders.push({
        folder: f,
        access: folderAccess(lib, f.id),
        depth,
        decks: inFolder.get(f.id) ?? [],
      });
      for (const g of inside.get(f.id) ?? []) add(g, depth + 1);
    };
    for (const f of inside.get(undefined) ?? []) add(f, 0);
    // Folders that are inside each other (a broken import) have no top: listed all the same.
    for (const f of [...here.values()]) add(f, 0);
  }
  return {
    shelves,
    // Deleting for good is offered here, so only what the hub has described: a deck it says nothing about is taken for one
    // this page has just made (`NEW`), and that one is not archived.
    archive: all.filter((p) => {
      const a = access.presentations[p.id];
      return p.archived && !!a && mayManage(a);
    }),
    decks,
    folders,
    access,
  };
}

/** What Home has open: a place, or a folder in one of them. */
export type Open = { place?: Place; id?: string };
export type Opened = { shelf: Shelf; row?: FolderRow };

/**
 * What is really open: a folder that is gone, or that is not shared with this person any more, leaves its place open; a
 * place that is gone (they left the team) leaves the first one.
 */
export function opened(l: HomeLists, open: Open): Opened {
  const at = l.shelves.find((s) => s.place === open.place);
  if (open.id)
    for (const shelf of at ? [at, ...l.shelves] : l.shelves) {
      const row = shelf.folders.find((f) => f.folder.id === open.id);
      if (row) return { shelf, row };
    }
  if (open.place === 'archive' && l.archive.length)
    return { shelf: { place: 'archive', name: 'Archived', decks: l.archive, folders: [] } };
  return { shelf: at ?? l.shelves[0]! };
}

/** Where a deck is, for the search: "Youth › Camp". The place it is found in most easily comes first. */
export function whereIs(l: HomeLists, p: Presentation): string {
  const a = deckAccess(l, p.id);
  const inPlace = (s: Shelf) =>
    s.place === 'mine'
      ? !!a.mine
      : s.place === 'all' || (s.place.startsWith('team:') && !!a.teams?.includes(s.place.slice(5)));
  const shelf =
    l.shelves.find(inPlace) ??
    (a.everyone
      ? l.shelves.find((s) => s.place === 'everyone')
      : a.booth && !a.owner
        ? l.shelves.find((s) => s.place === 'booth')
        : undefined) ??
    l.shelves.find((s) => s.place === 'shared');
  const path = foldersAbove(l.folders, p.folderId).map((f) => f.name);
  return [shelf?.name ?? '', ...path.reverse()].filter(Boolean).join(' › ');
}

/** The folders a deck or folder may be put into, once each, under the place they are listed in first. */
export function folderChoices(l: HomeLists): { place: string; rows: FolderRow[] }[] {
  const seen = new Set<string>();
  return l.shelves
    .map((s) => ({
      place: s.name,
      rows: s.folders.filter((r) => mayEdit(r.access) && !seen.has(r.folder.id) && !!seen.add(r.folder.id)),
    }))
    .filter((s) => s.rows.length);
}

/**
 * Whether a deck or folder may go somewhere else: the owner's, and theirs who may change both it and the folder it is in,
 * which has to be one they see. The hub looks at the folder it goes to.
 */
export const mayMove = (l: HomeLists, a: ItemAccess, from: string | undefined): boolean =>
  mayManage(a) || (mayPass(a) && (!from || (l.folders.has(from) && mayPass(folderAccess(l, from)))));

/** A folder cannot go into itself, or into a folder inside it. */
export const isInside = (l: Pick<HomeLists, 'folders'>, folder: string, other: string): boolean =>
  folder === other || foldersAbove(l.folders, folder).some((f) => f.id === other);

/** The small marks of a card: who can open it, as far as whoever looks may know. */
export type Mark = 'private' | 'shared' | 'booth';
export function marksOf(a: ItemAccess): Mark[] {
  const others = !!(a.shared || a.teams?.length || a.everyone);
  return [
    ...(a.mine && !others && !a.booth ? (['private'] as const) : []),
    ...(a.mine && others ? (['shared'] as const) : []),
    ...(a.booth ? (['booth'] as const) : []),
  ];
}

export type DeckAct =
  | 'copy'
  | 'rename'
  | 'share'
  | 'downloads'
  | 'move'
  | 'takeout'
  | 'remove'
  | 'restore'
  | 'delete';
/**
 * What a deck's menu offers: only what its access allows. The hub refuses the rest anyway. `moves`: `mayMove`, and
 * `inFolder` that it is in a folder this person sees, which it can be taken out of.
 */
export function deckActs(
  a: ItemAccess,
  archived = false,
  { moves = mayManage(a), inFolder = false } = {},
): DeckAct[] {
  if (archived)
    return [
      'copy',
      ...(mayManage(a) ? (['restore'] as const) : []),
      ...(mayOwn(a) ? (['delete'] as const) : []),
    ];
  return [
    'copy',
    ...(mayEdit(a) ? (['rename'] as const) : []),
    'share',
    'downloads',
    ...(moves ? (['move'] as const) : []),
    ...(moves && inFolder ? (['takeout'] as const) : []),
    ...(mayManage(a) ? (['remove'] as const) : []),
  ];
}

export type FolderAct = 'share' | 'inside' | 'rename' | 'move' | 'takeout' | 'delete';
export const folderActs = (a: ItemAccess, { moves = mayManage(a), inFolder = false } = {}): FolderAct[] => [
  'share',
  ...(mayEdit(a) ? (['inside', 'rename'] as const) : []),
  ...(moves ? (['move'] as const) : []),
  ...(moves && inFolder ? (['takeout'] as const) : []),
  ...(mayOwn(a) ? (['delete'] as const) : []),
];
