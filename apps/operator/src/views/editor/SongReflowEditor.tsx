import {
  type Arrangement,
  formatSongCredits,
  type MidiTrigger,
  newId,
  type Presentation,
  type Section,
  type Slide,
  SONG_TOOLS_ON,
  titleSectionId,
  titleSlideId,
} from '@ordo/domain';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { type ContextMenuEntry, isMac, openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { Menu } from '../../components/Menu.tsx';
import {
  midiTriggerBadge,
  MidiTriggerPicker,
  shouldShowMidiUi,
  slideMidiTrigger,
} from '../../components/MidiTriggerPicker.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import {
  authoringArrangement,
  blankSection,
  freeCode,
  insertSection,
  sectionCode,
  upsertArrangement,
} from '../../lib/arrangement.ts';
import { sectionTone } from '../../lib/sectionColors.ts';
import { useLibrary } from '../../state/library.ts';
import { toast } from '../../state/toasts.ts';
import { BackgroundPicker } from './BackgroundPicker.tsx';
import { composing, historyKey } from './editorKeys.ts';
import { change, redo, selectSlide, undo, useEditor } from './editorStore.ts';
import { LookPreviews } from './LookPreviews.tsx';
import { NoteFormatButtons, setSlideNotes } from './NoteField.tsx';
import { handleSpeakerNoteKeyDown } from './noteEditing.ts';
import {
  newSlideFor,
  renameSection,
  resetSlideToTheme,
  setTitleSlide,
  type TextPiece,
  updateSlide,
} from './ops.ts';
import { REFLOW_MAX, REFLOW_MIN } from './ops/song.ts';
import {
  addSectionAction,
  addSlideAction,
  deleteSectionAction,
  deleteSlideAction,
  freeLabel,
  SECTION_PRESETS,
  themeNow,
} from './slideActions.ts';
import { slideMenu } from './slideMenu.ts';
import { reflowNow } from './songActions.ts';
import { SongInfoFields, TitleField } from './SongInfoFields.tsx';
import {
  caretPieces,
  markerPieces,
  scriptLines,
  scriptText,
  splitScript,
  twoLinePieces,
  typeScript,
} from './songScript.ts';
import { ThemeControl } from './ThemeControl.tsx';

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

