import type { Plan } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { sortPlansUpcoming, todayIso } from './plans.ts';

/** The folders plans are filed in, as the lists show them (design/40 §7). Pure. */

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
  plans: Plan[];
  /** The plans in it and in the folders inside it, those listed above the tree too. */
  count: number;
};
export type PlanTree = {
  /** Services to come, soonest first, wherever they are filed: they never hide in a folder. */
  upcoming: Plan[];
  folders: FolderNode[];
  /** In no folder: past ones, then those without a date. */
  top: Plan[];
};

export function planTree(
  plans: readonly Plan[],
  folders: readonly Folder[],
  today: string = todayIso(),
): PlanTree {
  const sorted = sortPlansUpcoming(plans, today);
  const upcoming = sorted.filter((p) => p.serviceDate && p.serviceDate >= today);
  const known = new Set(folders.map((f) => f.id));
  const rest = sorted.slice(upcoming.length);
  const inside = (id: string) => (p: Plan) => p.folderId === id;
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
      plans: rest.filter(inside(folder.id)),
      count: plans.filter(inside(folder.id)).length + kids.reduce((n, k) => n + k.count, 0),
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
  return flat(planTree([], folders).folders).map((n) => ({
    id: n.folder.id,
    name: n.folder.name,
    path: folderPath(folders, n.folder.id),
    depth: n.depth,
  }));
}

/** The groups of the plan menu in Live: what is to come, what is in no folder, and one for each folder. */
export function planGroups(
  plans: readonly Plan[],
  folders: readonly Folder[],
  today: string = todayIso(),
): { label: string; plans: Plan[] }[] {
  const t = planTree(plans, folders, today);
  const of = (n: FolderNode): { label: string; plans: Plan[] }[] => [
    { label: folderPath(folders, n.folder.id), plans: n.plans },
    ...n.folders.flatMap(of),
  ];
  return [
    { label: 'Upcoming', plans: t.upcoming },
    ...t.folders.flatMap(of),
    { label: 'No folder', plans: t.top },
  ].filter((g) => g.plans.length);
}

/** What is moved: a plan, or a folder with all that is in it. */
export type Moving = { plan: Plan } | { folder: Folder };

export type Filing = {
  create: (parentId?: string) => void;
  rename: (f: Folder) => void;
  remove: (f: Folder) => void;
  /** Into a folder (undefined: the top) at once, or where the dialog says. */
  move: (what: Moving, to: string | undefined) => void;
  ask: (what: Moving) => void;
};
