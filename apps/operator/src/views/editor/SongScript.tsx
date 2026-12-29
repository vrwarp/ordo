import { formatSongCredits, isBandOnly, type Presentation, type Section, type Slide } from '@ordo/domain';
import { type ReactNode, useRef } from 'react';
import { type ContextMenuEntry, isMac, openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { sectionCode } from '../../lib/arrangement.ts';
import { sectionTone } from '../../lib/sectionColors.ts';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';
import { composing, historyKey } from './editorKeys.ts';
import { change, redo, selectSlide, undo } from './editorStore.ts';
import { NoteFormatButtons, setSlideNotes } from './NoteField.tsx';
import { handleSpeakerNoteKeyDown } from './noteEditing.ts';
import { renameSection, resetSlideToTheme, type TextPiece, updateSlide } from './ops.ts';
import {
  addSectionAction,
  addSlideAction,
  deleteSectionAction,
  deleteSlideAction,
  freeLabel,
  SECTION_PRESETS,
  themeNow,
} from './slideActions.ts';
import {
  caretPieces,
  markerPieces,
  scriptLines,
  scriptText,
  splitScript,
  twoLinePieces,
  typeScript,
} from './songScript.ts';

/*
 * The Lyric Script itself: a song's words, section by section and slide by slide. The computer's editor
 * (SongReflowEditor.tsx) and the phone's page (views/compact/WordsPage.tsx) both show it, so nothing here may reach the
 * canvas (test/phoneImports.test.ts): a slide's menu and its lighting are handed in by the frame that has them.
 */

/** The key that splits a slide at the caret, as this computer's keyboard names it. */
const SPLIT_KEY = isMac ? 'Option+Enter' : 'Alt+Enter';

/** Cues a band reads often, one press each. */
const BAND_CUES = ['[BUILD]', '[SOFT / PADS]', '[HOLD]'] as const;

const focusLyrics = (slideId: string, caret?: number) =>
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLTextAreaElement>(`textarea[data-reflow-slide="${slideId}"]`);
    el?.focus();
    if (caret !== undefined) el?.setSelectionRange(caret, caret);
  });

/** What the script does with words; a phone's bar over the keyboard does the same (`p`: the song that is open). */
export function scriptEdits(readOnly: boolean, showWords: () => void) {
  /**
   * Split slide `slideId` (one undo step) and move the focus to the first new slide's field, its caret at the
   * start: `pieces` cut the slide's lyric text (songScript.ts); `typed` stores the field's new value first.
   */
  const splitInto = (
    slideId: string,
    pieces: (text: string) => TextPiece[] | null,
    typed?: { text: string; caret?: number },
  ) => {
    if (readOnly) return false;
    let focusSlideId: string | undefined;
    change((prev) => {
      const out = splitScript(prev, slideId, pieces, themeNow(prev), typed);
      focusSlideId = out.ids[0];
      return out.p;
    });
    if (!focusSlideId) return false;
    const targetId = focusSlideId;
    showWords();
    selectSlide(targetId);
    focusLyrics(targetId, 0);
    return true;
  };

  /**
   * Split at cursor (the button and Alt+Enter): at the caret of this slide's field, and only while that field has
   * the focus (a field never focused reports a caret at 0). At the end: an empty next slide; at the start or
   * without the focus: nothing but a word on what to do (`caretPieces`).
   */
  const splitAtCursor = (slideId: string) => {
    if (readOnly) return;
    const el = document.querySelector<HTMLTextAreaElement>(`textarea[data-reflow-slide="${slideId}"]`);
    const caret = el && document.activeElement === el ? el.selectionStart : 0;
    if (!caret || !splitInto(slideId, (text) => caretPieces(text, caret)))
      toast('Put the cursor in the words where the next slide starts, then split.', 'warn');
  };

  const updateSlideText = (slideId: string, text: string, caret?: number) => {
    if (readOnly) return;
    // '---' and Enter: the words before it stay, the rest goes on new slides (runs and styles kept).
    if (markerPieces(text) && splitInto(slideId, markerPieces, { text, caret })) return;
    change((prev) => typeScript(prev, slideId, text, themeNow(prev), caret), `reflow-text:${slideId}`);
  };

  /** `add` makes a slide and opens it (slideActions.ts); its field takes the focus. */
  const addAndFocus = (add: () => string | undefined) => {
    if (readOnly) return;
    showWords();
    const id = add();
    if (id) focusLyrics(id);
  };
  return { splitInto, splitAtCursor, updateSlideText, addAndFocus };
}