export function SongReflowEditor(props: {
  presentation: Presentation;
  readOnly: boolean;
  selectedSlideId?: string;
  onSwitchToCanvas: () => void;
  banners?: ReactNode;
  /** B4 song tools (default `SONG_TOOLS_ON`): the Re-flow control; injected so both ways are tested. */
  songTools?: boolean;
}) {
  const { presentation: p, readOnly, selectedSlideId, onSwitchToCanvas, banners } = props;
  const songTools = props.songTools ?? SONG_TOOLS_ON;
  const ccliLicense = useLibrary((s) => s.data.settings.general.ccliLicense);
  const surfacesSettings = useLibrary((s) => s.data.settings.surfaces);
  const midiPresets = surfacesSettings.midiPresets ?? [];
  const openSlideId = useEditor((s) => s.slideId);
  const [openMidiKey, setOpenMidiKey] = useState<string | null>(null);
  const [showSongInfo, setShowSongInfo] = useState(false);
  const [previewingTitle, setPreviewingTitle] = useState(false);

  const hasAnyMidi = useMemo(
    () =>
      p.sections.some((sec) => Boolean(sec.midi) || sec.slides.some((sl) => Boolean(slideMidiTrigger(sl)))),
    [p.sections],
  );
  const showMidi = shouldShowMidiUi(surfacesSettings, hasAnyMidi);

  const setSectionMidi = (sectionId: string, midi: MidiTrigger | undefined) => {
    if (readOnly) return;
    change((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => (s.id === sectionId ? { ...s, midi } : s)),
    }));
  };

  const setSlideMidi = (slideId: string, midi: MidiTrigger | undefined) => {
    if (readOnly) return;
    change((prev) => updateSlide(prev, slideId, (sl) => ({ ...sl, midi, midiCues: undefined })));
  };

  const titleSecId = titleSectionId(p.id);
  // The arrangement the strip shows: the default one, unless another is chosen.
  const [shownId, setShownId] = useState<string>();
  const activeArrangement: Arrangement = useMemo(
    () => p.arrangements.find((a) => a.id === shownId) ?? p.arrangements[0] ?? authoringArrangement(p),
    [p, shownId],
  );

  const arrangementIds = useMemo(() => {
    if (!p.meta.titleSlide) return activeArrangement.sectionIds.filter((id) => id !== titleSecId);
    return activeArrangement.sectionIds.includes(titleSecId)
      ? activeArrangement.sectionIds
      : [titleSecId, ...activeArrangement.sectionIds];
  }, [activeArrangement.sectionIds, p.meta.titleSlide, titleSecId]);

  const setArrangementSections = (sectionIds: string[]) => {
    if (!readOnly) change((prev) => upsertArrangement(prev, { ...activeArrangement, sectionIds }));
  };

  const toggleTitleSlide = (nextOn: boolean) => {
    if (readOnly) return;
    change((prev) => setTitleSlide(prev, nextOn));
    setPreviewingTitle(nextOn);
  };

  /** A Blank step in the arrangement, of the song's Blank section (made when it has none). */
  const insertBlankStep = (where: 'start' | 'end') => {
    if (readOnly) return;
    change((prev) => {
      const existing = blankSection(prev);
      const blank: Section = existing ?? {
        id: newId(),
        label: 'Blank',
        short: freeCode('BLK', prev),
        slides: [newSlideFor(prev, themeNow(prev))],
      };
      const steps = { ...activeArrangement, sectionIds: arrangementIds };
      return upsertArrangement(
        existing ? prev : { ...prev, sections: [...prev.sections, blank] },
        insertSection(steps, blank.id, where === 'start' ? 0 : undefined),
      );
    });
  };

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
    setPreviewingTitle(false);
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
    setPreviewingTitle(false);
    const id = add();
    if (id) focusLyrics(id);
  };

  const infoSummary = [
    p.meta.author,
    p.meta.ccli && `CCLI Song #${p.meta.ccli}`,
    p.meta.key && `Key: ${p.meta.key}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const numbers = new Map(p.sections.flatMap((s) => s.slides).map((s, i) => [s.id, i + 1]));
  const creditsPreview = formatSongCredits(p.meta, ccliLicense);
  const titleTone = sectionTone('Title', 'TTL');
  const showStep = (id: string) => {
    if (id === titleSecId) setPreviewingTitle(true);
    document
      .getElementById(id === titleSecId ? 'section-title-slide' : `section-${id}`)
      ?.scrollIntoView({ behavior: 'smooth' });
  };
  const effectivePreviewSlideId =
    previewingTitle && p.meta.titleSlide ? titleSlideId(p.id) : (selectedSlideId ?? openSlideId);

  return (
    <div className="ed-reflow col grow" style={{ minHeight: 0, overflow: 'hidden' }}>
      <div
        className="row wrap"
        style={{
          padding: '8px 16px',
          background: 'var(--subtle, #141416)',
          borderBottom: '1px solid var(--line)',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div className="row small" style={{ alignItems: 'center', gap: 6 }}>
          <span className="muted">Theme:</span>
          <ThemeControl p={p} readOnly={readOnly} />
        </div>

        <div
          className="row small"
          role="group"
          aria-label="Background"
          style={{ alignItems: 'center', gap: 6 }}
        >
          <span className="muted">Background:</span>
          <BackgroundPicker
            value={p.backgroundMediaId}
            disabled={readOnly}
            onChange={(bgId) => change((prev) => ({ ...prev, backgroundMediaId: bgId }))}
          />
        </div>

        <button
          type="button"
          className={`small ${showSongInfo ? 'on' : 'ghost'}`}
          onClick={() => setShowSongInfo((v) => !v)}
          aria-expanded={showSongInfo}
          data-song-info-toggle
          title={infoSummary || 'Title, author, CCLI song number, copyright, key and tempo'}
        >
          <Icon name="sliders" size={13} />
          Song info
        </button>

        <button
          type="button"
          className={`small ${p.meta.titleSlide ? 'on' : 'ghost'}`}
          disabled={readOnly}
          aria-pressed={Boolean(p.meta.titleSlide)}
          onClick={() => toggleTitleSlide(!p.meta.titleSlide)}
          data-title-slide-toggle
          title="Start the song with a slide made from its title, author, copyright and CCLI song number"
        >
          Title slide
        </button>

        {songTools && <ReflowLines p={p} readOnly={readOnly} />}

        <span className="spacer" />

        {/* The order the song is sung in, a chip a step. */}
        <div className="row small wrap" style={{ alignItems: 'center', gap: 4 }} data-arrangement-strip>
          {p.arrangements.length > 1 ? (
            <select
              aria-label="Arrangement"
              value={activeArrangement.id}
              onChange={(e) => setShownId(e.target.value)}
            >
              {p.arrangements.map((a, i) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {i === 0 ? ' (default)' : ''}
                </option>
              ))}
            </select>
          ) : (
            <span className="muted" title={activeArrangement.name}>
              Order:
            </span>
          )}
          {(() => {
            const seen = new Map<string, number>();
            return arrangementIds.map((secId, arrIdx) => {
              const occ = (seen.get(secId) ?? 0) + 1;
              seen.set(secId, occ);
              const isTitle = secId === titleSecId;
              const sec = isTitle ? undefined : p.sections.find((s) => s.id === secId);
              if (!isTitle && !sec) return null;
              const label = isTitle ? 'Title' : sec!.label;
              const short = isTitle ? 'Title' : sec!.short || sec!.label;
              const removable = !isTitle && arrangementIds.length > 1;
              const removeStep = () => setArrangementSections(arrangementIds.filter((_, j) => j !== arrIdx));
              return (
                <span
                  key={`${secId}#${occ}`}
                  className="song-arr-pill"
                  style={isTitle ? { borderLeft: `3px solid ${titleTone.border}` } : undefined}
                  onContextMenu={(e) => {
                    openContextMenu(
                      e,
                      [
                        {
                          label: isTitle ? 'Show the title slide' : `Jump to ${label}`,
                          onSelect: () => showStep(secId),
                        },
                        ...(isTitle
                          ? [
                              {
                                label: 'Song info…',
                                onSelect: () => setShowSongInfo(true),
                              },
                            ]
                          : [
                              {
                                label: 'Duplicate step in arrangement',
                                disabled: readOnly,
                                onSelect: () => {
                                  const next = [...arrangementIds];
                                  next.splice(arrIdx + 1, 0, secId);
                                  setArrangementSections(next);
                                },
                              },
                            ]),
                        ...(arrIdx > 0
                          ? [
                              {
                                label: 'Move step left',
                                disabled: readOnly,
                                onSelect: () => {
                                  const next = [...arrangementIds];
                                  [next[arrIdx - 1], next[arrIdx]] = [next[arrIdx]!, next[arrIdx - 1]!];
                                  setArrangementSections(next);
                                },
                              },
                            ]
                          : []),
                        ...(arrIdx < arrangementIds.length - 1
                          ? [
                              {
                                label: 'Move step right',
                                disabled: readOnly,
                                onSelect: () => {
                                  const next = [...arrangementIds];
                                  [next[arrIdx], next[arrIdx + 1]] = [next[arrIdx + 1]!, next[arrIdx]!];
                                  setArrangementSections(next);
                                },
                              },
                            ]
                          : []),
                        ...(removable
                          ? [
                              { kind: 'separator' as const },
                              {
                                label: 'Remove step from arrangement',
                                danger: true,
                                disabled: readOnly,
                                onSelect: removeStep,
                              },
                            ]
                          : []),
                      ],
                      { ariaLabel: `${label} arrangement step actions` },
                    );
                  }}
                >
                  <button type="button" className="song-arr-jump" onClick={() => showStep(secId)}>
                    {short}
                  </button>
                  {removable && (
                    <button
                      type="button"
                      className="song-arr-rm"
                      disabled={readOnly}
                      aria-label={`Remove ${label} from arrangement`}
                      title="Remove step from arrangement"
                      onClick={removeStep}
                    >
                      <Icon name="close" size={10} />
                    </button>
                  )}
                </span>
              );
            });
          })()}
          {p.sections.length > 0 && (
            <Menu
              label="Add step"
              title="Add a step to the order the song is sung in"
              disabled={readOnly}
              items={[
                ...p.sections.map((sec) => ({
                  label: sec.label,
                  onSelect: () => setArrangementSections([...arrangementIds, sec.id]),
                })),
                {
                  label: 'Blank at start',
                  onSelect: () => insertBlankStep('start'),
                },
                {
                  label: 'Blank at end',
                  onSelect: () => insertBlankStep('end'),
                },
              ]}
            />
          )}
        </div>
      </div>

      {showSongInfo && (
        <div
          className="col"
          data-song-info-panel
          style={{
            padding: '12px 18px',
            background: 'var(--bg2)',
            borderBottom: '1px solid var(--line)',
            gap: 10,
          }}
        >
          <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 13 }}>Song info</strong>
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
              <span className="muted small">
                {ccliLicense ? (
                  <>Church CCLI license #{ccliLicense}</>
                ) : (
                  <>
                    Church CCLI license number not set (<a href="#/settings/general">Settings → General</a>)
                  </>
                )}
              </span>
              <button type="button" className="small ghost" onClick={() => setShowSongInfo(false)}>
                Done
              </button>
            </div>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
              alignItems: 'end',
            }}
          >
            <TitleField p={p} readOnly={readOnly} />
            <SongInfoFields p={p} readOnly={readOnly} />
          </div>
        </div>
      )}

      {banners}

      <div className="grow" style={{ minHeight: 0, height: '100%', overflow: 'hidden' }}>
        <SplitPane
          storageKey="editor-reflow-split"
          panels={[
            {
              id: 'reflow-script',
              content: (
                <div className="studio-well col" style={{ padding: 0 }}>
                  {p.meta.titleSlide && (
                    <div id="section-title-slide" className="reflow-section" data-title-slide-card>
                      <div
                        className="row"
                        style={{ justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
                      >
                        <div className="row" style={{ alignItems: 'center', gap: 10 }}>
                          <span style={{ fontWeight: 600, fontSize: 15 }}>Title slide</span>
                          <span className="muted small">Made from Song info</span>
                        </div>
                        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                          <button
                            type="button"
                            className="small ghost"
                            onClick={() => setShowSongInfo((v) => !v)}
                          >
                            <Icon name="edit" size={12} />
                            Song info
                          </button>
                          <button
                            type="button"
                            className="small ghost danger icon-btn"
                            disabled={readOnly}
                            title="Turn off the title slide"
                            aria-label="Turn off the title slide"
                            onClick={() => toggleTitleSlide(false)}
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
                            openContextMenu(
                              e,
                              [
                                {
                                  label: 'Add to arrangement',
                                  disabled: readOnly,
                                  onSelect: () => setArrangementSections([...arrangementIds, sec.id]),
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
                                width: 170,
                              }}
                              onChange={(e) => {
                                const newLabel = e.target.value;
                                change(
                                  (prev) =>
                                    renameSection(prev, sec.id, newLabel, sectionCode(newLabel, sec.short)),
                                  `section-name:${sec.id}`,
                                );
                              }}
                            />
                            <span className="muted small">
                              {sec.slides.length} slide{sec.slides.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                            {showMidi &&
                              (() => {
                                const badge = midiTriggerBadge(sec.midi, midiPresets);
                                const key = `sec:${sec.id}`;
                                const isOpen = openMidiKey === key;
                                return (
                                  <button
                                    type="button"
                                    className={`small ${isOpen ? 'on' : badge ? '' : 'ghost'}`}
                                    title={
                                      badge
                                        ? `Lighting when ${sec.label} starts: ${badge.title}`
                                        : `Choose lighting for when ${sec.label} starts`
                                    }
                                    style={{
                                      borderLeft: badge?.color ? `3px solid ${badge.color}` : undefined,
                                    }}
                                    onClick={() => setOpenMidiKey(isOpen ? null : key)}
                                  >
                                    <Icon name="lights" size={13} />
                                    <span>{badge ? badge.label : 'Lighting'}</span>
                                  </button>
                                );
                              })()}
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
                              onClick={() => void deleteSectionAction(sec.id)}
                            >
                              <Icon name="close" size={13} />
                            </button>
                          </div>
                        </div>

                        {openMidiKey === `sec:${sec.id}` && (
                          <div
                            className="card col small"
                            style={{ gap: 8, background: 'var(--panel)', padding: 12 }}
                          >
                            <div
                              className="row"
                              style={{ justifyContent: 'space-between', alignItems: 'center' }}
                            >
                              <b>Lighting when “{sec.label}” starts</b>
                              <button
                                type="button"
                                className="small ghost"
                                onClick={() => setOpenMidiKey(null)}
                              >
                                Done
                              </button>
                            </div>
                            <MidiTriggerPicker
                              value={sec.midi}
                              disabled={readOnly}
                              onChange={(midi) => setSectionMidi(sec.id, midi)}
                              hint="Saved with the song, for every service. It fires each time the section comes round."
                            />
                          </div>
                        )}

                        {/* Slide Text Blocks */}
                        <div className="col" style={{ gap: 10 }}>
                          {sec.slides.map((slide) => {
                            const number = numbers.get(slide.id)!;
                            const isSelected =
                              !previewingTitle && slide.id === (selectedSlideId ?? openSlideId);
                            const text = scriptText(slide);
                            const nonEmptyLines = scriptLines(text).length;
                            const overflowsStream = nonEmptyLines > 2;
                            const overrides = (slide.overrides?.length ?? 0) > 0;
                            const hasCustom =
                              overrides ||
                              slide.objects.length > 1 ||
                              slide.objects.some((o) => o.type !== 'text');
                            const slideTrigger = slideMidiTrigger(slide);
                            const slideMidiBadge = midiTriggerBadge(slideTrigger, midiPresets);
                            const slideMidiKey = `sl:${slide.id}`;
                            const slideMidiOpen = openMidiKey === slideMidiKey;

                            return (
                              <div
                                key={slide.id}
                                className={`reflow-slide-row${isSelected ? ' active' : ''}`}
                                onClick={() => {
                                  setPreviewingTitle(false);
                                  selectSlide(slide.id);
                                }}
                                onContextMenu={(e) => {
                                  setPreviewingTitle(false);
                                  selectSlide(slide.id);
                                  const lighting: ContextMenuEntry[] = [
                                    { kind: 'separator' },
                                    {
                                      label: 'Lighting…',
                                      disabled: readOnly,
                                      onSelect: () => setOpenMidiKey(slideMidiKey),
                                    },
                                    {
                                      label: 'Remove lighting',
                                      disabled: readOnly || !slideTrigger,
                                      onSelect: () => {
                                        setSlideMidi(slide.id, undefined);
                                        if (slideMidiOpen) setOpenMidiKey(null);
                                      },
                                    },
                                  ];
                                  openContextMenu(
                                    e,
                                    [
                                      ...slideMenu(p, slide, readOnly, songTools),
                                      ...(showMidi ? lighting : []),
                                    ],
                                    { ariaLabel: `Slide ${number} actions` },
                                  );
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
                                      {slideMidiBadge && (
                                        <button
                                          type="button"
                                          className={`small ${slideMidiOpen ? 'on' : ''}`}
                                          title={`Lighting on this slide: ${slideMidiBadge.title}`}
                                          style={{
                                            borderLeft: slideMidiBadge.color
                                              ? `3px solid ${slideMidiBadge.color}`
                                              : undefined,
                                          }}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenMidiKey(slideMidiOpen ? null : slideMidiKey);
                                          }}
                                        >
                                          <Icon name="lights" size={12} />
                                          {slideMidiBadge.label}
                                        </button>
                                      )}
                                    </div>

                                    <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                                      {showMidi && !slideMidiBadge && isSelected && (
                                        <button
                                          type="button"
                                          disabled={readOnly}
                                          className={`small ghost ${slideMidiOpen ? 'on' : ''}`}
                                          title="Choose lighting for this slide"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenMidiKey(slideMidiOpen ? null : slideMidiKey);
                                          }}
                                        >
                                          <Icon name="lights" size={12} />
                                          Lighting
                                        </button>
                                      )}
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
                                  </div>

                                  {slideMidiOpen && (
                                    <div
                                      className="card col small"
                                      style={{ gap: 6, background: 'var(--well)', padding: 10 }}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <div
                                        className="row"
                                        style={{ justifyContent: 'space-between', alignItems: 'center' }}
                                      >
                                        <b>Lighting on slide {number}</b>
                                        <button
                                          type="button"
                                          className="small ghost"
                                          onClick={() => setOpenMidiKey(null)}
                                        >
                                          Done
                                        </button>
                                      </div>
                                      <MidiTriggerPicker
                                        value={slideTrigger}
                                        disabled={readOnly}
                                        onChange={(midi) => setSlideMidi(slide.id, midi)}
                                        hint="Fires when this slide is shown."
                                      />
                                    </div>
                                  )}

                                  {/* Lyric Textarea */}
                                  <textarea
                                    className="reflow-textarea"
                                    data-reflow-slide={slide.id}
                                    rows={Math.max(2, text.split('\n').length)}
                                    value={text}
                                    disabled={readOnly}
                                    placeholder={`Type the words; ${SPLIT_KEY} or --- starts the next slide. Left empty, the slide shows the background only.`}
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
                                    onChange={(e) =>
                                      updateSlideText(slide.id, e.target.value, e.target.selectionEnd)
                                    }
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
              ),
            },
            {
              id: 'reflow-previews',
              size: 350,
              min: 280,
              max: 520,
              content: (
                <div className="studio-sidebar">
                  <div className="pl-pane-head" style={{ justifyContent: 'space-between' }}>
                    <strong style={{ fontSize: 13.5 }}>Screen previews</strong>
                    <button
                      type="button"
                      className="small ghost"
                      onClick={onSwitchToCanvas}
                      title="Open this slide on the Slide Canvas"
                    >
                      Edit on canvas
                    </button>
                  </div>
                  <div className="pl-pane-scroll col" style={{ padding: 14, gap: 12 }}>
                    <LookPreviews presentation={p} slideId={effectivePreviewSlideId} compact />
                  </div>
                </div>
              ),
            },
          ]}
        />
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

/**
 * B4 Re-flow lyrics (design/27 §11 item 16): every section joined and cut again every n lines, written to
 * `linesPerSlide`. A section whose later slides carry their own settings is left as it is, and the toast says how
 * many. One undo step. Shown only while the editor's `songTools` (default `SONG_TOOLS_ON`) is on.
 */
function ReflowLines({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  const options = Array.from({ length: REFLOW_MAX - REFLOW_MIN + 1 }, (_, i) => REFLOW_MIN + i);
  const now = p.linesPerSlide;
  return (
    <label className="row small" style={{ alignItems: 'center', gap: 6 }} data-song-tools="reflow">
      <span className="muted">Lines per slide:</span>
      <select
        value=""
        disabled={readOnly}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (n) reflowNow(n);
        }}
        title="Cut the whole song again to this many lines on a slide"
      >
        <option value="">{now ? `${now}` : 'Choose'}</option>
        {options.map((n) => (
          <option key={n} value={n}>
            Re-flow to {n} line{n === 1 ? '' : 's'}
          </option>
        ))}
      </select>
    </label>
  );
}
