import { describe, expect, it } from 'vitest';
import type { Presentation } from './schemas.ts';
import { deckJson, isUnread, sameDeck, unreadDecks, withDeck } from './unreadDecks.ts';

const deck = (id: string) => ({ id, title: `Deck ${id}`, sections: [] }) as unknown as Presentation;
const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));
const three = () => unreadDecks(['b', 'a', 'c'].map((id) => [id, bytes(deck(id))] as const));

describe('decks nobody has read', () => {
  it('is an ordinary object to a reader, and reads a deck once, when it is asked for', () => {
    const d = three();
    expect(Object.keys(d)).toEqual(['b', 'a', 'c']);
    expect('a' in d && Object.hasOwn(d, 'a')).toBe(true);
    expect(d.nobody).toBeUndefined();
    expect(['a', 'b', 'c'].every((id) => isUnread(d, id))).toBe(true);
    expect(d.a).toEqual(deck('a'));
    expect(d.a).toBe(d.a);
    expect([isUnread(d, 'a'), isUnread(d, 'b')]).toEqual([false, true]);
    expect(JSON.stringify(d)).toBe(JSON.stringify({ b: deck('b'), a: deck('a'), c: deck('c') }));
  });

  it('changes one without reading the others, whichever form they have', () => {
    const d = three();
    const now = { ...deck('a'), title: 'Changed' };
    const next = withDeck(d, 'a', now);
    expect(Object.keys(next)).toEqual(['b', 'a', 'c']);
    expect(next.a).toBe(now);
    expect([sameDeck(d, next, 'a'), sameDeck(d, next, 'b')]).toEqual([false, true]);
    expect([isUnread(d, 'a'), isUnread(d, 'b'), isUnread(next, 'a')]).toEqual([true, true, false]);
    expect(deckJson(next, 'a')).toBeUndefined();
    expect(deckJson(next, 'b')).toEqual(bytes(deck('b')));
    // Read through one, it is read for both: they share the deck.
    expect(next.b).toBe(d.b);

    const plain = { a: deck('a'), b: deck('b') };
    expect(withDeck(plain, 'a', now)).toEqual({ ...plain, a: now });
    expect(sameDeck(plain, withDeck(plain, 'a', now), 'b')).toBe(true);
    expect([isUnread(plain, 'a'), sameDeck(plain, d, 'a'), sameDeck(plain, plain, 'x')]).toEqual([
      false,
      false,
      false,
    ]);
  });
});
