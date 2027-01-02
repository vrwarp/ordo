import {
  type DeckUse,
  type Plan,
  Plan as PlanSchema,
  type Presentation,
  Presentation as PresentationSchema,
} from '@ordo/domain';
import {
  arrangementsUsed,
  type Pro7Brought,
  pro7DeckRef,
  type Pro7Existing,
  pro7Item,
  placePro7Presentation,
  updatedPro7Plan,
} from '@ordo/importers';
import { type Folder, type LibrarySnapshot, PLAN_FOLDER_DEPTH, type Pro7Again } from '@ordo/protocol';

/**
 * ProPresenter files imported again, and the folders of plans, as the hub does them (design/40; apps/hub/src/imports.ts,
 * planfolders.ts), on the library the demo keeps in the browser. Pure. The demo has no trash and no accounts, so an
 * id is only ever taken by what an import made.
 */

/** What the last import brought (the hub's `pro7_imports`). */
export type Pro7Kept = { presentations: Record<string, Pro7Brought>; plans: Record<string, Plan> };
export const NOTHING_KEPT: Pro7Kept = { presentations: {}, plans: {} };

type Lib = Pick<LibrarySnapshot, 'presentations' | 'plans' | 'planFolders'>;
type Brought = { presentations: Presentation[]; plans: Plan[]; planFolders?: Folder[] };

const nth = (id: string, n: number): string => (n === 1 ? id : `${id}-again-${n}`);

export function importAgain(
  lib: Lib,
  kept: Pro7Kept,
  r: Brought,
  how: Pro7Existing,
  now: string,
): Required<Lib> & {
  kept: Pro7Kept;
  again: Pro7Again;
  /** The presentations the file had, as they are called here. */
  ids: string[];
  /** What was overwritten, as it was. */
  before: Presentation[];
  log: string[];
} {
  const presentations = new Map(lib.presentations.map((p) => [p.id, p]));
  const plans = new Map(lib.plans.map((p) => [p.id, p]));
  const keep: Pro7Kept = { presentations: { ...kept.presentations }, plans: { ...kept.plans } };
  const again: Pro7Again = {
    here: 0,
    overwritten: 0,
    arrangements: [],
    copies: [],
    shortened: [],
    plans: [],
  };
  const before: Presentation[] = [];
  const log: string[] = [];
  const used = arrangementsUsed(lib.plans);
  const into = new Map<string, string>();
  for (const p of r.presentations) {
    const ours: { is: Presentation; brought?: Pro7Brought }[] = [];
    let n = 1;
    for (let is = presentations.get(p.id); is; is = presentations.get(nth(p.id, ++n)))
      ours.push({ is, brought: keep.presentations[is.id] });
    const inUse = ours[0] && used.get(ours[0].is.id);
    const x = placePro7Presentation(p, ours, how, now.slice(0, 10), (a) => Boolean(inUse?.has(a)));
    const id = x.into?.id ?? nth(p.id, n);
    into.set(p.id, id);
    keep.presentations[id] = x.brought;
    if (x.save) {
      const saved = {
        ...x.save,
        id,
        rev: (x.into?.rev ?? 0) + 1,
        createdAt: x.into?.createdAt ?? now,
        updatedAt: now,
      };
      if (x.into) before.push(x.into);
      presentations.set(id, PresentationSchema.parse(saved));
    }
    if (x.outcome === 'here') again.here++;
    if (x.outcome === 'overwritten') again.overwritten++;
    if (x.outcome === 'arrangement') again.arrangements.push(p.title);
    if (x.outcome === 'copy') again.copies.push(p.title);
    for (const a of x.shortened)
      for (const pl of inUse?.get(a.id) ?? [])
        again.shortened.push(`"${p.title}": the arrangement "${a.name}", used in "${pl}"`);
  }
  for (const s of again.shortened) log.push(`[warn] ${s}, lost a section`);

  const imported = new Map(r.presentations.map((p) => [p.id, p]));
  const deckOf = (d: DeckUse): DeckUse => {
    const from = imported.get(d.presentationId);
    const to = presentations.get(into.get(d.presentationId) ?? d.presentationId);
    return from && to ? pro7DeckRef(d, from, to, keep.presentations[to.id]?.arrangements ?? []) : d;
  };
  let folders = lib.planFolders ?? [];
  const make = (id: string, depth = 0): string | undefined => {
    if (folders.some((f) => f.id === id)) return id;
    const f = r.planFolders?.find((x) => x.id === id);
    if (!f || depth > PLAN_FOLDER_DEPTH) return undefined;
    const parentId = f.parentId && make(f.parentId, depth + 1);
    folders = [...folders, { id, name: f.name, ...(parentId ? { parentId } : {}) }];
    return id;
  };
  for (const { folderId, ...p } of r.plans) {
    const next: Plan = { ...p, items: p.items.map((it) => pro7Item(it, deckOf)) };
    const is = plans.get(p.id);
    if (is) {
      const u = updatedPro7Plan(is, next, keep.plans[p.id]);
      if (u.changed) plans.set(p.id, PlanSchema.parse({ ...u.plan, rev: is.rev + 1, updatedAt: now }));
      if (u.lost) {
        again.plans.push(p.name);
        log.push(
          `[warn] plan "${p.name}": changed both here and in ProPresenter; what was changed here stays`,
        );
      }
    } else {
      const at = folderId && make(folderId);
      plans.set(p.id, PlanSchema.parse({ ...next, ...(at ? { folderId: at } : {}), rev: 1, updatedAt: now }));
    }
    keep.plans[p.id] = next;
  }
  return {
    presentations: [...presentations.values()],
    plans: [...plans.values()],
    planFolders: folders,
    kept: keep,
    again,
    ids: [...into.values()],
    before,
    log,
  };
}

/** A folder made, renamed or moved; a text says why it cannot be. */
export function withFolder(folders: readonly Folder[], f: Folder): Folder[] | string {
  const above: string[] = [];
  for (let at = f.parentId; at && !above.includes(at); at = folders.find((x) => x.id === at)?.parentId)
    above.push(at);
  if (f.parentId && !folders.some((x) => x.id === f.parentId)) return 'This folder is not there any more.';
  if (above.includes(f.id)) return 'A folder cannot go into itself.';
  if (above.length >= PLAN_FOLDER_DEPTH) return `Folders can be ${PLAN_FOLDER_DEPTH} levels deep at most.`;
  return folders.some((x) => x.id === f.id) ? folders.map((x) => (x.id === f.id ? f : x)) : [...folders, f];
}

/** A folder deleted: what is in it moves up one level. */
export function withoutFolder(lib: Lib, id: string): Pick<Required<Lib>, 'plans' | 'planFolders'> {
  const up = lib.planFolders?.find((f) => f.id === id)?.parentId;
  const raise = <T extends { parentId?: string } | { folderId?: string }>(
    x: T,
    key: 'parentId' | 'folderId',
  ): T => {
    if ((x as Record<string, unknown>)[key] !== id) return x;
    const { [key]: _was, ...rest } = x as Record<string, unknown>;
    return { ...rest, ...(up ? { [key]: up } : {}) } as unknown as T;
  };
  return {
    plans: lib.plans.map((p) => raise(p, 'folderId')),
    planFolders: (lib.planFolders ?? []).filter((f) => f.id !== id).map((f) => raise(f, 'parentId')),
  };
}
