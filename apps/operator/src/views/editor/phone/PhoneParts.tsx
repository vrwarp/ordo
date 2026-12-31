import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmDialog } from '../../../components/Confirm.tsx';
import { DraftChanges } from '../../../components/DraftChanges.tsx';
import { Icon } from '../../../components/Icons.tsx';
import { thisIsPhone } from '../../../lib/layout.ts';
import { keepsDrafts } from '../../../state/deckDrafts.ts';
import { journalFlushNow } from '../../../state/draftJournal.ts';
import { useLibrary } from '../../../state/library.ts';
import { useLive } from '../../../state/live.ts';
import { parkActivePresentation, redo, undo, useEditor } from '../editorStore.ts';
import {
  discardDraft,
  draftChanged,
  endsWaiting,
  flush,
  openWithDraft,
  useDraftPlace,
  waitsForDone,
} from '../phoneDraft.ts';
import { useDeckLocks, useDeckSaving, useStillThere } from '../useDeckEditing.ts';
import './phoneParts.css';

/* What the two editors of a phone share: a deck's in Decks (decks/phone/) and a song's words in Booth (views/words/). */

/**
 * A presentation open on a phone with this person's draft in it (design/28 §17.4): what is changed waits for Done, and is
 * handed over whenever the page may be going. True once it is open.
 */
export function useDraftEditing(id: string, editable: boolean): boolean {
  const lib = useLibrary((s) => s.data.presentations.find((p) => p.id === id));
  const connected = useLive((s) => s.hubConnected);
  const ready = useEditor((s) => s.id === id && !!s.draft);
  const loadError = useEditor((s) => s.loadError);
  const [opened, setOpened] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: opened once, and again when the hub is back without it
  useEffect(() => {
    waitsForDone();
    let left = false;
    void openWithDraft(id, lib).finally(() => {
      if (!left) setOpened(true);
    });
    return () => {
      left = true;
    };
  }, [id, connected && !!loadError && !ready]);
  useEffect(() => {
    let last = useEditor.getState().draft;
    const off = useEditor.subscribe((s) => {
      if (s.id !== id || s.draft === last) return;
      last = s.draft;
      draftChanged(id);
    });
    // A phone's page may never come back once it is left.
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      void journalFlushNow();
      void flush(id);
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onHide);
      void flush(id);
      parkActivePresentation();
      // An iPad's narrow window made wide again: its other pages save as a computer's do.
      if (!thisIsPhone()) endsWaiting();
    };
  }, [id]);
  useStillThere(id, ready);
  useDeckLocks(id, ready && editable);
  // Only what others save comes in by itself here; `true`: nothing of this phone's goes out.
  useDeckSaving(id, true, true);
  return opened;
}

/** Transient confirmation text that transitions inside the header's status line and then animates away. */
export function useSavedBanner(ms = 2600): [string | undefined, (text: string) => void] {
  const [text, setText] = useState<string | undefined>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = useCallback(
    (msg: string) => {
      clearTimeout(timer.current);
      setText(msg);
      timer.current = setTimeout(() => setText(undefined), ms);
    },
    [ms],
  );
  return [text, flash];
}

/** Undo and Redo, on every page of the editor. */
export function Steps({ off }: { off: boolean }) {
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  return (
    <>
      <button
        type="button"
        className="ghost ph-icon"
        aria-label="Undo"
        disabled={off || !canUndo}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => undo()}
      >
        <Icon name="undo" size={22} />
      </button>
      <button
        type="button"
        className="ghost ph-icon"
        aria-label="Redo"
        disabled={off || !canRedo}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => redo()}
      >
        <Icon name="redo" size={22} />
      </button>
    </>
  );
}

/**
 * Expandable header status line (design/28 §17.4): expands beneath `.ph-top` while changes wait,
 * tells the user to tap Done/Save, transitions into the saved confirmation, and animates away.
 */
export function WaitsBar({
  id,
  dirty = true,
  savedText,
  actionLabel = 'Done',
}: {
  id: string;
  dirty?: boolean;
  savedText?: string;
  actionLabel?: string;
}) {
  const place = useDraftPlace((s) => s[id]);
  const base = useEditor((s) => s.base);
  const draft = useEditor((s) => s.draft);
  const [looking, setLooking] = useState(false);
  const what = draft?.kind === 'song' ? 'song' : 'deck';
  const discard = async () => {
    if (
      await confirmDialog(
        'Discard your changes?',
        `What you changed here is not in the ${what} yet. It cannot be brought back.`,
        'Discard',
        true,
      )
    ) {
      setLooking(false);
      await discardDraft(id);
    }
  };
  const where = !keepsDrafts()
    ? 'Kept on this phone only.'
    : place?.at === 'hub'
      ? 'Synced across your devices.'
      : place?.at === 'here'
        ? place.why
          ? `Kept on this phone only: ${place.why}`
          : 'Kept on this phone until the hub answers.'
        : 'Keeping it…';
  const showSaved = !dirty && !!savedText;
  const open = dirty || showSaved;
  return (
    <>
      <div
        className={`ph-head-ext${open ? ' is-open' : ''}${showSaved ? ' is-saved' : ''}`}
        aria-hidden={!open || undefined}
      >
        <div className="ph-head-ext-inner">
          {dirty ? (
            <div className="ph-head-status" role="status" data-draft-waits={place?.at ?? 'here'}>
              <span className="ph-head-status-text">
                <b>Not in the {what} yet.</b> Tap <b>{actionLabel}</b> above.{' '}
                <span className="muted">{where}</span>
              </span>
              <div className="ph-head-status-acts">
                <button type="button" className="small" onClick={() => setLooking(true)}>
                  See changes
                </button>
                <button type="button" className="small ghost" onClick={() => void discard()}>
                  Discard
                </button>
              </div>
            </div>
          ) : showSaved ? (
            <div className="ph-head-status is-saved" role="status" data-draft-saved>
              <Icon name="check" size={16} />
              <span>{savedText}</span>
            </div>
          ) : null}
        </div>
      </div>
      {looking && base && draft && (
        <DraftChanges base={base} draft={draft} onClose={() => setLooking(false)} />
      )}
    </>
  );
}
