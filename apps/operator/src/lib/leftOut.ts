import { type Playlist, type PlaylistItem, type Presentation, decksOf } from '@ordo/domain';

/*
 * Playlist items whose deck Booth does not have (design/34 §4.4): not shared with Booth, or deleted. Such an item shows
 * its place and the reason, and never a title: whoever took the deck out of Booth may not want its name seen there.
 * With accounts on, Go live leaves these items out and starts the service with the rest.
 */

/**
 * Why Booth does not have a deck, as the hub said (`GET /playlists/:id/check`); no `why`: not answered yet. `owner`: the
 * name of whose it is, absent for the church's own and from an older hub. `may`: the reader can edit it, and so share it.
 */
export type MissingDeck = {
  why?: 'not_shared' | 'gone' | 'trash';
  /** Of a deck in the trash that the reader may restore: its row there. */
  restore?: string;
  yours?: true;
  owner?: string;
  may?: true;
};

/** What the item's row shows in place of a title. */
export function missingTitle(m: MissingDeck | undefined): string {
  if (m?.why === 'not_shared') return 'Not shared with Booth';
  if (m?.why === 'gone') return 'Deleted deck';
  if (m?.why === 'trash') return 'In the trash';
  return 'Missing presentation';
}

/** What to do about it: the row's second line. */
export function missingHint(m: MissingDeck | undefined): string {
  if (m?.why === 'gone') return 'Take it out of the playlist';
  if (m?.why === 'trash')
    return m.restore ? 'Restore it to use it' : 'Whoever it belongs to can restore it for 30 days';
  if (m?.why === 'not_shared')
    return m.yours
      ? 'This deck is yours: share it with Booth to use it'
      : m.may
        ? `You can edit this deck${m.owner ? ` of ${m.owner}` : ''}: share it with Booth to use it`
        : m.owner
          ? `Ask ${m.owner} to share it with Booth`
          : 'Its owner can share it with Booth';
  return '';
}

export type LeftOutItem = {
  /** The item's, or for a deck in a loop its entry's (design/37). */
  itemId: string;
  deck: string;
  /** "item 3", or "item 3, under “Message”": where the item is, so that nobody needs its title. */
  place: string;
  skipped: boolean;
  missing: MissingDeck;
};

/** Where an item is in its playlist, in words: its number as the rows show it, and the header above it. */
export function placeOf(items: readonly PlaylistItem[], index: number): string {
  let n = 0;
  let under = '';
  for (const it of items.slice(0, index + 1))
    if (it.kind === 'header') under = it.title.trim();
    else n++;
  return `item ${n}${under ? `, under “${under}”` : ''}`;
}

export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The items whose deck is not in this library, in their order. */
export function leftOutItems(
  playlist: Pick<Playlist, 'items'>,
  presentations: readonly Pick<Presentation, 'id'>[],
  missing?: (deck: string) => MissingDeck | undefined,
): LeftOutItem[] {
  const here = new Set(presentations.map((p) => p.id));
  return playlist.items.flatMap((it, i) =>
    decksOf(it).flatMap((d) =>
      here.has(d.presentationId)
        ? []
        : [
            {
              itemId: d.id,
              deck: d.presentationId,
              place: `${it.kind === 'loop' ? 'a deck in the loop, ' : ''}${placeOf(playlist.items, i)}`,
              skipped: it.skipped === true,
              missing: missing?.(d.presentationId) ?? {},
            },
          ],
    ),
  );
}

/** One line for a question or a warning: "Item 3, under “Message”: not shared with Booth. Ask Maria to share it". */
export function leftOutLine(l: LeftOutItem): string {
  const { why, yours, owner, may } = l.missing;
  const reason =
    why === 'gone'
      ? 'the deck was deleted'
      : why === 'trash'
        ? 'the deck is in the trash'
        : why === 'not_shared'
          ? `not shared with Booth${yours ? ' (it is yours)' : may ? '. You can share it' : owner ? `. Ask ${owner} to share it` : ''}`
          : 'not shared with Booth, or deleted';
  return `${capital(l.place)}: ${reason}`;
}

/** The question before Go live (never for a skipped item, which would not be shown anyway). */
export function goLiveWithout(left: readonly LeftOutItem[]): { title: string; text: string } {
  const one = left.length === 1;
  return {
    title: one ? 'Go live without this item?' : `Go live without these ${left.length} items?`,
    text: `${one ? 'Booth does not have the deck of this item' : 'Booth does not have the decks of these items'}, so ${
      one ? 'it is' : 'they are'
    } left out:\n${left.map((l) => `• ${leftOutLine(l)}`).join('\n')}\n\nEverything else in the playlist goes live as usual.`,
  };
}
