import type { LoopDeck, LoopEntry, Playlist, PlaylistItem } from './schemas.ts';

/*
 * The decks (and files) a playlist's items show (design/37 §7). A deck is an item's own or an entry's of a loop: whoever
 * looks for decks asks here and never `item.kind === 'presentation'`, which passes over loops without a word
 * (`playlistDecks.sources.test.ts`). All of it takes items as they are stored, before any validation.
 */

export type LoopItem = Extract<PlaylistItem, { kind: 'loop' }>;
type DeckItem = Extract<PlaylistItem, { kind: 'presentation' }>;

/** A deck as a playlist shows it: a presentation item, or a loop's entry. `id` is the item's or the entry's. */
export type DeckUse = Omit<LoopDeck, 'kind'>;

const isDeck = (x: unknown): x is LoopDeck | DeckItem => {
  const d = x as { kind?: unknown; presentationId?: unknown } | null | undefined;
  return d?.kind === 'presentation' && typeof d.presentationId === 'string';
};

/** The entries of a loop; none for any other item. */
export function entriesOf(item: PlaylistItem | null | undefined): readonly LoopEntry[] {
  return item?.kind === 'loop' && Array.isArray(item.entries) ? item.entries : [];
}

/** Every deck an item shows, in order: its own, or those of a loop. */
export function decksOf(item: PlaylistItem | null | undefined): readonly DeckUse[] {
  if (item?.kind === 'loop') return entriesOf(item).filter(isDeck);
  return isDeck(item) ? [item as DeckItem] : [];
}

/** The presentation ids of a playlist, once each, in order. */
export function deckIdsOf(playlist: { items?: unknown } | null | undefined): string[] {
  const items = Array.isArray(playlist?.items) ? (playlist.items as PlaylistItem[]) : [];
  return [...new Set(items.flatMap((it) => decksOf(it).map((d) => d.presentationId)))];
}

/** Whether a playlist shows this deck, in a loop or not. */
export const showsDeck = (playlist: Pick<Playlist, 'items'>, presentationId: string): boolean =>
  playlist.items.some((it) => decksOf(it).some((d) => d.presentationId === presentationId));

/**
 * The item with each of its decks changed by `fn`, or taken out where it answers undefined. Undefined: nothing is left
 * of the item (its deck is out, or everything in the loop is). The same item when nothing changed.
 */
export function mapDecks<T extends PlaylistItem>(
  item: T,
  fn: <D extends DeckUse>(d: D) => D | undefined,
): T | undefined {
  if (isDeck(item)) return fn(item as DeckItem) as T | undefined;
  const was = entriesOf(item);
  if (!was.some(isDeck)) return item;
  const now = was.flatMap((e) => {
    const x = isDeck(e) ? fn(e as LoopDeck) : e;
    return x ? [x] : [];
  });
  if (!now.length) return undefined;
  return now.length === was.length && now.every((e, i) => e === was[i]) ? item : { ...item, entries: now };
}

/**
 * A playlist without the rows whose deck has a reason to be left out, and which rows those were (design/34 §4.4). The one
 * rule for the hub and for a computer that goes live by itself; what the reasons are, each knows. Takes a playlist as stored.
 */
export function withoutDecks<T, W extends string>(
  playlist: T,
  why: (deck: string) => W | undefined,
): { playlist: T; leftOut: { itemId: string; why: W }[] } {
  const items = (playlist as { items?: unknown } | null | undefined)?.items;
  const leftOut: { itemId: string; why: W }[] = [];
  if (!Array.isArray(items)) return { playlist, leftOut };
  // Of a loop only what it may not have goes (design/37), and the loop with the last of it.
  const kept = (items as PlaylistItem[]).flatMap((it) => {
    const now = mapDecks(it, (d) => {
      const left = why(d.presentationId);
      if (left) leftOut.push({ itemId: String(d.id).slice(0, 200), why: left });
      return left ? undefined : d;
    });
    return now === undefined ? [] : [now];
  });
  return { playlist: leftOut.length ? { ...playlist, items: kept } : playlist, leftOut };
}

/** The items with `fn` applied to the deck whose item or entry has this `id`; the same list when there is none. */
export function changeDeck(
  items: readonly PlaylistItem[],
  id: string,
  fn: <D extends DeckUse>(d: D) => D,
): PlaylistItem[] {
  return items.map((it) =>
    decksOf(it).some((d) => d.id === id) ? mapDecks(it, (d) => (d.id === id ? fn(d) : d))! : it,
  );
}

/** Where the deck with this item or entry `id` is: its item's index, and what the playlist says of it. */
export function findDeck(
  items: readonly PlaylistItem[],
  id: string,
): { index: number; deck: DeckUse } | undefined {
  for (const [index, it] of items.entries()) {
    const deck = decksOf(it).find((d) => d.id === id);
    if (deck) return { index, deck };
  }
  return undefined;
}

/** What a loop is called: its own title, else its only entry's name, else "Loop". */
export function loopTitle(
  item: Pick<LoopItem, 'title' | 'entries'>,
  nameOf: (e: LoopEntry) => string | undefined,
): string {
  const own = item.title?.trim();
  if (own) return own;
  return (item.entries.length === 1 && nameOf(item.entries[0]!)) || 'Loop';
}
