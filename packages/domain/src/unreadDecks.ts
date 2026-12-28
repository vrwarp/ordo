import type { Presentation } from './schemas.ts';

/*
 * The decks of a running service that nobody has read yet. The hub sends a service on as the bytes it was prepared as;
 * it needs a deck's slides only when its words are fixed or its slides hidden or arranged. So its copy holds each deck
 * as those bytes, and reads it when something asks for it. To every reader `presentations` is the same object with the
 * same keys: a deck is read the first time its key is, once, and kept.
 *
 * `{ ...presentations }` and `Object.values` read them all: use `withDeck` to change one, and `isUnread`, `sameDeck` or
 * `deckJson` to ask about one without reading it. On an ordinary object they do what the spread and `===` do.
 */

type Decks = Record<string, Presentation>;
type Cell = { json: Uint8Array; deck?: Presentation };

/** A deck's cell, by the getter its key has: every copy of the object that still has the deck shares it. */
const cells = new WeakMap<() => Presentation, Cell>();

const cellOf = (decks: Decks, id: string): Cell | undefined => {
  const get = Object.getOwnPropertyDescriptor(decks, id)?.get;
  return get && cells.get(get as () => Presentation);
};

const utf8 = new TextDecoder();

/** `presentations` of decks as their JSON bytes, in the order given. */
export function unreadDecks(decks: Iterable<readonly [id: string, json: Uint8Array]>): Decks {
  const out: Decks = {};
  for (const [id, json] of decks) {
    const cell: Cell = { json };
    const get = () => (cell.deck ??= JSON.parse(utf8.decode(json)) as Presentation);
    cells.set(get, cell);
    Object.defineProperty(out, id, { enumerable: true, configurable: true, get });
  }
  return out;
}

/** Whether the deck is there and nobody has read it. */
export const isUnread = (decks: Decks, id: string): boolean => {
  const cell = cellOf(decks, id);
  return !!cell && !cell.deck;
};

/** Whether both hold the very same deck: neither is read to tell. */
export function sameDeck(a: Decks, b: Decks, id: string): boolean {
  const cell = cellOf(a, id);
  return cell ? cell === cellOf(b, id) : !cellOf(b, id) && a[id] !== undefined && a[id] === b[id];
}

/** The bytes the deck came as, which are its JSON for as long as it is that deck; undefined for one made here. */
export const deckJson = (decks: Decks, id: string): Uint8Array | undefined => cellOf(decks, id)?.json;

/** `decks` with `deck` for `id`, the others as they are. */
export function withDeck(decks: Decks, id: string, deck: Presentation): Decks {
  const out: Decks = {};
  for (const key of Object.keys(decks))
    Object.defineProperty(out, key, Object.getOwnPropertyDescriptor(decks, key)!);
  Object.defineProperty(out, id, { value: deck, enumerable: true, configurable: true, writable: true });
  return out;
}
