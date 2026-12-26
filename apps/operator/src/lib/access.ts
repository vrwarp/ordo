import type { ItemAccess } from '@ordo/protocol';
import { useLibrary } from '../state/library.ts';
import type { AccessKind, LibraryData } from './libraryData.ts';

/**
 * What the person signed in may do with a deck, folder or media item (design/34 §4.2), as the hub said with it. The hub
 * refuses what is not allowed whatever a page shows; this only keeps a page from offering it. On a hub without accounts
 * everyone may do everything, as before.
 */
const EVERYTHING: ItemAccess = { can: 'own' };

/**
 * An item the hub has not described yet is one this page has just made (its own copy is ahead of the hub's message), so
 * it is theirs.
 */
const MINE: ItemAccess = { can: 'own', mine: true };

export function accessTo(lib: Pick<LibraryData, 'access'>, kind: AccessKind, id: string): ItemAccess {
  return lib.access ? (lib.access[kind][id] ?? MINE) : EVERYTHING;
}

/** Accounts are on: decks have owners and can be shared with people. */
export const hasOwners = (lib: Pick<LibraryData, 'access'>): boolean => !!lib.access;

export const mayEdit = (a: ItemAccess): boolean => a.can !== 'view';
/** Delete it, give it away. */
export const mayOwn = (a: ItemAccess): boolean => a.can === 'own';
/** Say who has it, with links too, and move it: its owner and whoever may change it in Decks (design/34 §4.2). */
export const mayPass = (a: ItemAccess): boolean => a.can === 'own' || !!a.share;
/** Archive it: its owner, or, for one of the church's, whoever may change it. */
export const mayManage = (a: ItemAccess): boolean => a.can === 'own' || (a.can === 'edit' && !a.owner);

/**
 * Whether "Remove from Booth" is offered for a deck or folder: a person's, and one of the church's that stays with
 * everyone in Decks. What only Booth has is deleted or archived instead, and songs are always Booth's.
 */
export function mayLeaveBooth(a: ItemAccess, song = false): boolean {
  return !!a.booth && !song && (!!a.owner || !!a.everyone);
}

/**
 * What a link to a deck on a page of Booth may offer: to change it, to look at it, or nothing (a service may be running a
 * deck that has left Booth since).
 */
export function deckLink(
  lib: Pick<LibraryData, 'access' | 'presentations'>,
  id: string,
): 'edit' | 'view' | undefined {
  if (!lib.access) return 'edit';
  if (!lib.presentations.some((p) => p.id === id)) return undefined;
  return mayEdit(accessTo(lib, 'presentations', id)) ? 'edit' : 'view';
}

/**
 * The shared media, for a list to choose from: media kept with someone's deck is left out, though the page may hold it to
 * draw that deck.
 */
export const isShared = (lib: Pick<LibraryData, 'access'>, mediaId: string): boolean =>
  !lib.access?.media[mediaId]?.held;

export const useAccess = (kind: AccessKind, id: string): ItemAccess =>
  useLibrary((s) => accessTo(s.data, kind, id));
export const useHasOwners = (): boolean => useLibrary((s) => hasOwners(s.data));
