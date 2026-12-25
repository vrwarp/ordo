import { useEffect } from 'react';
import { useLockedIds } from '../hooks.ts';
import { useLive } from '../state/live.ts';
import { useUnsaved } from '../state/unsaved.ts';

/** After a round that left something unsaved the next one waits this long, then twice as long, up to the second. */
const AGAIN_MS = 10_000;
const LONGEST_MS = 160_000;

/** Save what is unsaved now, asking nothing: the page may be closed in a moment. */
export function saveAllNow(): void {
  for (const it of Object.values(useUnsaved.getState().items)) if (!it.saving) void it.save();
}

/**
 * Decks says that every change is saved by itself, so a deck left with unsaved changes is saved from whatever page is
 * open: one left while the hub was away, or brought back by "Restore". At once, when the hub is back, and then now and
 * again (its socket may be down while it answers requests). `open`: the deck in the editor, which saves by itself. Not
 * while signed out, and not a deck the live service at the church holds.
 */
export function useUnsavedDecks(open: string | undefined, signedOut: boolean): void {
  const locked = useLockedIds();
  const connected = useLive((s) => s.hubConnected);
  const waiting = useUnsaved((s) =>
    Object.values(s.items)
      .filter((it) => it.kind === 'presentation' && it.id !== open && !locked.has(it.id))
      .map((it) => it.key)
      .sort()
      .join('\n'),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: a hub that is back is asked at once
  useEffect(() => {
    if (!waiting || signedOut) return;
    let left = false;
    let ms = AGAIN_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const round = async () => {
      for (const key of waiting.split('\n')) {
        const it = useUnsaved.getState().items[key];
        if (it) await (it.keep ?? it.save)();
        if (left) return;
      }
      timer = setTimeout(() => void round(), ms);
      ms = Math.min(ms * 2, LONGEST_MS);
    };
    void round();
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [waiting, signedOut, connected]);
}
