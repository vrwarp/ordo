import { type Presentation, type Slide, withoutNoteLinks } from '@ordo/domain';
import { type PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import { useAppMode } from '../../components/appMode.ts';
import { Icon } from '../../components/Icons.tsx';
import { NoteLinks } from '../../components/NoteText.tsx';
import { NoteFormatButtons, setSlideNotes } from './NoteField.tsx';
import { handleSpeakerNoteKeyDown } from './noteEditing.ts';
import { useClosed } from './useDeckEditing.ts';

const LS_DOCK_H = 'ordo.editor.notesDockH';

function initialDockHeight(): number {
  try {
    const v = Number(localStorage.getItem(LS_DOCK_H));
    if (Number.isFinite(v) && v >= 84 && v <= 340) return v;
  } catch {
    /* private mode */
  }
  return 118;
}

export function SpeakerNotesDock(props: {
  slide: Slide;
  presentation: Presentation;
  readOnly: boolean;
  open: boolean;
  onToggleOpen: (open: boolean) => void;
}) {
  const { decks } = useAppMode();
  const { slide, presentation: p, readOnly, open, onToggleOpen } = props;
  const closed = useClosed(p.id);
  const [height, setHeight] = useState<number>(initialDockHeight);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const notes = slide.notes ?? '';
  const trimmed = notes.trim();
  const wordCount = trimmed ? withoutNoteLinks(trimmed).split(/\s+/).length : 0;

  const setNotes = (val: string, discrete = false) => {
    if (!readOnly) setSlideNotes(slide.id, val, discrete);
  };

  const onResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;
    const move = (ev: PointerEvent) => {
      const nextH = Math.max(84, Math.min(340, Math.round(startH + (startY - ev.clientY))));
      setHeight(nextH);
      try {
        localStorage.setItem(LS_DOCK_H, String(nextH));
      } catch {
        /* private mode */
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  if (!open) {
    return (
      <div className="ed-notes-dock collapsed" data-notes-dock="collapsed">
        <button
          type="button"
          className="ed-notes-collapsed-trigger"
          onClick={() => {
            onToggleOpen(true);
            requestAnimationFrame(() => textareaRef.current?.focus());
          }}
          title="Open speaker notes (Alt+N)"
        >
          <Icon name="notes" size={14} className="ed-notes-icon" />
          <strong className="ed-notes-label">Speaker notes</strong>
          <span className={`ed-notes-snippet${trimmed ? ' has-text' : ''}`}>
            {trimmed
              ? withoutNoteLinks(trimmed).replace(/\s+/g, ' ')
              : readOnly
                ? 'No notes on this slide'
                : p.kind === 'song'
                  ? 'Add chords or band cues for the Stage screen (Alt+N)…'
                  : decks
                    ? 'Add notes you see while you present (Alt+N)…'
                    : 'Add notes or cues for the Stage screen (Alt+N)…'}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="ed-notes-dock expanded" style={{ height }} data-notes-dock="expanded">
      <div
        className="ed-notes-resize-handle"
        onPointerDown={onResizeStart}
        title="Drag to resize speaker notes"
      />
      <div className="ed-notes-hdr">
        <div className="row" style={{ gap: 8, alignItems: 'center', minWidth: 0 }}>
          <button
            type="button"
            className="small ghost"
            onClick={() => onToggleOpen(false)}
            title="Close speaker notes (Alt+N)"
            style={{ fontWeight: 700, padding: '2px 8px' }}
          >
            <Icon name="notes" size={14} />
            <span>Speaker notes</span>
            <Icon name="chevronDown" size={12} />
          </button>
          {decks && <span className="muted small">Only you see these</span>}
          {wordCount > 0 && (
            <span className="muted small">
              {wordCount} {wordCount === 1 ? 'word' : 'words'}
            </span>
          )}
        </div>

        <NoteFormatButtons field={textareaRef} slideId={slide.id} notes={notes} disabled={readOnly} />
      </div>
      <textarea
        ref={textareaRef}
        aria-label="Speaker notes"
        className="ed-notes-textarea"
        value={notes}
        disabled={readOnly}
        onKeyDown={(e) =>
          handleSpeakerNoteKeyDown(e, {
            el: textareaRef.current,
            notes,
            readOnly,
            links: decks,
            commit: setNotes,
          })
        }
        onChange={(e) => setNotes(e.target.value)}
        placeholder={
          closed || readOnly
            ? 'No notes on this slide'
            : p.kind === 'song'
              ? 'Type chords or band cues (Key: G · Capo 2 | **Build on bridge** | [HOLD])…'
              : decks
                ? 'Click to add speaker notes…'
                : 'Type speaker notes… **words** are highlighted on the Stage screen; • starts a bullet; [PAUSE] is a cue.'
        }
      />
      {decks && <NoteLinks notes={notes} />}
    </div>
  );
}
