import { useTriggerNames } from '../../components/PartFields.tsx';
import { partOf, partWords, ranWords } from '../../lib/triggers.ts';
import { hubNow } from '@ordo/client';
import {
  type Cue,
  type LiveState,
  type Playlist,
  type PlaylistItem,
  type Slide,
  type TextObject,
  isHiddenCue,
  runningBackgrounds,
  slideAtStep,
  withoutBackdrops,
  entriesOf,
  LOOP_VIDEO_GRACE_MS,
  LOOP_VIDEO_UNKNOWN_MS,
} from '@ordo/domain';
import { LoopEntryHead } from '../../components/LoopEntryHead.tsx';
import { changeRow, entryItem } from '../../lib/loops.ts';
import { withoutNoteLinks } from '@ordo/domain/noteLinks.ts';
import { autoAdvance } from '@ordo/live-state';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type ContextMenuEntry, openContextMenu } from '../../components/ContextMenu.tsx';
import { Kbd } from '../../components/fields.tsx';
import { Icon, playlistItemIconName } from '../../components/Icons.tsx';
import { InlineArrangementStrip } from '../../components/InlineArrangementStrip.tsx';
import { deckLink } from '../../lib/access.ts';
import { type Followed, wentOn } from '../../lib/followLive.ts';
import { armDot, waitingForLive } from '../../lib/health.ts';
import { keyOf } from '../../lib/keyLabel.ts';
import {
  cueKindLabel,
  formatLoopSeconds,
  itemKindLabel,
  itemNumbers,
  itemSubtitle,
  itemTitle,
} from '../../lib/playlistItems.ts';
import { sectionColorTone, sectionTone } from '../../lib/sectionColors.ts';
import { type CueGroup, groupCues, sectionGoTarget } from '../../lib/sections.ts';
import { slideMediaTags } from '../../lib/slideMedia.ts';
import { arrangeLive } from '../../services/band.ts';
import { controller, dispatch } from '../../services/controller.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { updatePlaylistDraft } from '../../state/playlistOutbox.ts';
import { toast } from '../../state/toasts.ts';
import { requestScrollToPlaylistItem, setUi, useUi } from '../../state/ui.ts';
import { routeHash } from '../../lib/route.ts';
import { navigate } from '../../useRoute.ts';
import {
  saveArrangement,
  saveOrderToSong,
  skippedHere,
  slideMenu,
  withSkippedSlides,
} from '../playlists/itemActions.ts';
import { reordered } from '../band/SongForBand.tsx';
import { ItemSettings } from '../playlists/ItemSettings.tsx';
import { HiddenSlideTag, SlideThumb, type ThumbMarks } from './SlideThumb.tsx';
import type { OperatorPlaylist } from './useOperatorPlaylist.ts';

const DURING_SERVICE = 'Only while a service is live';

type HotfixTarget = {
  presentationId: string;
  slideId: string;
  objectId: string;
  label: string;
  initialText: string;
};

/**
 * Whether the slide is on the screens now, or is the live cue's: the reducer makes a text fix of such a slide once
 * it has left (`pendingTextEdits`), which is also the case of a later repeat of the slide on air (a chorus).
 */
function slideOnAir(s: LiveState, presentationId: string, slideId: string): boolean {
  const on = s.layers.slide.content;
  if (on?.presentationId === presentationId && on.slideId === slideId) return true;
  const cue = s.live === undefined ? undefined : s.cues[s.live];
  return cue?.presentationId === presentationId && cue.slideId === slideId;
}

/** How far the live cue of a loop is; undefined for a video whose length is not known. */
function progressOf(c: Cue, s: LiveState): ThumbMarks['autoAdvance'] {
  const video = c.kind === 'media' && c.mediaKind === 'video';
  if (video && c.autoAdvanceMs === LOOP_VIDEO_UNKNOWN_MS) return undefined;
  const durationMs = c.autoAdvanceMs! - (video ? LOOP_VIDEO_GRACE_MS : 0);
  const { at, seq, from } =
    c.kind === 'media'
      ? { ...s.layers.media, from: s.layers.media.content?.startedAt }
      : { ...s.layers.slide, from: undefined };
  return {
    durationMs,
    elapsedMs: Math.max(0, Math.min(durationMs, hubNow() - (from ?? at))),
    key: `${c.index}:${seq}`,
  };
}

/** Primary editable text object on a native slide (excludes whole-slide pre-rendered pictures). */
function editableTextObject(slide: Slide | undefined): TextObject | undefined {
  if (!slide || slide.pptx?.class === 'picture') return undefined;
  if (slide.lyricObjectId) {
    const o = slide.objects.find((x): x is TextObject => x.id === slide.lyricObjectId && x.type === 'text');
    if (o) return o;
  }
  return slide.objects.find((x): x is TextObject => x.type === 'text');
}

/**
 * Keyboard-safe inline card that fixes a slide's words during the service (ADR 0015).
 * `data-keys="off"` plus capture-phase Escape handling guarantees pressing Esc only closes the text box
 * and never fires Blank slide, while warning the volunteer that Space types inside the field.
 */
