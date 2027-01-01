/** Whom an open chart goes with, and where they are (prd/16 FOLL, LEAD). */
import type { BandLive, BandPos, PlannedSong } from '@ordo/domain';
import type { Band } from './store.ts';

export type With = {
  /** `service`: the booth; `lead`: whoever leads. */
  kind: 'service' | 'lead';
  by?: string;
  away?: boolean;
  run: string;
  plan: string;
  pos?: BandPos;
  rehearsal?: boolean;
};

/** What this set could go with: the booth's service of it, or somebody who leads it. A song of no set: whatever runs here. */
export function leaders(b: Band, plan: string | undefined): { service?: With; lead?: With } {
  const { live, led } = b.now;
  const l = live.from === 'service' ? led : live.from === 'lead' ? live : undefined;
  return {
    ...(live.from === 'service' && live.plan && (!plan || live.plan === plan)
      ? {
          service: {
            kind: 'service',
            run: live.plan,
            plan: live.plan,
            ...(live.pos ? { pos: live.pos } : {}),
            ...(live.rehearsal ? { rehearsal: true } : {}),
          },
        }
      : {}),
    ...(l?.lead && l.run && l.plan && (plan ? l.plan === plan : b.planOf(l.plan))
      ? {
          lead: {
            kind: 'lead',
            run: l.run,
            plan: l.plan,
            by: l.lead.by,
            ...(l.lead.away ? { away: true } : {}),
            ...(l.pos ? { pos: l.pos } : {}),
          },
        }
      : {}),
  };
}

/** The place in the order a chart shows for where the band is; undefined: it stays where it is. */
export function placeFor(pos: BandPos, s: Pick<PlannedSong, 'steps' | 'sections'>): number | undefined {
  if (pos.at < 0) return pos.section ? undefined : 0;
  let at = Math.min(pos.at, s.steps.length - 1);
  if (at < 0) return undefined;
  // The booth's order may be newer or older than the one here: the section counts, at the nearest place of it.
  if (pos.section && s.steps[at]?.section !== pos.section) {
    const same = s.steps.flatMap((x, i) => (x.section === pos.section ? [i] : []));
    if (!same.length) return undefined;
    at = same.reduce((a, i) => (Math.abs(i - pos.at) < Math.abs(a - pos.at) ? i : a));
  }
  // The words are gone, and the band plays what only it has (FOLL-5).
  const next = s.steps[at + 1];
  if (pos.blank && next && s.sections.find((x) => x.id === next.section)?.band) return at + 1;
  return at;
}

/** The song to have open for an item: itself, else the next one to come, else the last one before it. */
export function songAt(live: BandLive, item: string): string | undefined {
  if (live.items.find((x) => x.id === item)?.song) return item;
  const at = live.items.findIndex((x) => x.id === item);
  return (
    nextSongAfter(live, item) ??
    live.items.slice(0, Math.max(0, at)).findLast((x) => x.song && !x.skipped)?.id
  );
}

/** What to have open of a set to be where the band is. */
export function bandItem(b: Band, plan: string, pos: BandPos | undefined): string | undefined {
  const p = b.planOf(plan);
  const songs = p ? b.songsOf(p) : [];
  return (
    (pos && (songs.some((x) => x.item === pos.item) ? pos.item : songAt(b.now.live, pos.item))) ??
    songs[0]?.item
  );
}

/** The songs of what runs, and the one that comes after an item without a song (FOLL-11). */
export function nextSongAfter(live: BandLive, item: string): string | undefined {
  const at = live.items.findIndex((x) => x.id === item);
  if (at < 0) return undefined;
  return live.items.slice(at + 1).find((x) => x.song && !x.skipped)?.id;
}
