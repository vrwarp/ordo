import {
  type Cue,
  type DegradedKind,
  degradedKind,
  LEFT_OUT_REASON,
  type Playlist,
  type PlaylistItem,
  type ResolvedPlaylist,
  decksOf,
} from '@ordo/domain';
import type { MissingDeck } from './leftOut.ts';
import { itemTitle } from './playlistItems.ts';

export type DegradedSummary = {
  /** Whole-service warnings (cueIndex -1): a cached copy, a skipped item, an unreadable presentation. */
  service: string[];
  /**
   * Items the service goes without, on a hub with accounts (design/34 §4.4): which item each comes after, and why. Not its
   * number in the playlist: the lists of the live page count without it, so the same number is another item there. Never
   * the deck's title. Several in the same place share a line; `leftOutCount` items in all. Absent: none.
   */
  leftOut?: string[];
  leftOutCount?: number;
  /**
   * Cues whose slide was replaced by an empty slide, went live without media that is not ready, or is
   * incomplete (a PowerPoint slide LibreOffice is still drawing), with a label the operator recognises and
   * the kind the banner groups them by (`degradedKind`).
   */
  cues: { cueIndex: number; label: string; reason: string; kind: DegradedKind; group: BannerGroup }[];
  /** How many rows each banner group has in all: `cues` is capped for display. */
  counts: Partial<Record<BannerGroup, number>>;
};

/** The groups the live banner shows cue rows in (DegradedBanner.tsx), in its order. */
export const BANNER_GROUPS = ['empty', 'media', 'drawing', 'other'] as const;
export type BannerGroup = (typeof BANNER_GROUPS)[number];

/**
 * The banner group of a row's kind: every kind has one, so no line goLive writes is left out of the banner. A
 * pre-rendered slide without its picture (W33, design/29 §3: critical, never blocks) and a missing slide file (W40) are
 * shown with their own words under "went live with a warning".
 */
export function bannerGroup(kind: DegradedKind): BannerGroup {
  return kind === 'picture' || kind === 'slideFile' ? 'other' : kind;
}

const slides = (n: number) => (n === 1 ? 'One slide' : `${n} slides`);

/**
 * The title of a banner group over its `n` cue rows (DegradedBanner.tsx). The group 'other' carries no count: a row
 * may stand for several slides (a W33 line is one per presentation and names its own count).
 */
export function bannerTitle(group: BannerGroup, n: number): string {
  switch (group) {
    case 'empty':
      return `${slides(n)} could not be shown and ${n === 1 ? 'was' : 'were'} replaced with an empty slide:`;
    case 'media':
      return `${slides(n)} went live without media that is not ready:`;
    case 'drawing':
      return `${slides(n)} from PowerPoint ${n === 1 ? 'is' : 'are'} not fully drawn yet:`;
    default:
      return 'Went live with a warning:';
  }
}

/**
 * What the hub quarantined at goLive (design/25), in the operator's words. Empty when nothing was degraded.
 * Duplicate service reasons are collapsed; cue entries are ordered by cue and capped for display.
 */
export function summarizeDegraded(
  resolved: ResolvedPlaylist | undefined,
  cues: Cue[],
  maxCues = 20,
  stored?: Pick<Playlist, 'items'>,
  /** Why Booth does not have a deck, where the hub said so: a service started without the hub cannot tell. */
  known?: Readonly<Record<string, MissingDeck>>,
): DegradedSummary {
  const list = resolved?.degraded ?? [];
  const whole = list.filter((d) => d.cueIndex < 0);
  const service = [...new Set(whole.filter((d) => !d.itemId).map((d) => d.reason))];
  const out = whole.filter((d) => d.itemId);
  const leftOut = leftOutRows(out as { itemId: string; reason: string }[], resolved, stored, known);
  const cueRows = list
    .filter((d) => d.cueIndex >= 0)
    .sort((a, b) => a.cueIndex - b.cueIndex)
    .map((d) => {
      const c = cues[d.cueIndex];
      const where = c
        ? `${c.sectionLabel ? c.sectionLabel + ': ' : ''}${c.label}`
        : `slide ${d.cueIndex + 1}`;
      const kind = degradedKind(d.reason);
      return { cueIndex: d.cueIndex, label: where, reason: d.reason, kind, group: bannerGroup(kind) };
    });
  const counts: DegradedSummary['counts'] = {};
  for (const r of cueRows) counts[r.group] = (counts[r.group] ?? 0) + 1;
  return {
    service,
    cues: cueRows.slice(0, maxCues),
    counts,
    ...(leftOut.length ? { leftOut, leftOutCount: out.length } : {}),
  };
}

