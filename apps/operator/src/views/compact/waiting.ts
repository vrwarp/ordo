import { useEffect, useMemo } from 'react';
import { askDrafts, useDeckDrafts } from '../../state/deckDrafts.ts';
import { askDraftsHere, useDraftsHere, waitingHere } from '../../state/draftsHere.ts';
import { useLibrary } from '../../state/library.ts';
import { useSession } from '../../state/session.ts';
import { useUnsaved } from '../../state/unsaved.ts';

/** What an earlier page load left on this phone for whoever is signed in. */
export function useLeftHere(): ReturnType<typeof waitingHere> {
  const left = useDraftsHere((s) => s.left);
  const rows = useDeckDrafts((s) => s.rows);
  const person = useSession((s) => (s.me?.person ?? s.offlinePerson)?.id);
  const presentations = useLibrary((s) => s.data.presentations);
  const playlists = useLibrary((s) => s.data.playlists);
  useEffect(() => void askDraftsHere(), []);
  return useMemo(
    () => waitingHere(left, { person, rows, presentations, playlists }),
    [left, person, rows, presentations, playlists],
  );
}

/** Whether this person has changes to a presentation that are not in it yet: on the hub, or on this phone. */
export function useWaiting(): (id: string) => boolean {
  const rows = useDeckDrafts((s) => s.rows);
  const here = useUnsaved((s) => s.items);
  const left = useLeftHere();
  useEffect(() => void askDrafts(), []);
  return (id) => !!rows?.[id] || !!here[`pres:${id}`] || id in left.decks;
}
