import type { Media, Playlist, Presentation } from '@ordo/domain';
import { withOurs } from './clash.ts';
import { addedSave, isSave, type SavedHere, type Waiting } from './waiting.ts';

/**
 * Somebody looked at what was left out of a save: at the place `key`, or at all of it. `theirs`: it stays as the hub has it.
 * `ours`: another save, made from what the hub has now (`hubs`; none: it was deleted there, and is brought back).
 */
export function decided(
  list: readonly Waiting[],
  which: string,
  choice: 'ours' | 'theirs',
  key: string | undefined,
  hubs: object | undefined,
  at: number,
  id: () => string,
): Waiting[] {
  const w = list.find((x) => x.id === which);
  if (!w || !isSave(w) || w.state !== 'left-out') return [...list];
  const mine = (w.clashes ?? []).filter((c) => key === undefined || c.key === key);
  const rest = (w.clashes ?? []).filter((c) => !mine.includes(c));
  if (w.what === 'font')
    return list.map((x) =>
      x === w
        ? { ...w, at, ...(choice === 'ours' ? { state: 'waiting' } : { state: 'confirmed', let: true }) }
        : x,
    );
  const now = {
    ...w,
    at,
    clashes: rest,
    state: rest.length ? 'left-out' : 'confirmed',
    ...(choice === 'theirs' ? { let: true } : {}),
  } as Waiting;
  const out = list.map((x) => (x === w ? now : x));
  if (choice === 'theirs') return out;
  // What waits here of it already was made after this.
  const open = out.find((x) => isSave(x) && x.state === 'waiting' && x.entity.id === w.entity.id);
  const on = (open && isSave(open) ? open.entity : hubs) as Presentation | Playlist | Media | undefined;
  const entity = !on
    ? w.entity
    : mine.length
      ? mine.reduce<Presentation | Playlist | Media>((x, c) => withOurs(w.what, x, w.entity, w.base, c), on)
      : { ...w.entity, rev: on.rev };
  return addedSave(
    out,
    { what: w.what, entity: { ...entity, rev: entity.rev + 1 } } as SavedHere,
    hubs as Presentation | undefined,
    at,
    id,
  );
}
