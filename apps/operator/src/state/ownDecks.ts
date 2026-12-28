import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type OwnDeckRow, type ShareReq, type SharesRes } from '@ordo/protocol';
import { create } from 'zustand';
import { useLibrary } from './library.ts';
import { useSession } from './session.ts';
import { errorText, toast } from './toasts.ts';

/**
 * "Your decks" in Booth (design/34 §4.4): the decks of the person signed in that Booth cannot use yet. They are in no list
 * of Booth and in no copy on this computer; the hub is asked for their titles when something that shows them opens, and
 * they are forgotten when the last such thing closes (`holdOwnDecks`).
 */
type OwnDecks = {
  list?: OwnDeckRow[];
  /** What others share with them and not with Booth: `may`: theirs to share too, else `owner` is whom to ask. */
  asks?: OwnDeckRow[];
  /** Decks being shared now. */
  sharing: Record<string, true>;
};
export const useOwnDecks = create<OwnDecks>(() => ({ sharing: {} }));

/** Whoever is signed in with an account that has Decks can have decks of their own. */
export const mayHaveDecks = (): boolean => !!useSession.getState().me?.person?.decks;

export async function loadOwnDecks(): Promise<OwnDeckRow[]> {
  if (!mayHaveDecks()) return [];
  try {
    const all = await api<OwnDeckRow[]>(ACCOUNT_ROUTES.ownDecks);
    const list = all.filter((d) => !d.owner);
    useOwnDecks.setState({ list, asks: all.filter((d) => d.owner) });
    return list;
  } catch {
    // Not offered then; the next opening asks again.
    return useOwnDecks.getState().list ?? [];
  }
}

/** The title of a deck of theirs that Booth does not have, or undefined; and whether they can share it. */
export const shareable = (s: OwnDecks, id: string): OwnDeckRow | undefined =>
  s.list?.find((d) => d.id === id) ?? s.asks?.find((d) => d.may && d.id === id);

let holders = 0;
/**
 * For whatever shows them, while it is on the page: "Your decks", and what is said of a playlist's missing decks beside it.
 * Returns what lets go; the last to let go has them forgotten.
 */
export function holdOwnDecks(): () => void {
  holders++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--holders === 0) useOwnDecks.setState({ list: undefined, asks: undefined });
  };
}

/** A folder or a whole library may change at once: one question for all of it. */
const SETTLE_MS = 1000;

/**
 * While "Your decks" is open: read it again when a deck comes into Booth or leaves it, as one of them may be the reader's.
 * Not at other changes: every edit of a deck changes the library too.
 */
export function followOwnDecks(): () => void {
  let was = useLibrary.getState().data.presentations;
  let ids = new Set(was.map((p) => p.id));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const off = useLibrary.subscribe((s) => {
    const now = s.data.presentations;
    if (now === was) return;
    was = now;
    if (now.length === ids.size && now.every((p) => ids.has(p.id))) return;
    ids = new Set(now.map((p) => p.id));
    clearTimeout(timer);
    timer = setTimeout(() => void loadOwnDecks(), SETTLE_MS);
  });
  return () => {
    off();
    clearTimeout(timer);
  };
}

/** Resolves once the deck is in Booth's library, or false after `ms`. */
export function deckArrives(id: string, ms = 4000): Promise<boolean> {
  const here = () => useLibrary.getState().data.presentations.some((p) => p.id === id);
  if (here()) return Promise.resolve(true);
  return new Promise((done) => {
    const end = (v: boolean) => {
      clearTimeout(timer);
      off();
      done(v);
    };
    const timer = setTimeout(() => end(false), ms);
    const off = useLibrary.subscribe(() => here() && end(true));
  });
}

/**
 * Share a deck of one's own, or one that is theirs to edit, with Booth, as can edit (§4.4: a typo can be fixed on Sunday), and wait until Booth has it. False:
 * it did not work, and a message said why.
 */
export async function shareWithBooth(id: string): Promise<boolean> {
  useOwnDecks.setState((s) => ({ sharing: { ...s.sharing, [id]: true } }));
  try {
    const json: ShareReq = { with: { kind: 'booth' }, can: 'edit' };
    await api<SharesRes>(`/presentations/${encodeURIComponent(id)}/shares`, { method: 'PUT', json });
    useOwnDecks.setState((s) => ({
      list: s.list?.filter((d) => d.id !== id),
      asks: s.asks?.filter((d) => d.id !== id),
    }));
    await deckArrives(id);
    return true;
  } catch (e) {
    toast(`Could not share the deck with Booth: ${errorText(e)}`, 'error');
    return false;
  } finally {
    useOwnDecks.setState((s) => {
      const { [id]: _done, ...sharing } = s.sharing;
      return { sharing };
    });
  }
}
