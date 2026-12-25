import { googleHint, googleLeftNothing } from '../../lib/googleClip.ts';
import { dressedDeck, parseSectionLabel, type Presentation, SONG_TOOLS_ON, type Slide } from '@ordo/domain';
import { type PointerEvent as ReactPointerEvent, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { useAppMode } from '../../components/appMode.ts';
import { Icon } from '../../components/Icons.tsx';
import { midiTriggerBadge, slideMidiTrigger } from '../../components/MidiTriggerPicker.tsx';
import { Menu } from '../../components/Menu.tsx';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { type FlatEntry, flatSlideMove } from '../../components/sortableMath.ts';
import { useMediaLookup, useVisible } from '../../hooks.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import {
  addSlideLike,
  copySlideSelection,
  cutSlideSelection,
  readSystemClipboard,
  tryPasteSlidesFromClipboard,
} from './actions.ts';
import { buildSectionHeaderContextMenu, buildSlideCardContextMenu } from './editorContextMenu.ts';
import { canSplitReveal } from './ops/song.ts';
import { splitRevealAction } from './songActions.ts';
import { useLocks } from '../../state/slideLocks.ts';
import { toast } from '../../state/toasts.ts';
import { LayoutMenu } from './DeckTools.tsx';
import { change, selectSlide, useEditor } from './editorStore.ts';
import {
  deleteSlides,
  duplicateSlides,
  moveSlides,
  pickedSlides,
  pickedWith,
  pickSlide,
  skipSlides,
  useSlidePicks,
} from './slidePicks.ts';
import {
  addSection,
  addSlide,
  deleteSection,
  deleteSlide,
  duplicateSection,
  mergeWithNext,
  moveSection,
  moveSlide,
  renameSection,
  resetSlideToTheme,
  splitSlide,
  themeOf,
  updateSlide,
} from './ops.ts';

/** How a hidden slide's number and picture are dimmed in the slide list (design/27 §11 item 9). */
export const HIDDEN_DIM = { opacity: 0.4 } as const;
/**
 * The editor slide list redraws a slide's thumbnail once its edits rest this long (§4.10, d2-UX): a slider dragged
 * or a chart grid typed in asked the thumbnail worker for a new picture every frame.
 */
export const SLIDE_THUMB_SETTLE_MS = 300;

