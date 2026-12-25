import type { RefObject } from 'react';
import { change } from './editorStore.ts';
import { applyNoteFormatting, type NoteFormatAction } from './noteEditing.ts';
import { updateSlide } from './ops.ts';

/** Write a slide's speaker notes. Typing is one undo step a slide; a `discrete` change (a button) is its own. */
export function setSlideNotes(slideId: string, notes: string, discrete = false): void {
  change(
    (p) => updateSlide(p, slideId, (s) => ({ ...s, notes: notes || undefined })),
    discrete ? undefined : `notes:${slideId}`,
  );
}

const FORMATS: { action: NoteFormatAction; label: string; title: string }[] = [
  { action: 'highlight', label: 'Highlight', title: 'Highlight the selected words: **words** (Ctrl/Cmd+B)' },
  { action: 'bullet', label: 'Bullet', title: 'Make this line a bullet, or a plain line again' },
  { action: 'cue', label: 'Cue', title: 'Mark the selected words as a cue: [PAUSE]' },
];

/** The emphasis buttons of a speaker notes field, the same wherever notes are written. */
export function NoteFormatButtons({
  field,
  slideId,
  notes,
  disabled,
  label = 'Speaker notes formatting',
}: {
  field: RefObject<HTMLTextAreaElement | null>;
  slideId: string;
  notes: string;
  disabled: boolean;
  label?: string;
}) {
  return (
    <div className="ed-notes-fmt-group" role="group" aria-label={label}>
      {FORMATS.map((f) => (
        <button
          key={f.action}
          type="button"
          className="small ghost"
          disabled={disabled}
          title={f.title}
          // The field keeps its selection.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            applyNoteFormatting(field.current, notes, f.action, (next, discrete) =>
              setSlideNotes(slideId, next, discrete),
            )
          }
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}
