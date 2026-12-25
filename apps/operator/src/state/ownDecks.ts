import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type OwnDeckRow, type ShareReq, type SharesRes } from '@ordo/protocol';
import { create } from 'zustand';
import { useLibrary } from './library.ts';
import { useSession } from './session.ts';
import { errorText, toast } from './toasts.ts';

/**
 * "Your decks" in Booth (design/32 §4.4): the decks of the person signed in that Booth cannot use yet. They are in no list
 * of Booth and in no copy on this computer; the hub is asked for their titles when the panel that offers them opens, and
 * they are forgotten when it closes.
 */
type OwnDecks = {
  list?: OwnDeckRow[];
  /** Decks being shared now. */
  sharing: Record<string, true>;
};
export const useOwnDecks = create<OwnDecks>(() => ({ sharing: {} }));

/** Whoever is signed in with an account that has Decks can have decks of their own. */
export const mayHaveDecks = (): boolean => !!useSession.getState().me?.person?.decks;

export async function loadOwnDecks(): Promise<OwnDeckRow[]> {
  if (!mayHaveDecks()) return [];
  try {
    const list = await api<OwnDeckRow[]>(ACCOUNT_ROUTES.ownDecks);
    useOwnDecks.setState({ list });
    return list;
  } catch {
    // Not offered then; the next opening asks again.
    return useOwnDecks.getState().list ?? [];
  }
}

export const forgetOwnDecks = (): void => useOwnDecks.setState({ list: undefined });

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
 * Share one's own deck with Booth, as can edit (§4.4: a typo can be fixed on Sunday), and wait until Booth has it. False:
 * it did not work, and a message said why.
 */
export async function shareWithBooth(id: string): Promise<boolean> {
  useOwnDecks.setState((s) => ({ sharing: { ...s.sharing, [id]: true } }));
  try {
    const json: ShareReq = { with: { kind: 'booth' }, can: 'edit' };
    await api<SharesRes>(`/presentations/${encodeURIComponent(id)}/shares`, { method: 'PUT', json });
    useOwnDecks.setState((s) => ({ list: s.list?.filter((d) => d.id !== id) }));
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
