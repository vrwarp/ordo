import { demoWithoutHub } from '@ordo/client';
import {
  type Cue,
  deckIdsOf,
  entriesOf,
  expandCues,
  isHiddenCue,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  runningBackgrounds,
  type Slide,
  shownDeck,
  withoutBackdrops,
} from '@ordo/domain';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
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
import { useResetScroll } from '../../hooks.ts';
import { deckLink } from '../../lib/access.ts';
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
  serviceLoop,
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
import { PlaylistUndo, undoKey } from '../../lib/playlistUndo.ts';
import { sectionTone } from '../../lib/sectionColors.ts';
import { groupCues } from '../../lib/sections.ts';
import { startService } from '../../lib/startService.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { lateLines, waitingLines } from '../../lib/waitingDrafts.ts';
import { useLateChanges, useMissingDecks, useWaitingDrafts } from '../../state/playlistCheck.ts';
import { flushPlaylist, updatePlaylistDraft, usePlaylistOutbox } from '../../state/playlistOutbox.ts';
import { setUi } from '../../state/ui.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { routeHash } from '../../lib/route.ts';
import { navigate } from '../../useRoute.ts';
import { LoopEntryHead } from '../../components/LoopEntryHead.tsx';
import { ThumbSizeSlider } from '../live/SlideGrid.tsx';
import { HiddenSlideTag, SlideThumb } from '../live/SlideThumb.tsx';
import { keyPlace } from '../editor/editorKeys.ts';
import { AddItemsPopover } from './AddItemsPopover.tsx';
import {
  saveArrangement,
  saveOrderToSong,
  skippedHere,
  slideMenu,
  withSkipped,
  withSkippedSlides,
} from './itemActions.ts';
import { BandCard } from '../band/BandCard.tsx';
import { reordered } from '../band/SongForBand.tsx';
import { CopyLoopDialog } from './CopyLoopDialog.tsx';
import { HeaderItems } from './HeaderItems.tsx';
import { ItemSettings } from './ItemSettings.tsx';
import { loopMenu, sayRefused } from './loopActions.ts';
import { LoopMediaSettings } from './LoopSettings.tsx';
import { MissingDeckNote, RefusedItems } from './MissingDecks.tsx';
import { OfflineControl } from './OfflineControl.tsx';

const PlanHistory = lazy(() => import('../../components/PlanHistory.tsx'));

const NONE_BEFORE: readonly PlaylistItem[] = [];

/**
 * Flush slide preview pane for the selected playlist item.
 * Renders continuous multi-column color-banded SlideThumbs with collapsible Arrange strip
 * and an optional contextual override strip directly below the header.
 */