function SlideTextHotfixCard({
  target,
  onSave,
  onClose,
}: {
  target: HotfixTarget;
  onSave: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(target.initialText);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const onAir = useLive((s) => slideOnAir(s.state, target.presentationId, target.slideId));

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyCapture, true);
    return () => window.removeEventListener('keydown', onKeyCapture, true);
  }, [onClose]);

  return (
    <div
      className="card col"
      data-keys="off"
      data-hotfix-card
      style={{
        gap: 8,
        marginBottom: 12,
        border: '1px solid var(--amber, #f59e0b)',
        background: 'var(--bg2)',
      }}
    >
      <div
        className="row"
        style={{
          gap: 8,
          alignItems: 'center',
          padding: '6px 8px',
          borderRadius: 6,
          background: 'rgba(245, 158, 11, 0.14)',
          fontSize: 12,
        }}
      >
        <span className="dot amber" />
        <span className="grow">
          <b>Editing text</b> of {target.label}. Space types here; press <b>Save and done</b>, or <b>Esc</b>{' '}
          to discard, to get the slide keys back. The Stream Deck still works.
        </span>
      </div>
      {onAir && (
        <div className="muted" data-hotfix-onair style={{ fontSize: 12 }}>
          This slide is on screen now. The words there do not change while people read them: the fix is made
          as soon as the slide leaves the screen, so its next showing has it.
        </div>
      )}
      <textarea
        ref={inputRef}
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        style={{ width: '100%', fontFamily: 'inherit', fontSize: 14, resize: 'vertical' }}
      />
      <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="small" onClick={onClose}>
          Cancel (Esc)
        </button>
        <button
          type="button"
          className="primary small"
          onClick={() => {
            onSave(text);
            onClose();
          }}
        >
          Save and done
        </button>
      </div>
    </div>
  );
}

export function slideOfCue(op: Pick<OperatorPlaylist, 'presentation'>, c: Cue): Slide | undefined {
  if (!c.presentationId || !c.slideId) return undefined;
  for (const s of op.presentation(c.presentationId)?.sections ?? [])
    for (const sl of s.slides) if (sl.id === c.slideId) return sl;
  return undefined;
}

/**
 * A single playlist item in the continuous playlist scroll view (ProPresenter-style).
 * Displays an item header bar with title, kind, subtitle, on-air badge and actions, optional song
 * arrangement strip, collapsible item settings popover, and its sections and slides.
 */
function SectionHead({
  item,
  index,
  op,
}: {
  item: Extract<PlaylistItem, { kind: 'header' }>;
  index: number;
  op: OperatorPlaylist;
}) {
  const live = useLive((s) => s.state);
  const { serviceParts, general } = useLibrary((s) => s.data.settings);
  const mine = useTriggerNames();
  const does = op.live
    ? (item.actions ?? [])
    : (op.playlist && partOf(op.playlist, index, serviceParts)?.actions) || [];
  const names = op.live
    ? { ...mine, presets: live.resolved?.midiPresets ?? [], looks: live.resolved?.looks ?? [] }
    : mine;
  const words = item.part ? partWords(does, names) : [];
  const ran = op.live ? ranWords(live, item.id, general) : '';
  return (
    <span className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
      <span>{itemTitle(item, op)}</span>
      {words.map((w) => (
        <span
          key={w.text}
          className={w.gone ? 'tag amber xs' : 'tag xs'}
          style={{ textTransform: 'none', letterSpacing: 0 }}
          data-section-tag
        >
          {w.text}
        </span>
      ))}
      {op.live && does.length > 0 && (
        <>
          <span className="spacer" />
          <span className="muted" style={{ textTransform: 'none', letterSpacing: 0 }} data-section-ran>
            {ran || 'With the first slide'}
          </span>
          <button
            type="button"
            className="small ghost"
            style={{ textTransform: 'none', letterSpacing: 0 }}
            onClick={() => controller()?.runTrigger(item.id)}
          >
            {ran ? 'Run again' : 'Run now'}
          </button>
        </>
      )}
    </span>
  );
}

