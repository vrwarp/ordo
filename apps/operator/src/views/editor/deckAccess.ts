import type { ItemAccess } from '@ordo/protocol';
import { accessTo, hasOwners, mayEdit, mayOwn, teamOf } from '../../lib/access.ts';
import type { LibraryData } from '../../lib/libraryData.ts';

/**
 * Why nothing in a deck can be changed by whoever is signed in (design/34 §4.2): it is theirs to look at only, or it is
 * not there for them any more. Beside the live lock it is the editor's one read-only state (`deckLocked` in EditorView).
 */
export type Closed = 'view' | 'gone';

/**
 * What the hub answered about a deck before the library said so. It counts until the library brings something newer about
 * the deck: `at` is what it said then.
 */
export type Refused = { why: Closed; at: ItemAccess | undefined };

/** `undefined`: it may be changed. A hub without accounts closes no deck to anyone. */
export function closedTo(
  lib: Pick<LibraryData, 'access'>,
  id: string | undefined,
  refused?: Refused,
): Closed | undefined {
  if (!lib.access || !id) return undefined;
  const a = lib.access.presentations[id];
  if (refused && (!a || a === refused.at)) return refused.why;
  return a && !mayEdit(a) ? 'view' : undefined;
}

/**
 * Whether a deck may be made a song by whoever is signed in. Songs are Booth's (design/34 §4.1): not made in Decks, and
 * someone's own deck only by them, and a team's not at all.
 */
export function mayBeSong(lib: Pick<LibraryData, 'access'>, id: string, decks: boolean): boolean {
  if (!hasOwners(lib)) return true;
  const a = accessTo(lib, 'presentations', id);
  return !decks && (!a.owner || (mayOwn(a) && !teamOf(a)));
}

/** The line over a deck that cannot be changed; `unsaved`: with changes on this page that are not in it. */
export function closedWords(why: Closed, unsaved: boolean, decks: boolean): string {
  if (why === 'view')
    return unsaved
      ? 'You can only view this deck now. Your last changes are not saved in it.'
      : 'You can view this deck. Make a copy to change it.';
  const gone = decks
    ? 'This deck is not shared with you any more, or it was deleted.'
    : 'This deck is not shared with Booth any more, or it was deleted.';
  return unsaved ? `${gone} Your last changes are not saved in it.` : gone;
}

/** For something the page tried all the same (a shortcut, a drop, a paste). */
export const closedToast = (why: Closed): string =>
  why === 'view'
    ? 'You can only view this deck. Make a copy to change it.'
    : 'This deck is not there for you any more.';