/**
 * "After “Amazing Grace”: not shared with Booth", in the order of the playlist. The running copy does not have the items,
 * the stored playlist does; of those taken out of it since, nothing can be said but how many there are.
 */
function leftOutRows(
  out: readonly { itemId: string; reason: string }[],
  resolved: ResolvedPlaylist | undefined,
  stored: Pick<Playlist, 'items'> | undefined,
  known: Readonly<Record<string, MissingDeck>> = {},
): string[] {
  const items = stored?.items ?? [];
  const at = new Map(
    items.flatMap((it, i) => [[it.id, i] as const, ...decksOf(it).map((d) => [d.id, i] as const)]),
  );
  const place = (id: string) => at.get(id) ?? items.length;
  const rows = new Map<string, { where?: string; why: string; n: number }>();
  for (const { itemId, reason } of [...out].sort((a, b) => place(a.itemId) - place(b.itemId))) {
    const item = items[place(itemId)];
    const deck = decksOf(item).find((d) => d.id === itemId);
    const said = deck && known[deck.presentationId]?.why;
    const why = leftOutWhy(reason, said);
    // A deck of a loop that is on goes by the loop it is missing from.
    const inLoop = item?.kind === 'loop' && resolved?.playlist?.items.find((it) => it.id === item.id);
    const where = inLoop
      ? `In “${cut(itemTitle(inLoop, wordsOf(resolved)))}”`
      : item && neighbour(items.slice(0, place(itemId)), resolved);
    const row = rows.get(`${where} ${why}`);
    if (row) row.n++;
    else rows.set(`${where} ${why}`, { where, why, n: 1 });
  }
  return [...rows.values()].map(({ where, why, n }) => {
    if (where) return n === 1 ? `${where}: ${why}` : `${where}, ${n} items: ${why}`;
    return `${n === 1 ? 'One item' : `${n} items`}: ${why}`;
  });
}

function leftOutWhy(reason: string, said: MissingDeck['why']): string {
  if (said === 'not_shared' || reason === LEFT_OUT_REASON.not_shared) return 'not shared with Booth';
  if (said === 'gone' || reason === LEFT_OUT_REASON.gone) return 'no longer in the library';
  return reason === LEFT_OUT_REASON.not_here ? 'not shared with Booth, or deleted' : reason;
}

const TITLE_MAX = 40;
const cut = (s: string) => (s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1).trimEnd()}…` : s);

const wordsOf = (resolved: ResolvedPlaylist | undefined) => ({
  presentation: (id: string) => resolved?.presentations[id],
  media: (id: string) => resolved?.media[id],
});

/** What is on the live page just before the place of an item that is not: the last of `before` this service has. */
function neighbour(before: readonly PlaylistItem[], resolved: ResolvedPlaylist | undefined): string {
  const here = new Map(resolved?.playlist?.items.map((it) => [it.id, it]));
  const last = before.findLast((it) => here.has(it.id));
  const it = last && here.get(last.id);
  if (!it) return 'At the start';
  // Their words are the running copy's: what the page shows, and only decks Booth went live with.
  const title = cut(itemTitle(it, wordsOf(resolved)));
  return it.kind === 'header' ? `At the start of “${title}”` : `After “${title}”`;
}

/** The title over the lines of `leftOut`. */
export const leftOutTitle = (n: number): string =>
  n === 1
    ? 'One item from the playlist isn’t in this service:'
    : `${n} items from the playlist aren’t in this service:`;

/** A key that changes with the lines, so a dismissal applies only to what was read. */
export function degradedKey(resolved: ResolvedPlaylist | undefined): string {
  if (!resolved?.degraded?.length) return '';
  // Not the copy's id: that changes with everything that is taken into the service (`withTaken`).
  return JSON.stringify([resolved.playlist?.id, ...resolved.degraded.map((d) => d.reason)]);
}
