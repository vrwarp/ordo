import type { MePerson } from '@ordo/protocol';
import { useMemo } from 'react';
import { create } from 'zustand';
import { mayEdit } from '../lib/access.ts';
import type { LibraryData } from '../lib/libraryData.ts';
import { useLibrary } from '../state/library.ts';
import { useSession } from '../state/session.ts';
import {
  type HomeLists,
  homeLists,
  type Open,
  type Place,
  placeOfTeam,
  type Reader,
  teamIn,
} from './deckList.ts';

/**
 * What Home has open: a place of the side list (accounts only), and a folder. New decks and imports go into that folder.
 * It stays open while the person is in a deck.
 */
export const useFolder = create<Open>(() => ({}));
export const openPlace = (place: Place | undefined, id?: string): void => useFolder.setState({ place, id });

type Session = ReturnType<typeof useSession.getState>;
/**
 * Who is signed in, for the lists; an offline start knows the person and not their teams. A sign-in that ended leaves the
 * page as it was, behind the card that asks for a new one (`Shell signedOut`).
 */
export const readerOf = (s: Session): Reader | undefined => {
  if (!s.me) return s.offlinePerson && NO_TEAMS;
  const p = s.me.person ?? s.ended;
  return p && person(p);
};
const NO_TEAMS: Reader = { booth: false, teams: [] };
type Who = Partial<Pick<MePerson, 'teams' | 'booth'>>;
const readers = new WeakMap<Who, Reader>();
function person(p: Who): Reader {
  if (!p.teams) return NO_TEAMS;
  let r = readers.get(p);
  if (!r) readers.set(p, (r = { booth: p.booth !== 'none', teams: p.teams }));
  return r;
}
/** Signed in with a PIN on a hub where people have accounts, or was until the session ended under the page. */
export const isPin = (s: Session): boolean => !!s.me?.accounts && !s.me.person && !s.ended;

/** The lists of one library for one reader, made once whoever asks (Home, the dialogs, the import page). */
let last: { lib: LibraryData; reader: Reader | undefined; lists: HomeLists } | undefined;
function listsOf(lib: LibraryData, reader: Reader | undefined): HomeLists | undefined {
  const { access } = lib;
  if (!access) return undefined;
  const same =
    last &&
    last.reader === reader &&
    last.lib.presentations === lib.presentations &&
    last.lib.folders === lib.folders &&
    // Pictures have an entry too, and come and go without changing a list.
    last.lib.access?.presentations === access.presentations &&
    last.lib.access.folders === access.folders;
  if (!same) last = { lib, reader, lists: homeLists({ ...lib, access }, reader) };
  return last!.lists;
}

/** Undefined on a hub without accounts: Home is then one list, as before. */
export function useHomeLists(): HomeLists | undefined {
  const lib = useLibrary((s) => s.data);
  const reader = useSession(readerOf);
  return useMemo(() => listsOf(lib, reader), [lib, reader]);
}
export const homeListsNow = (): HomeLists | undefined =>
  listsOf(useLibrary.getState().data, readerOf(useSession.getState()));

/** Where a new deck goes: the folder, when it may take one; else nowhere in particular (a person's: My decks). */
export function landing(l: HomeLists | undefined, folderId: string | undefined): string | undefined {
  if (!l || !folderId) return folderId;
  const a = l.access.folders[folderId];
  return l.folders.has(folderId) && (!a || mayEdit(a)) ? folderId : undefined;
}

/**
 * Whose a new deck is that goes into no folder: the open team's; in every other place the first one's, My decks. `query`:
 * how the hub is told (`?place=`); in a folder it is whose the folder is.
 */
export const newIn = (place: Place | undefined, folderId?: string): string | undefined =>
  folderId || (place === 'booth' && looksAtBooth()) ? undefined : teamIn(place);
/** Someone who only looks at Booth (design/28 §17.10) sees it as a place, and puts nothing there and takes nothing out. */
export const looksAtBooth = (): boolean => useSession.getState().me?.person?.booth === 'view';
export const placeQuery = (team: string | undefined): string =>
  team ? `place=${encodeURIComponent(team)}` : '';

/** Something new comes from here: Home shows the list it lands in, or its maker would look for it in the wrong one. */
export function goWhereItLands(folderId: string | undefined, team?: string): void {
  const l = homeListsNow();
  if (!l || folderId) return;
  openPlace(team ? placeOfTeam(team) : l.shelves[0]!.place);
}
