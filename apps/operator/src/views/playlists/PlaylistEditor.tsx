import { demoWithoutHub } from '@ordo/client';
import {
  type Cue,
  expandCues,
  isHiddenCue,
  newId,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  type Slide,
  shownDeck,
  withoutBackdrops,
} from '@ordo/domain';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { DateField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { InlineArrangementStrip } from '../../components/InlineArrangementStrip.tsx';
import { Menu } from '../../components/Menu.tsx';
import { PlaylistItemRowContent } from '../../components/PlaylistItemRow.tsx';
import { PlaylistReadinessStrip } from '../../components/PlaylistReadinessStrip.tsx';
import { useCoarsePointer } from '../../components/pointer.ts';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { moveItem } from '../../lib/arrangement.ts';
import { deckLink } from '../../lib/access.ts';
import { deviceProfile } from '../../lib/capabilities.ts';
import type { MissingDeck } from '../../lib/leftOut.ts';
import {
  cueKindLabel,
  itemKindLabel,
  itemNumbers,
  itemTitle,
  renamedHeader,
} from '../../lib/playlistItems.ts';
import { sectionTone } from '../../lib/sectionColors.ts';
import { groupCues } from '../../lib/sections.ts';
import { startService } from '../../lib/startService.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { lateLines, waitingLines } from '../../lib/waitingDrafts.ts';
import { useLateChanges, useMissingDecks, useWaitingDrafts } from '../../state/playlistCheck.ts';
import { flushPlaylist, updatePlaylistDraft, usePlaylistOutbox } from '../../state/playlistOutbox.ts';
import { currentRole } from '../../state/session.ts';
import { setUi } from '../../state/ui.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { navigate } from '../../useRoute.ts';
import { HiddenSlideTag, SlideThumb } from '../live/SlideThumb.tsx';
import { AddItemsPanel } from './AddItemsPanel.tsx';
import {
  saveArrangement,
  saveOrderToSong,
  skippedHere,
  slideMenu,
  withSections,
  withSkipped,
  withSkippedSlides,
} from './itemActions.ts';
import { ItemSettings } from './ItemSettings.tsx';
import { MissingDeckNote, RefusedItems } from './MissingDecks.tsx';
import { OfflineControl } from './OfflineControl.tsx';

const PlanHistory = lazy(() => import('../../components/PlanHistory.tsx'));

/**
 * Flush slide preview pane for the selected playlist item (design/30 §5.2).
 * Renders continuous multi-column color-banded SlideThumbs with collapsible Arrange strip.
 */
export function SelectedItemSlidePreview({
  item,
  playlistName,
  locked,
  presentation,
  viewOnly,
  op,
  onChangeSections,
  onSkipSlides,
  onPromoteToSong,
}: {
  item: PlaylistItem;
  playlistName: string;
  locked: boolean;
  presentation?: Presentation;
  /** Booth may use this deck and not change it (design/34 §4.2). */
  viewOnly?: boolean;
  op: {
    missing?: (deck: string) => MissingDeck | undefined;
    presentation: (id: string) => Presentation | undefined;
    media: (id: string) => import('@ordo/domain').Media | undefined;
    presentationsMap: Record<string, Presentation>;
    mediaMap: Record<string, import('@ordo/domain').Media>;
  };
  onChangeSections: (sections: string[] | null) => void;
  onSkipSlides: (slideIds: string[]) => void;
  onPromoteToSong: (sectionIds: string[]) => void;
}) {
  const hasCustomOrder = item.kind === 'presentation' && item.sections !== undefined;
  // An item with an order of its own shows it until the button hides it.
  const [arrange, setArrange] = useState<boolean>();
  const showArrange = arrange ?? hasCustomOrder;
  const cues: Cue[] = useMemo(() => {
    const mini: Playlist = { id: '__preview', rev: 1, name: playlistName, items: [item] };
    return expandCues({
      playlist: mini,
      presentations: op.presentationsMap,
      media: op.mediaMap,
    });
  }, [item, playlistName, op.presentationsMap, op.mediaMap]);

  const groups = useMemo(() => groupCues(cues), [cues]);
  const isSong = presentation?.kind === 'song';

  const slideOf = (c: Cue): Slide | undefined => {
    if (!c.presentationId || !c.slideId || !presentation) return undefined;
    for (const s of presentation.sections) for (const sl of s.slides) if (sl.id === c.slideId) return sl;
    return undefined;
  };

  if (item.kind === 'timer' || item.kind === 'action') {
    return (
      <div className="pl-pane" data-playlist-slide-preview>
        <div className="pl-pane-head">
          <span className="small bold ellipsis grow">{itemTitle(item, op)}</span>
          <span className="tag">{itemKindLabel(item.kind)}</span>
        </div>
        <div className="center muted small" style={{ padding: 20 }}>
          The settings for this {item.kind} are below.
        </div>
      </div>
    );
  }

  return (
    <div className="pl-pane" data-playlist-slide-preview>
      <div className="pl-pane-head">
        <span className="small bold ellipsis grow">
          {itemTitle(item, op)}{' '}
          <span className="muted" style={{ fontWeight: 400 }}>
            {item.kind === 'presentation' && `· ${cues.length} ${cues.length === 1 ? 'slide' : 'slides'}`}
          </span>
        </span>
        {isSong && presentation && presentation.sections.length > 0 && item.kind === 'presentation' && (
          <button
            type="button"
            className={showArrange ? 'on small' : 'ghost small'}
            aria-pressed={showArrange}
            onClick={() => setArrange(!showArrange)}
            title="Show or hide the order of the song’s sections"
          >
            <Icon name="arrange" size={12} />
            Arrange
          </button>
        )}
        {presentation && (
          <a className="btn ghost small" href={`#/edit/${presentation.id}`}>
            <Icon name={viewOnly || locked ? 'eye' : 'edit'} size={11} />
            {viewOnly || locked ? 'View slides…' : 'Edit slides…'}
          </a>
        )}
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
            locked={locked}
            onChangeSections={onChangeSections}
            onPromoteToSong={viewOnly ? undefined : onPromoteToSong}
          />
        )}
      <div className="pl-pane-scroll" style={{ padding: 10 }}>
        {/* Keyed by item: another item's tiles never start out showing this one's pictures. */}
        <div
          key={item.id}
          className="slide-grid"
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))' }}
        >
          {groups.flatMap((g) => {
            const tone = g.pos >= 0 ? sectionTone(g.label, g.short) : undefined;
            return g.cues.map((c, idxInGroup) => {
              const band =
                tone && g.pos >= 0
                  ? { label: g.label, short: g.short, tone, isFirst: idxInGroup === 0 }
                  : undefined;
              if (c.kind === 'slide') {
                const own = slideOf(c);
                const slide = c.backgroundOverride && own ? withoutBackdrops(own) : own;
                const hidden = isHiddenCue(c);
                return (
                  <SlideThumb
                    key={c.index}
                    slide={slide}
                    {...(c.presentationId ? { presentationId: c.presentationId } : {})}
                    isSong={Boolean(isSong)}
                    bgMediaId={c.backgroundMediaId}
                    media={op.media}
                    label={c.label}
                    number={(c.slideIndexInSection ?? 0) + 1}
                    marks={{ live: false, armed: false }}
                    width={148}
                    hidden={hidden}
                    sectionBand={band}
                    onContextMenu={(e) =>
                      openContextMenu(
                        e,
                        slideMenu({
                          item,
                          slide: own,
                          presentation,
                          locked,
                          ...(locked ? {} : { onSkipSlides }),
                        }),
                        { ariaLabel: `Slide ${c.label} actions` },
                      )
                    }
                    footer={hidden ? <HiddenSlideTag skipped={skippedHere(item, own)} /> : undefined}
                  />
                );
              }
              return (
                <SlideThumb
                  key={c.index}
                  bgMediaId={c.mediaId}
                  media={op.media}
                  isSong={false}
                  label={c.label}
                  marks={{ live: false, armed: false }}
                  width={148}
                  footer={<span className="tag">{cueKindLabel(c)}</span>}
                />
              );
            });
          })}
        </div>
        {cues.length === 0 && <div className="muted small">Nothing to preview for this item.</div>}
      </div>
    </div>
  );
}