export function SelectedItemSlidePreview({
  item,
  before = NONE_BEFORE,
  after = NONE_BEFORE,
  playlistId,
  playlistName,
  presentation,
  viewOnly,
  op,
  overrideStrip,
  onChangeSections,
  onSkipSlides,
  onPromoteToSong,
}: {
  item: PlaylistItem;
  /** What is played before it: the background it leaves shows behind slides that have none. */
  before?: readonly PlaylistItem[];
  /** What is played after it: a slide that shows the next slide's background looks there from the item's end. */
  after?: readonly PlaylistItem[];
  playlistId: string;
  playlistName: string;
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
  overrideStrip?: React.ReactNode;
  onChangeSections: (sections: string[] | null) => void;
  /** `id`: the item's, or in a loop the entry's. */
  onSkipSlides: (id: string, slideIds: string[]) => void;
  onPromoteToSong: (sectionIds: string[]) => void;
}) {
  const hasCustomOrder = item.kind === 'presentation' && item.sections !== undefined;
  // An item with an order of its own shows it until the button hides it.
  const [arrange, setArrange] = useState<boolean>();
  const showArrange = arrange ?? hasCustomOrder;
  const previewScrollRef = useResetScroll<HTMLDivElement>(item.id);
  const { cues, first, behind } = useMemo(() => {
    const items = [...before, item, ...after];
    const mini: Playlist = { id: '__preview', rev: 1, name: playlistName, items };
    const all = expandCues({
      playlist: mini,
      presentations: op.presentationsMap,
      media: op.mediaMap,
    });
    const cues: Cue[] = all.filter((c) => c.itemIndex === before.length);
    return {
      cues,
      first: cues[0]?.index ?? 0,
      behind: runningBackgrounds(all, (id) => op.mediaMap[id], items),
    };
  }, [item, before, after, playlistName, op.presentationsMap, op.mediaMap]);

  const groups = useMemo(() => groupCues(cues), [cues]);
  const isSong = presentation?.kind === 'song';

  const slideOf = (c: Cue): Slide | undefined => {
    if (!c.presentationId || !c.slideId) return undefined;
    for (const s of op.presentation(c.presentationId)?.sections ?? [])
      for (const sl of s.slides) if (sl.id === c.slideId) return sl;
    return undefined;
  };

  // A drawn countdown is a picture on the screens, and is shown as one below.
  if ((item.kind === 'timer' && !item.mediaId) || item.kind === 'trigger') {
    return null;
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
          <a
            className="btn ghost small"
            href={routeHash({
              name: 'edit',
              id: presentation.id,
              from: { name: 'playlists', id: playlistId, itemId: item.id },
            })}
          >
            <Icon name={viewOnly ? 'eye' : 'edit'} size={11} />
            {viewOnly ? 'View slides…' : 'Edit slides…'}
          </a>
        )}
      </div>
      {overrideStrip}
      {isSong &&
        presentation &&
        presentation.sections.length > 0 &&
        item.kind === 'presentation' &&
        showArrange && (
          <InlineArrangementStrip
            presentation={presentation}
            arrangementId={item.arrangementId}
            sectionsOverride={item.sections}
            onChangeSections={onChangeSections}
            onPromoteToSong={viewOnly ? undefined : onPromoteToSong}
          />
        )}
      <div ref={previewScrollRef} className="pl-pane-scroll" style={{ padding: 12 }}>
        {/* Keyed by item: another item's tiles never start out showing this one's pictures. */}
        <div
          key={item.id}
          className="slide-grid"
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))' }}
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
                    key={c.index - first}
                    slide={slide}
                    {...(c.presentationId ? { presentationId: c.presentationId } : {})}
                    isSong={Boolean(isSong)}
                    bgMediaId={behind[c.index]}
                    media={op.media}
                    label={c.label}
                    number={(c.slideIndexInSection ?? 0) + 1}
                    marks={{ live: false, armed: false }}
                    width={168}
                    hidden={hidden}
                    sectionBand={band}
                    onContextMenu={(e) =>
                      openContextMenu(
                        e,
                        slideMenu({
                          item: row,
                          slide: own,
                          presentation: deck,
                          locked: false,
                          from: { name: 'playlists', id: playlistId, itemId: item.id },
                          onSkipSlides: (ids: string[]) => onSkipSlides(row.id, ids),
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
                  key={c.index - first}
                  bgMediaId={c.mediaId ?? c.backgroundMediaId}
                  media={op.media}
                  isSong={false}
                  label={c.label}
                  marks={{ live: false, armed: false }}
                  width={168}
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
              ? 'Use “Add to loop…” to add decks, videos and pictures, or drag them into this loop from the playlist. They play one after the other and start over.'
              : 'Nothing to preview for this item.'}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Level 2 Calm 2-pane desktop playlist editor:
 * Rundown | Full-height Kind-Aware Center Workspace (+ on-demand Item options inspector & Quick-Insert Add popover).
 */
export function PlaylistEditor(props: {
  playlist: Playlist;
  /** The row selected at first; the first one without it, or when it is gone. */
  itemId?: string;
  /** The service that runs shows a version of it (design/39 §6). */
  live: boolean;
  /** Name of the currently live playlist when another playlist is live. */
  livePlaylistName?: string;
  canOperate: boolean;
  onBack?: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** To another folder. */
  onMove?: () => void;
}) {
  const lib = useLibrary((s) => s.data);
  const music = lib.settings.music;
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
  /** What somebody chose. Without it the first row is shown (`chosen`), and what is added goes to the end. */
  const [sel, setSel] = useState<string | undefined>(props.itemId);
  const [addOpen, setAddOpen] = useState(false);
  const [addLoopId, setAddLoopId] = useState<string | undefined>(undefined);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const addAnchorRef = useRef<HTMLButtonElement>(null);

  // Flush any debounced playlist save immediately when switching away from this playlist.
  useEffect(() => () => void flushPlaylist(props.playlist.id), [props.playlist.id]);

  const [undo] = useState(() => new PlaylistUndo());
  /** `field`: what is typed or stepped in, which is one step to undo and not one for each key. */
  const update = (fn: (p: Playlist) => Playlist, field?: string) =>
    updatePlaylistDraft(props.playlist, (p) => {
      const next = fn(p);
      undo.push(p, next, field);
      return next;
    });
  const { playlist } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = undoKey(e);
      const place = keyPlace(e.target);
      // A field undoes its own typing.
      if (!k || e.defaultPrevented || place === 'field' || place === 'dialog') return;
      e.preventDefault();
      updatePlaylistDraft(playlist, (p) => undo[k](p) ?? p);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playlist, undo]);
  const [history, setHistory] = useState(false);
  const sort = useSortable({
    group: 'playlist-items',
    axis: 'y',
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
    update((p) => ({ ...p, items: changeRow(p.items, id, fn) }), `item:${id}`);
  const remove = (id: string) => update((p) => ({ ...p, items: removeRow(p.items, id) }));
  /** Where what is added goes: after what somebody chose, else at the end. */
  const afterChosen = () => {
    const row = rows.find((r) => r.id === sel);
    return row ? row.index + 1 : draft.items.length;
  };
  const addItems = (items: PlaylistItem[], explicitLoopId?: string) => {
    const row = rows.find((r) => r.id === sel);
    const loop = explicitLoopId
      ? draft.items.find((x) => x.kind === 'loop' && x.id === explicitLoopId)
      : row?.k === 'entry'
        ? row.loop
        : row?.k === 'item' && row.item.kind === 'loop'
          ? row.item
          : undefined;
    if (loop && loop.kind === 'loop' && items.some((it) => loopable(it, op))) {
      applied((list) =>
        addToLoop(list, loop.id, items, op, !explicitLoopId && row?.k === 'entry' ? row.at + 1 : undefined),
      );
      setClosed((c) => new Set([...c].filter((id) => id !== loop.id)));
      if (items[0]) setSel(items[0].id);
      return;
    }
    const at = afterChosen();
    update((p) => {
      const list = [...p.items];
      list.splice(at <= 0 ? list.length : at, 0, ...items);
      return { ...p, items: list };
    });
    if (items[0]) setSel(items[0].id);
  };

  const inPlaylistIds = useMemo(() => {
    const ids = new Set<string>(deckIdsOf({ items: draft.items }));
    for (const it of draft.items) {
      if (it.kind === 'media') ids.add(it.mediaId);
      else if (it.kind === 'loop') {
        for (const e of entriesOf(it)) {
          if (e.kind === 'media') ids.add(e.mediaId);
        }
      }
    }
    return ids;
  }, [draft.items]);
  const missing = useMissingDecks(props.playlist.id);
  const waiting = useWaitingDrafts(props.playlist);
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
  const before = useMemo(() => {
    if (!chosen) return NONE_BEFORE;
    const items = draft.items.slice(0, chosen.index);
    if (chosen.k !== 'entry') return items;
    return [...items, { ...chosen.loop, entries: chosen.loop.entries.slice(0, chosen.at) }];
  }, [draft.items, chosen]);
  // Of a deck in a loop: the rest of the loop, then what follows it. (Shown by itself, the loop's last deck does not
  // look round to its first as it does in the service.)
  const after = useMemo(() => {
    if (!chosen) return NONE_BEFORE;
    const items = draft.items.slice(chosen.index + 1);
    if (chosen.k !== 'entry') return items;
    return [{ ...chosen.loop, entries: chosen.loop.entries.slice(chosen.at + 1) }, ...items];
  }, [draft.items, chosen]);
  const viewOnly = !!selectedPres && deckLink(lib, selectedPres.id) === 'view';
  const why =
    selected?.kind === 'presentation' && !selectedPres ? missing?.(selected.presentationId) : undefined;
  // In place of the item's settings: on an iPad the preview above them is only a strip.
  const missingNote = selected?.kind === 'presentation' && why && (
    <MissingDeckNote
      playlistId={props.playlist.id}
      deck={selected.presentationId}
      missing={why}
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
              label: link !== 'edit' ? 'View presentation…' : 'Edit presentation…',
              onSelect: () =>
                navigate({
                  name: 'edit',
                  id: it.presentationId,
                  from: { name: 'playlists', id: props.playlist.id, itemId: it.id },
                }),
            },
          ]
        : [],
      inLoop
        ? [
            {
              label: 'Take out of the loop',
              onSelect: () => update((p) => ({ ...p, items: takeOut(p.items, it.id) })),
            },
          ]
        : [
            ...loopMenu(it, op, (x) => setItem(it.id, () => x)),
            ...(into.length
              ? [
                  {
                    kind: 'submenu' as const,
                    label: 'Move into loop',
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
                onSelect: () => setItem(it.id, (x) => withSkipped(x, !it.skipped)),
              },
            ]),
        {
          label: 'Duplicate',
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
              { label: 'Move to top', onSelect: goTo(0) },
              { label: 'Move up', onSelect: () => step(row, i, -1) },
            ]
          : []),
        ...(!inLoop && row.index < last
          ? [
              { label: 'Move down', onSelect: () => step(row, i, 1) },
              { label: 'Move to bottom', onSelect: goTo(last) },
            ]
          : []),
        ...(inLoop
          ? [
              { label: 'Move up', onSelect: () => step(row, i, -1) },
              { label: 'Move down', onSelect: () => step(row, i, 1) },
            ]
          : []),
      ],
      [
        {
          label: inLoop ? 'Remove from the loop' : 'Remove from playlist',
          danger: true,
          onSelect: () => remove(it.id),
        },
      ],
    ];
    return groups.filter((g) => g.length).flatMap((g, n) => (n ? [{ kind: 'separator' as const }, ...g] : g));
  };

  /** What a chosen item or entry can do with loops, for those who do not find the menu. */
  const loopButtons =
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

  const openAdd = (loopId?: string) => {
    setAddLoopId(loopId);
    setAddOpen(true);
  };

  const rundownPane = (
    <div className="pl-pane pl-pane-alt">
      <div
        className="col pl-rundown-head"
        style={{ padding: '10px 12px', gap: 8, borderBottom: '1px solid var(--line)' }}
      >
        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
          {props.onBack && (
            <button
              type="button"
              className="ghost small pl-back-btn"
              onClick={props.onBack}
              title="Back to Playlists"
              aria-label="Back to Playlists"
            >
              <Icon name="chevronLeft" size={13} />
              Playlists
            </button>
          )}
          <input
            className="grow pl-title-input"
            style={{ fontWeight: 600, fontSize: 14, minWidth: 0 }}
            value={draft.name}
            aria-label="Playlist name"
            onChange={(e) => update((p) => ({ ...p, name: e.target.value }), 'name')}
          />
          <Menu
            label="Playlist actions"
            icon="moreHorizontal"
            align="right"
            items={[
              ...(props.canOperate && !props.live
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
              ...(props.onMove ? [{ label: 'Move to folder…', onSelect: props.onMove }] : []),
              { label: 'Delete…', danger: true, onSelect: props.onDelete },
            ]}
          />
        </div>
        <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
          <DateField
            value={draft.serviceDate ?? ''}
            onChange={(iso) => update((p) => ({ ...p, serviceDate: iso || undefined }))}
          />
          <input
            type="time"
            className="small"
            aria-label="Service starts at"
            title="When the service starts"
            value={draft.serviceTime ?? ''}
            onChange={(e) => {
              const at = e.target.value.slice(0, 5);
              update((p) => ({ ...p, serviceTime: at || undefined }));
            }}
          />
          <span className="spacer" />
          <span className="muted" style={{ fontSize: 12 }}>
            {saving === 'pending'
              ? 'Unsaved'
              : saving === 'saving'
                ? 'Saving…'
                : saving === 'error'
                  ? 'Not saved'
                  : 'Saved'}
          </span>
        </div>
        {props.canOperate && (
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            {!props.live && isLive && (
              <span
                className="row muted small ellipsis grow"
                style={{ gap: 5, minWidth: 0 }}
                data-other-live-note
              >
                <span className="dot sm red" aria-hidden="true" />
                <span className="ellipsis">
                  <b>{props.livePlaylistName ?? 'Another playlist'}</b> is live
                </span>
              </span>
            )}
            <span className="spacer" />
            {!props.live && (
              <button
                type="button"
                className="primary small btn-golive"
                disabled={isLive || draft.items.length === 0}
                title={
                  isLive
                    ? `${props.livePlaylistName ?? 'Another playlist'} is live: end that service first`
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
            {props.live && (
              <button type="button" className="small" onClick={() => navigate({ name: 'live' })}>
                Open on Live
              </button>
            )}
          </div>
        )}
      </div>

      <RefusedItems playlist={props.playlist} />
      {copying && (
        <CopyLoopDialog
          loops={others}
          op={op}
          onClose={() => setCopying(false)}
          onCopy={(loop) => {
            setCopying(false);
            const at = afterChosen();
            update((p) => ({ ...p, items: p.items.toSpliced(at, 0, loop) }));
            setSel(loop.id);
          }}
        />
      )}
      <Suspense>
        {history && (
          <PlanHistory
            playlist={props.playlist}
            blocked={saving !== 'idle' ? 'Your last change is not saved yet.' : undefined}
            onClose={() => setHistory(false)}
          />
        )}
      </Suspense>

      <div
        ref={sort.ref}
        className="pl-pane-scroll pl-list"
        tabIndex={0}
        onKeyDown={(e) => {
          if (!selected) return;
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
                <span className="muted small ellipsis grow">
                  {row.loop.entries.length ? 'Then from the start' : 'Drag decks, videos and pictures here'}
                </span>
                <button
                  type="button"
                  className="ghost small"
                  onClick={(e) => {
                    e.stopPropagation();
                    openAdd(row.loop.id);
                  }}
                >
                  <Icon name="plus" size={11} />
                  Add to loop…
                </button>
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
              style={{ cursor: 'grab' }}
            >
              <PlaylistItemRowContent
                item={it}
                index={row.index}
                number={numbers[row.index]}
                entry={row.k === 'entry'}
                lookup={op}
                playlist={draft}
                unsaved={it.kind === 'presentation' && Boolean(unsavedItems[`pres:${it.presentationId}`])}
                {...(it.kind === 'header'
                  ? {
                      onRenameHeader: (title: string) =>
                        setItem(it.id, (x) => (x.kind === 'header' ? (renamedHeader(x, title) ?? x) : x)),
                    }
                  : {})}
                leading={<DragHandle label="Drag to reorder" {...sort.handle(i)} />}
                trailing={
                  <>
                    <span className="row row-hover-actions pl-edit-actions" style={{ gap: 1, flexShrink: 0 }}>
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
                        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
                      </button>
                    )}
                  </>
                }
              />
            </div>
          );
        })}
        {draft.items.length === 0 && (
          <div className="col muted small" style={{ padding: 14, gap: 6, alignItems: 'flex-start' }}>
            No items in this playlist yet.
          </div>
        )}
      </div>

      <div className="pl-rundown-add-bar">
        <button
          ref={addAnchorRef}
          type="button"
          className="pl-rundown-add-btn"
          onClick={() => openAdd(undefined)}
          data-add-to-playlist
        >
          <Icon name="plus" size={13} />
          Add to playlist
        </button>
      </div>

      {/* Below the list: a line that comes or goes here moves no item. */}
      {props.live && (
        <div className="readiness ok" role="status" data-live-note>
          <span>
            This playlist is <b>live</b>. The service keeps the version it began with; what you change here is
            for next time.
          </span>
        </div>
      )}
      <BandCard
        plan={draft}
        saved={saving === 'idle'}
        deck={op.presentation}
        onChange={(fn) => update(fn, 'band')}
        onPick={(id) => {
          setSel(id);
          setInspectorOpen(true);
        }}
      />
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
    </div>
  );

  const isVisualDeckOrMedia =
    Boolean(selected) && !missingNote && (selected!.kind === 'presentation' || selected!.kind === 'media');

  const overrideStrip =
    selected && isVisualDeckOrMedia ? (
      <div className="pl-override-strip">
        <div className="row wrap grow muted small" style={{ gap: 6, minWidth: 0 }}>
          {selected.kind === 'presentation' && selectedPres?.kind === 'song' && (
            <span className="tag xs">
              Arrangement:{' '}
              {selected.sections
                ? 'Custom order'
                : (selectedPres.arrangements.find((a) => a.id === selected.arrangementId)?.name ??
                  selectedPres.arrangements[0]?.name ??
                  'Default')}
            </span>
          )}
          {selected.kind === 'presentation' && (
            <>
              <span className={selected.transition ? 'tag blue xs' : ''}>
                Transition: {selected.transition ? selected.transition.kind : 'Look default'}
              </span>
              <span>·</span>
              <span className={selected.backgroundMediaId ? 'tag blue xs' : ''}>
                Background:{' '}
                {selected.backgroundMediaId
                  ? (op.media(selected.backgroundMediaId)?.name ?? 'Custom')
                  : 'None'}
              </span>
            </>
          )}
          {selected.kind === 'media' && (
            <span>
              {selected.loop ? 'Looping' : 'Plays once'} · At end: {selected.onEnd ?? 'hold'}
            </span>
          )}
        </div>
        <button
          type="button"
          className={inspectorOpen ? 'on small' : 'small'}
          aria-pressed={inspectorOpen}
          onClick={() => setInspectorOpen((v) => !v)}
          data-item-options-toggle
        >
          <Icon name="sliders" size={12} />
          Item options
        </button>
      </div>
    ) : undefined;

  const slidePreview = selected && (
    <SelectedItemSlidePreview
      key={selected.id}
      item={selected}
      before={before}
      after={after}
      playlistId={props.playlist.id}
      playlistName={draft.name}
      presentation={selectedPres}
      viewOnly={viewOnly}
      op={op}
      overrideStrip={overrideStrip}
      onChangeSections={(sections) => setItem(selected.id, (it) => reordered(it, sections, selectedPres))}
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
        disabled={false}
        onChange={(e) => update((p) => ({ ...p, items: changeEntry(p.items, chosen.id, () => e) }))}
      />
    ) : undefined) ||
    (selected && (
      <ItemSettings
        key={selected.id}
        inLoop={chosen?.k === 'entry'}
        item={selected}
        playlist={draft}
        onItems={(items) => update((p) => ({ ...p, items }))}
        disabled={false}
        onChange={(it) => setItem(selected.id, () => it)}
        onSaveArrangement={saveArrangement}
      />
    ));
  const headerItems = selected?.kind === 'header' && (
    <HeaderItems
      playlist={draft}
      headerId={selected.id}
      missing={missing}
      onChange={setItem}
      onOpen={setSel}
    />
  );
  const emptyPlaylistCard = (
    <div className="pl-pane center" data-empty-playlist-card>
      <div className="pl-zero-card">
        <div className="pl-zero-ico">
          <Icon name="playlists" size={24} />
        </div>
        <h3>This playlist is empty</h3>
        <p className="muted small">
          Add songs, sermon decks, media, pre-service loops, headers, or countdown timers to build this
          service.
        </p>
        <button type="button" className="primary" style={{ marginTop: 6 }} onClick={() => openAdd(undefined)}>
          <Icon name="plus" size={14} />
          Add to playlist
        </button>
      </div>
    </div>
  );

  const selectedKey = chosen?.id ?? selected?.id;
  const inlineScrollRef = useResetScroll<HTMLDivElement>(selectedKey);
  const inspectorScrollRef = useResetScroll<HTMLDivElement>(selectedKey);

  const centerWorkspace =
    draft.items.length === 0 ? (
      emptyPlaylistCard
    ) : !selected ? (
      <div className="pl-pane center muted small">Select an item on the left to inspect it.</div>
    ) : isVisualDeckOrMedia ? (
      slidePreview
    ) : (
      /* Kind-aware inline workspace for loop, timer, header, action, or missing deck */
      <div className="pl-pane" data-playlist-inline-settings>
        <div className="pl-pane-head">
          <span className="small bold ellipsis grow">{itemTitle(selected, op)}</span>
          <span className="tag xs">{itemKindLabel(selected.kind)}</span>
          {selected.kind === 'loop' && (
            <button type="button" className="small" onClick={() => openAdd(selected.id)}>
              <Icon name="plus" size={12} />
              Add to loop…
            </button>
          )}
          {loopButtons}
        </div>
        <div ref={inlineScrollRef} className="pl-pane-scroll" style={{ padding: 14 }}>
          <div className="pl-inline-settings-card">{itemSettings}</div>
          {(selected.kind === 'loop' || (selected.kind === 'timer' && Boolean(selected.mediaId))) && (
            <div style={{ marginTop: 14 }}>{slidePreview}</div>
          )}
          {headerItems && <div style={{ marginTop: 14 }}>{headerItems}</div>}
        </div>
        {headerItems && (
          <div className="slides-util-bar">
            <span className="spacer" />
            <ThumbSizeSlider />
          </div>
        )}
      </div>
    );

  const inspectorPane = (
    <div className="pl-pane pl-pane-alt" data-item-options-panel>
      <div className="pl-pane-head">
        <span className="prop-section-title grow" style={{ margin: 0 }}>
          Item options
        </span>
        <button
          type="button"
          className="ghost icon-btn"
          onClick={() => setInspectorOpen(false)}
          aria-label="Close Item options"
        >
          <Icon name="close" size={12} />
        </button>
      </div>
      <div ref={inspectorScrollRef} className="pl-pane-scroll">
        {itemSettings}
        {loopButtons && (
          <div className="prop-section">
            <div className="prop-section-title">Playback</div>
            <div className="row wrap" style={{ gap: 6 }}>
              {loopButtons}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const addPopover = (
    <AddItemsPopover
      playlistId={props.playlist.id}
      open={addOpen}
      anchorRef={addAnchorRef}
      title={
        addLoopId
          ? `Add to ${loopName(
              draft.items.find((x) => x.kind === 'loop' && x.id === addLoopId) as Extract<
                PlaylistItem,
                { kind: 'loop' }
              >,
              op,
            )}`
          : `Add to ${draft.name || 'playlist'}`
      }
      forLoop={Boolean(addLoopId)}
      inPlaylistIds={inPlaylistIds}
      onAdd={(items) => addItems(items, addLoopId)}
      onMaybe={(song) =>
        update((p) => ({
          ...p,
          band: { ...p.band, maybe: [...new Set([...(p.band?.maybe ?? []), song])] },
        }))
      }
      onAddLoop={(part) => {
        const loop = part ? serviceLoop(part, draft, music) : newLoop();
        // What comes before the service comes first.
        const at = part === 'before' ? 0 : part ? draft.items.length : afterChosen();
        update((p) => ({ ...p, items: p.items.toSpliced(at, 0, loop) }));
        setSel(loop.id);
      }}
      {...(others.length ? { onCopyLoop: () => setCopying(true) } : {})}
      onClose={() => {
        setAddOpen(false);
        setAddLoopId(undefined);
      }}
    />
  );

  const coarse = useCoarsePointer();

  if (coarse) {
    return (
      <div className="pl-editor alone" style={{ display: 'grid', height: '100%', minHeight: 0 }}>
        <div className="col pl-touch" style={{ minHeight: 0, overflow: 'auto', padding: 10, gap: 10 }}>
          {rundownPane}
          {selected && isVisualDeckOrMedia && (
            <div style={{ border: '1px solid var(--line)', borderRadius: 4, overflow: 'hidden' }}>
              {slidePreview}
            </div>
          )}
          {selected && (!isVisualDeckOrMedia || inspectorOpen) && (
            <div style={{ border: '1px solid var(--line)', borderRadius: 4, background: 'var(--bg2)' }}>
              {loopButtons && (
                <div className="row" style={{ padding: '6px 8px 0' }}>
                  {loopButtons}
                </div>
              )}
              {itemSettings}
            </div>
          )}
          {headerItems}
        </div>
        {addPopover}
      </div>
    );
  }

  return (
    <div className="pl-editor" style={{ height: '100%', minHeight: 0 }}>
      <SplitPane
        storageKey="playlists-inner"
        panels={[
          { id: 'rundown', size: 330, min: 260, max: 460, content: rundownPane },
          { id: 'workspace', content: centerWorkspace },
          ...(inspectorOpen && isVisualDeckOrMedia
            ? [{ id: 'inspector', size: 310, min: 250, max: 420, content: inspectorPane }]
            : []),
        ]}
      />
      {addPopover}
    </div>
  );
}
