import type { Playlist } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { sortPlaylistsUpcoming, todayIso } from './playlists.ts';

/** The folders playlists are filed in, as the lists show them (design/40 §7). Pure. */

/** The folders from the outermost down to this one; none: at the top. A folder whose parent is gone is at the top. */
export function folderTrail(folders: readonly Folder[], id: string | undefined): Folder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out: Folder[] = [];
  for (let f = id ? byId.get(id) : undefined; f && !out.includes(f); f = byId.get(f.parentId ?? ''))
    out.unshift(f);
  return out;
}

/** "2024 / Easter"; empty at the top. */
export const folderPath = (folders: readonly Folder[], id: string | undefined): string =>
  folderTrail(folders, id)
    .map((f) => f.name)
    .join(' / ');

const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name, undefined, { numeric: true });

export type FolderNode = {
  folder: Folder;
  depth: number;
  folders: FolderNode[];
  playlists: Playlist[];
  /** The playlists in it and in the folders inside it, those listed above the tree too. */
  count: number;
};
export type PlaylistTree = {
  /** Services to come, soonest first, wherever they are filed: they never hide in a folder. */
  upcoming: Playlist[];
  folders: FolderNode[];
  /** In no folder: past ones, then those without a date. */
  top: Playlist[];
};

export function playlistTree(
  playlists: readonly Playlist[],
  folders: readonly Folder[],
  today: string = todayIso(),
): PlaylistTree {
  const sorted = sortPlaylistsUpcoming(playlists, today);
  const upcoming = sorted.filter((p) => p.serviceDate && p.serviceDate >= today);
  const known = new Set(folders.map((f) => f.id));
  const rest = sorted.slice(upcoming.length);
  const inside = (id: string) => (p: Playlist) => p.folderId === id;
  const seen = new Set<string>();
  const node = (folder: Folder, depth: number): FolderNode => {
    seen.add(folder.id);
    const kids = folders
      .filter((f) => f.parentId === folder.id && !seen.has(f.id))
      .sort(byName)
      .map((f) => node(f, depth + 1));
    return {
      folder,
      depth,
      folders: kids,
      playlists: rest.filter(inside(folder.id)),
      count: playlists.filter(inside(folder.id)).length + kids.reduce((n, k) => n + k.count, 0),
    };
  };
  const roots = folders
    .filter((f) => !f.parentId || !known.has(f.parentId))
    .sort(byName)
    .map((f) => node(f, 0));
  return { upcoming, folders: roots, top: rest.filter((p) => !p.folderId || !known.has(p.folderId)) };
}

/** Every folder of a tree in the order it is drawn, each with its path; `without`: not this one nor what is in it. */
export function folderChoices(
  folders: readonly Folder[],
  without?: string,
): { id: string; path: string; name: string; depth: number }[] {
  const flat = (nodes: readonly FolderNode[]): FolderNode[] =>
    nodes.flatMap((n) => (n.folder.id === without ? [] : [n, ...flat(n.folders)]));
  return flat(playlistTree([], folders).folders).map((n) => ({
    id: n.folder.id,
    name: n.folder.name,
    path: folderPath(folders, n.folder.id),
    depth: n.depth,
  }));
}

/** The groups of the playlist menu in Live: what is to come, what is in no folder, and one for each folder. */
export function playlistGroups(
  playlists: readonly Playlist[],
  folders: readonly Folder[],
  today: string = todayIso(),
): { label: string; playlists: Playlist[] }[] {
  const t = playlistTree(playlists, folders, today);
  const of = (n: FolderNode): { label: string; playlists: Playlist[] }[] => [
    { label: folderPath(folders, n.folder.id), playlists: n.playlists },
    ...n.folders.flatMap(of),
  ];
  return [
    { label: 'Upcoming', playlists: t.upcoming },
    ...t.folders.flatMap(of),
    { label: 'No folder', playlists: t.top },
  ].filter((g) => g.playlists.length);
}

/** What is moved: a playlist, or a folder with all that is in it. */
export type Moving = { playlist: Playlist } | { folder: Folder };

export type Filing = {
  create: (parentId?: string) => void;
  rename: (f: Folder) => void;
  remove: (f: Folder) => void;
  /** Into a folder (undefined: the top) at once, or where the dialog says. */
  move: (what: Moving, to: string | undefined) => void;
  ask: (what: Moving) => void;
};
