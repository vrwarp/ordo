import { type FormerLoops, loopedItem } from './loopUpgrade.ts';
import { decksOf } from './playlistDecks.ts';
import type { ItemBand, Playlist, PlaylistItem } from './schemas.ts';
import { same } from './jsonEqual.ts';

/** Both set the same thing of a song for the band; `merged` has `theirs`, and either can be taken (prd/16 CO-1). */
export type BandClash = { item: string; field: keyof ItemBand; mine: unknown; theirs: unknown };
const FIELD: Partial<Record<BandClash['field'], string>> = {
  key: 'the key',
  tempo: 'the tempo',
  note: 'the note',
  leader: 'who leads',
};
/** What both set, and to what, as people say it. */
export const clashField = (c: BandClash): string => FIELD[c.field] ?? 'something for the band';
export const clashValue = (v: unknown): string =>
  v === undefined ? 'nothing' : typeof v === 'string' || typeof v === 'number' ? String(v) : 'something else';
/** The plan with `mine` where both set the same thing for the band. */
export const withMine = (p: Playlist, clashes: readonly BandClash[]): Playlist => ({
  ...p,
  items: p.items.map((it) => {
    const mine = clashes.filter((c) => c.item === it.id);
    return mine.length && it.kind === 'presentation'
      ? { ...it, band: { ...it.band, ...Object.fromEntries(mine.map((c) => [c.field, c.mine])) } }
      : it;
  }),
});

/** `other`: something was lost beside the clashes. */
export type Merged = { merged: Playlist; lost: boolean; clashes: BandClash[]; other: boolean };

/**
 * Two computers changed one playlist: `mine` and `theirs` (on the hub), both from `base`. Pure. What only one of them
 * changed, added, moved or took out is as they left it; what both changed is as it is in `theirs`, and `lost` says that
 * there was such a thing. An item one of them changed and the other took out stays.
 */
export function mergePlaylists(base: Playlist, mine: Playlist, theirs: Playlist): Merged {
  const loops = movedLoops(base, theirs);
  if (loops.size) return merge(asLoops(base, loops), asLoops(mine, loops), theirs);
  return merge(base, mine, theirs);
}

/**
 * The items that were a deck of the kind "loop" in `base` and are loops of the playlist on the hub since its upgrade
 * (design/37 §6), with their time. Changes made before it, on a computer that was offline, go into the loop.
 */
function movedLoops(base: Playlist, theirs: Playlist): Map<string, FormerLoops> {
  const out = new Map<string, FormerLoops>();
  const was = new Map(base.items.map((it) => [it.id, it]));
  for (const it of theirs.items) {
    const old = was.get(it.id);
    if (it.kind !== 'loop' || old?.kind !== 'presentation') continue;
    const [first] = decksOf(it);
    if (first?.id === `${it.id}-1` && first.presentationId === old.presentationId)
      out.set(it.id, new Map([[old.presentationId, it.defaultSlideMs]]));
  }
  return out;
}

const asLoops = (p: Playlist, loops: ReadonlyMap<string, FormerLoops>): Playlist => ({
  ...p,
  items: p.items.map((it) => loopedItem(it, loops.get(it.id) ?? new Map())),
});

function merge(base: Playlist, mine: Playlist, theirs: Playlist): Merged {
  const clashes: BandClash[] = [];
  let lost = false;
  const pick = <T>(was: T, my: T, their: T): T => {
    if (same(my, was) || same(my, their)) return their;
    if (same(their, was)) return my;
    lost = true;
    return their ?? my;
  };
  const byId = (p: Playlist) => new Map(p.items.map((it) => [it.id, it]));
  const b = byId(base);
  const m = byId(mine);
  const t = byId(theirs);
  // One that both have and `base` has not is from an earlier save of this page: mine is the newer one.
  const item = (id: string): PlaylistItem | undefined =>
    b.has(id) ? both(b.get(id)!, m.get(id), t.get(id)) : (m.get(id) ?? t.get(id));
  /** One set the key, the other wrote a note: a song has both (prd/16 EDIT-4). */
  const both = (was: PlaylistItem, my: PlaylistItem | undefined, their: PlaylistItem | undefined) => {
    if (my?.kind !== 'presentation' || their?.kind !== 'presentation' || was.kind !== 'presentation')
      return pick<PlaylistItem | undefined>(was, my, their);
    const { band: b0, ...w } = was;
    const { band: b1, ...m1 } = my;
    const { band: b2, ...t2 } = their;
    const band = fields(b0, b1, b2, my.id);
    return { ...(pick(w, m1, t2) as typeof their), ...(band ? { band } : {}) };
  };
  const fields = <T extends object>(
    was: T | undefined,
    my: T | undefined,
    their: T | undefined,
    item?: string,
  ) => {
    const keys = [...new Set([was, my, their].flatMap((x) => Object.keys(x ?? {})))] as (keyof T)[];
    const out: Partial<T> = {};
    for (const k of keys) {
      const had = lost;
      lost = false;
      const v = pick(was?.[k], my?.[k], their?.[k]);
      if (lost && item) clashes.push({ item, field: k as keyof ItemBand, mine: my?.[k], theirs: their?.[k] });
      lost = had || (lost && !item);
      if (v !== undefined) out[k] = v;
    }
    return Object.keys(out).length ? (out as T) : undefined;
  };

  const order = (p: Playlist) =>
    p.items.map((it) => it.id).filter((id) => b.has(id) && m.has(id) && t.has(id));
  const moved = (p: Playlist) => !same(order(p), order(base));
  const iLead = moved(mine) && !moved(theirs);
  if (moved(mine) && moved(theirs) && !same(order(mine), order(theirs))) lost = true;
  const [lead, other] = iLead ? [mine, theirs] : [theirs, mine];
  const ids = lead.items.map((it) => it.id);
  // What only the other has comes after the item it follows there.
  other.items.forEach((it, i) => {
    if (!ids.includes(it.id)) ids.splice(i ? ids.indexOf(other.items[i - 1]!.id) + 1 : 0, 0, it.id);
  });

  const serviceDate = pick(base.serviceDate, mine.serviceDate, theirs.serviceDate);
  const serviceTime = pick(base.serviceTime, mine.serviceTime, theirs.serviceTime);
  const band = fields(base.band, mine.band, theirs.band);
  const { serviceDate: _d, serviceTime: _t, band: _b, ...rest } = theirs;
  const merged: Playlist = {
    ...rest,
    name: pick(base.name, mine.name, theirs.name),
    ...(serviceDate === undefined ? {} : { serviceDate }),
    ...(serviceTime === undefined ? {} : { serviceTime }),
    ...(band ? { band } : {}),
    items: ids.flatMap((id) => item(id) ?? []),
  };
  return { merged, lost: lost || clashes.length > 0, clashes, other: lost };
}