function SlideItem(props: {
  slide: Slide;
  /** The slide with what its layout shows. */
  shown: Slide;
  /** Several slides can be picked (Decks). */
  several: boolean;
  /** Picked with others, without being the open one. */
  picked: boolean;
  onOpen?: () => void;
  p: Presentation;
  index: number;
  selected: boolean;
  readOnly: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onDuplicate: () => void;
  onNewLike: () => void;
  onToggleHidden: (hidden: boolean) => void;
  onSplit?: () => void;
  onMerge?: () => void;
  onSplitReveal?: () => void;
  onResetToTheme?: () => void;
  onDelete: () => void;
  sort: {
    item: Record<string, unknown>;
    handle: Record<string, unknown>;
    mouseArea: { onPointerDown: (e: ReactPointerEvent) => void };
    cls: string;
  };
}) {
  const media = useMediaLookup();
  const holder = useLocks((s) => s.others.find((o) => o.slideId === props.slide.id));
  const midiPresets = useLibrary((s) => s.data.settings.surfaces.midiPresets);
  const [ref, visible] = useVisible<HTMLDivElement>();
  const bgId = props.slide.backgroundMediaId ?? props.p.backgroundMediaId;
  const url = useThumb(
    props.shown,
    {
      isSong: props.p.kind === 'song',
      presentationId: props.p.id,
      media,
      bg: bgId ? stillHash(media(bgId)) : undefined,
      width: 320,
      settleMs: SLIDE_THUMB_SETTLE_MS,
    },
    visible,
  );
  const hidden = !!props.slide.hidden;
  const dim = hidden ? HIDDEN_DIM : undefined;
  const { decks } = useAppMode();
  const hiddenAs = props.slide.secondOf ? `${props.slide.secondOf.by}’s version` : 'Hidden';
  const hasAudio = !!props.slide.audio;
  const midiBadge = midiTriggerBadge(slideMidiTrigger(props.slide), midiPresets);
  const hasMidi = !!midiBadge;
  const notesPreview = props.slide.notes?.trim() ?? '';
  const hasNotes = notesPreview.length > 0;
  const loopSec =
    props.p.kind === 'loop' && props.slide.durationMs
      ? Math.round(props.slide.durationMs / 100) / 10
      : undefined;

  useEffect(() => {
    if (props.selected && ref.current?.scrollIntoView) {
      ref.current.scrollIntoView({ block: 'nearest' });
    }
  }, [props.selected, ref]);

  const pasteSlideAfter = () => {
    void readSystemClipboard().then((sys) => {
      const readable = sys
        ? {
            getData: (type: string) =>
              type === 'text/html' ? sys.html : type === 'text/plain' ? sys.plain : '',
          }
        : null;
      const pasted = tryPasteSlidesFromClipboard(readable, props.slide.id);
      if (!pasted)
        toast(
          googleLeftNothing(readable) ? googleHint(readable, false) : 'No copied slide on the clipboard.',
          'warn',
        );
    });
  };

  return (
    <div
      ref={ref}
      {...props.sort.item}
      {...props.sort.mouseArea}
      tabIndex={0}
      data-slide-id={props.slide.id}
      data-split-reveal={props.onSplitReveal ? '' : undefined}
      className={`ed-slide-card ${props.selected ? 'sel' : ''} ${props.picked ? 'picked' : ''} ${hidden ? 'hidden-slide' : ''} ${props.sort.cls}`}
      aria-current={props.selected}
      onClick={(e) =>
        pickSlide(props.slide.id, props.several ? { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey } : {})
      }
      onDoubleClick={props.onOpen}
      onContextMenu={(e) => {
        // A click on one of several picked slides acts on them all.
        if (pickedWith(props.slide.id).length < 2) pickSlide(props.slide.id);
        openContextMenu(
          e,
          buildSlideCardContextMenu({
            slide: props.slide,
            p: props.p,
            readOnly: props.readOnly,
            count: pickedWith(props.slide.id).length,
            onCopy: () => {
              const n = pickedWith(props.slide.id).length;
              if (copySlideSelection(undefined, props.slide.id))
                toast(n > 1 ? `${n} slides copied.` : 'Slide copied.', 'ok');
            },
            onCut: () => void cutSlideSelection(undefined, props.slide.id),
            onPaste: pasteSlideAfter,
            onDuplicate: props.onDuplicate,
            onNewLike: props.onNewLike,
            onToggleHidden: props.onToggleHidden,
            onMoveUp: props.onMoveUp,
            onMoveDown: props.onMoveDown,
            onSplit: props.onSplit,
            onMerge: props.onMerge,
            onSplitReveal: props.onSplitReveal,
            onResetToTheme: props.onResetToTheme,
            onDelete: props.onDelete,
          }),
          { ariaLabel: `Slide ${props.index + 1} actions` },
        );
      }}
    >
      <div
        className={`ed-slide ${props.selected ? 'sel' : ''} ${props.picked ? 'picked' : ''} ${hidden ? 'hidden-slide' : ''}`}
      >
        <DragHandle label="Drag to reorder" disabled={props.readOnly} {...props.sort.handle} />
        <span className="muted small" style={{ width: 16, ...dim }}>
          {props.index + 1}
        </span>
        <div className="ed-slide-thumb-wrap">
          {url ? <img src={url} alt="" draggable={false} style={dim} /> : <div className="ph" style={dim} />}
          {decks && hidden && (
            <span className="ed-hidden-eye" title={`${hiddenAs}: skipped in the show`} data-hidden-slide>
              <Icon name="eyeOff" size={20} />
              <span className={props.slide.secondOf ? undefined : 'sr-only'}>{hiddenAs}</span>
            </span>
          )}
          {holder && (
            <span className="ed-lock-tag" data-slide-holder>
              {holder.name || 'Someone'}
            </span>
          )}
          {(hasNotes || hasAudio || hasMidi || loopSec !== undefined) && (
            <div className="ed-slide-cue-badges">
              {hasNotes && (
                <span
                  className="ed-cue-badge notes"
                  title={`Speaker notes: ${notesPreview.slice(0, 140)}`}
                  data-slide-has-notes
                >
                  📝
                </span>
              )}
              {hasAudio && (
                <span className="ed-cue-badge" title="Slide has audio cue">
                  ♪
                </span>
              )}
              {midiBadge && (
                <span className="ed-cue-badge midi" title={midiBadge.title}>
                  ⚡
                </span>
              )}
              {loopSec !== undefined && (
                <span className="ed-cue-badge" title={`Auto-advance after ${loopSec}s`}>
                  {loopSec}s
                </span>
              )}
            </div>
          )}
        </div>
        {props.slide.overrides?.length ? (
          <span className="override-mark" title="Overrides the theme">
            ●<span className="touch-label">Overrides theme</span>
          </span>
        ) : null}
        {props.slide.hidden && !decks ? (
          <span
            className="tag"
            title="Hidden: Next skips it during the service; a click in the slide grid shows it"
            data-hidden-slide
          >
            {hiddenAs}
          </span>
        ) : null}
      </div>
    </div>
  );
}