/** The lighting of a computer's script: the button and picker of a section and of a slide. */
export type ScriptLighting = {
  sectionButton: (sec: Section) => ReactNode;
  sectionPanel: (sec: Section) => ReactNode;
  slideBadge: (slide: Slide) => ReactNode;
  slideButton: (slide: Slide) => ReactNode;
  slidePanel: (slide: Slide, number: number) => ReactNode;
  menu: (slide: Slide) => ContextMenuEntry[];
};

export function SongScript(props: {
  p: Presentation;
  readOnly: boolean;
  /** The open slide. */
  selected: string | undefined;
  /** The made title slide is the open one. */
  previewingTitle: boolean;
  setPreviewingTitle: (on: boolean) => void;
  /** The right-click menus' entries (a computer's). */
  slideMenu?: (slide: Slide) => ContextMenuEntry[];
  onAddStep?: (sectionId: string) => void;
  onSongInfo: () => void;
  onNoTitleSlide: () => void;
  lighting?: ScriptLighting;
  /** On a phone a slide has one button, which opens its sheet; the others are in there and in the bar over the keyboard. */
  onSlideMore?: (slide: Slide) => void;
  /** Why a section stays, when it may not be deleted here (a phone keeps the lighting as it is). */
  sectionStays?: (sec: Section) => string | undefined;
}) {
  const { p, readOnly, selected, previewingTitle, setPreviewingTitle, slideMenu, lighting } = props;
  const { onAddStep, onSongInfo, onNoTitleSlide, onSlideMore, sectionStays } = props;
  const ccliLicense = useLibrary((s) => s.data.settings.general.ccliLicense);
  const { splitInto, splitAtCursor, updateSlideText, addAndFocus } = scriptEdits(readOnly, () =>
    setPreviewingTitle(false),
  );
  const numbers = new Map(p.sections.flatMap((s) => s.slides).map((s, i) => [s.id, i + 1]));
  const creditsPreview = formatSongCredits(p.meta, ccliLicense);
  return (
    <div className="studio-well col" style={{ padding: 0 }}>
      {p.meta.titleSlide && (
        <div id="section-title-slide" className="reflow-section" data-title-slide-card>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div className="row" style={{ alignItems: 'center', gap: 10 }}>
              <span style={{ fontWeight: 600, fontSize: 15 }}>Title slide</span>
              <span className="muted small">Made from Song info</span>
            </div>
            <div className="row" style={{ gap: 6, alignItems: 'center' }}>
              <button type="button" className="small ghost" onClick={onSongInfo}>
                <Icon name="edit" size={12} />
                Song info
              </button>
              <button
                type="button"
                className="small ghost danger icon-btn"
                disabled={readOnly}
                title="Turn off the title slide"
                aria-label="Turn off the title slide"
                onClick={onNoTitleSlide}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          </div>
          <div
            className={`reflow-slide-row${previewingTitle ? ' active' : ''}`}
            onClick={() => setPreviewingTitle(true)}
            style={{ cursor: 'pointer' }}
          >
            <div className="reflow-slide-body" style={{ gap: 4 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{p.title || 'Untitled song'}</div>
              {creditsPreview ? (
                <div className="muted small" style={{ whiteSpace: 'pre-line', lineHeight: 1.4 }}>
                  {creditsPreview}
                </div>
              ) : (
                <div className="muted small" style={{ fontStyle: 'italic' }}>
                  No author, copyright or CCLI song number yet: add them in Song info.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {p.sections.map((sec) => {
        const tone = sectionTone(sec.label, sec.short);
        return (
          <div key={sec.id} id={`section-${sec.id}`} className="reflow-section">
            {/* Section Header */}
            <div
              className="row"
              style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
              onContextMenu={(e) => {
                if (!onAddStep) return;
                openContextMenu(
                  e,
                  [
                    {
                      label: 'Add to arrangement',
                      disabled: readOnly,
                      onSelect: () => onAddStep(sec.id),
                    },
                    { kind: 'separator' },
                    {
                      label: 'Delete section…',
                      danger: true,
                      disabled: readOnly,
                      onSelect: () => void deleteSectionAction(sec.id),
                    },
                  ],
                  { ariaLabel: `${sec.label} section actions` },
                );
              }}
            >
              <div className="row" style={{ alignItems: 'center', gap: 10 }}>
                <span
                  className="tag"
                  style={{
                    background: tone.bg,
                    color: tone.fg,
                    fontWeight: 700,
                    border: 'none',
                  }}
                >
                  {sec.short || sec.label}
                </span>
                <input
                  type="text"
                  value={sec.label}
                  disabled={readOnly}
                  aria-label="Section name"
                  placeholder="Section name"
                  style={{
                    fontWeight: 600,
                    fontSize: 15,
                    background: 'transparent',
                    border: '1px solid transparent',
                    padding: '3px 6px',
                    color: 'var(--fg)',
                    width: 'var(--section-name, 170px)',
                  }}
                  onChange={(e) => {
                    const newLabel = e.target.value;
                    change(
                      (prev) => renameSection(prev, sec.id, newLabel, sectionCode(newLabel, sec.short)),
                      `section-name:${sec.id}`,
                    );
                  }}
                />
                <span className="muted small">
                  {isBandOnly(sec)
                    ? 'Band only: on no screen'
                    : `${sec.slides.length} slide${sec.slides.length === 1 ? '' : 's'}`}
                </span>
              </div>
              <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                {lighting?.sectionButton(sec)}
                <button
                  type="button"
                  className="small"
                  disabled={readOnly}
                  onClick={() => addAndFocus(() => addSlideAction(sec.id))}
                >
                  <Icon name="plus" size={13} />
                  Add slide
                </button>
                <button
                  type="button"
                  className="small ghost danger icon-btn"
                  disabled={readOnly}
                  title="Delete section"
                  aria-label={`Delete ${sec.label}`}
                  onClick={() => {
                    const why = sectionStays?.(sec);
                    if (why) toast(why, 'warn');
                    else void deleteSectionAction(sec.id);
                  }}
                >
                  <Icon name="close" size={13} />
                </button>
              </div>
            </div>

            {lighting?.sectionPanel(sec)}

            {/* Slide Text Blocks */}
            <div className="col" style={{ gap: 10 }}>
              {sec.slides.map((slide) => {
                const number = numbers.get(slide.id)!;
                const isSelected = !previewingTitle && slide.id === selected;
                const text = scriptText(slide);
                const nonEmptyLines = scriptLines(text).length;
                const overflowsStream = nonEmptyLines > 2;
                const overrides = (slide.overrides?.length ?? 0) > 0;
                const hasCustom =
                  overrides || slide.objects.length > 1 || slide.objects.some((o) => o.type !== 'text');

                return (
                  <div
                    key={slide.id}
                    className={`reflow-slide-row${isSelected ? ' active' : ''}`}
                    onClick={() => {
                      setPreviewingTitle(false);
                      selectSlide(slide.id);
                    }}
                    onContextMenu={(e) => {
                      if (!slideMenu) return;
                      setPreviewingTitle(false);
                      selectSlide(slide.id);
                      openContextMenu(e, [...slideMenu(slide), ...(lighting?.menu(slide) ?? [])], {
                        ariaLabel: `Slide ${number} actions`,
                      });
                    }}
                  >
                    <div className="reflow-slide-body">
                      <div
                        className="row wrap"
                        style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                      >
                        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                          <span className="muted small" style={{ fontWeight: 600 }}>
                            Slide {number}
                          </span>
                          {overflowsStream && (
                            <span
                              className="tag amber row"
                              style={{ gap: 4 }}
                              title="The Bottom-third stream has room for 2 lines"
                            >
                              <Icon name="warning" size={12} />
                              {nonEmptyLines} lines: too long for the livestream (2 lines)
                            </span>
                          )}
                          {nonEmptyLines === 0 && (
                            <span
                              className="tag small"
                              title="The Audience screen shows the song's background without words"
                            >
                              Blank (background only)
                            </span>
                          )}
                          {onSlideMore && slide.hidden && <span className="tag small">Hidden</span>}
                          {lighting?.slideBadge(slide)}
                        </div>

                        {onSlideMore ? (
                          <button
                            type="button"
                            className="ghost icon-btn"
                            aria-label={`Slide ${number}: more`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewingTitle(false);
                              selectSlide(slide.id);
                              onSlideMore(slide);
                            }}
                          >
                            <Icon name="moreHorizontal" size={20} />
                          </button>
                        ) : (
                          <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                            {isSelected && lighting?.slideButton(slide)}
                            {overflowsStream && (
                              <button
                                type="button"
                                className="small"
                                disabled={readOnly}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  splitInto(slide.id, twoLinePieces);
                                }}
                                title="Make a slide of every 2 lines, as the Bottom-third stream shows them"
                              >
                                Auto-split (2 lines)
                              </button>
                            )}
                            {text.trim().length > 0 && (
                              <button
                                type="button"
                                className="small ghost"
                                disabled={readOnly}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  splitAtCursor(slide.id);
                                }}
                                title={`Split the slide where the cursor is (${SPLIT_KEY})`}
                              >
                                <Icon name="scissors" size={13} />
                                Split at cursor
                              </button>
                            )}
                            {hasCustom && (
                              <span
                                className="tag"
                                style={{ background: 'rgba(234, 179, 8, 0.2)', color: '#eab308' }}
                              >
                                Custom layout
                              </span>
                            )}
                            {overrides && (
                              <button
                                type="button"
                                className="small ghost"
                                disabled={readOnly}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  change((prev) =>
                                    updateSlide(prev, slide.id, (sl) =>
                                      resetSlideToTheme(sl, themeNow(prev)),
                                    ),
                                  );
                                }}
                                title="Give the words the theme's place and look again"
                              >
                                Reset to theme
                              </button>
                            )}
                            <button
                              type="button"
                              className="small ghost danger icon-btn"
                              disabled={readOnly}
                              title="Delete slide"
                              aria-label={`Delete slide ${number}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteSlideAction(slide.id);
                              }}
                            >
                              <Icon name="close" size={13} />
                            </button>
                          </div>
                        )}
                      </div>

                      {lighting?.slidePanel(slide, number)}

                      {/* Lyric Textarea */}
                      <textarea
                        className="reflow-textarea"
                        data-reflow-slide={slide.id}
                        rows={Math.max(2, text.split('\n').length)}
                        value={text}
                        disabled={readOnly}
                        placeholder={
                          onSlideMore
                            ? 'Type the words. Left empty, the slide shows the background only.'
                            : `Type the words; ${SPLIT_KEY} or --- starts the next slide. Left empty, the slide shows the background only.`
                        }
                        dir="auto"
                        onFocus={() => {
                          setPreviewingTitle(false);
                          selectSlide(slide.id);
                        }}
                        onKeyDown={(e) => {
                          // The editor's undo, not the field's own: it knows the splits too.
                          const step = historyKey(e.nativeEvent);
                          if (step) {
                            e.preventDefault();
                            if (!readOnly) (step === 'undo' ? undo : redo)();
                            return;
                          }
                          if (!composing(e) && e.altKey && e.key === 'Enter') {
                            e.preventDefault();
                            splitAtCursor(slide.id);
                          }
                        }}
                        onChange={(e) => updateSlideText(slide.id, e.target.value, e.target.selectionEnd)}
                      />

                      <ScriptNotes
                        slide={slide}
                        number={number}
                        readOnly={readOnly}
                        onFocus={() => {
                          setPreviewingTitle(false);
                          selectSlide(slide.id);
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      <div className="row wrap" style={{ gap: 8, alignItems: 'center', padding: '14px 18px' }}>
        <span className="muted small">Add section:</span>
        {SECTION_PRESETS.song.map((kind) => (
          <button
            key={kind}
            type="button"
            className="small"
            disabled={readOnly}
            onClick={() => addAndFocus(() => addSectionAction(kind))}
          >
            <Icon name="plus" size={12} />
            {kind === 'Blank' ? kind : freeLabel(kind, p)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A slide's speaker notes in the script: chords and cues for the band, with the same keys as every notes field. */
function ScriptNotes({
  slide,
  number,
  readOnly,
  onFocus,
}: {
  slide: Slide;
  number: number;
  readOnly: boolean;
  onFocus: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const notes = slide.notes ?? '';
  const commit = (next: string, discrete?: boolean) => {
    if (!readOnly) setSlideNotes(slide.id, next, discrete);
  };
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
        <span className="muted small row" style={{ gap: 5 }}>
          <Icon name="notes" size={13} />
          Speaker notes
        </span>
        <div className="row wrap reflow-note-tools" style={{ gap: 4 }}>
          {BAND_CUES.map((cue) => (
            <button
              key={cue}
              type="button"
              className="small ghost"
              disabled={readOnly}
              title={`Add ${cue} to the notes`}
              onClick={() => commit(notes.trim() ? `${notes.trim()} ${cue}` : cue, true)}
            >
              {cue}
            </button>
          ))}
          <NoteFormatButtons field={field} slideId={slide.id} notes={notes} disabled={readOnly} />
        </div>
      </div>
      <textarea
        ref={field}
        aria-label={`Slide ${number} speaker notes`}
        className="reflow-chord-input"
        rows={Math.max(1, Math.min(4, notes.split('\n').length))}
        value={notes}
        disabled={readOnly}
        placeholder={
          readOnly
            ? 'No notes on this slide'
            : 'Chords or cues for the Stage screen (Key: G · Capo 2 | G - C - Em - D)'
        }
        onFocus={onFocus}
        onKeyDown={(e) => handleSpeakerNoteKeyDown(e, { el: field.current, notes, readOnly, commit })}
        onChange={(e) => commit(e.target.value)}
      />
    </div>
  );
}
