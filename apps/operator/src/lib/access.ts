import { type ItemAccess, TEAM_OWNER } from '@ordo/protocol';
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
/** All of it: also give it away, take it out of the team it lives in, and delete it for good. */
export const mayOwn = (a: ItemAccess): boolean => a.can === 'own';
/** Say who has it, with links too, and move it: its owner and whoever may change it in Decks (design/34 §4.2). */
export const mayPass = (a: ItemAccess): boolean => mayManage(a) || !!a.share;
/** Archive it, delete it into the trash, sort it into folders: its owner, and the people of the team it lives in. */
export const mayManage = (a: ItemAccess): boolean => a.can === 'own' || a.can === 'team';

/** The team an item lives in (design/35): its id, `booth` for what is nobody's; undefined: it is a person's. */
export const teamOf = (a: ItemAccess): string | undefined =>
  !a.owner
    ? a.mine
      ? undefined
      : 'booth'
    : a.owner.id.startsWith(TEAM_OWNER)
      ? a.owner.id.slice(TEAM_OWNER.length)
      : undefined;

/** Whether "Stop sharing with Booth" is offered: for what is lent to it. What lives there is moved or deleted instead. */
export const mayLeaveBooth = (a: ItemAccess, song = false): boolean => !!a.booth && !song && !!a.owner;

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
