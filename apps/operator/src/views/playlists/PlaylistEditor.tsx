import { demoWithoutHub } from '@ordo/client';
import {
  type Cue,
  expandCues,
  isHiddenCue,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  type Slide,
  shownDeck,
  withoutBackdrops,
  entriesOf,
} from '@ordo/domain';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { type ContextMenuEntry, openContextMenu } from '../../components/ContextMenu.tsx';
import { DateField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { InlineArrangementStrip } from '../../components/InlineArrangementStrip.tsx';
import { Menu } from '../../components/Menu.tsx';
import { PlaylistItemRowContent } from '../../components/PlaylistItemRow.tsx';
import { PlaylistReadinessStrip } from '../../components/PlaylistReadinessStrip.tsx';
import { useCoarsePointer } from '../../components/pointer.ts';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { deckLink } from '../../lib/access.ts';
import { deviceProfile } from '../../lib/capabilities.ts';
import type { MissingDeck } from '../../lib/leftOut.ts';
import {
  addToLoop,
  changeEntry,
  changeRow,
  duplicateRow,
  entryItem,
  loopable,
  loopName,
  moveRow,
  newLoop,
  otherLoops,
  playlistRows,
  type Refused,
  removeRow,
  type Row,
  takeOut,
} from '../../lib/loops.ts';
import {
  cueKindLabel,
  itemKindLabel,
  itemNumbers,
  itemSubtitle,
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
import { LoopEntryHead } from '../../components/LoopEntryHead.tsx';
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
import { CopyLoopDialog } from './CopyLoopDialog.tsx';
import { ItemSettings } from './ItemSettings.tsx';
import { loopMenu, sayRefused } from './loopActions.ts';
import { LoopMediaSettings } from './LoopSettings.tsx';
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
  /** `id`: the item's, or in a loop the entry's. */
  onSkipSlides: (id: string, slideIds: string[]) => void;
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
    if (!c.presentationId || !c.slideId) return undefined;
    for (const s of op.presentation(c.presentationId)?.sections ?? [])
      for (const sl of s.slides) if (sl.id === c.slideId) return sl;
    return undefined;
  };

  // A drawn countdown is a picture on the screens, and is shown as one below.
  if ((item.kind === 'timer' && !item.mediaId) || item.kind === 'action') {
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
            {item.kind === 'loop' && `· ${itemSubtitle(item, op)}`}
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
          {groups.flatMap((g, groupIdx) => {
            const entry = entriesOf(item).find((e) => e.id === g.entryId);
            const row = entry ? entryItem(entry) : item;
            const deck = row.kind === 'presentation' ? op.presentation(row.presentationId) : undefined;
            const head = entry && groups[groupIdx - 1]?.entryId !== g.entryId && (
              <LoopEntryHead key={`head-${entry.id}`} item={row} op={op} />
            );
            const tone = g.pos >= 0 ? sectionTone(g.label, g.short) : undefined;
            const tiles = g.cues.map((c, idxInGroup) => {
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
                          item: row,
                          slide: own,
                          presentation: deck,
                          locked,
                          ...(locked ? {} : { onSkipSlides: (ids: string[]) => onSkipSlides(row.id, ids) }),
                        }),
                        { ariaLabel: `Slide ${c.label} actions` },
                      )
                    }
                    footer={hidden ? <HiddenSlideTag skipped={skippedHere(row, own)} /> : undefined}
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
                  marks={{ live: false, armed: false }}
                  width={148}
                  footer={<span className="tag">{cueKindLabel(c)}</span>}
                />
              );
            });
            return head ? [head, ...tiles] : tiles;
          })}
        </div>
        {cues.length === 0 && (
          <div className="muted small">
            {item.kind === 'loop' && !item.entries.length
              ? 'Add decks, videos and pictures to this loop from the library browser, or drag them into it from the playlist. They play one after the other and start over.'
              : 'Nothing to preview for this item.'}
          </div>
        )}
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
  /** The loops whose entries are not shown. */
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(() => playlistRows(draft.items, closed), [draft.items, closed]);
  const [copying, setCopying] = useState(false);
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
    onMove: (from, to) => applied((items) => moveRow(items, closed, from, to, op)),
  });
  /** A change that a loop may refuse a part of. */
  const applied = (fn: (items: PlaylistItem[]) => { items: PlaylistItem[]; refused?: Refused }) => {
    let refused: Refused | undefined;
    update((p) => {
      const r = fn(p.items);
      refused = r.refused;
      return { ...p, items: r.items };
    });
    sayRefused(refused);
  };
  /** `id`: an item's, or an entry's of a loop. */
  const setItem = (id: string, fn: (it: PlaylistItem) => PlaylistItem) =>
    update((p) => ({ ...p, items: changeRow(p.items, id, fn) }));
  const remove = (id: string) => update((p) => ({ ...p, items: removeRow(p.items, id) }));
  const addItems = (items: PlaylistItem[]) => {
    // With a loop chosen, or something in one, what is added goes into it.
    const row = rows.find((r) => r.id === sel);
    const loop =
      row?.k === 'entry' ? row.loop : row?.k === 'item' && row.item.kind === 'loop' ? row.item : undefined;
    if (loop && items.some((it) => loopable(it, op))) {
      applied((list) => addToLoop(list, loop.id, items, op, row?.k === 'entry' ? row.at + 1 : undefined));
      setClosed((c) => new Set([...c].filter((id) => id !== loop.id)));
      if (items[0]) setSel(items[0].id);
      return;
    }
    const at = row ? row.index + 1 : draft.items.length;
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

  const chosen = rows.find((r) => r.id === sel && r.k !== 'end') ?? rows[0];
  const selected =
    chosen?.k === 'entry' ? entryItem(chosen.entry) : chosen?.k === 'item' ? chosen.item : undefined;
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
      onRemove={() => remove(selected.id)}
    />
  );

  /** Up and down: an item goes past a whole loop, an entry goes out of its loop at either end. */
  const step = (row: Row, i: number, by: 1 | -1) => {
    if (row.k === 'entry') {
      applied((items) => moveRow(items, closed, i, i + by, op));
      return;
    }
    update((p) => {
      const items = [...p.items];
      const [x] = items.splice(row.index, 1);
      if (x) items.splice(Math.max(0, row.index + by), 0, x);
      return { ...p, items };
    });
  };
  const loops = rows.flatMap((r) => (r.k === 'item' && r.item.kind === 'loop' ? [r.item] : []));
  const intoLoop = (it: PlaylistItem, loopId: string) => {
    applied((items) => addToLoop(removeRow(items, it.id), loopId, [it], op));
    setClosed((c) => new Set([...c].filter((id) => id !== loopId)));
  };
  const others = useMemo(
    () => otherLoops(lib.playlists, props.playlist.id),
    [lib.playlists, props.playlist.id],
  );

  const rowMenu = (row: Row, it: PlaylistItem, i: number): ContextMenuEntry[] => {
    const locked = props.locked;
    const link = it.kind === 'presentation' ? deckLink(lib, it.presentationId) : undefined;
    const inLoop = row.k === 'entry' ? row : undefined;
    const last = draft.items.length - 1;
    const goTo = (to: number) => () =>
      update((p) => {
        const items = p.items.filter((x) => x.id !== it.id);
        items.splice(to, 0, it);
        return { ...p, items };
      });
    const into = !inLoop && loopable(it, op) ? loops : [];
    const groups: ContextMenuEntry[][] = [
      it.kind === 'presentation' && link
        ? [
            {
              label: locked || link !== 'edit' ? 'View presentation…' : 'Edit presentation…',
              onSelect: () => navigate(`#/edit/${it.presentationId}`),
            },
          ]
        : [],
      inLoop
        ? [
            {
              label: 'Take out of the loop',
              disabled: locked,
              onSelect: () => update((p) => ({ ...p, items: takeOut(p.items, it.id) })),
            },
          ]
        : [
            ...loopMenu(it, op, (x) => setItem(it.id, () => x), locked),
            ...(into.length
              ? [
                  {
                    kind: 'submenu' as const,
                    label: 'Move into loop',
                    disabled: locked,
                    items: into.map((l) => ({ label: loopName(l, op), onSelect: () => intoLoop(it, l.id) })),
                  },
                ]
              : []),
          ],
      [
        ...(it.kind === 'header' || inLoop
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
            let made: string | undefined;
            update((p) => {
              const r = duplicateRow(p.items, it.id);
              made = r.id;
              return { ...p, items: r.items };
            });
            if (made) setSel(made);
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
      ],
      [
        ...(!inLoop && row.index > 0
          ? [
              { label: 'Move to top', disabled: locked, onSelect: goTo(0) },
              { label: 'Move up', disabled: locked, onSelect: () => step(row, i, -1) },
            ]
          : []),
        ...(!inLoop && row.index < last
          ? [
              { label: 'Move down', disabled: locked, onSelect: () => step(row, i, 1) },
              { label: 'Move to bottom', disabled: locked, onSelect: goTo(last) },
            ]
          : []),
        ...(inLoop
          ? [
              { label: 'Move up', disabled: locked, onSelect: () => step(row, i, -1) },
              { label: 'Move down', disabled: locked, onSelect: () => step(row, i, 1) },
            ]
          : []),
      ],
      [
        {
          label: inLoop ? 'Remove from the loop' : 'Remove from playlist',
          danger: true,
          disabled: locked,
          onSelect: () => remove(it.id),
        },
      ],
    ];
    return groups.filter((g) => g.length).flatMap((g, n) => (n ? [{ kind: 'separator' as const }, ...g] : g));
  };

  /** What a chosen item or entry can do with loops, for those who do not find the menu. */
  const loopButtons =
    !props.locked &&
    selected &&
    (chosen?.k === 'entry' ? (
      <button
        type="button"
        className="small"
        onClick={() => update((p) => ({ ...p, items: takeOut(p.items, selected.id) }))}
      >
        Take out of the loop
      </button>
    ) : (
      loopMenu(selected, op, (x) => setItem(selected.id, () => x)).map((m) => (
        <button key={m.label} type="button" className="small" onClick={m.onSelect}>
          <Icon name={m.label === 'Play as a loop' ? 'loop' : 'slides'} size={11} />
          {m.label}
        </button>
      ))
    ));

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
      {copying && (
        <CopyLoopDialog
          loops={others}
          op={op}
          onClose={() => setCopying(false)}
          onCopy={(loop) => {
            setCopying(false);
            const at = chosen ? chosen.index + 1 : draft.items.length;
            update((p) => ({ ...p, items: p.items.toSpliced(at, 0, loop) }));
            setSel(loop.id);
          }}
        />
      )}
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
            remove(selected.id);
          }
        }}
      >
        {rows.map((row, i) => {
          if (row.k === 'end')
            return (
              <div
                key={row.id}
                {...sort.item(i)}
                className={`pl-item pl-loop-end ${sort.cls(i)}`}
                data-loop-end={row.loop.id}
                onClick={() => setSel(row.loop.entries.at(-1)?.id ?? row.loop.id)}
              >
                <span className="muted small ellipsis">
                  {row.loop.entries.length ? 'Then from the start' : 'Drag decks, videos and pictures here'}
                </span>
              </div>
            );
          const it = row.k === 'entry' ? entryItem(row.entry) : row.item;
          const open = it.kind === 'loop' && !closed.has(it.id);
          return (
            <div
              key={row.id}
              data-kind={it.kind}
              {...sort.item(i)}
              {...sort.mouseArea(i)}
              data-playlist-item={it.id}
              {...(row.k === 'entry' ? { 'data-in-loop': row.loop.id } : {})}
              className={`pl-item ${row.k === 'entry' ? 'pl-in-loop' : ''} ${it.id === selected?.id ? 'sel' : ''} ${sort.cls(i)}`}
              onClick={() => setSel(it.id)}
              onContextMenu={(e) => {
                setSel(it.id);
                openContextMenu(e, rowMenu(row, it, i), { ariaLabel: `${itemTitle(it, op)} actions` });
              }}
              style={{ cursor: props.locked ? 'pointer' : 'grab' }}
            >
              <PlaylistItemRowContent
                item={it}
                index={row.index}
                number={numbers[row.index]}
                entry={row.k === 'entry'}
                lookup={op}
                presets={lib.settings.surfaces.midiPresets}
                unsaved={it.kind === 'presentation' && Boolean(unsavedItems[`pres:${it.presentationId}`])}
                {...(it.kind === 'header' && !props.locked
                  ? {
                      onRenameHeader: (title: string) =>
                        setItem(it.id, (x) => (x.kind === 'header' ? (renamedHeader(x, title) ?? x) : x)),
                    }
                  : {})}
                leading={
                  <>
                    <DragHandle label="Drag to reorder" disabled={props.locked} {...sort.handle(i)} />
                    {it.kind === 'loop' && (
                      <button
                        type="button"
                        className="ghost icon-btn loop-toggle"
                        aria-expanded={open}
                        aria-label={open ? 'Hide what is in the loop' : 'Show what is in the loop'}
                        onClick={(e) => {
                          e.stopPropagation();
                          setClosed((c) => {
                            const next = new Set(c);
                            if (!next.delete(it.id)) next.add(it.id);
                            return next;
                          });
                        }}
                      >
                        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={11} />
                      </button>
                    )}
                  </>
                }
                trailing={
                  !props.locked && (
                    <span className="row row-hover-actions" style={{ gap: 1, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="ghost icon-btn"
                        disabled={i === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          step(row, i, -1);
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
                        disabled={row.k === 'item' && row.index === draft.items.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          step(row, i, 1);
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
                          remove(it.id);
                        }}
                        title={row.k === 'entry' ? 'Remove from the loop' : 'Remove'}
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
          );
        })}
        {draft.items.length === 0 && (
          <div className="col muted small" style={{ padding: 14, gap: 8, alignItems: 'flex-start' }}>
            This playlist is empty.
            {!props.locked && ' Add songs, media, loops, timers or actions from the library browser.'}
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
      onSkipSlides={(id, ids) => setItem(id, (it) => withSkippedSlides(it, ids))}
      onPromoteToSong={(ids) =>
        selectedPres && void saveOrderToSong(selectedPres, ids, (fn) => setItem(selected.id, fn))
      }
    />
  );
  const itemSettings =
    missingNote ||
    (chosen?.k === 'entry' && chosen.entry.kind === 'media' ? (
      <LoopMediaSettings
        key={chosen.id}
        entry={chosen.entry}
        loop={chosen.loop}
        media={op.media(chosen.entry.mediaId)}
        disabled={props.locked}
        onChange={(e) => update((p) => ({ ...p, items: changeEntry(p.items, chosen.id, () => e) }))}
      />
    ) : undefined) ||
    (selected && (
      <ItemSettings
        key={selected.id}
        inLoop={chosen?.k === 'entry'}
        item={selected}
        disabled={props.locked}
        onChange={(it) => setItem(selected.id, () => it)}
        onSaveArrangement={saveArrangement}
      />
    ));
  const browser = (
    <AddItemsPanel
      onAdd={addItems}
      onAddLoop={() => {
        const loop = newLoop();
        const at = chosen ? chosen.index + 1 : draft.items.length;
        update((p) => ({ ...p, items: p.items.toSpliced(at, 0, loop) }));
        setSel(loop.id);
      }}
      {...(others.length ? { onCopyLoop: () => setCopying(true) } : {})}
      locked={props.locked}
    />
  );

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
                <span className="prop-section-title grow" style={{ margin: 0 }}>
                  {props.locked ? 'Settings (read-only during the service)' : 'Settings'}
                </span>
                {loopButtons}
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
              {loopButtons && (
                <div className="row" style={{ padding: '6px 8px 0' }}>
                  {loopButtons}
                </div>
              )}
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
