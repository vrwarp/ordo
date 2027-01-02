import { draftChanges } from '@ordo/domain';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  const connected = useLive((s) => s.hubConnected || !!s.hubAnswers);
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

export type DraftModalMode = 'save' | 'discard' | 'leave' | 'discard-leave' | undefined;

function draftPlaceSummary(place: { at: string; why?: string } | undefined): string {
  if (!keepsDrafts()) return 'Kept on this phone only.';
  if (place?.at === 'hub') return 'Synced across your devices.';
  if (place?.at === 'here') {
    return place.why ? `Kept on this phone only: ${place.why}` : 'Kept on this phone until the hub answers.';
  }
  return 'Keeping it…';
}

/**
 * Fixed-height header title + inline draft status (Option #3): never expands the header vertically.
 * When dirty, shows "Review N unsaved edits ›" and opens the integrated before/after diff confirmation modal;
 * after saving, transitions cleanly to green confirmation text and fades back to the clean subtitle.
 */
export function DraftHeaderTitle({
  id,
  title,
  subtitle,
  dirty,
  savedText,
  onReview,
}: {
  id: string;
  title: ReactNode;
  subtitle?: ReactNode;
  dirty: boolean;
  savedText?: string;
  onReview: () => void;
}) {
  const place = useDraftPlace((s) => s[id]);
  const base = useEditor((s) => s.base);
  const draft = useEditor((s) => s.draft);
  const editCount = useMemo(() => {
    if (!dirty || !base || !draft) return 0;
    const { slides, moved, renamed } = draftChanges(base, draft);
    return slides.length + (moved ? 1 : 0) + (renamed ? 1 : 0);
  }, [dirty, base, draft]);

  const showSaved = !dirty && !!savedText;
  const reviewLabel =
    editCount === 1
      ? 'Review 1 unsaved edit'
      : editCount > 1
        ? `Review ${editCount} unsaved edits`
        : 'Review unsaved edits';

  if (dirty) {
    return (
      <button
        type="button"
        className="ghost ph-head-trigger"
        data-draft-waits={place?.at ?? 'here'}
        aria-haspopup="dialog"
        onClick={onReview}
      >
        <h1 className="ph-title" dir="auto">
          {title}
        </h1>
        <span className="ph-head-sub is-dirty">
          <span>{reviewLabel}</span>
          <Icon name="chevronRight" size={12} />
        </span>
      </button>
    );
  }
  return (
    <div className="ph-head-stack">
      <h1 className="ph-title" dir="auto">
        {title}
      </h1>
      {showSaved ? (
        <span className="ph-head-sub is-saved" role="status" data-draft-saved>
          <Icon name="check" size={13} />
          <span>{savedText}</span>
        </span>
      ) : subtitle ? (
        <span className="ph-head-sub" dir="auto">
          {subtitle}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Unified Save, Discard, and Back/Leave confirmation modal that integrates the before/after curtain swipe diff viewer.
 */
export function DraftConfirmModal({
  id,
  mode,
  busy,
  onMode,
  onSave,
  onLeave,
}: {
  id: string;
  mode: DraftModalMode;
  busy?: boolean;
  onMode: (next: DraftModalMode) => void;
  onSave: () => Promise<boolean>;
  onLeave?: () => void;
}) {
  const place = useDraftPlace((s) => s[id]);
  const base = useEditor((s) => s.base);
  const draft = useEditor((s) => s.draft);
  const [discarding, setDiscarding] = useState(false);

  if (!mode || !base || !draft) return null;

  const what = draft.kind === 'song' ? 'song' : 'deck';
  const close = () => {
    if (!busy && !discarding) onMode(undefined);
  };
  const confirmSave = async (leaveAfter: boolean) => {
    const ok = await onSave();
    onMode(undefined);
    if (ok && leaveAfter) onLeave?.();
  };
  const confirmDiscard = async (leaveAfter: boolean) => {
    setDiscarding(true);
    try {
      await discardDraft(id);
      onMode(undefined);
      if (leaveAfter) onLeave?.();
    } finally {
      setDiscarding(false);
    }
  };

  if (mode === 'discard' || mode === 'discard-leave') {
    const leaveAfter = mode === 'discard-leave';
    return (
      <DraftChanges
        base={base}
        draft={draft}
        onClose={close}
        title="Discard changes?"
        lead={`These changes are not in the ${what} yet and cannot be brought back.`}
        footer={
          <div className="ph-confirm-foot">
            <button type="button" onClick={close} disabled={discarding}>
              Keep editing
            </button>
            <button
              type="button"
              className="danger"
              disabled={discarding}
              onClick={() => void confirmDiscard(leaveAfter)}
            >
              {discarding ? 'Discarding…' : 'Discard'}
            </button>
          </div>
        }
      />
    );
  }

  const isLeave = mode === 'leave';
  return (
    <DraftChanges
      base={base}
      draft={draft}
      onClose={close}
      title={isLeave ? 'Save before leaving?' : `Save to ${what}?`}
      lead={`Not in the ${what} yet. ${draftPlaceSummary(place)}`}
      footer={
        <div className="ph-confirm-foot">
          <button
            type="button"
            className="ghost ph-confirm-discard"
            disabled={busy}
            onClick={() => onMode(isLeave ? 'discard-leave' : 'discard')}
          >
            Discard
          </button>
          <div className="ph-confirm-right">
            {isLeave ? (
              <button
                type="button"
                onClick={() => {
                  onMode(undefined);
                  onLeave?.();
                }}
                disabled={busy}
              >
                Keep draft
              </button>
            ) : (
              <button type="button" onClick={close} disabled={busy}>
                Cancel
              </button>
            )}
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void confirmSave(isLeave)}
            >
              {busy ? 'Saving…' : `Save to ${what}`}
            </button>
          </div>
        </div>
      }
    />
  );
}
