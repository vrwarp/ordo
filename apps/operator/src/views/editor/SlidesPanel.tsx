import {
  buildTimeline,
  countdownLabel,
  dressedDeck,
  passageBox,
  passageLabel,
  type Presentation,
  SONG_TOOLS_ON,
  type Slide,
  withoutNoteLinks,
  withSongTitleSlide,
} from '@ordo/domain';
import { isCoarsePointer } from '../../components/pointer.ts';
import { selectObject } from './editorStore.ts';
import { setDrawerOpen, setTab } from './page/editorUi.ts';
import { withMenuIcons } from './menuIcons.ts';
import { shownBackground } from '@ordo/domain';
import {
  Fragment,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { useAppMode } from '../../components/appMode.ts';
import { Icon } from '../../components/Icons.tsx';
import { Menu } from '../../components/Menu.tsx';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { flatSlideMove } from '../../components/sortableMath.ts';
import { useMediaLookup, useVisible } from '../../hooks.ts';
import { stillHash, useThumb } from '../../services/thumbs.ts';
import { sectionCode } from '../../lib/arrangement.ts';
import { clipNotice } from '../../lib/slideMedia.ts';
import { useLibrary } from '../../state/library.ts';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { LayoutMenu, pickLayout, SlidePic } from './DeckTools.tsx';
import { type DraftSlides, showDraft, useVerses } from './verseTools.ts';
import { buildSectionHeaderContextMenu } from './editorContextMenu.ts';
import { change, useEditor } from './editorStore.ts';
import { moveSection, renameSection } from './ops.ts';
import { type SongTag, slideUnits, songTags } from './ops/deckSongs.ts';
import { canSplitReveal } from './ops/song.ts';
import { useClosed } from './useDeckEditing.ts';
import {
  addSectionAction,
  addSlideAction,
  deleteSectionAction,
  duplicateSectionAction,
  SECTION_PRESETS,
} from './slideActions.ts';
import { flatSlideUnits } from './slideList.ts';
import { slideMenu } from './slideMenu.ts';
import { moveSlideUnits, pickedSlides, pickedWith, pickSlide, useSlidePicks } from './slidePicks.ts';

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
  /** Its sound was clicked: what it does is in the Slide panel. */
  onSound?: () => void;
  p: Presentation;
  /** 1-based, over the whole presentation. */
  number: number;
  selected: boolean;
  readOnly: boolean;
  songTools: boolean;
  /** A slide of a song in a deck. */
  song?: SongTag;
  /** Inside a multi-slide locked stanza container that owns drag sorting and the stanza label. */
  inStanza?: boolean;
  /** It changes along with the slide being edited. */
  changing: boolean;
  sort?: {
    item: Record<string, unknown>;
    handle: Record<string, unknown>;
    mouseArea: { onPointerDown: (e: ReactPointerEvent) => void };
    cls: string;
  };
}) {
  const media = useMediaLookup();
  const holder = useLocks((s) => heldBy(props.slide.id, s));
  const [ref, visible] = useVisible<HTMLDivElement>();
  const bgId = shownBackground(props.p, props.slide);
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
  const countdown = props.slide.backgroundMediaId
    ? media(props.slide.backgroundMediaId)?.countdown
    : undefined;
  const hidden = !!props.slide.hidden;
  const dim = hidden ? HIDDEN_DIM : undefined;
  const { decks } = useAppMode();
  const hiddenAs = props.slide.secondOf ? `${props.slide.secondOf.by}’s version` : 'Hidden';
  const sound = props.slide.audio;
  const soundFile = sound && media(sound.mediaId);
  const soundSays =
    (sound && clipNotice('sound', soundFile)) ??
    `Plays a sound: ${soundFile?.name}${sound?.muted ? ' (muted)' : ''}`;
  const clicks = buildTimeline(props.slide).clicks;
  const moves =
    !!props.slide.build?.length ||
    (props.slide.transition?.kind === 'crossfade' && !!props.slide.transition.style);
  const notesPreview = withoutNoteLinks(props.slide.notes?.trim() ?? '');
  const hasNotes = notesPreview.length > 0;
  const loopSec =
    props.p.kind !== 'song' && props.slide.durationMs
      ? Math.round(props.slide.durationMs / 100) / 10
      : undefined;

  useEffect(() => {
    if (props.selected && ref.current) {
      ref.current.scrollIntoView?.({ block: 'nearest' });
      const active = document.activeElement;
      if (active && active !== ref.current && active.closest?.('.ed-slide-card')) {
        ref.current.focus({ preventScroll: true });
      }
    }
  }, [props.selected, ref]);

  return (
    <div
      ref={ref}
      {...(props.sort?.item ?? {})}
      {...(props.sort?.mouseArea ?? {})}
      tabIndex={0}
      data-slide-id={props.slide.id}
      data-split-reveal={props.songTools && canSplitReveal(props.slide) ? '' : undefined}
      className={`ed-slide-card ${props.selected ? 'sel' : ''} ${props.picked ? 'picked' : ''} ${hidden ? 'hidden-slide' : ''} ${props.changing ? 'changing' : ''} ${props.sort?.cls ?? ''}`}
      aria-current={props.selected}
      onClick={(e) =>
        pickSlide(props.slide.id, props.several ? { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey } : {})
      }
      onDoubleClick={props.onOpen}
      onContextMenu={(e) => {
        // A click on one of several picked slides acts on them all.
        if (pickedWith(props.slide.id).length < 2) pickSlide(props.slide.id);
        const lines = slideMenu(props.p, props.slide, props.readOnly, props.songTools);
        // On a computer Decks' toolbar has the layouts' pictures to show, and the panel a button for the slide's options.
        if (decks && !isCoarsePointer() && pickedWith(props.slide.id).length < 2)
          lines.splice(
            Math.max(0, lines.length - 2),
            0,
            { kind: 'separator' },
            {
              label: 'Apply layout…',
              icon: 'slides',
              disabled: props.readOnly || !!props.slide.imported,
              onSelect: () => pickLayout('apply'),
            },
            {
              label: 'Slide options',
              icon: 'sliders',
              onSelect: () => {
                selectObject(undefined);
                setTab('slide');
                setDrawerOpen(true);
              },
            },
          );
        openContextMenu(e, withMenuIcons(lines), {
          ariaLabel: `Slide ${props.number} actions`,
        });
      }}
    >
      <div
        className={`ed-slide ${props.selected ? 'sel' : ''} ${props.picked ? 'picked' : ''} ${hidden ? 'hidden-slide' : ''}`}
      >
        {props.sort && (
          <DragHandle label="Drag to reorder" disabled={props.readOnly} {...props.sort.handle} />
        )}
        <span className="muted small" style={{ minWidth: 16, ...dim }}>
          {props.number}
        </span>
        <div className="ed-slide-thumb-wrap">
          {url ? <img src={url} alt="" draggable={false} style={dim} /> : <div className="ph" style={dim} />}
          {decks && hidden && (
            <span className="ed-hidden-eye" title={`${hiddenAs}: skipped while presenting`} data-hidden-slide>
              <Icon name="eyeOff" size={20} />
              <span className={props.slide.secondOf ? undefined : 'sr-only'}>{hiddenAs}</span>
            </span>
          )}
          {props.song && !props.inStanza && !holder && (
            <span className="ed-song-tag" data-song-tag>
              {props.song.text}
            </span>
          )}
          {holder && (
            <span className="ed-lock-tag" data-slide-holder>
              {holder.name || 'Someone'}
            </span>
          )}
          {(countdown || hasNotes || sound || moves || loopSec !== undefined) && (
            <div className="ed-slide-cue-badges">
              {countdown && (
                <span
                  className="ed-cue-badge"
                  title={`Countdown, ${countdownLabel(countdown)}`}
                  data-slide-countdown
                >
                  <Icon name="timer" size={12} />
                  {countdownLabel(countdown)}
                </span>
              )}
              {hasNotes && (
                <span
                  className="ed-cue-badge notes"
                  title={`Speaker notes: ${notesPreview.slice(0, 140)}`}
                  data-slide-has-notes
                >
                  <Icon name="notes" size={12} />
                </span>
              )}
              {moves && (
                <span
                  className="ed-cue-badge"
                  title={clicks ? `Has motion: ${clicks} ${clicks === 1 ? 'click' : 'clicks'}` : 'Has motion'}
                  data-slide-moves
                >
                  <Icon name="motion" size={12} />
                  {clicks > 0 && clicks}
                </span>
              )}
              {sound && (
                <span
                  className="ed-cue-badge sound"
                  role="img"
                  aria-label={soundSays}
                  title={soundSays}
                  onClick={props.onSound}
                  data-slide-sound
                >
                  <Icon name={sound.muted ? 'volumeMute' : 'audio'} size={14} />
                </span>
              )}
              {loopSec !== undefined && (
                <span className="ed-cue-badge" title={`Moves on after ${loopSec} s in a loop`}>
                  {loopSec}s
                </span>
              )}
            </div>
          )}
          {hidden && !decks ? (
            <span
              className="tag"
              title="Hidden: Next skips it during the service; a click in the slide grid shows it"
              data-hidden-slide
            >
              {hiddenAs}
            </span>
          ) : null}
        </div>
        {props.slide.overrides?.length ? (
          <span className="override-mark" title="Overrides the theme">
            <Icon name="theme" size={12} />
            <span className="touch-label">Overrides the theme</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Bible slides not added yet, dashed where they would go; one of them is on the canvas. */
function DraftCards({ p, draft, from }: { p: Presentation; draft: DraftSlides; from: number }) {
  const on = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for each new set of slides
  useEffect(() => {
    on.current?.scrollIntoView?.({ block: 'nearest' });
  }, [draft.slides, draft.at]);
  return draft.slides.map((s, i) => {
    const box = passageBox(s);
    return (
      <button
        // biome-ignore lint/suspicious/noArrayIndexKey: the slides are made anew with each letter typed
        key={i}
        ref={i === Math.max(0, draft.at) ? on : undefined}
        type="button"
        className={`verse-draft${i === draft.at ? ' on' : ''}`}
        aria-label={`New slide ${i + 1}${box ? `: ${passageLabel(box.passage)}` : ''}`}
        aria-current={i === draft.at}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => showDraft({ ...draft, at: i })}
      >
        <span className="muted small">{from + i}</span>
        <SlidePic slide={s} deck={p} />
      </button>
    );
  });
}

/** A song's title slide, first in the service: made from the song's title and details, so it opens Song info. */
function TitleCard({ p, onOpen }: { p: Presentation; onOpen?: () => void }) {
  const media = useMediaLookup();
  const themes = useLibrary((s) => s.data.themes);
  const slide = useMemo(() => withSongTitleSlide(p, { themes }).sections[0]!.slides[0]!, [p, themes]);
  const [ref, visible] = useVisible<HTMLButtonElement>();
  const url = useThumb(
    slide,
    {
      isSong: true,
      presentationId: p.id,
      media,
      bg: p.backgroundMediaId ? stillHash(media(p.backgroundMediaId)) : undefined,
      width: 320,
      settleMs: SLIDE_THUMB_SETTLE_MS,
    },
    visible,
  );
  return (
    <button
      ref={ref}
      type="button"
      className="ghost ed-title-card"
      onClick={onOpen}
      title="The title slide is generated from the song’s title and details. Open Song info."
      data-title-card
    >
      <span className="muted small">Title</span>
      {url ? <img src={url} alt="" draggable={false} /> : <div className="ph" />}
    </button>
  );
}

/**
 * Sections and slides: add, rename, reorder, and act inline directly on the selected slide card.
 */
export function SlidesPanel({
  p,
  readOnly,
  onOpenDeckNotes,
  onOpenSongInfo,
  onDeckTool,
  onAllNotes,
  plain = false,
  grid = false,
  onOpen,
  onSound,
  songTools = SONG_TOOLS_ON,
}: {
  p: Presentation;
  readOnly: boolean;
  onOpenDeckNotes?: () => void;
  /** Open the Presentation panel, where a song's details are. */
  onOpenSongInfo?: () => void;
  /** Decks' tools of the whole deck (design/31): present only there. */
  onDeckTool?: (tool: 'look' | 'find' | 'bible' | 'song') => void;
  /** All the notes on one page, in Decks' own menu. */
  onAllNotes?: () => void;
  /** Decks: slides numbered through the deck, sections named only where there are several. */
  plain?: boolean;
  /** All the slides side by side, in place of the canvas. */
  grid?: boolean;
  /** A double click on a slide, in the grid. */
  onOpen?: () => void;
  /** The speaker on a slide was clicked; that slide is open by then. */
  onSound?: () => void;
  /** B4 song tools (default `SONG_TOOLS_ON`): the Split reveal menu item; injected so both ways are tested. */
  songTools?: boolean;
}) {
  const slideId = useEditor((s) => s.slideId);
  useSlidePicks((s) => s.ids);
  const picked = pickedSlides(p, slideId);
  const tags = useMemo(() => songTags(p), [p]);
  const songEdit = useEditor((s) => s.songEdit);
  const code = songEdit && !songEdit.alone ? tags.get(slideId ?? '')?.code : undefined;
  const isChanging = (t: SongTag | undefined) => !!t && t.code === code && t.use === songEdit?.use;
  const shown = new Map(dressedDeck(p).sections.flatMap((s) => s.slides.map((x) => [x.id, x])));
  const draft = useVerses((s) => (plain ? s.draft : undefined));
  const { decks } = useAppMode();
  const [addingSection, setAddingSection] = useState(false);
  const [newSection, setNewSection] = useState('');
  // A deck only looked at keeps what changes nothing in its menu.
  const closed = !!useClosed(p.id);
  const edit = (fn: (q: Presentation) => Presentation, key?: string) => !readOnly && change(fn, key);
  // Follow-up 0.17.0 item 2: whole-slide operations (moving slides and sections) pass the lock guard (`'slide'`):
  // they move a locked object with its slide, which is no edit of it.
  const editSlides = (fn: (q: Presentation) => Presentation) =>
    !readOnly && change(fn, { lockExempt: 'slide' });

  const commitSection = (label: string) => {
    if (readOnly || !label.trim()) return;
    addSectionAction(label, decks);
    setNewSection('');
    setAddingSection(false);
  };

  const flat = flatSlideUnits(p);
  const flatIndex = new Map(flat.map((e, i) => [e.id, i]));
  const all = p.sections.flatMap((s) => s.slides);
  const numbers = new Map(all.map((s, i) => [s.id, i + 1]));
  const withNotes = all.filter((s) => s.notes?.trim()).length;
  const moveFlat = (from: number, to: number) => {
    const m = flatSlideMove(flat, from, to);
    if (!m) return;
    const unit = flat[from];
    const pickedNow = pickedSlides();
    const ids =
      unit?.kind === 'slide' && unit.slideIds.some((id) => pickedNow.includes(id))
        ? pickedNow
        : unit?.kind === 'slide'
          ? unit.slideIds
          : [m.slideId];
    editSlides((q) => moveSlideUnits(q, ids, m.slideId, m.sectionId, m.index));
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
    <div className={`ed-slides${plain ? ' plain' : ''}${grid ? ' grid' : ''}`}>
      {onDeckTool && (
        <div className="row" style={{ padding: 8, gap: 6 }}>
          <LayoutMenu p={p} disabled={readOnly} onFind={() => onDeckTool('find')} />
          <Menu
            label="Deck"
            disabled={readOnly && !(closed && onAllNotes)}
            items={[
              {
                label: 'Slides from a deck or file…',
                disabled: readOnly,
                onSelect: () => onDeckTool('find'),
              },
              { label: 'Bible passage…', disabled: readOnly, onSelect: () => onDeckTool('bible') },
              { label: 'Song…', disabled: readOnly, onSelect: () => onDeckTool('song') },
              { label: 'Theme…', disabled: readOnly, onSelect: () => onDeckTool('look') },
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
            title={`Read and write the speaker notes of every slide in one place${
              withNotes ? `: ${withNotes} of ${numbers.size} have notes` : ''
            }`}
          >
            <span className="row" style={{ gap: 6, alignItems: 'center' }}>
              <Icon name="notes" size={14} />
              <span>Speaker notes</span>
            </span>
            {withNotes > 0 && (
              <span className="muted" style={{ fontSize: 11 }}>
                {withNotes} of {numbers.size}
              </span>
            )}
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
        {p.kind === 'song' && p.meta.titleSlide && <TitleCard p={p} onOpen={onOpenSongInfo} />}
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
                    readOnly,
                    onAddSlide: () => void addSlideAction(sec.id),
                    onDuplicateSection: () => void duplicateSectionAction(sec.id),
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
                    onDelete: () => void deleteSectionAction(sec.id),
                  }),
                  { ariaLabel: `Section ${sec.label} actions` },
                );
              }}
            >
              <DragHandle label="Drag the section" disabled={readOnly} {...sections.handle(si)} />
              {p.kind === 'song' && <span className="tag">{sec.short}</span>}
              <input
                aria-label="Section name"
                value={sec.label}
                disabled={readOnly}
                className="grow"
                style={{ minHeight: 26, padding: '2px 6px' }}
                onChange={(e) =>
                  edit(
                    (q) => renameSection(q, sec.id, e.target.value, sectionCode(e.target.value, sec.short)),
                    `section-name:${sec.id}`,
                  )
                }
              />
            </div>
            {slideUnits(sec.slides).map((unit) => {
              const fi = flatIndex.get(unit.id)!;
              const sortProps = {
                item: slides.item(fi),
                handle: slides.handle(fi),
                mouseArea: slides.mouseArea(fi),
                cls: slides.cls(fi),
              };
              const lastSlide = unit.slides.at(-1)!;
              const hasDraft = !!draft && unit.slides.some((s) => s.id === draft.after);
              if (unit.slides.length === 1) {
                const sl = unit.slides[0]!;
                const item = (
                  <SlideItem
                    key={sl.id}
                    slide={sl}
                    shown={shown.get(sl.id) ?? sl}
                    several={plain}
                    picked={sl.id !== slideId && picked.includes(sl.id)}
                    onOpen={onOpen}
                    onSound={onSound}
                    p={p}
                    number={numbers.get(sl.id)!}
                    selected={sl.id === slideId}
                    readOnly={readOnly}
                    songTools={songTools}
                    song={tags.get(sl.id)}
                    changing={isChanging(tags.get(sl.id))}
                    sort={sortProps}
                  />
                );
                if (!hasDraft) return item;
                return (
                  <Fragment key={sl.id}>
                    {item}
                    <DraftCards p={p} draft={draft} from={numbers.get(sl.id)! + 1} />
                  </Fragment>
                );
              }
              const tag = tags.get(unit.id);
              const stanzaHidden = unit.slides.every((s) => !!s.hidden);
              const group = (
                <div
                  key={unit.part ?? unit.id}
                  {...sortProps.item}
                  {...sortProps.mouseArea}
                  data-song-part={unit.part}
                  className={`ed-stanza${stanzaHidden ? ' hidden-stanza' : ''}${sortProps.cls ? ` ${sortProps.cls}` : ''}`}
                >
                  <div className="ed-stanza-head" title="These slides belong to one stanza and move together">
                    <DragHandle label="Drag stanza to reorder" disabled={readOnly} {...sortProps.handle} />
                    <Icon name="lock" size={11} />
                    {tag && (
                      <span className="ed-stanza-label" data-song-tag>
                        {tag.text}
                      </span>
                    )}
                  </div>
                  <div className="ed-stanza-slides">
                    {unit.slides.map((sl) => (
                      <SlideItem
                        key={sl.id}
                        slide={sl}
                        shown={shown.get(sl.id) ?? sl}
                        several={plain}
                        picked={sl.id !== slideId && picked.includes(sl.id)}
                        onOpen={onOpen}
                        onSound={onSound}
                        p={p}
                        number={numbers.get(sl.id)!}
                        selected={sl.id === slideId}
                        readOnly={readOnly}
                        songTools={songTools}
                        song={tags.get(sl.id)}
                        inStanza
                        changing={isChanging(tags.get(sl.id))}
                      />
                    ))}
                  </div>
                </div>
              );
              if (!hasDraft) return group;
              return (
                <Fragment key={unit.part ?? unit.id}>
                  {group}
                  <DraftCards p={p} draft={draft} from={numbers.get(lastSlide.id)! + 1} />
                </Fragment>
              );
            })}
            {!onDeckTool && !plain && (
              <button
                type="button"
                className="small ghost"
                disabled={readOnly}
                onClick={() => void addSlideAction(sec.id)}
              >
                <Icon name="plus" size={12} />
                Add slide
              </button>
            )}
          </div>
        ))}

        <div className="col" style={{ marginTop: 6, gap: 6 }}>
          {addingSection && !readOnly ? (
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
                    <Icon name="plus" size={11} />
                    {preset}
                  </button>
                ))}
              </div>
              <div className="row" style={{ gap: 4 }}>
                <input
                  autoFocus
                  aria-label="Section name"
                  style={{ flex: 1, minWidth: 0 }}
                  placeholder="Another name…"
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
                <button
                  type="button"
                  className="small ghost icon-btn"
                  aria-label="Cancel"
                  title="Cancel"
                  onClick={() => setAddingSection(false)}
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="small ghost"
              style={{ width: '100%', justifyContent: 'center' }}
              disabled={readOnly}
              onClick={() => setAddingSection(true)}
            >
              <Icon name="plus" size={12} />
              Add section
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
