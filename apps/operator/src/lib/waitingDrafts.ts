import type { Playlist, Presentation } from '@ordo/domain';
import { capital, placeOf } from './leftOut.ts';

/** Someone's changes to a deck of a playlist that are not in the deck yet (design/28 §17.4), as the hub said. */
export type WaitingDraft = { itemId: string; name: string; mine?: true };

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
    const i = playlist.items.findIndex((it) => it.id === d.itemId);
    const item = playlist.items[i];
    if (item?.kind !== 'presentation' || item.skipped) return [];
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
