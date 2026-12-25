import {
  type Cue,
  type DegradedKind,
  degradedKind,
  LEFT_OUT_REASON,
  type Playlist,
  type ResolvedPlaylist,
} from '@ordo/domain';
import { capital, type MissingDeck, placeOf } from './leftOut.ts';

export type DegradedSummary = {
  /** Whole-service warnings (cueIndex -1): a cached copy, a skipped item, an unreadable presentation. */
  service: string[];
  /**
   * Items the service goes without, on a hub with accounts (design/32 §4.4): a line for each, with where it is in the
   * playlist (its number and the header above it, the only words such an item has of its own) and why. Never the deck's
   * title. `leftOutCount` items in all: those that are not in the playlist any more share a line. Absent: none.
   */
  leftOut?: string[];
  leftOutCount?: number;
  /**
   * Cues whose slide was replaced by an empty slide, went live without media that is not ready, or is
   * incomplete (a PowerPoint slide LibreOffice is still drawing), with a label the operator recognises and
   * the kind the banner groups them by (`degradedKind`).
   */
  cues: { cueIndex: number; label: string; reason: string; kind: DegradedKind; group: BannerGroup }[];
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
  const leftOut = leftOutRows(out as { itemId: string; reason: string }[], stored, known);
  const cueRows = list
    .filter((d) => d.cueIndex >= 0)
    .sort((a, b) => a.cueIndex - b.cueIndex)
    .slice(0, maxCues)
    .map((d) => {
      const c = cues[d.cueIndex];
      const where = c ? `${c.sectionLabel ? c.sectionLabel + ': ' : ''}${c.label}` : `cue ${d.cueIndex + 1}`;
      const kind = degradedKind(d.reason);
      return { cueIndex: d.cueIndex, label: where, reason: d.reason, kind, group: bannerGroup(kind) };
    });
  return { service, cues: cueRows, ...(leftOut.length ? { leftOut, leftOutCount: out.length } : {}) };
}

/**
 * "Item 3, under “Message”: not shared with Booth", in the order of the playlist. The running copy does not have the items,
 * the stored playlist does; of those taken out of it since, nothing can be said but how many there are.
 */
function leftOutRows(
  out: readonly { itemId: string; reason: string }[],
  stored: Pick<Playlist, 'items'> | undefined,
  known: Readonly<Record<string, MissingDeck>> = {},
): string[] {
  const items = stored?.items ?? [];
  const rows: { at: number; text: string }[] = [];
  const nowhere = new Map<string, number>();
  for (const { itemId, reason } of out) {
    const at = items.findIndex((it) => it.id === itemId);
    const item = items[at];
    const said = item?.kind === 'presentation' ? known[item.presentationId]?.why : undefined;
    const why =
      said === 'not_shared' || reason === LEFT_OUT_REASON.not_shared
        ? 'not shared with Booth'
        : reason === LEFT_OUT_REASON.gone
          ? 'no longer in the library'
          : reason;
    if (item) rows.push({ at, text: `${capital(placeOf(items, at))}: ${why}` });
    else nowhere.set(why, (nowhere.get(why) ?? 0) + 1);
  }
  return [
    ...rows.sort((a, b) => a.at - b.at).map((r) => r.text),
    ...[...nowhere].map(([why, n]) => `${n === 1 ? 'One item' : `${n} items`}: ${why}`),
  ];
}

/** The title over the lines of `leftOut`. */
export const leftOutTitle = (n: number): string =>
  n === 1
    ? 'One item of the playlist is not in this service:'
    : `${n} items of the playlist are not in this service:`;

/** A key that changes with the service, so a dismissal applies only to the service it was made in. */
export function degradedKey(resolved: ResolvedPlaylist | undefined): string {
  if (!resolved?.degraded?.length) return '';
  return `${resolved.manifestId}:${resolved.degraded.length}`;
}
