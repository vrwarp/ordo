import { api } from '@ordo/client';
import {
  type Presentation,
  SONG_TOOLS_ON,
  type Slide,
  strapText,
  scriptureOf,
  LOOP_DEFAULT_MS,
  LOOP_SLIDE_MAX_MS,
  LOOP_SLIDE_MIN_MS,
} from '@ordo/domain';
import type { Job } from '@ordo/protocol';
import { useRef, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { NumberField, TextField } from '../../components/fields.tsx';
import { useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { SlideBackgroundSection } from './BackgroundReplace.tsx';
import { change, replaceBase, save, useEditor } from './editorStore.ts';
import { SlideSoundPanel } from './MediaPanels.tsx';
import { NoteLinks } from '../../components/NoteText.tsx';
import { MusicOnShowSelect, useMusicOnShow } from '../../components/MusicOnShow.tsx';
import { useAppMode } from '../../components/appMode.ts';
import {
  MidiTriggerPicker,
  shouldShowMidiUi,
  slideMidiTrigger,
} from '../../components/MidiTriggerPicker.tsx';
import { NoteFormatButtons, setSlideNotes } from './NoteField.tsx';
import { handleSpeakerNoteKeyDown } from './noteEditing.ts';
import { resetSlideToTheme, updateSlide } from './ops.ts';
import { themeNow } from './slideActions.ts';
import { canSplitReveal, revealInfo, translationChoices } from './ops/song.ts';
import { showAllLinesAction, splitRevealAction, translationAction } from './songActions.ts';
import { PptxSlideCard } from './PptxSlideCard.tsx';
import { followReimport, isJob, rebuildsFromPptx } from './pptxJobs.ts';
import { SlideLabelField } from './SlideLabelField.tsx';

export async function makeSlideEditable(
  slide: Slide,
  p: Presentation,
  dirty: boolean,
  setBusy?: (busy: boolean) => void,
): Promise<void> {
  // A PowerPoint page is rebuilt from the stored file (M4 item F, the hub's re-import of this slide);
  // anything else (a PDF page, a file no longer stored) gets text boxes over the page picture.
  const native = rebuildsFromPptx(p, slide);
  const ok = await confirmDialog(
    'Make this slide editable',
    native
      ? 'ordo rebuilds this slide from the PowerPoint file: its text, images, and shapes become editable objects in place of the page image. Objects you added stay on top, and its notes stay.'
      : 'Text boxes are created from the PowerPoint text with approximate position and size. The rendered page stays as the background until you remove it.\n\nFonts will not match PowerPoint exactly.',
    'Make editable',
  );
  if (!ok) return;
  if (dirty && !(await save())) return;
  setBusy?.(true);
  try {
    const res = await api<Presentation | Job>(`/presentations/${p.id}/slides/${slide.id}/make-editable`, {
      method: 'POST',
    });
    if (isJob(res)) {
      await followReimport(p.id, res, 'make-editable', slide.id);
      return;
    }
    replaceBase(res);
    toast('Slide converted. Check fonts and positions: they are approximate.', 'warn', 8000);
  } catch (e) {
    toast(`Could not convert: ${errorText(e)}`, 'error');
  } finally {
    setBusy?.(false);
  }
}

/**
 * Slide-level properties: lyric box, background override, the slide's own sound, loop duration, notes, theme
 * overrides, import. `notes`: false where the Speaker Notes dock under the canvas has the same field.
 */
export function SlidePanel({
  slide,
  p,
  readOnly,
  notes = true,
  songTools = SONG_TOOLS_ON,
  onOpenCountdown,
}: {
  slide: Slide;
  p: Presentation;
  readOnly: boolean;
  notes?: boolean;
  /** B4 song tools (default `SONG_TOOLS_ON`): injected so both ways are tested. */
  songTools?: boolean;
  onOpenCountdown?: () => void;
}) {
  const { decks } = useAppMode();
  const media = useLibrary((s) => s.data.media);
  const dirty = useEditor((s) => s.dirty);
  const [busy, setBusy] = useState(false);
  const [editingStrapFor, setEditingStrapFor] = useState<string | null>(null);
  const set = (fn: (s: Slide) => Slide, key?: string) =>
    !readOnly && change((q) => updateSlide(q, slide.id, fn), key);
  const texts = slide.objects.filter((o) => o.type === 'text');
  const scripture = scriptureOf(slide);
  const defaultStrap = scripture ? `${scripture.ref}\n${scripture.text}` : strapText(slide);
  const strapShown =
    editingStrapFor === slide.id ||
    (slide.bottomThirdText !== undefined
      ? slide.bottomThirdText.trim().length > 0
      : defaultStrap.trim().length > 0);
  const makeEditable = () => makeSlideEditable(slide, p, dirty, setBusy);
  return (
    <div className="col" style={{ gap: 10 }}>
      <SlideLabelField slide={slide} />
      {p.kind === 'song' && texts.length > 1 && (
        <label className="field" title="The lyrics shown on the Stage screen and lower-third looks">
          <span>Lyric text box</span>
          <select
            value={slide.lyricObjectId ?? ''}
            disabled={readOnly}
            onChange={(e) => set((s) => ({ ...s, lyricObjectId: e.target.value || undefined }))}
          >
            <option value="">First text box</option>
            {texts.map((t, i) => (
              <option key={t.id} value={t.id}>
                {i + 1}: {(t.type === 'text' ? t.text : '').slice(0, 30) || '(empty)'}
              </option>
            ))}
          </select>
        </label>
      )}
      {songTools && <SongSlideTools slide={slide} readOnly={readOnly} />}
      {p.kind !== 'song' && !decks && (
        <div className="card col small" style={{ gap: 6, padding: 8 }}>
          <label className="check" style={{ fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={strapShown}
              disabled={readOnly}
              onChange={(e) => {
                const on = e.target.checked;
                setEditingStrapFor(on ? slide.id : null);
                set((s) => ({
                  ...s,
                  bottomThirdText: on ? (s.bottomThirdText ? s.bottomThirdText : defaultStrap) : '',
                }));
              }}
            />
            Show on the Lower-third stream
          </label>
          {strapShown ? (
            <TextField
              label="Lower-third text (1 or 2 lines)"
              multiline
              rows={2}
              value={slide.bottomThirdText ?? defaultStrap}
              disabled={readOnly}
              onChange={(val) => {
                setEditingStrapFor(slide.id);
                set((s) => ({ ...s, bottomThirdText: val }), `strap:${slide.id}`);
              }}
            />
          ) : (
            <span className="muted">Not shown on the Lower-third stream or on a lower-third look.</span>
          )}
          {strapShown && <span className="muted">Not shown while the deck plays in a loop.</span>}
          <button
            type="button"
            className="small ghost"
            style={{ alignSelf: 'flex-start' }}
            disabled={readOnly || slide.bottomThirdText === undefined}
            onClick={() => {
              setEditingStrapFor(null);
              set((s) => ({ ...s, bottomThirdText: undefined }));
            }}
            title={
              slide.bottomThirdText === undefined
                ? 'Shows the slide’s own text'
                : 'Use the slide’s own text again'
            }
          >
            Use the slide’s text
          </button>
        </div>
      )}
      <SlideBackgroundSection slide={slide} p={p} readOnly={readOnly} onOpenCountdown={onOpenCountdown} />
      <SlideSoundPanel slide={slide} media={(id) => media.find((m) => m.id === id)} readOnly={readOnly} />
      {(() => {
        const surfaces = useLibrary.getState().data.settings.surfaces;
        const trigger = slideMidiTrigger(slide);
        if (decks || !shouldShowMidiUi(surfaces, Boolean(trigger))) return null;
        return (
          <div className="card col small" style={{ gap: 6 }}>
            <b>Lighting</b>
            <MidiTriggerPicker
              value={trigger}
              disabled={readOnly}
              onChange={(midi) => set((s) => ({ ...s, midi, midiCues: undefined }))}
              hint="Fires when this slide is shown."
            />
          </div>
        );
      })()}
      {!decks && <SlideMusic slide={slide} readOnly={readOnly} />}
      {p.kind !== 'song' && <SlideTime slide={slide} readOnly={readOnly} />}
      <label
        className="check"
        title={decks ? undefined : 'Next skips a hidden slide; a click in the slide grid still shows it'}
        data-hidden-toggle
      >
        <input
          type="checkbox"
          checked={!!slide.hidden}
          disabled={readOnly}
          onChange={(e) => set((s) => ({ ...s, hidden: e.target.checked || undefined }))}
        />
        Hide slide
        <span className="muted small">{decks ? 'Not shown when you present' : 'Next skips it'}</span>
      </label>
      {notes && <SlideNotesField slide={slide} readOnly={readOnly} />}
      {slide.overrides && slide.overrides.length > 0 && (
        <div className="col">
          <span className="override-mark">This slide’s text has custom styling or positioning.</span>
          <button
            type="button"
            className="small"
            disabled={readOnly}
            onClick={() => set((s) => resetSlideToTheme(s, themeNow(p)))}
          >
            Reset to theme
          </button>
        </div>
      )}
      <PptxSlideCard slide={slide} p={p} readOnly={readOnly} />
      {slide.imported && (
        <div className="card col small">
          <span>Page {slide.imported.page}, imported as an image</span>
          {slide.imported.textBoxes?.length ? (
            <button
              type="button"
              className="small"
              disabled={readOnly || busy}
              onClick={() => void makeEditable()}
            >
              Make editable
            </button>
          ) : (
            <span className="muted">This page has no text to edit.</span>
          )}
          {slide.objects.length > 0 && (
            <button
              type="button"
              className="small"
              disabled={readOnly}
              onClick={() => set((s) => ({ ...s, imported: undefined }))}
            >
              Remove the page image
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The music this slide starts, or fades out. */
function SlideMusic({ slide, readOnly }: { slide: Slide; readOnly: boolean }) {
  if (!useMusicOnShow(slide.onShow)) return null;
  const act = slide.onShow?.music;
  return (
    <div className="card col small" style={{ gap: 6 }} data-slide-music>
      <b>Music</b>
      <MusicOnShowSelect
        value={slide.onShow}
        disabled={readOnly}
        onChange={(onShow) =>
          change((p) =>
            updateSlide(p, slide.id, ({ onShow: _o, ...s }) => (onShow ? { ...s, onShow } : (s as Slide))),
          )
        }
      />
      <span className="muted">
        {act && 'play' in act
          ? `It plays on until something fades it out.${slide.audio ? ' It takes the place of the slide’s own sound.' : ''} A loop with music of its own keeps to that.`
          : 'Happens each time this slide is shown.'}
      </span>
    </div>
  );
}

/** The slide's speaker notes with their emphasis buttons, where there is no Speaker Notes dock (touch). */
function SlideNotesField({ slide, readOnly }: { slide: Slide; readOnly: boolean }) {
  const { decks } = useAppMode();
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const setNotes = (notes: string, discrete = false) => {
    if (!readOnly) setSlideNotes(slide.id, notes, discrete);
  };
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="small" style={{ color: 'var(--fg2)' }}>
          Speaker notes
        </span>
        <NoteFormatButtons
          field={notesRef}
          slideId={slide.id}
          notes={slide.notes ?? ''}
          disabled={readOnly}
        />
      </div>
      <div className="field">
        <textarea
          aria-label="Speaker notes"
          ref={notesRef}
          rows={4}
          value={slide.notes ?? ''}
          disabled={readOnly}
          onKeyDown={(e) =>
            handleSpeakerNoteKeyDown(e, {
              el: notesRef.current,
              notes: slide.notes ?? '',
              readOnly,
              links: decks,
              commit: setNotes,
            })
          }
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      {decks && <NoteLinks notes={slide.notes ?? ''} />}
    </div>
  );
}

/**
 * B4 song tools on one slide (spec-b4-songs.md §3.1, §5.1): Split reveal into slides, the reveal step it is with
 * Show all lines, and the translation box of an imported bilingual slide (owner OQ4: imported boxes only). Each
 * is one change (one undo step). Shown only while the panel's `songTools` (default `SONG_TOOLS_ON`) is on.
 */
export function SongSlideTools({ slide, readOnly }: { slide: Slide; readOnly: boolean }) {
  const step = revealInfo(slide);
  // Lower thirds and the stream are the booth's.
  const { decks } = useAppMode();
  const choices = decks ? [] : translationChoices(slide);
  const marked = choices.find((o) => o.origin?.role === 'translation');
  const canSplit = canSplitReveal(slide);
  if (!step && !choices.length && !canSplit) return null;
  return (
    <div className="card col small" style={{ gap: 6, padding: 8 }} data-song-tools="slide">
      {step ? (
        <div className="row" style={{ gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
          <span data-reveal-step>
            Reveal step: shows {step.shown} of {step.total} lines
          </span>
          <button
            type="button"
            className="small ghost"
            disabled={readOnly}
            onClick={() => showAllLinesAction(slide.id)}
          >
            Show all lines
          </button>
        </div>
      ) : (
        canSplit && (
          <button
            type="button"
            className="small"
            disabled={readOnly}
            title="Creates one slide per line or paragraph, revealing one more item on each slide"
            onClick={() => splitRevealAction(slide.id)}
          >
            Split reveal into slides
          </button>
        )
      )}
      {choices.length > 0 && (
        <label
          className="field"
          title="Shown with the lyrics on the Lower-third stream and lower-third looks"
        >
          <span>Translation box</span>
          <select
            value={marked?.id ?? ''}
            disabled={readOnly}
            onChange={(e) => translationAction(slide.id, e.target.value || undefined)}
          >
            <option value="">None</option>
            {choices.map((t, i) => (
              <option key={t.id} value={t.id}>
                {i + 1}: {t.text.slice(0, 30) || '(empty)'}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

/** How long the slide is shown before it moves on by itself: in a loop, and in every show from Decks (design/37 §2). */
function SlideTime({ slide, readOnly }: { slide: Slide; readOnly: boolean }) {
  const set = (durationMs: number | undefined) =>
    change((q) =>
      updateSlide(q, slide.id, (s) => {
        const { durationMs: _d, ...rest } = s;
        return durationMs === undefined ? rest : { ...rest, durationMs };
      }),
    );
  const own = slide.durationMs !== undefined;
  return (
    <div className="col" style={{ gap: 6 }} data-slide-time>
      <label
        className="check"
        title="The slide moves on after this time in loops, and when the deck is presented from Decks. Without it, a loop uses its own time and a show waits for you."
      >
        <input
          type="checkbox"
          checked={own}
          disabled={readOnly}
          onChange={(e) => set(e.target.checked ? LOOP_DEFAULT_MS : undefined)}
        />
        Set how long this slide stays up
      </label>
      {own && (
        <NumberField
          label="Moves on after (seconds)"
          value={slide.durationMs! / 1000}
          min={LOOP_SLIDE_MIN_MS / 1000}
          max={LOOP_SLIDE_MAX_MS / 1000}
          step={0.5}
          disabled={readOnly}
          onChange={(v) => set(Math.round(v * 1000))}
        />
      )}
    </div>
  );
}