/**
 * Fixed 3-pane docked playlist editor (combined with PlaylistsView's sidebar for the 4-pane desktop workspace,
 * design/30 §5.2): Rundown | Vertical Split(Slide Preview + Docked 2-col Inspector) | Library/Insert Browser.
 */
export function PlaylistEditor(props: {
  playlist: Playlist;
  locked: boolean;
  canOperate: boolean;
  showPlaylistsSidebar?: boolean;
  onTogglePlaylistsSidebar?: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const lib = useLibrary((s) => s.data);
  const isLive = useLive((s) => s.state.mode === 'live');
  const outboxEntry = usePlaylistOutbox((s) => s.entries[props.playlist.id]);
  const unsavedItems = useUnsaved((s) => s.items);
  const draft = outboxEntry ? outboxEntry.draft : props.playlist;
  const numbers = useMemo(() => itemNumbers(draft.items), [draft.items]);
  const saving = outboxEntry ? outboxEntry.status : 'idle';
  const [sel, setSel] = useState<string | undefined>(draft.items[0]?.id);
  const [showBrowser, setShowBrowser] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ordo.playlists.showBrowser') !== '0';
    } catch {
      return true;
    }
  });
  const toggleBrowser = () => {
    setShowBrowser((v) => {
      const next = !v;
      try {
        localStorage.setItem('ordo.playlists.showBrowser', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // Flush any debounced playlist save immediately when switching away from this playlist.
  useEffect(() => () => void flushPlaylist(props.playlist.id), [props.playlist.id]);

  const update = (fn: (p: Playlist) => Playlist) => {
    if (props.locked) return;
    updatePlaylistDraft(props.playlist, fn);
  };
  const [history, setHistory] = useState(false);
  const sort = useSortable({
    group: 'playlist-items',
    axis: 'y',
    disabled: props.locked,
    onMove: (from, to) => update((p) => ({ ...p, items: moveItem(p.items, from, to) })),
  });
  const setItem = (id: string, fn: (it: PlaylistItem) => PlaylistItem) =>
    update((p) => ({ ...p, items: p.items.map((it) => (it.id === id ? fn(it) : it)) }));
  const addItems = (items: PlaylistItem[]) => {
    const at = sel ? draft.items.findIndex((it) => it.id === sel) + 1 : draft.items.length;
    update((p) => {
      const list = [...p.items];
      list.splice(at <= 0 ? list.length : at, 0, ...items);
      return { ...p, items: list };
    });
    if (items[0]) setSel(items[0].id);
  };
  const missing = useMissingDecks(props.playlist.id);
  const waiting = useWaitingDrafts(props.locked ? undefined : props.playlist);
  const late = useLateChanges(props.playlist.id);
  const op = useMemo(() => {
    const presentationsMap: Record<string, Presentation> = {};
    for (const p of lib.presentations) presentationsMap[p.id] = shownDeck(p);
    const mediaMap: Record<string, (typeof lib.media)[number]> = {};
    for (const m of lib.media) mediaMap[m.id] = m;
    return {
      presentation: (id: string) => presentationsMap[id],
      media: (id: string) => mediaMap[id],
      presentationsMap,
      mediaMap,
      ...(missing ? { missing } : {}),
    };
  }, [lib.presentations, lib.media, missing]);

  const selected = draft.items.find((it) => it.id === sel) ?? draft.items[0];
  const selectedPres =
    selected?.kind === 'presentation' ? op.presentation(selected.presentationId) : undefined;
  const viewOnly = !!selectedPres && deckLink(lib, selectedPres.id) === 'view';
  const why =
    selected?.kind === 'presentation' && !selectedPres ? missing?.(selected.presentationId) : undefined;
  // In place of the item's settings: on an iPad the preview above them is only a strip.
  const missingNote = selected?.kind === 'presentation' && why && (
    <MissingDeckNote
      playlistId={props.playlist.id}
      deck={selected.presentationId}
      missing={why}
      locked={props.locked}
      onRemove={() => update((p) => ({ ...p, items: p.items.filter((x) => x.id !== selected.id) }))}
    />
  );

  const rundownPane = (
    <div className="pl-pane pl-pane-alt">
      <div className="col" style={{ padding: '10px 12px', gap: 8, borderBottom: '1px solid var(--line)' }}>
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          {props.onTogglePlaylistsSidebar && (
            <button
              type="button"
              className={`ghost icon-btn${props.showPlaylistsSidebar ? ' on' : ''}`}
              onClick={props.onTogglePlaylistsSidebar}
              title={props.showPlaylistsSidebar ? 'Hide playlists sidebar' : 'Show playlists sidebar'}
              aria-label={props.showPlaylistsSidebar ? 'Hide playlists sidebar' : 'Show playlists sidebar'}
            >
              <Icon name="panelLeft" size={14} />
            </button>
          )}
          <input
            className="grow"
            style={{ fontWeight: 600, fontSize: 14, minWidth: 0 }}
            value={draft.name}
            disabled={props.locked}
            aria-label="Playlist name"
            onChange={(e) => update((p) => ({ ...p, name: e.target.value }))}
          />
          <button
            type="button"
            className={`ghost icon-btn${showBrowser ? ' on' : ''}`}
            onClick={toggleBrowser}
            title={showBrowser ? 'Hide library browser' : 'Show library browser'}
            aria-label={showBrowser ? 'Hide library browser' : 'Show library browser'}
          >
            <Icon name="panelRight" size={14} />
          </button>
          <Menu
            label="Playlist actions"
            icon="moreHorizontal"
            align="right"
            items={[
              ...(props.canOperate && !props.locked
                ? [
                    {
                      label: 'Open on Live',
                      // While another playlist is live, Live shows that one.
                      disabled: isLive,
                      onSelect: () => {
                        setUi({ selectedPlaylistId: draft.id, followLive: true });
                        navigate({ name: 'live' });
                      },
                    },
                  ]
                : []),
              { label: 'Version history…', onSelect: () => setHistory(true) },
              { label: 'Duplicate', onSelect: props.onDuplicate },
              { label: 'Delete…', danger: true, disabled: props.locked, onSelect: props.onDelete },
            ]}
          />
        </div>
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          <DateField
            value={draft.serviceDate ?? ''}
            disabled={props.locked}
            onChange={(iso) => update((p) => ({ ...p, serviceDate: iso || undefined }))}
          />
          <input
            type="time"
            className="small"
            aria-label="Service starts at"
            title="When the service starts"
            value={draft.serviceTime ?? ''}
            disabled={props.locked}
            onChange={(e) => {
              const at = e.target.value.slice(0, 5);
              update((p) => ({ ...p, serviceTime: at || undefined }));
            }}
          />
          {/* One unit, so a narrow pane moves Go live to a second line instead of cutting it off. */}
          <div className="row" style={{ flex: '1 0 auto' }}>
            <span className="muted" style={{ fontSize: 12 }}>
              {saving === 'pending'
                ? 'Unsaved'
                : saving === 'saving'
                  ? 'Saving…'
                  : saving === 'error'
                    ? 'Not saved'
                    : 'Saved'}
            </span>
            <span className="spacer" />
            {props.canOperate && !props.locked && (
              <button
                type="button"
                className="primary small btn-golive"
                disabled={isLive || draft.items.length === 0}
                title={
                  isLive
                    ? 'Another playlist is live: end that service first'
                    : draft.items.length === 0
                      ? 'Add an item first'
                      : 'Go live with this playlist'
                }
                onClick={async () => {
                  await flushPlaylist(draft.id);
                  if (await startService(draft.id)) {
                    location.hash = '#/live';
                  }
                }}
              >
                <Icon name="live" size={12} />
                Go live
              </button>
            )}
            {props.canOperate && props.locked && (
              <button type="button" className="small" onClick={() => navigate({ name: 'live' })}>
                Open on Live
              </button>
            )}
          </div>
        </div>
      </div>

      <RefusedItems playlist={props.playlist} />
      <Suspense>
        {history && (
          <PlanHistory
            playlist={props.playlist}
            blocked={
              props.locked
                ? 'This playlist is live: a version can be restored after the service.'
                : saving !== 'idle'
                  ? 'Your last change is not saved yet.'
                  : undefined
            }
            onClose={() => setHistory(false)}
          />
        )}
      </Suspense>

      <div
        ref={sort.ref}
        className="pl-pane-scroll pl-list"
        tabIndex={0}
        onKeyDown={(e) => {
          if (props.locked || !selected) return;
          if (e.key === 'Delete' || e.key === 'Backspace') {
            const target = e.target as HTMLElement | null;
            if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return;
            e.preventDefault();
            update((p) => ({ ...p, items: p.items.filter((x) => x.id !== selected.id) }));
          }
        }}
      >
        {draft.items.map((it, i) => (
          <div
            key={it.id}
            data-kind={it.kind}
            {...sort.item(i)}
            {...sort.mouseArea(i)}
            data-playlist-item={it.id}
            className={`pl-item ${it.id === selected?.id ? 'sel' : ''} ${sort.cls(i)}`}
            onClick={() => setSel(it.id)}
            onContextMenu={(e) => {
              setSel(it.id);
              const locked = props.locked;
              openContextMenu(
                e,
                [
                  ...(it.kind === 'presentation' && deckLink(lib, it.presentationId)
                    ? [
                        {
                          label:
                            locked || deckLink(lib, it.presentationId) !== 'edit'
                              ? 'View presentation…'
                              : 'Edit presentation…',
                          onSelect: () => navigate(`#/edit/${it.presentationId}`),
                        },
                        { kind: 'separator' as const },
                      ]
                    : []),
                  ...(it.kind === 'header'
                    ? []
                    : [
                        {
                          label: it.skipped ? 'Don’t skip' : 'Skip',
                          disabled: locked,
                          onSelect: () => setItem(it.id, (x) => withSkipped(x, !it.skipped)),
                        },
                      ]),
                  {
                    label: 'Duplicate',
                    disabled: locked,
                    onSelect: () => {
                      const copy = { ...structuredClone(it), id: newId() };
                      update((p) => {
                        const list = [...p.items];
                        list.splice(i + 1, 0, copy);
                        return { ...p, items: list };
                      });
                      setSel(copy.id);
                    },
                  },
                  ...(it.kind === 'presentation' && it.backgroundMediaId
                    ? [
                        {
                          label: 'Use the presentation’s own background',
                          disabled: locked,
                          onSelect: () =>
                            setItem(it.id, (x) =>
                              x.kind === 'presentation' ? { ...x, backgroundMediaId: undefined } : x,
                            ),
                        },
                      ]
                    : []),
                  { kind: 'separator' },
                  ...(i > 0
                    ? [
                        {
                          label: 'Move to top',
                          disabled: locked,
                          onSelect: () => update((p) => ({ ...p, items: moveItem(p.items, i, 0) })),
                        },
                        {
                          label: 'Move up',
                          disabled: locked,
                          onSelect: () => update((p) => ({ ...p, items: moveItem(p.items, i, i - 1) })),
                        },
                      ]
                    : []),
                  ...(i < draft.items.length - 1
                    ? [
                        {
                          label: 'Move down',
                          disabled: locked,
                          onSelect: () => update((p) => ({ ...p, items: moveItem(p.items, i, i + 1) })),
                        },
                        {
                          label: 'Move to bottom',
                          disabled: locked,
                          onSelect: () =>
                            update((p) => ({ ...p, items: moveItem(p.items, i, p.items.length - 1) })),
                        },
                      ]
                    : []),
                  { kind: 'separator' },
                  {
                    label: 'Remove from playlist',
                    danger: true,
                    disabled: locked,
                    onSelect: () => update((p) => ({ ...p, items: p.items.filter((x) => x.id !== it.id) })),
                  },
                ],
                { ariaLabel: `${itemTitle(it, op)} actions` },
              );
            }}
            style={{ cursor: props.locked ? 'pointer' : 'grab' }}
          >
            <PlaylistItemRowContent
              item={it}
              index={i}
              number={numbers[i]}
              lookup={op}
              presets={lib.settings.surfaces.midiPresets}
              unsaved={it.kind === 'presentation' && Boolean(unsavedItems[`pres:${it.presentationId}`])}
              {...(it.kind === 'header' && !props.locked
                ? {
                    onRenameHeader: (title: string) =>
                      setItem(it.id, (x) => (x.kind === 'header' ? (renamedHeader(x, title) ?? x) : x)),
                  }
                : {})}
              leading={<DragHandle label="Drag to reorder" disabled={props.locked} {...sort.handle(i)} />}
              trailing={
                !props.locked && (
                  <span className="row row-hover-actions" style={{ gap: 1, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="ghost icon-btn"
                      disabled={i === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        update((p) => ({ ...p, items: moveItem(p.items, i, i - 1) }));
                      }}
                      aria-label="Move up"
                      title="Move up"
                    >
                      <Icon name="arrowUp" size={11} />
                      <span className="touch-label">Up</span>
                    </button>
                    <button
                      type="button"
                      className="ghost icon-btn"
                      disabled={i === draft.items.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        update((p) => ({ ...p, items: moveItem(p.items, i, i + 1) }));
                      }}
                      aria-label="Move down"
                      title="Move down"
                    >
                      <Icon name="arrowDown" size={11} />
                      <span className="touch-label">Down</span>
                    </button>
                    <button
                      type="button"
                      className="ghost icon-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        update((p) => ({ ...p, items: p.items.filter((x) => x.id !== it.id) }));
                      }}
                      title="Remove"
                      aria-label="Remove"
                    >
                      <Icon name="close" size={11} />
                      <span className="touch-label">Remove</span>
                    </button>
                  </span>
                )
              }
            />
          </div>
        ))}
        {draft.items.length === 0 && (
          <div className="col muted small" style={{ padding: 14, gap: 8, alignItems: 'flex-start' }}>
            This playlist is empty.
            {!props.locked && ' Add songs, media, timers or actions from the library browser.'}
            {!props.locked && !showBrowser && (
              <button type="button" className="small" onClick={toggleBrowser}>
                Show library browser
              </button>
            )}
          </div>
        )}
      </div>

      {/* Below the list: a line that comes or goes here moves no item. */}
      {props.locked ? (
        <div className="readiness ok">
          {deviceProfile(currentRole()) === 'edit' ? (
            <>
              This playlist is <b>live</b> at the venue. It and its presentations can be edited again after
              the service.
            </>
          ) : (
            <>
              This playlist is <b>live</b>. On Live you can skip items, arrange songs that are still to come
              and fix words. End the service to change anything else.
            </>
          )}
        </div>
      ) : (
        <PlaylistReadinessStrip
          playlist={draft}
          presentations={lib.presentations}
          media={lib.media}
          unsavedItems={unsavedItems}
          missing={missing}
          waiting={waitingLines(draft, lib.presentations, waiting)}
          late={lateLines(draft, lib.presentations, late)}
          offlineSlot={
            props.canOperate && !demoWithoutHub() ? (
              <OfflineControl playlistId={draft.id} rev={draft.rev} />
            ) : undefined
          }
        />
      )}
    </div>
  );

  const slidePreview = selected && (
    <SelectedItemSlidePreview
      key={selected.id}
      item={selected}
      playlistName={draft.name}
      locked={props.locked}
      presentation={selectedPres}
      viewOnly={viewOnly}
      op={op}
      onChangeSections={(sections) => setItem(selected.id, (it) => withSections(it, sections))}
      onSkipSlides={(ids) => setItem(selected.id, (it) => withSkippedSlides(it, ids))}
      onPromoteToSong={(ids) =>
        selectedPres && void saveOrderToSong(selectedPres, ids, (fn) => setItem(selected.id, fn))
      }
    />
  );
  const itemSettings =
    missingNote ||
    (selected && (
      <ItemSettings
        key={selected.id}
        item={selected}
        disabled={props.locked}
        onChange={(it) => setItem(selected.id, () => it)}
        onSaveArrangement={saveArrangement}
      />
    ));
  const browser = <AddItemsPanel onAdd={addItems} locked={props.locked} />;

  const centerWorkspace = selected ? (
    <SplitPane
      storageKey="playlists-item-split"
      direction="vertical"
      panels={[
        {
          id: 'item-slides',
          content: slidePreview,
        },
        {
          id: 'item-inspector',
          size: 310,
          min: 160,
          max: 540,
          content: (
            <div className="pl-pane pl-pane-alt">
              <div className="pl-pane-head">
                <span className="prop-section-title" style={{ margin: 0 }}>
                  {props.locked ? 'Settings (read-only during the service)' : 'Settings'}
                </span>
              </div>
              <div className="pl-pane-scroll">{itemSettings}</div>
            </div>
          ),
        },
      ]}
    />
  ) : (
    <div className="pl-pane center muted small">Nothing to preview yet.</div>
  );

  const coarse = useCoarsePointer();

  if (coarse) {
    return (
      <div
        className={`pl-editor ${showBrowser ? '' : 'alone'}`}
        style={{ display: 'grid', height: '100%', minHeight: 0 }}
      >
        <div className="col" style={{ minHeight: 0, overflow: 'auto', padding: 10, gap: 10 }}>
          {rundownPane}
          {selected && (
            <div style={{ border: '1px solid var(--line)', borderRadius: 4, overflow: 'hidden' }}>
              {slidePreview}
            </div>
          )}
          {selected && (
            <div style={{ border: '1px solid var(--line)', borderRadius: 4, background: 'var(--bg2)' }}>
              {itemSettings}
            </div>
          )}
        </div>
        {showBrowser && (
          <div className="pl-add" style={{ minHeight: 0, overflow: 'hidden' }}>
            {browser}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="pl-editor" style={{ height: '100%', minHeight: 0 }}>
      <SplitPane
        storageKey="playlists-inner"
        panels={[
          { id: 'rundown', size: 300, min: 240, max: 440, content: rundownPane },
          { id: 'workspace', content: centerWorkspace },
          ...(showBrowser
            ? [{ id: 'browser', size: 280, min: 220, max: 420, className: 'pl-add', content: browser }]
            : []),
        ]}
      />
    </div>
  );
}