const SECTION_PRESETS: Record<Presentation['kind'], readonly string[]> = {
  song: ['Verse 1', 'Chorus', 'Verse 2', 'Bridge', 'Tag'],
  loop: ['Welcome', 'Events', 'Giving', 'Next Steps'],
  slides: ['Intro', 'Scripture', 'Point 1', 'Conclusion'],
};

/**
 * Sections and slides: add, rename, reorder, and act inline directly on the selected slide card.
 */
export function SlidesPanel({
  p,
  readOnly,
  onSwitchToReflow,
  onOpenDeckNotes,
  onDeckTool,
  onAllNotes,
  plain = false,
  grid = false,
  onOpen,
  songTools = SONG_TOOLS_ON,
}: {
  p: Presentation;
  readOnly: boolean;
  onSwitchToReflow?: () => void;
  onOpenDeckNotes?: () => void;
  /** Decks' tools of the whole deck (design/31): present only there. */
  onDeckTool?: (tool: 'look' | 'find' | 'bible') => void;
  /** All the notes on one page, in Decks' own menu. */
  onAllNotes?: () => void;
  /** Decks: slides numbered through the deck, sections named only where there are several. */
  plain?: boolean;
  /** All the slides side by side, in place of the canvas. */
  grid?: boolean;
  /** A double click on a slide, in the grid. */
  onOpen?: () => void;
  /** B4 song tools (default `SONG_TOOLS_ON`): the Split reveal menu item; injected so both ways are tested. */
  songTools?: boolean;
}) {
  const slideId = useEditor((s) => s.slideId);
  useSlidePicks((s) => s.ids);
  const picked = pickedSlides(p, slideId);
  const shown = new Map(dressedDeck(p).sections.flatMap((s) => s.slides.map((x) => [x.id, x])));
  const themes = useLibrary((s) => s.data.themes);
  const theme = themeOf(p, themes);
  const [addingSection, setAddingSection] = useState(false);
  const [newSection, setNewSection] = useState('');
  const edit = (fn: (q: Presentation) => Presentation) => !readOnly && change(fn);
  // Follow-up 0.17.0 item 2: whole-slide operations (move, duplicate, delete of slides and sections) pass the lock
  // guard (`'slide'`): they move a locked object with its slide, which is no edit of it.
  const editSlides = (fn: (q: Presentation) => Presentation) =>
    !readOnly && change(fn, { lockExempt: 'slide' });

  const commitSection = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    const parsed = parseSectionLabel(t);
    edit((q) => addSection(q, parsed?.label ?? t, parsed?.short ?? t.slice(0, 3).toUpperCase(), theme));
    setNewSection('');
    setAddingSection(false);
  };

  const flat: FlatEntry[] = [];
  const flatIndex = new Map<string, number>();
  for (const sec of p.sections) {
    flatIndex.set(sec.id, flat.length);
    flat.push({ kind: 'section', id: sec.id });
    for (const sl of sec.slides) {
      flatIndex.set(sl.id, flat.length);
      flat.push({ kind: 'slide', id: sl.id });
    }
  }
  const moveFlat = (from: number, to: number) => {
    const m = flatSlideMove(flat, from, to);
    if (m) editSlides((q) => moveSlides(q, pickedWith(m.slideId), m.slideId, m.sectionId, m.index));
  };
  const slides = useSortable({
    group: 'slides',
    axis: grid ? 'xy' : 'y',
    disabled: readOnly,
    onMove: moveFlat,
  });
  const sections = useSortable({
    group: 'sections',
    axis: 'y',
    disabled: readOnly,
    onMove: (from, to) => editSlides((q) => moveSection(q, from, to)),
  });

  return (
    <div
      className={`col ed-slides${plain ? ' plain' : ''}${grid ? ' grid' : ''}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        borderRight: '1px solid var(--line)',
        background: 'var(--bg)',
        overflow: 'hidden',
      }}
    >
      {onSwitchToReflow && (
        <div style={{ padding: '8px 8px 4px' }}>
          <button
            type="button"
            className="small"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={onSwitchToReflow}
            title="Switch back to full-song lyric script view"
          >
            ← Lyric Script View
          </button>
        </div>
      )}
      {onDeckTool && (
        <div className="row" style={{ padding: 8, gap: 6 }}>
          <LayoutMenu p={p} disabled={readOnly} onFind={() => onDeckTool('find')} />
          <Menu
            label="Deck"
            disabled={readOnly}
            items={[
              { label: 'Slides from a deck or file…', onSelect: () => onDeckTool('find') },
              { label: 'Bible passage…', onSelect: () => onDeckTool('bible') },
              { label: 'Theme…', onSelect: () => onDeckTool('look') },
              ...(onAllNotes ? [{ label: 'All notes on one page', onSelect: onAllNotes }] : []),
            ]}
          />
        </div>
      )}
      {onOpenDeckNotes && (
        <div style={{ padding: '8px 8px 4px' }}>
          <button
            type="button"
            className="small ghost"
            style={{ width: '100%', justifyContent: 'space-between', border: '1px solid var(--line)' }}
            onClick={onOpenDeckNotes}
            title="Open continuous Presenter Notes & Sermon Manuscript Studio"
          >
            <span className="row" style={{ gap: 6, alignItems: 'center' }}>
              <Icon name="notes" size={14} />
              <span>Presenter Notes</span>
            </span>
            <span className="muted" style={{ fontSize: 11 }}>
              {p.sections.reduce(
                (acc, sec) => acc + sec.slides.filter((sl) => Boolean(sl.notes?.trim())).length,
                0,
              )}
              /{p.sections.reduce((acc, sec) => acc + sec.slides.length, 0)} ↗
            </span>
          </button>
        </div>
      )}
      <div
        ref={(el) => {
          slides.ref(el);
          sections.ref(el);
        }}
        className="col ed-slides-list"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: 8,
        }}
      >
        {p.sections.map((sec, si) => (
          <div
            key={sec.id}
            {...sections.item(si)}
            data-section-id={sec.id}
            className={`col ${sections.cls(si)}`}
            style={{ gap: 4 }}
          >
            <div
              hidden={plain && p.sections.length < 2}
              {...slides.item(flatIndex.get(sec.id)!)}
              {...sections.mouseArea(si)}
              className="row ed-sec-head"
              style={{ cursor: readOnly ? undefined : 'grab' }}
              onContextMenu={(e) => {
                const headEl = e.currentTarget;
                openContextMenu(
                  e,
                  buildSectionHeaderContextMenu({
                    section: sec,
                    index: si,
                    totalSections: p.sections.length,
                    readOnly,
                    onAddSlide: () => edit((q) => addSlide(q, sec.id, theme)),
                    onDuplicateSection: () => editSlides((q) => duplicateSection(q, sec.id)),
                    onRename: () => {
                      const inp = headEl.querySelector('input');
                      inp?.focus();
                      inp?.select();
                    },
                    onMoveUp: si > 0 ? () => editSlides((q) => moveSection(q, si, si - 1)) : undefined,
                    onMoveDown:
                      si < p.sections.length - 1
                        ? () => editSlides((q) => moveSection(q, si, si + 1))
                        : undefined,
                    onDelete: async () => {
                      if (
                        await confirmDialog(
                          'Delete section',
                          `Delete “${sec.label}” and its ${sec.slides.length} slides? It is removed from every arrangement.`,
                          'Delete',
                          true,
                        )
                      )
                        editSlides((q) => deleteSection(q, sec.id));
                    },
                  }),
                  { ariaLabel: `Section ${sec.label} actions` },
                );
              }}
            >
              <DragHandle label="Drag the section" disabled={readOnly} {...sections.handle(si)} />
              <span className="tag">{sec.short}</span>
              <input
                value={sec.label}
                disabled={readOnly}
                className="grow"
                style={{ minHeight: 26, padding: '2px 6px' }}
                onChange={(e) =>
                  edit((q) =>
                    renameSection(
                      q,
                      sec.id,
                      e.target.value,
                      parseSectionLabel(e.target.value)?.short ?? sec.short,
                    ),
                  )
                }
              />
            </div>
            {sec.slides.map((sl, i) => {
              const fi = flatIndex.get(sl.id)!;
              const upMove = flatSlideMove(flat, fi, fi - 1);
              const downMove = flatSlideMove(flat, fi, fi + 1);
              return (
                <SlideItem
                  key={sl.id}
                  slide={sl}
                  shown={shown.get(sl.id) ?? sl}
                  several={plain}
                  picked={sl.id !== slideId && picked.includes(sl.id)}
                  onOpen={onOpen}
                  p={p}
                  index={plain ? fi - si - 1 : i}
                  selected={sl.id === slideId}
                  readOnly={readOnly}
                  onMoveUp={
                    upMove
                      ? () => editSlides((q) => moveSlide(q, upMove.slideId, upMove.sectionId, upMove.index))
                      : undefined
                  }
                  onMoveDown={
                    downMove
                      ? () =>
                          editSlides((q) =>
                            moveSlide(q, downMove.slideId, downMove.sectionId, downMove.index),
                          )
                      : undefined
                  }
                  onDuplicate={() => !readOnly && duplicateSlides(pickedWith(sl.id))}
                  onNewLike={() => addSlideLike(sl.id)}
                  onToggleHidden={(h) => skipSlides(pickedWith(sl.id), h)}
                  onSplit={p.kind === 'song' ? () => edit((q) => splitSlide(q, sl.id)) : undefined}
                  onMerge={p.kind === 'song' ? () => edit((q) => mergeWithNext(q, sl.id)) : undefined}
                  onSplitReveal={
                    songTools && canSplitReveal(sl) ? () => !readOnly && splitRevealAction(sl.id) : undefined
                  }
                  onResetToTheme={() =>
                    edit((q) => updateSlide(q, sl.id, (s) => resetSlideToTheme(s, theme)))
                  }
                  onDelete={() => {
                    if (plain) {
                      if (!readOnly) deleteSlides(pickedWith(sl.id));
                      return;
                    }
                    editSlides((q) => deleteSlide(q, sl.id));
                    selectSlide(undefined);
                  }}
                  sort={{
                    item: slides.item(fi),
                    handle: slides.handle(fi),
                    mouseArea: slides.mouseArea(fi),
                    cls: slides.cls(fi),
                  }}
                />
              );
            })}
            {!readOnly && !onDeckTool && !plain && (
              <button
                type="button"
                className="small ghost"
                onClick={() => edit((q) => addSlide(q, sec.id, theme))}
              >
                + slide
              </button>
            )}
          </div>
        ))}

        {/* Clean On-Demand Section Creator with Worship/Sermon Presets */}
        {!readOnly && (
          <div className="col" style={{ marginTop: 6, gap: 6 }}>
            {addingSection ? (
              <div className="ed-add-sec-popover col" style={{ gap: 6 }}>
                <div className="row wrap" style={{ gap: 4 }}>
                  {SECTION_PRESETS[p.kind].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="small ghost"
                      style={{ minHeight: 24, padding: '2px 7px', fontSize: 11 }}
                      onClick={() => commitSection(preset)}
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
                <div className="row" style={{ gap: 4 }}>
                  <input
                    autoFocus
                    style={{ flex: 1, minWidth: 0 }}
                    placeholder="Custom section name…"
                    value={newSection}
                    onChange={(e) => setNewSection(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitSection(newSection);
                      else if (e.key === 'Escape') setAddingSection(false);
                    }}
                  />
                  <button
                    type="button"
                    className="small primary"
                    disabled={!newSection.trim()}
                    onClick={() => commitSection(newSection)}
                  >
                    Add
                  </button>
                  <button type="button" className="small ghost" onClick={() => setAddingSection(false)}>
                    ✕
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="small ghost"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => setAddingSection(true)}
              >
                + Add section
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * 'Hidden' for the selected slide (design/27 §11 item 9), a toggle button (`aria-pressed`): Next, Prev and
 * auto-advance skip a hidden slide during the service, a click in the slide grid still shows it.
 */
export function HideSlideToggle({
  hidden,
  onToggle,
  compact = false,
}: {
  hidden: boolean;
  onToggle: (hidden: boolean) => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      className={`small ed-vis-pill ${hidden ? 'is-hidden' : 'is-visible'}`}
      aria-pressed={hidden}
      aria-label={hidden ? 'Hidden in service' : 'Visible in service'}
      onClick={() => onToggle(!hidden)}
      title={hidden ? 'Next skips this slide; a click in the slide grid shows it.' : 'Shown in the service.'}
      data-hide-slide
    >
      {compact ? (hidden ? 'Hidden' : 'Visible') : hidden ? 'Hidden in service' : 'Visible in service'}
    </button>
  );
}
