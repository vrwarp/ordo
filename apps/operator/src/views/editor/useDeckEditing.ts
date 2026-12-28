import { ApiFailure, api, isLocalTransport } from '@ordo/client';
import type { Presentation } from '@ordo/domain';
import { useEffect, useRef } from 'react';
import { hasOwners } from '../../lib/access.ts';
import { useLibrary } from '../../state/library.ts';
import { currentRole } from '../../state/session.ts';
import { enterDeck, useLocks } from '../../state/slideLocks.ts';
import { toast } from '../../state/toasts.ts';
import { type Closed, closedTo } from './deckAccess.ts';
import { closedNow, flushDeck, takeTheirs, refuseDeck, save, setAutoSave, useEditor } from './editorStore.ts';

/** Decks saves this long after the last change. */
export const AUTOSAVE_MS = 2000;
/** After a save that failed (the hub away, the deck in the live service). */
const RETRY_MS = 8000;

/** What the notice about second versions says. */
export function secondWords(second: readonly { n: number; deleted: boolean }[]): string {
  const f = second[0]!;
  if (second.length > 1)
    return `Someone changed ${second.length} of the slides you were editing. Your versions are kept right after theirs, hidden.`;
  return f.deleted
    ? 'Someone deleted the slide you were editing. Your version is kept, hidden.'
    : `Someone also changed slide ${f.n}. Your version is right after it, hidden.`;
}

/**
 * From here on this page saves decks by itself, as Decks does: also one that is not open any more. It is never taken
 * back: what a closed editor left is still to be saved (decks/unsavedDecks.ts).
 */
export function savesItself(): void {
  setAutoSave({
    by: () => useLocks.getState().name,
    onSecond: (s) => toast(secondWords(s), 'warn', 12_000),
  });
}

/**
 * Decks' saving (design/31 W4): the open deck saves by itself, and what others save shows in it. `readOnly`: nothing is
 * saved now (the live service holds the deck, or it is only to be looked at).
 */
export function useDeckSaving(id: string, on: boolean, readOnly: boolean): void {
  useEffect(() => {
    if (on) savesItself();
  }, [on]);
  useEffect(() => {
    if (!on || readOnly) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Presentation | undefined;
    const arm = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const s = useEditor.getState();
        if (s.id !== id || !s.dirty) return;
        if (s.saving) return arm(300);
        // The sign-in ended: nothing can be saved until somebody signs in again, and the page says so.
        if (!currentRole() && !isLocalTransport()) return arm(AUTOSAVE_MS);
        const ok = await save();
        const now = useEditor.getState();
        // What the hub will not take from this person is not sent again until it is changed.
        if (!ok && now.notYours === now.draft) return;
        if (now.id === id && now.dirty) arm(ok ? AUTOSAVE_MS : RETRY_MS);
      }, ms);
    };
    const look = () => {
      const s = useEditor.getState();
      if (s.id !== id || !s.dirty || s.draft === last) return;
      last = s.draft;
      arm(AUTOSAVE_MS);
    };
    look();
    const off = useEditor.subscribe(look);
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushDeck(id);
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      off();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHide);
      void flushDeck(id);
    };
  }, [id, on, readOnly]);
  // Another person's save: into the open deck at once, unsaved edits kept; also, in both apps, into one that is only
  // looked at, unless it holds changes from before it was.
  const theirs = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const base = useEditor((s) => (s.id === id ? s.base : undefined));
  const saving = useEditor((s) => s.saving);
  const closed = useClosed(id);
  useEffect(() => {
    if (!theirs || !base || saving || theirs.rev <= base.rev) return;
    if (closed ? useEditor.getState().dirty : !on) return;
    void takeTheirs({ id, base }, theirs);
  }, [on, id, theirs, base, saving, closed]);
}

/** Why the deck cannot be changed by whoever is signed in, as it is now (design/34 §4.2). */
export function useClosed(id: string): Closed | undefined {
  const access = useLibrary((s) => s.data.access);
  const refused = useEditor((s) => s.refused[id]);
  return closedTo({ access }, id, refused);
}

/**
 * A deck that is open and leaves the library was taken away from this person, or deleted: at once it is not changed any
 * more, and the hub is asked whether it is really gone (the owner of a deck taken out of Booth may still open it there).
 * One that comes back is open again (`closedTo`). `ready`: its draft is on the page.
 */
export function useStillThere(id: string, ready: boolean): void {
  const there = useLibrary((s) => !hasOwners(s.data) || s.data.presentations.some((p) => p.id === id));
  const loaded = useLibrary((s) => s.loaded);
  const was = useRef(false);
  useEffect(() => {
    if (there) was.current = true;
    if (there || !ready || !loaded) return;
    if (was.current) refuseDeck(id, 'gone');
    let left = false;
    api<Presentation>(`/presentations/${encodeURIComponent(id)}`).then(
      () => {
        if (!left && closedNow(id) === 'gone') refuseDeck(id, undefined);
      },
      (e) => {
        if (!left && e instanceof ApiFailure && e.status === 404) refuseDeck(id, 'gone');
      },
    );
    return () => {
      left = true;
    };
  }, [id, there, ready, loaded]);
}

/** The slide locks of the open deck, in both apps. */
export function useDeckLocks(id: string, ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    return enterDeck(id, {
      onLost: () => {
        const l = useLocks.getState().lost;
        toast(
          `${l?.by || 'Someone'} took over the slide you were editing. Your work on it is saved.`,
          'warn',
          8000,
        );
        return flushDeck(id);
      },
    });
  }, [id, ready]);
}
