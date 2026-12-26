import { useEffect } from 'react';
import { confirmDialog } from '../components/Confirm.tsx';
import { askDrafts, dropDraftOnHub, useDeckDrafts } from '../state/deckDrafts.ts';
import { useLive } from '../state/live.ts';
import { useSession } from '../state/session.ts';
import { errorText, toast } from '../state/toasts.ts';

/** Asks which decks have changes of this person waiting: when Home opens, the hub is back, or the page is seen again. */
export function useDraftList(): void {
  const person = useSession((s) => s.me?.person?.id);
  const connected = useLive((s) => s.hubConnected);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another person, or a hub that is back, is asked at once
  useEffect(() => {
    void askDrafts();
    const seen = () => document.visibilityState === 'visible' && void askDrafts();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [person, connected]);
}

/**
 * Changes that waited in a deck this person has no more (design/28 §17.4): the lines they wrote, to copy out. Not which
 * deck it was: that is no longer theirs to know.
 */
export function LostDrafts() {
  const rows = useDeckDrafts((s) => s.rows);
  const lost = Object.values(rows ?? {}).filter((d) => d.lost);
  if (!lost.length) return null;
  const copy = async (words: string[]) => {
    try {
      await navigator.clipboard.writeText(words.join('\n'));
      toast('Copied.', 'ok');
    } catch {
      toast('This browser does not let the page copy. Select the words instead.', 'warn');
    }
  };
  const discard = async (id: string) => {
    const ok = await confirmDialog('Discard these words?', 'They cannot be brought back.', 'Discard', true);
    if (!ok) return;
    await dropDraftOnHub(id).catch((e) => toast(errorText(e), 'warn'));
  };
  return (
    <section className="lost-drafts" aria-label="Changes in decks you no longer have">
      {lost.map((d) => (
        <div key={d.presentationId} className="banner col" data-lost-draft={d.presentationId}>
          <span>
            {d.words?.length
              ? 'You changed a deck on your phone that is deleted or no longer shared with you. These are your words from it:'
              : 'You changed a deck on your phone that is deleted or no longer shared with you. No new words were in it.'}
          </span>
          {!!d.words?.length && <pre className="lost-words">{d.words.join('\n')}</pre>}
          <div className="row wrap" style={{ gap: 8 }}>
            {!!d.words?.length && (
              <button type="button" onClick={() => void copy(d.words!)}>
                Copy the words
              </button>
            )}
            <button type="button" className="ghost" onClick={() => void discard(d.presentationId)}>
              Discard
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
