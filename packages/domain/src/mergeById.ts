import { same } from './jsonEqual.ts';

type WithId = { id: string };
const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isIdList = (x: unknown): x is WithId[] =>
  Array.isArray(x) && x.every((e) => isObject(e) && typeof e.id === 'string');

/**
 * One settings document changed in two places: `mine` and `theirs`, both from `base`. Field by field, and lists of
 * things with an id thing by thing: what only one side changed, added or took out is as that side left it. Where both
 * changed the same field it is as in `mine`. A thing that one side changed and the other took out stays, unless it was
 * taken out here.
 */
export function mergeById<T>(base: T, mine: T, theirs: T): T {
  if (same(mine, base) || same(mine, theirs)) return theirs;
  if (same(theirs, base)) return mine;
  if (isIdList(base) && isIdList(mine) && isIdList(theirs)) return mergeLists(base, mine, theirs) as T;
  if (!isObject(base) || !isObject(mine) || !isObject(theirs)) return mine;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const [b, m, t] = [base[k], mine[k], theirs[k]];
    // An object inside is one thing: half of one side's and half of the other's may be nothing that either meant.
    const v = isIdList(b) && isIdList(m) && isIdList(t) ? mergeById<unknown>(b, m, t) : same(m, b) ? t : m;
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

function mergeLists(base: WithId[], mine: WithId[], theirs: WithId[]): WithId[] {
  const byId = (list: WithId[]) => new Map(list.map((x) => [x.id, x]));
  const [b, m, t] = [byId(base), byId(mine), byId(theirs)];
  const order = (list: WithId[]) => list.map((x) => x.id).filter((id) => b.has(id) && m.has(id) && t.has(id));
  // The order of whoever changed it; what only the other side has comes after what it follows there.
  const lead = same(order(mine), order(base)) ? theirs : mine;
  const other = lead === mine ? theirs : mine;
  const ids = lead.map((x) => x.id);
  const has = new Set(ids);
  other.forEach((x, i) => {
    if (has.has(x.id)) return;
    ids.splice(i ? ids.indexOf(other[i - 1]!.id) + 1 : 0, 0, x.id);
    has.add(x.id);
  });
  return ids.flatMap((id) => {
    const [was, my, their] = [b.get(id), m.get(id), t.get(id)];
    if (my && their) return [was ? mergeById(was, my, their) : my];
    // Taken out here; or taken out there and not changed here.
    if (!my) return was ? [] : [their!];
    return was && same(was, my) ? [] : [my];
  });
}
