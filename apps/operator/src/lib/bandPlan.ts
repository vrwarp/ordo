import {
  type BandSkip,
  type BandSong,
  type BandTried,
  hasSongChart,
  type Lack,
  lacksOf,
  type PlannedSong,
  type PlaylistItem,
  type Playlist,
  planSong,
  sameKey,
  type Presentation,
  type SongItem,
  songOf,
  type ToldSong,
  withSkip,
} from '@ordo/domain';
import type { BandLeft } from '@ordo/protocol';

/*
 * What Booth says of a song in a plan for the band (prd/16 PLAN-1, PLAN-7). Pure: the rows of Playlists and of Live, the
 * item's settings and the band's card ask the same questions.
 */

const used = new WeakMap<readonly Presentation[], boolean>();
/** Whether the band has anything here: a church without a chart hears nothing of missing ones. */
export function bandUsed(all: readonly Presentation[]): boolean {
  let u = used.get(all);
  if (u === undefined) {
    u = all.some((p) => p.kind === 'song' && !p.archived && (!!p.meta.pdfs?.length || hasSongChart(p)));
    used.set(all, u);
  }
  return u;
}

export const asSong = (it: PlaylistItem, p: Presentation | undefined): SongItem | undefined =>
  it.kind === 'presentation' && p?.kind === 'song' ? (it as SongItem) : undefined;
export function plannedOf(it: PlaylistItem, p: Presentation | undefined): PlannedSong | undefined {
  const s = asSong(it, p);
  return s && planSong(s, songOf(p!));
}
export const songsOfItems = (
  items: readonly PlaylistItem[],
  deck: (id: string) => Presentation | undefined,
): Map<string, BandSong> =>
  new Map(
    items.flatMap((it) => {
      const p = it.kind === 'presentation' ? deck(it.presentationId) : undefined;
      return p?.kind === 'song' ? [[p.id, songOf(p)] as const] : [];
    }),
  );
export const lacksOfItem = (it: PlaylistItem, p: Presentation, wrong?: ReadonlyMap<string, number>): Lack[] =>
  lacksOf({ items: [it] }, new Map([[p.id, songOf(p)]]), wrong);

/** What is missing, in words that fit a row. */
export function lackText(l: Lack): string {
  switch (l.k) {
    case 'chart':
      return 'No chart';
    case 'words':
      return 'Words only';
    case 'key':
      return 'No key';
    case 'pdfKey':
      return `No PDF in ${l.key}`;
    case 'leavesOut':
      return `Not in the order: ${l.sections.join(', ')}`;
    case 'marks':
      return `“${l.name}” has no places marked`;
    case 'link':
      return `The link “${l.name}” does not work`;
    case 'wrong':
      return `“Wrong here” ${l.n === 1 ? 'once' : `${l.n} times`}`;
  }
}
/** What stands in the way of playing it, apart from what is only good to know. */
export const matters = (l: Lack): boolean => l.k !== 'marks' && l.k !== 'leavesOut';

/** Two days before the service and not ready (NEWS-6). `today`: yyyy-mm-dd here. */
export const lateReady = (
  p: { serviceDate?: string; band?: { ready?: unknown } },
  today: string,
): boolean => {
  if (!p.serviceDate || p.band?.ready || p.serviceDate < today) return false;
  return (Date.parse(p.serviceDate) - Date.parse(today)) / 86_400_000 <= 2;
};
export type Told = readonly ToldSong[];

/** What nobody has answered yet. */
export const openOf = (l: BandLeft): BandTried[] => l.tried.filter((t) => !l.settled.includes(t.item));
/** How a record says that the skips of this item are settled: apart from what was tried in it. */
export const skipKey = (s: BandSkip): string => `skip:${s.item}`;
/** What a rehearsal skipped and nobody has answered yet: of items the plan still has, where it does not say so already. */
export function skipsOpen(l: BandLeft, plan: Playlist | undefined): BandSkip[] {
  if (!plan || !l.skips) return [];
  return l.skips.filter((s) => !l.settled.includes(skipKey(s)) && withSkip(plan, s) !== plan);
}
/** How many things wait to be kept or let go. */
export const openCount = (left: readonly BandLeft[], plans: readonly Playlist[]): number =>
  left.reduce(
    (n, l) =>
      n +
      openOf(l).length +
      skipsOpen(
        l,
        plans.find((p) => p.id === l.plan),
      ).length,
    0,
  );

/** What is kept of what was tried, as a change of the plan's item. `own`: the song's own key, which a plan does not repeat. */
export const asChange = (item: string, t: BandTried, own: string | undefined) => ({
  item,
  ...(t.key ? { key: t.key.now && !sameKey(t.key.now, own) ? t.key.now : null } : {}),
  ...(t.order ? { sections: t.order.sections, rises: t.order.rises ?? null } : {}),
  ...(t.extra ? { extra: t.extra } : {}),
  ...(t.note ? { note: t.note } : {}),
});
