import type { Presentation } from '@ordo/domain';
import { useEffect } from 'react';
import { useLibrary } from '../../state/library.ts';
import { enterDeck, useLocks } from '../../state/slideLocks.ts';
import { toast } from '../../state/toasts.ts';
import { flushDeck, mergeTheirs, save, setAutoSave, useEditor } from './editorStore.ts';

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
 * Decks' saving (design/31 W4): the open deck saves by itself, and what others save shows in it. `readOnly`: the
 * live service holds the deck, so nothing is saved until it ends.
 */
export function useDeckSaving(id: string, on: boolean, readOnly: boolean): void {
  useEffect(() => {
    if (!on) return;
    setAutoSave({
      by: () => useLocks.getState().name,
      onSecond: (s) => toast(secondWords(s), 'warn', 12_000),
    });
    return () => setAutoSave(undefined);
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
        const ok = await save();
        const now = useEditor.getState();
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
  // Another person's save: into the open deck at once, unsaved edits kept.
  const theirs = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const base = useEditor((s) => (s.id === id ? s.base : undefined));
  const saving = useEditor((s) => s.saving);
  useEffect(() => {
    if (!on || !theirs || !base || saving || theirs.rev <= base.rev) return;
    mergeTheirs({ id, base }, theirs);
  }, [on, id, theirs, base, saving]);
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
