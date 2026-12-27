import { type Playlist, type Presentation, findDeck } from '@ordo/domain';
import { formatDayTime } from '../i18n/index.ts';
import { capital, placeOf } from './leftOut.ts';

/** Someone's changes to a deck of a playlist that are not in the deck yet (design/28 §17.4), as the hub said. */
export type WaitingDraft = { itemId: string; name: string; mine?: true };

/** A deck or song of a playlist that a phone changed in the last day, as the hub said. */
export type LateChange = { itemId: string; at: string; name?: string };

/** One line each: "“Amazing Grace” was changed on a phone Thu 21:14, by Maria". It is news, and nothing to put right. */
export function lateLines(
  playlist: Pick<Playlist, 'items'>,
  presentations: readonly Pick<Presentation, 'id' | 'title'>[],
  late: readonly LateChange[] | undefined,
): string[] {
  if (!late?.length) return [];
  const title = new Map(presentations.map((p) => [p.id, p.title]));
  const seen = new Set<string>();
  return late.flatMap((d) => {
    const item = findDeck(playlist.items, d.itemId)?.deck;
    if (!item || seen.has(item.presentationId)) return [];
    const name = title.get(item.presentationId);
    if (!name) return [];
    seen.add(item.presentationId);
    return [
      `“${name}” was changed on a phone ${formatDayTime(Date.parse(d.at))}${d.name ? `, by ${d.name}` : ''}`,
    ];
  });
}

/** One line each, by person and deck: "Maria changed “Welcome” on their phone and it is not in the deck yet". */
export function waitingLines(
  playlist: Pick<Playlist, 'items'>,
  presentations: readonly Pick<Presentation, 'id' | 'title'>[],
  drafts: readonly WaitingDraft[] | undefined,
): string[] {
  if (!drafts?.length) return [];
  const title = new Map(presentations.map((p) => [p.id, p.title]));
  const seen = new Set<string>();
  return drafts.flatMap((d) => {
    const found = findDeck(playlist.items, d.itemId);
    if (!found || (playlist.items[found.index] as { skipped?: boolean }).skipped) return [];
    const { index: i, deck: item } = found;
    const key = `${item.presentationId} ${d.mine ? '' : d.name}`;
    if (seen.has(key)) return [];
    seen.add(key);
    // A deck Booth does not have is named by its place only (design/34 §4.4).
    const what = title.has(item.presentationId)
      ? `“${title.get(item.presentationId)}”`
      : capital(placeOf(playlist.items, i));
    return [
      d.mine
        ? `${what}: your changes from your phone are not in the deck yet`
        : `${what}: changes by ${d.name} are not in the deck yet`,
    ];
  });
}
