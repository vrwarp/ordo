import type { DeckDraft } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { useAppMode } from '../../components/appMode.ts';
import { confirmDialog } from '../../components/Confirm.tsx';
import { DraftChanges } from '../../components/DraftChanges.tsx';
import { draftPutIn, dropDraftOnHub, getDraft } from '../../state/deckDrafts.ts';
import { useSession } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import {
  dropDraft,
  flushDeck,
  putsInDraft,
  restorePresentationDraftFromJournal,
  savePresentationById,
  unsavedOf,
  useEditor,
} from './editorStore.ts';

/**
 * On a computer, over a deck this person changed on a phone without pressing Done (design/28 §17.4): put it in, look at
 * it, or discard it. Nothing is put in by itself. `locked`: the live service has the deck; `closed`: it is only to be
 * looked at now.
 */
export function DraftBanner({
  id,
  locked,
  closed,
  margin,
}: {
  id: string;
  locked: boolean;
  closed: boolean;
  margin?: number | string;
}) {
  const person = useSession((s) => s.me?.person?.id);
  const { decks } = useAppMode();
  // Booth saves with a button: what is unsaved there comes first, or it would go in with the draft.
  const dirty = useEditor((s) => s.id === id && s.dirty) && !decks;
  const [draft, setDraft] = useState<DeckDraft>();
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!person) return setDraft(undefined);
    let left = false;
    const ask = () =>
      void getDraft(id).then(
        (d) => !left && setDraft(d),
        () => undefined,
      );
    ask();
    // Back at the computer after a change on the phone.
    window.addEventListener('focus', ask);
    return () => {
      left = true;
      window.removeEventListener('focus', ask);
    };
  }, [id, person]);
  if (!draft) return null;

  const putIn = async () => {
    setBusy(true);
    try {
      await flushDeck(id);
      const before = !!unsavedOf(id)?.dirty;
      putsInDraft(id, draft.draftRev);
      if (!restorePresentationDraftFromJournal(id, draft.base, draft.draft, draft.slideId)) {
        toast('Save the changes that are open here first, then put these in.', 'warn');
        return;
      }
      // Already in the deck, word for word: there is nothing to save.
      const ok = !unsavedOf(id)?.dirty || (await savePresentationById(id));
      if (!ok) {
        // Still on the hub, so it is not left here to go in by itself later.
        if (!before && decks) dropDraft(id);
        return;
      }
      await dropDraftOnHub(id).catch(() => undefined);
      draftPutIn(id);
      setDraft(undefined);
      setLooking(false);
      toast('Your changes from your phone are in the deck now.', 'ok');
    } finally {
      putsInDraft(id, undefined);
      setBusy(false);
    }
  };
  const discard = async () => {
    if (
      !(await confirmDialog(
        'Discard your changes?',
        'What you changed on your phone is not in the deck yet. It cannot be brought back.',
        'Discard',
        true,
      ))
    )
      return;
    try {
      await dropDraftOnHub(id);
      setDraft(undefined);
      setLooking(false);
    } catch (e) {
      toast(`Your changes could not be discarded: ${errorText(e)}`, 'warn');
    }
  };
  const why = locked
    ? 'It can be put in when the service has ended.'
    : closed
      ? 'You cannot change this deck any more.'
      : dirty
        ? 'Save what you changed here first.'
        : undefined;
  const put = (
    <button
      type="button"
      className="small primary"
      disabled={busy || !!why}
      title={why}
      onClick={() => void putIn()}
    >
      Put it in
    </button>
  );
  return (
    <div className="banner blue row wrap" style={{ margin }} role="status" data-draft-waits>
      <span className="grow" style={{ flexBasis: 220 }}>
        <b>Not in the deck yet:</b> what you changed on your phone. {why}
      </span>
      {put}
      <button type="button" className="small" onClick={() => setLooking(true)}>
        Look at it
      </button>
      <button type="button" className="small ghost" disabled={busy} onClick={() => void discard()}>
        Discard
      </button>
      {looking && (
        <DraftChanges base={draft.base} draft={draft.draft} onClose={() => setLooking(false)} footer={put} />
      )}
    </div>
  );
}
