import type { ItemAccess } from '@ordo/protocol';
import { useLibrary } from '../state/library.ts';
import type { AccessKind, LibraryData } from './libraryData.ts';

/**
 * What the person signed in may do with a deck, folder or media item (design/32 §4.2), as the hub said with it. The hub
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
/** Share it, move it, delete it, give it away. */
export const mayOwn = (a: ItemAccess): boolean => a.can === 'own';
/** Archive it and make links to it: its owner, or, for one of the church's, whoever may change it. */
export const mayManage = (a: ItemAccess): boolean => a.can === 'own' || (a.can === 'edit' && !a.owner);

export const useAccess = (kind: AccessKind, id: string): ItemAccess =>
  useLibrary((s) => accessTo(s.data, kind, id));
export const useHasOwners = (): boolean => useLibrary((s) => hasOwners(s.data));
