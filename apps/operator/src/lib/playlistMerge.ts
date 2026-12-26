import type { Playlist, PlaylistItem } from '@ordo/domain';
import { same } from './jsonEqual.ts';

/**
 * Two computers changed one playlist: `mine` and `theirs` (on the hub), both from `base`. Pure. What only one of them
 * changed, added, moved or took out is as they left it; what both changed is as it is in `theirs`, and `lost` says that
 * there was such a thing. An item one of them changed and the other took out stays.
 */
export function mergePlaylists(
  base: Playlist,
  mine: Playlist,
  theirs: Playlist,
): { merged: Playlist; lost: boolean } {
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
    b.has(id) ? pick(b.get(id), m.get(id), t.get(id)) : (m.get(id) ?? t.get(id));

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
  const { serviceDate: _d, serviceTime: _t, ...rest } = theirs;
  const merged: Playlist = {
    ...rest,
    name: pick(base.name, mine.name, theirs.name),
    ...(serviceDate === undefined ? {} : { serviceDate }),
    ...(serviceTime === undefined ? {} : { serviceTime }),
    items: ids.flatMap((id) => item(id) ?? []),
  };
  return { merged, lost };
}