export function PlaylistItemSection({
  item,
  itemIndex,
  number,
  op,
  cues,
  behind,
  liveHere,
  clickToGo,
  thumbSize,
  isLiveItem,
  isLooping,
  isActiveItem,
  slideOf,
  marksFor,
  onClick,
  onDouble,
  onUpdatePreviewItem,
  onArrangeOpenChange,
  onStartHotfix,
  onOpen,
  headerRef,
}: {
  item: PlaylistItem;
  itemIndex: number;
  /** The shown number (0.16.0 SO-1: headers do not count); absent: itemIndex + 1. */
  number?: number;
  op: OperatorPlaylist;
  cues: Cue[];
  /** The background media behind each cue of the playlist, by its index. */
  behind: readonly (string | undefined)[];
  liveHere: boolean;
  clickToGo: boolean;
  thumbSize: number;
  isLiveItem: boolean;
  isLooping: boolean;
  isActiveItem: boolean;
  slideOf: (c: Cue) => Slide | undefined;
  marksFor: (c: Cue) => ThumbMarks;
  onClick: (c: Cue) => void;
  onDouble: (c: Cue) => void;
  onUpdatePreviewItem: (fn: (it: PlaylistItem) => PlaylistItem) => void;
  onArrangeOpenChange: (open: boolean) => void;
  onStartHotfix: (target: HotfixTarget) => void;
  /** On Playlists: the item's name opens it. */
  onOpen?: () => void;
  headerRef?: (el: HTMLElement | null) => void;
}) {
  const [showSettings, setShowSettings] = useState(false);
  const hasCustomOrder = item.kind === 'presentation' && item.sections !== undefined;
  // An item with an order of its own shows it until the button hides it.
  const [arrange, setArrange] = useState<boolean>();
  const showArrange = arrange ?? hasCustomOrder;
  // Opened by hand during a service: the grid does not scroll away from it while the order changes (Follow live).
  const arranging = arrange === true && liveHere;
  useEffect(() => {
    if (!arranging) return;
    onArrangeOpenChange(true);
    return () => onArrangeOpenChange(false);
  }, [arranging, onArrangeOpenChange]);
  const slideShown = useLive((s) => s.state.layers.slide.content !== null);
  /** The hub changes no slides of an item whose slide sound is playing: the sound ends by counting them. */
  const itsSoundPlays = useLive((s) => {
    const a = s.state.audio.content;
    // A loop's music lasts as long as the loop, whatever is skipped.
    return (
      liveHere &&
      !!a?.slideOwned &&
      a.fromCue === undefined &&
      s.state.cues[a.cueIndex]?.itemIndex === itemIndex
    );
  });
  /** `presentation:slide` of the slide on air (the slide layer's, else the live cue's), '' when none. */
  const onAirSlide = useLive((s) => {
    const on =
      s.state.layers.slide.content ?? (s.state.live === undefined ? undefined : s.state.cues[s.state.live]);
    return on?.presentationId && on.slideId ? `${on.presentationId}:${on.slideId}` : '';
  });
  /** The words of a fix of this text that waits for its slide to leave the screen, if one does. */
  const waitingFix = (presentationId: string, slideId: string, objectId: string) =>
    useLive
      .getState()
      .state.pendingTextEdits?.find(
        (e) => e.presentationId === presentationId && e.slideId === slideId && e.objectId === objectId,
      )?.text;
  const groups: CueGroup[] = useMemo(() => groupCues(cues), [cues]);
  const presentation = item.kind === 'presentation' ? op.presentation(item.presentationId) : undefined;
  const link = useLibrary((s) => (presentation ? deckLink(s.data, presentation.id) : undefined));
  const leftOut = item.kind === 'presentation' && !presentation && !!op.missing;
  const isSong = presentation?.kind === 'song';
  const blankKey = keyOf(
    useLibrary((s) => s.data.settings.keymap),
    'clearSlide',
  );
  const isLoop = item.kind === 'loop';
  const lastShownLoopCueIndex = useMemo(() => {
    if (!isLoop) return undefined;
    const shown = cues.filter((c) => !isHiddenCue(c));
    return shown.length > 1 ? shown[shown.length - 1]!.index : undefined;
  }, [isLoop, cues]);
  const defaultLoopMs = item.kind === 'loop' ? item.defaultSlideMs : undefined;
  const subtitle = itemSubtitle(item, op);
  const ctl = controller();
  const skipped = item.skipped === true;

  /** `id`: the item's, or in a loop the entry's. */
  const skipSlides = (id: string, slideIds: string[]) => {
    if (liveHere) ctl?.hideItemSlides(id, slideIds);
    else onUpdatePreviewItem((it) => changeRow([it], id, (x) => withSkippedSlides(x, slideIds))[0]!);
  };

  return (
    <div
      className="playlist-item-section"
      data-playlist-item-index={itemIndex}
      ref={headerRef}
      style={skipped ? { opacity: 0.6 } : undefined}
    >
      <div className={`playlist-item-head ${isLiveItem ? 'live-item' : ''}`}>
        <div className="row" style={{ alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}>
          <span className="muted small" style={{ minWidth: 16, fontVariantNumeric: 'tabular-nums' }}>
            {number ?? itemIndex + 1}
          </span>
          <span className="kind-badge" title={itemKindLabel(item.kind, presentation)}>
            <Icon
              name={leftOut ? 'warning' : playlistItemIconName(item.kind, presentation?.kind)}
              size={12}
            />
          </span>
          <span
            className="bold ellipsis"
            style={
              skipped
                ? { textDecoration: 'line-through' }
                : leftOut
                  ? { color: 'var(--warn, #fbbf24)' }
                  : undefined
            }
          >
            {onOpen ? (
              <button type="button" className="item-open-btn" title="Open this item" onClick={onOpen}>
                {itemTitle(item, op)}
              </button>
            ) : (
              itemTitle(item, op)
            )}
          </span>
          {subtitle && <span className="muted small ellipsis">{subtitle}</span>}
          {isLiveItem && <span className="live-pill-mini">ON AIR</span>}
          {isLooping && (
            <span
              className="loop-pill-mini"
              data-looping-pill
              title="This loop advances on its own; Next moves to the armed slide"
            >
              <Icon name="loop" size={10} />
              LOOPING
            </span>
          )}
          {skipped && (
            <span className="tag xs" title="Next skips this item">
              skipped
            </span>
          )}
        </div>
        <div className="row" style={{ alignItems: 'center', gap: 4 }}>
          {isSong && presentation && presentation.sections.length > 0 && item.kind === 'presentation' && (
            <button
              type="button"
              className={showArrange ? 'on small' : 'ghost small'}
              aria-pressed={showArrange}
              onClick={() => setArrange(!showArrange)}
              title={
                isActiveItem && liveHere
                  ? 'Show or hide the order. What is up stays up; a new order counts from the next section on'
                  : 'Show or hide the order of the song’s sections'
              }
              data-arrange-strip-toggle={item.id}
            >
              <Icon name="arrange" size={12} />
              Arrange
            </button>
          )}
          <button
            type="button"
            className={showSettings ? 'on icon-btn' : 'ghost icon-btn'}
            aria-pressed={showSettings}
            onClick={() => setShowSettings((v) => !v)}
            title="Item settings"
            aria-label={`Settings for ${itemTitle(item, op)}`}
            data-item-settings-toggle={item.id}
          >
            <Icon name="sliders" size={13} />
          </button>
          {presentation && link && (
            <a
              className="btn ghost small"
              href={routeHash({ name: 'edit', id: presentation.id, from: { name: 'live' } })}
            >
              <Icon name={link === 'edit' && !liveHere ? 'edit' : 'eye'} size={11} />
              {link === 'edit' && !liveHere ? 'Edit' : 'View'}
            </a>
          )}
        </div>
      </div>

      {isSong &&
        presentation &&
        presentation.sections.length > 0 &&
        item.kind === 'presentation' &&
        showArrange && (
          <InlineArrangementStrip
            presentation={presentation}
            arrangementId={item.arrangementId}
            sectionsOverride={item.sections}
            extra={item.band?.extra}
            onChangeSections={(sections) => {
              if (liveHere) arrangeLive(item.id, sections);
              else onUpdatePreviewItem((it) => reordered(it, sections, presentation));
            }}
            onPromoteToSong={
              liveHere ? undefined : (ids) => void saveOrderToSong(presentation, ids, onUpdatePreviewItem)
            }
          />
        )}

      {showSettings && (
        <div
          style={{
            margin: '4px 0 8px',
            border: '1px solid var(--line)',
            borderRadius: 3,
            background: 'var(--bg2)',
          }}
          data-item-settings-popover={item.id}
        >
          {liveHere && (
            <div className="muted small" style={{ padding: '6px 12px 0' }}>
              Read-only during the service.
            </div>
          )}
          <ItemSettings
            item={item}
            playlist={op.playlist ?? { items: [item] }}
            disabled={liveHere}
            onChange={(next) => onUpdatePreviewItem(() => next)}
            onSaveArrangement={saveArrangement}
          />
        </div>
      )}

      <div
        className="slide-grid"
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${thumbSize}px, 1fr))` }}
      >
        {groups.flatMap((g, groupIdx) => {
          // In a loop each entry begins with its name, and its slides are those of its own deck.
          const entry = entriesOf(item).find((e) => e.id === g.entryId);
          const row = entry ? entryItem(entry) : item;
          const presentation = row.kind === 'presentation' ? op.presentation(row.presentationId) : undefined;
          const head =
            entry && groups[groupIdx - 1]?.entryId !== g.entryId ? (
              <LoopEntryHead key={`head-${entry.id}`} item={row} op={op} />
            ) : undefined;
          // 0.16.0 SO-3: a section's own colour (kept from ProPresenter) before the label's tone.
          const ownColor = presentation?.sections.find((sec) => sec.id === g.cues[0]?.sectionId)?.color;
          const tone = g.pos >= 0 ? (sectionColorTone(ownColor) ?? sectionTone(g.label, g.short)) : undefined;
          const target = liveHere ? sectionGoTarget(g) : undefined;
          const clickGoes = isLiveItem || clickToGo;
          const jump =
            target === undefined
              ? undefined
              : {
                  jumpTitle: clickGoes ? `Show ${g.label} now` : `Arm ${g.label}`,
                  onJump: () => (clickGoes ? ctl?.go(target) : ctl?.select(target)),
                  // Where one click shows it, the second of a double click shows nothing new.
                  onDoubleJump: () => !clickGoes && ctl?.go(target),
                };
          const openSectionMenu = (e: React.MouseEvent) => {
            e.stopPropagation();
            openContextMenu(
              e,
              [
                ...(target === undefined
                  ? []
                  : [
                      { label: `Show ${g.label} now`, onSelect: () => ctl?.go(target) },
                      { label: `Arm ${g.label}`, onSelect: () => ctl?.select(target) },
                      { kind: 'separator' as const },
                    ]),
                ...(presentation
                  ? [
                      {
                        label: liveHere ? 'View presentation…' : 'Edit presentation…',
                        onSelect: () =>
                          navigate({ name: 'edit', id: presentation.id, from: { name: 'live' } }),
                      },
                    ]
                  : []),
              ],
              { ariaLabel: `Section ${g.label} actions` },
            );
          };
          const showOrArm = (c: Cue): ContextMenuEntry[] =>
            liveHere
              ? [
                  { label: 'Show now', onSelect: () => ctl?.go(c.index) },
                  { label: 'Arm', onSelect: () => ctl?.select(c.index) },
                ]
              : [];
          const tiles = g.cues.map((c, idxInGroup) => {
            const marks = marksFor(c);
            const band =
              tone && g.pos >= 0
                ? {
                    label: g.label,
                    short: g.short,
                    tone,
                    isFirst: idxInGroup === 0,
                    ...jump,
                    onContextMenu: openSectionMenu,
                  }
                : undefined;
            if (c.kind === 'slide') {
              const own = slideOf(c);
              const whole = c.backgroundOverride && own ? withoutBackdrops(own) : own;
              // While it is live, what is still to come on it is not there yet (design/36).
              const slide =
                whole && marks.clicks?.made !== undefined ? slideAtStep(whole, marks.clicks.made) : whole;
              const tags = slideMediaTags(slide, op.media);
              const hidden = isHiddenCue(c);
              const notesText = withoutNoteLinks(slide?.notes?.trim() ?? '');
              const hasNotes = notesText.length > 0;
              const editObj = liveHere ? editableTextObject(own) : undefined;
              // A fix of the slide on air (this cue, or an earlier showing of the same slide) waits until it leaves.
              const editWaits =
                !!editObj &&
                !!c.presentationId &&
                !!c.slideId &&
                onAirSlide === `${c.presentationId}:${c.slideId}`;
              return (
                <SlideThumb
                  key={c.index}
                  slide={slide}
                  {...(c.presentationId ? { presentationId: c.presentationId } : {})}
                  isSong={isSong}
                  bgMediaId={behind[c.index]}
                  media={op.media}
                  label={own?.label ? `${own.label} · ${c.label}` : c.label}
                  number={(c.slideIndexInSection ?? 0) + 1}
                  marks={marks}
                  width={thumbSize}
                  hidden={hidden}
                  sectionBand={band}
                  onClick={() => onClick(c)}
                  onDoubleClick={() => onDouble(c)}
                  onContextMenu={(e) =>
                    openContextMenu(
                      e,
                      slideMenu({
                        item: row,
                        slide: own,
                        presentation,
                        locked: liveHere,
                        from: { name: 'live' },
                        onSkipSlides: (ids) => skipSlides(row.id, ids),
                        ...(itsSoundPlays ? { skipWaits: 'not while its sound plays' } : {}),
                        now: [
                          ...showOrArm(c),
                          ...(marks.live
                            ? [
                                {
                                  label: 'Blank slide',
                                  shortcut: blankKey,
                                  disabled: !slideShown,
                                  onSelect: () => ctl?.clear('slide'),
                                },
                              ]
                            : []),
                          ...(editObj && c.presentationId && c.slideId
                            ? [
                                {
                                  label: editWaits ? 'Fix words (once it leaves the screen)…' : 'Fix words…',
                                  onSelect: () =>
                                    onStartHotfix({
                                      presentationId: c.presentationId!,
                                      slideId: c.slideId!,
                                      objectId: editObj.id,
                                      label: c.label,
                                      initialText:
                                        waitingFix(c.presentationId!, c.slideId!, editObj.id) ?? editObj.text,
                                    }),
                                },
                              ]
                            : []),
                        ],
                      }),
                      { ariaLabel: `Slide ${c.label} actions` },
                    )
                  }
                  footer={
                    tags.length > 0 ||
                    hidden ||
                    hasNotes ||
                    c.index === lastShownLoopCueIndex ||
                    (isLoop && own?.durationMs !== undefined && own.durationMs !== defaultLoopMs) ? (
                      <>
                        {hidden && <HiddenSlideTag skipped={skippedHere(row, own)} />}
                        {hasNotes && (
                          <span
                            className="tag notes"
                            title={`Speaker notes: ${notesText.slice(0, 160)}`}
                            data-slide-notes
                          >
                            notes
                          </span>
                        )}
                        {tags.map((t) => (
                          <span key={t.kind} className={t.notice ? 'tag amber' : 'tag'} title={t.title}>
                            {t.kind}
                          </span>
                        ))}
                        {isLoop && own?.durationMs !== undefined && own.durationMs !== defaultLoopMs && (
                          <span className="tag" title="Custom slide duration" data-slide-duration>
                            {formatLoopSeconds(c.autoAdvanceMs ?? own.durationMs)}s
                          </span>
                        )}
                        {c.index === lastShownLoopCueIndex && <LoopsBack />}
                      </>
                    ) : undefined
                  }
                />
              );
            }
            return (
              <SlideThumb
                key={c.index}
                bgMediaId={c.mediaId ?? c.backgroundMediaId}
                media={op.media}
                isSong={false}
                label={c.label}
                marks={marks}
                width={thumbSize}
                onClick={() => onClick(c)}
                onDoubleClick={() => onDouble(c)}
                onContextMenu={
                  liveHere
                    ? (e) =>
                        openContextMenu(
                          e,
                          [
                            ...showOrArm(c),
                            ...(marks.live && c.kind === 'media'
                              ? [
                                  { kind: 'separator' as const },
                                  {
                                    label: c.mediaKind === 'audio' ? 'Stop audio' : 'Clear media',
                                    onSelect: () => ctl?.clear(c.mediaKind === 'audio' ? 'audio' : 'media'),
                                  },
                                ]
                              : []),
                          ],
                          { ariaLabel: `${c.label} actions` },
                        )
                    : undefined
                }
                footer={
                  <>
                    <span className="tag">{cueKindLabel(c)}</span>
                    {c.index === lastShownLoopCueIndex && <LoopsBack />}
                  </>
                }
              />
            );
          });
          return head ? [head, ...tiles] : tiles;
        })}
      </div>
      {cues.length === 0 && (
        <div className="muted small" style={{ padding: '6px 4px 12px' }}>
          {item.kind === 'loop' && !item.entries.length
            ? 'This loop is empty. Its decks, videos and pictures are put in on Playlists.'
            : 'Nothing to show for this item.'}
        </div>
      )}
    </div>
  );
}

const LoopsBack = () => (
  <span className="loop-wrap-badge" title="Then the loop starts over" data-loop-wrap>
    <Icon name="loop" size={11} />
  </span>
);

/** How large the slides are, here and under a header on Playlists. */
export function ThumbSizeSlider() {
  const thumbSize = useUi((s) => s.thumbSize);
  return (
    <>
      <span className="muted small" style={{ fontSize: 11 }}>
        Size
      </span>
      <input
        type="range"
        min={140}
        max={320}
        step={20}
        value={thumbSize}
        onChange={(e) => setUi({ thumbSize: Number(e.target.value) })}
        title="Thumbnail size"
        aria-label="Thumbnail size"
        style={{ width: 92 }}
      />
    </>
  );
}

/** What is said over the slides while the screens show less than the slide on air. */
const HELD_BANNER: React.CSSProperties = {
  position: 'sticky',
  top: 0,
  zIndex: 20,
  margin: '0 0 10px',
  padding: '7px 12px',
  alignItems: 'center',
  gap: 12,
  background: 'rgba(38, 28, 10, 0.94)',
  backdropFilter: 'blur(6px)',
  border: '1px solid rgba(245, 158, 11, 0.55)',
  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
};

/**
 * The main operator slide area: renders all items of the current playlist in a continuous vertical scroll,
 * allowing smooth scrolling between playlist items (like ProPresenter).
 */
export function SlideGrid({ op, viewItem }: { op: OperatorPlaylist; viewItem?: number }) {
  const state = useLive((s) => s.state);
  const health = useLive((s) => s.health);
  const lib = useLibrary((s) => s.data);
  const blankKey = keyOf(lib.settings.keymap, 'clearSlide');
  const outputs = lib.settings.outputs;
  const { thumbSize, clickToGo, followLive } = useUi();
  const audienceOutputs = outputs.filter((o) => o.enabled);
  const ctl = controller();
  const liveHere = op.live;
  const items = op.playlist?.items ?? [];
  const numbers = useMemo(() => itemNumbers(items), [items]);

  const [arrangingOpenCount, setArrangingOpenCount] = useState(0);
  const [hotfix, setHotfix] = useState<HotfixTarget | null>(null);

  const scrollPaneRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const isProgrammaticScroll = useRef(false);
  const scrollTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Before the first GO nothing is on air, whatever is armed.
  const liveItem = useLive((s) =>
    s.state.live === undefined ? undefined : s.state.cues[s.state.live]?.itemIndex,
  );

  const activeItemIndices = useMemo(() => {
    const set = new Set<number>();
    if (!op.live) return set;
    const add = (idx: number | undefined) => {
      if (idx === undefined) return;
      const itemIdx = state.cues[idx]?.itemIndex;
      if (itemIdx !== undefined) set.add(itemIdx);
    };
    add(state.live);
    add(state.layers.slide.content?.cueIndex);
    add(state.layers.media.content?.cueIndex);
    add(state.audio.content?.cueIndex);
    return set;
  }, [
    op.live,
    state.cues,
    state.live,
    state.layers.slide.content,
    state.layers.media.content,
    state.audio.content,
  ]);

  // Group cues by itemIndex
  const cuesByItem = useMemo(() => {
    const map = new Map<number, Cue[]>();
    for (const c of op.cues) {
      const arr = map.get(c.itemIndex);
      if (arr) arr.push(c);
      else map.set(c.itemIndex, [c]);
    }
    return map;
  }, [op.cues]);
  const behind = useMemo(() => runningBackgrounds(op.cues, op.media, items), [op.cues, op.media, items]);

  const scrollToItem = useUi((s) => s.scrollToItem);
  const lastHandledReq = useRef<number | null>(null);
  const mountedRef = useRef(false);

  // On initial mount, align with initial viewItem if specified and non-zero
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      if (viewItem && viewItem > 0) {
        const target = itemRefs.current[viewItem];
        if (target) target.scrollIntoView({ behavior: 'instant', block: 'start' });
      }
    }
  }, [viewItem]);

  // When scrollToItem is requested externally (e.g. click in PlaylistPane), scroll that item into view
  useEffect(() => {
    if (!scrollToItem || scrollToItem.req === lastHandledReq.current) return;
    lastHandledReq.current = scrollToItem.req;
    const target = itemRefs.current[scrollToItem.index];
    if (target) {
      isProgrammaticScroll.current = true;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (scrollTimeout.current) clearTimeout(scrollTimeout.current);
      scrollTimeout.current = setTimeout(() => {
        isProgrammaticScroll.current = false;
      }, 500);
    }
  }, [scrollToItem]);

  // When scrolling in the grid, update viewItemIndex to the currently visible item
  const onScroll = useCallback(() => {
    if (isProgrammaticScroll.current) return;
    const container = scrollPaneRef.current;
    if (!container) return;
    const containerTop = container.getBoundingClientRect().top;
    let activeIdx = 0;
    for (let i = 0; i < items.length; i++) {
      const el = itemRefs.current[i];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top <= containerTop + 80) {
        activeIdx = i;
      } else {
        break;
      }
    }
    if (useUi.getState().viewItemIndex !== activeIdx) {
      setUi({ viewItemIndex: activeIdx });
    }
  }, [items.length]);

  // If followLive is on (and operator is not typing a hotfix), scroll the live slide into view. An open Arrange strip
  // holds the page still while its order is dragged or typed, and when only the order changed; a GO is followed.
  // Skip auto-scrolling on internal loop auto-advance ticks so operators can scroll down to prep upcoming items.
  const prevLiveItemRef = useRef<number | undefined>(undefined);
  const followedRef = useRef<Followed>({ cues: [], live: undefined });
  useEffect(() => {
    const now: Followed = { cues: state.cues, live: state.live };
    const went = wentOn(followedRef.current, now);
    followedRef.current = now;
    const curCue = state.live !== undefined ? state.cues[state.live] : undefined;
    const curItem = curCue?.itemIndex;
    const sameLoop =
      curCue?.autoAdvanceMs !== undefined &&
      prevLiveItemRef.current !== undefined &&
      prevLiveItemRef.current === curItem;
    prevLiveItemRef.current = op.live ? curItem : undefined;
    if (sameLoop) return;
    const ordering = !!scrollPaneRef.current?.querySelector(
      '[data-arrangement-strip] :is(input:focus, .sort-dragging)',
    );
    const held = arrangingOpenCount > 0 && (ordering || !went);
    if (followLive && op.live && state.live !== undefined && !held && !hotfix) {
      const el = scrollPaneRef.current?.querySelector('.thumb.live');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  }, [followLive, op.live, state.live, state.cues, arrangingOpenCount, hotfix]);

  const storedBase: Playlist | undefined = op.playlist
    ? (lib.playlists.find((p) => p.id === op.playlist!.id) ?? op.playlist)
    : undefined;

  const updatePreviewItem = useCallback(
    (itemId: string, fn: (it: PlaylistItem) => PlaylistItem) => {
      if (liveHere || !storedBase) return;
      updatePlaylistDraft(storedBase, (p) => ({
        ...p,
        items: p.items.map((it) => (it.id === itemId ? fn(it) : it)),
      }));
    },
    [liveHere, storedBase],
  );

  const handleArrangeOpenChange = useCallback((open: boolean) => {
    setArrangingOpenCount((c) => Math.max(0, c + (open ? 1 : -1)));
  }, []);

  const activeAutoAdvance = useMemo(() => (liveHere ? autoAdvance(state) : null), [liveHere, state]);

  const marksFor = useCallback(
    (c: Cue): ThumbMarks => {
      const of = c.clicks || undefined;
      if (!liveHere) return { live: false, armed: false, ...(of && { clicks: { of } }) };
      const live = state.live === c.index;
      const armed = state.armed === c.index;
      const dots =
        live || armed
          ? audienceOutputs.map((o) => ({
              id: o.id,
              name: o.name,
              dot: armDot(health[o.id], c.index, state),
            }))
          : undefined;
      const waiting = live && audienceOutputs.some((o) => waitingForLive(health[o.id], state));
      const autoProgress =
        live && activeAutoAdvance && activeAutoAdvance.target !== c.index && c.autoAdvanceMs
          ? progressOf(c, state)
          : undefined;
      const clicks = of ? { of, ...(live && { made: state.step?.n ?? 0 }) } : undefined;
      return { live, armed, dots, waiting, autoAdvance: autoProgress, ...(clicks && { clicks }) };
    },
    [liveHere, state, audienceOutputs, health, activeAutoAdvance],
  );

  const onClick = useCallback(
    (c: Cue) => {
      if (!liveHere || !ctl) return;
      if (clickToGo) ctl.go(c.index);
      else ctl.select(c.index);
    },
    [liveHere, ctl, clickToGo],
  );

  const onDouble = useCallback(
    (c: Cue) => {
      // With "Click = GO" each click has shown it already.
      if (liveHere && ctl && !clickToGo) ctl.go(c.index);
    },
    [liveHere, ctl, clickToGo],
  );

  const slideOf = useCallback((c: Cue) => slideOfCue(op, c), [op]);

  // "Back to ON AIR" is there while the item on air is scrolled out of the pane.
  const [liveInView, setLiveInView] = useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a list of another length has other elements
  useEffect(() => {
    const el = op.live && liveItem !== undefined ? itemRefs.current[liveItem] : undefined;
    setLiveInView(true);
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setLiveInView(!!e?.isIntersecting), {
      root: scrollPaneRef.current,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [op.live, liveItem, items.length]);

  return (
    <div className="pane slides-pane-shell">
      <div ref={scrollPaneRef} onScroll={onScroll} className="slides" data-slide-grid-pane>
        {state.mode === 'live' && state.blackout && (
          <div className="banner row" role="status" data-black-banner style={HELD_BANNER}>
            <span className="grow">
              <b>Black:</b> the screens show nothing. Everything under it keeps going, and going to a slide
              shows the screens again.
            </span>
            <button type="button" className="small primary" onClick={() => dispatch({ id: 'toggleBlack' })}>
              Show the screens
            </button>
          </div>
        )}
        {state.mode === 'live' && state.passage && (
          <div className="banner row" role="status" data-passage-banner style={HELD_BANNER}>
            <span className="grow">
              <b>{state.passage.title}</b> is on the screens in the place of the slide. Next turns its parts,
              and going to a slide takes it off.
            </span>
            <button type="button" className="small primary" onClick={() => dispatch({ id: 'biblePassage' })}>
              Back to slide
            </button>
          </div>
        )}
        {state.mode === 'live' && state.blankText && (
          <div className="banner row" role="status" data-hold-blank-banner style={HELD_BANNER}>
            <span className="grow">
              <b>Held blank:</b> the audience and the livestream see no words. The stage screen, backgrounds
              and cues keep going.
            </span>
            <button
              type="button"
              className="small primary"
              onClick={() => dispatch({ id: 'clearSlide' })}
              data-release-hold-blank
            >
              Show slide {blankKey && <Kbd>{blankKey}</Kbd>}
            </button>
          </div>
        )}
        {hotfix && liveHere && (
          <SlideTextHotfixCard
            target={hotfix}
            onSave={(text) => {
              ctl?.editSlideText(hotfix.presentationId, hotfix.slideId, hotfix.objectId, text);
              if (slideOnAir(useLive.getState().state, hotfix.presentationId, hotfix.slideId))
                toast(`${hotfix.label}: the fix is made when the slide leaves the screen.`, 'info');
              if (deckLink(useLibrary.getState().data, hotfix.presentationId) !== 'edit')
                toast(
                  'This fix is for this service only. Booth can use this deck but not change it.',
                  'info',
                );
            }}
            onClose={() => setHotfix(null)}
          />
        )}
        {items.length === 0 && (
          <div className="muted" style={{ padding: 8 }}>
            {!op.playlist
              ? 'Create a playlist on the left.'
              : `This playlist is empty.${op.live ? '' : ' Use “Add song, media, timer…” on the left.'}`}
          </div>
        )}
        {items.map((it, itemIdx) =>
          it.kind === 'header' ? (
            // A header is a divider in the grid: its title and colour, what its section does, and no slides.
            <div
              key={it.id}
              className="playlist-item-section playlist-header-divider"
              data-playlist-item-index={itemIdx}
              data-playlist-header={it.id}
              ref={(el) => {
                itemRefs.current[itemIdx] = el;
              }}
              style={{
                padding: '6px 8px',
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: 0.6,
                fontSize: 11,
                borderBottom: `2px solid ${it.color ? `rgba(${it.color.r},${it.color.g},${it.color.b},${it.color.a})` : 'var(--border, #555)'}`,
              }}
            >
              <SectionHead item={it} index={itemIdx} op={op} />
            </div>
          ) : (
            <PlaylistItemSection
              key={it.id}
              item={it}
              itemIndex={itemIdx}
              number={numbers[itemIdx]}
              op={op}
              cues={cuesByItem.get(itemIdx) ?? []}
              behind={behind}
              liveHere={liveHere}
              clickToGo={clickToGo}
              thumbSize={thumbSize}
              isLiveItem={op.live && liveItem === itemIdx}
              isLooping={op.live && liveItem === itemIdx && activeAutoAdvance !== null}
              isActiveItem={activeItemIndices.has(itemIdx)}
              slideOf={slideOf}
              marksFor={marksFor}
              onClick={onClick}
              onDouble={onDouble}
              onUpdatePreviewItem={(fn) => updatePreviewItem(it.id, fn)}
              onArrangeOpenChange={handleArrangeOpenChange}
              onStartHotfix={setHotfix}
              headerRef={(el) => {
                itemRefs.current[itemIdx] = el;
              }}
            />
          ),
        )}
      </div>
      <div className="slides-util-bar">
        <label
          className={`check small ${liveHere ? '' : 'disabled'}`}
          title={liveHere ? 'A single click shows a slide instead of arming it' : DURING_SERVICE}
          style={{ gap: 6 }}
        >
          <input
            type="checkbox"
            checked={clickToGo}
            disabled={!liveHere}
            onChange={(e) => setUi({ clickToGo: e.target.checked })}
          />
          Click = GO
        </label>
        <label
          className={`check small ${liveHere ? '' : 'disabled'}`}
          title={liveHere ? 'Scroll to the slide on air each time it changes' : DURING_SERVICE}
          style={{ gap: 6 }}
        >
          <input
            type="checkbox"
            checked={followLive}
            disabled={!liveHere}
            onChange={(e) => setUi({ followLive: e.target.checked })}
          />
          Follow live
        </label>
        <span className="spacer" />
        {op.live && liveItem !== undefined && !liveInView && (
          <button
            type="button"
            className="small btn-golive"
            onClick={() => {
              requestScrollToPlaylistItem(liveItem);
              setUi({ followLive: true });
            }}
            data-back-to-on-air
          >
            <Icon name="live" size={11} />
            Back to ON AIR
          </button>
        )}
        <ThumbSizeSlider />
      </div>
    </div>
  );
}
