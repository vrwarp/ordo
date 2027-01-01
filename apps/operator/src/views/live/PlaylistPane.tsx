import { bandUsed } from '../../lib/bandPlan.ts';
import { demoWithoutHub } from '@ordo/client';
import { actionsOf, type Playlist, type PlaylistItem, type Room } from '@ordo/domain';
import { ranWords } from '../../lib/triggers.ts';
import { useSurfaces } from '../../services/surfaces.ts';
import { changeRow } from '../../lib/loops.ts';
import { loopMenu } from '../playlists/loopActions.ts';
import { useMemo, useState } from 'react';
import { promptDialog } from '../../components/Confirm.tsx';
import { type ContextMenuEntry, openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { PlaylistItemRowContent } from '../../components/PlaylistItemRow.tsx';
import { PlaylistPicker } from '../../components/PlaylistPicker.tsx';
import { PlaylistReadinessStrip } from '../../components/PlaylistReadinessStrip.tsx';
import { useCoarsePointer } from '../../components/pointer.ts';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { VirtualList } from '../../components/VirtualList.tsx';
import { deckLink } from '../../lib/access.ts';
import { moveItem } from '../../lib/arrangement.ts';
import { itemNumbers, itemTitle } from '../../lib/playlistItems.ts';
import { newPlaylistName } from '../../lib/playlists.ts';
import { itemGoTarget } from '../../lib/sections.ts';
import { startService } from '../../lib/startService.ts';
import { controller } from '../../services/controller.ts';
import { shownOnce } from '../../lib/shownOnce.ts';
import { addToService, newerDecks, replaceInService, takeNewer } from '../../services/takeLive.ts';
import { useLibrary } from '../../state/library.ts';
import { waitingLines } from '../../lib/waitingDrafts.ts';
import { useWaitingDrafts } from '../../state/playlistCheck.ts';
import { useThisRoom } from '../../state/room.ts';
import { useLive } from '../../state/live.ts';
import { flushPlaylist, updatePlaylistDraft } from '../../state/playlistOutbox.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { requestScrollToPlaylistItem, setUi, useUi } from '../../state/ui.ts';
import { navigate } from '../../useRoute.ts';
import { AddItemsPanel } from '../playlists/AddItemsPanel.tsx';
import { RefusedItems } from '../playlists/MissingDecks.tsx';
import { withSkipped } from '../playlists/itemActions.ts';
import { OfflineControl } from '../playlists/OfflineControl.tsx';
import { useMakePlaylist } from '../playlists/useMakePlaylist.ts';
import type { OperatorPlaylist } from './useOperatorPlaylist.ts';

export function PlaylistPane({ op, viewItem }: { op: OperatorPlaylist; viewItem: number }) {
  const lib = useLibrary((s) => s.data);
  const waiting = useWaitingDrafts(op.live ? undefined : op.playlist);
  const playlists = lib.playlists;
  const band = bandUsed(lib.presentations);
  const live = useLive((s) => s.state);
  const selectedId = useUi((s) => s.selectedPlaylistId);
  const unsavedItems = useUnsaved((s) => s.items);
  const [showAdd, setShowAdd] = useState(false);
  /** The item of the running service that gets another deck. */
  const [replacing, setReplacing] = useState<PlaylistItem>();
  const saved = useMemo(() => new Map(lib.presentations.map((p) => [p.id, p])), [lib.presentations]);
  const coarse = useCoarsePointer();

  const items = op.playlist?.items ?? [];
  const once = op.live ? shownOnce(live) : undefined;
  const rowTitle = (id: string) => {
    const it = items.find((x) => x.id === id);
    return it ? `“${itemTitle(it, op)}”` : 'the service';
  };
  const numbers = itemNumbers(items);
  const liveItem = live.live !== undefined ? live.cues[live.live]?.itemIndex : undefined;
  const firstCueOf = (itemIndex: number) => (op.live ? itemGoTarget(op.cues, itemIndex) : undefined);

  const names = op.live
    ? {
        presets: live.resolved?.midiPresets ?? [],
        looks: live.resolved?.looks ?? [],
        music: lib.settings.music ?? [],
      }
    : undefined;
  const midiOff = useSurfaces((s) => !s.midiReady);
  const storedBase: Playlist | undefined = op.playlist
    ? (playlists.find((p) => p.id === op.playlist!.id) ?? op.playlist)
    : undefined;

  const updatePreview = (fn: (p: Playlist) => Playlist) => {
    if (op.live || !storedBase) return;
    updatePlaylistDraft(storedBase, fn);
  };

  const sort = useSortable({
    group: 'live-preview-items',
    axis: 'y',
    disabled: op.live || !storedBase,
    onMove: (from, to) => updatePreview((p) => ({ ...p, items: moveItem(p.items, from, to) })),
  });

  const addPreviewItems = (newItems: PlaylistItem[]) => {
    if (op.live && replacing) {
      setReplacing(undefined);
      setShowAdd(false);
      void replaceInService(replacing, newItems[0]!);
      return;
    }
    if (op.live) {
      void addToService(newItems, items[viewItem]?.id);
      return;
    }
    if (!storedBase) return;
    const at = Math.min(items.length, Math.max(0, viewItem + 1));
    updatePreview((p) => {
      const list = [...p.items];
      list.splice(items.length === 0 ? 0 : at, 0, ...newItems);
      return { ...p, items: list };
    });
    requestScrollToPlaylistItem(items.length === 0 ? 0 : at);
  };

  // Pressed here or in Playlists, and not up yet: another playlist can still be picked and go live in its place.
  const going = useLive((s) => !!op.playlist && s.goingLive === op.playlist.id);
  const handleGoLive = async (by?: Room['usual'], rehearse = false) => {
    if (!op.playlist) return;
    await flushPlaylist(op.playlist.id);
    await startService(op.playlist.id, by, rehearse);
  };
  // In a church with rooms, who runs the service this time (design/39 §4); the click takes what is usual here.
  const room = useThisRoom();
  const goLiveMenu = (e: React.MouseEvent) => {
    if (room && items.length && !going)
      openContextMenu(
        e,
        [
          { label: 'Go live, shared', onSelect: () => void handleGoLive('shared') },
          { label: 'Go live on this computer only', onSelect: () => void handleGoLive('computer') },
        ],
        { ariaLabel: 'Go live' },
      );
  };

  const isItemActive = (itemIndex: number) => {
    if (!op.live) return false;
    if (liveItem === itemIndex) return true;
    if (live.layers.slide.content && live.cues[live.layers.slide.content.cueIndex]?.itemIndex === itemIndex)
      return true;
    if (live.layers.media.content && live.cues[live.layers.media.content.cueIndex]?.itemIndex === itemIndex)
      return true;
    if (live.audio.content && live.cues[live.audio.content.cueIndex]?.itemIndex === itemIndex) return true;
    return false;
  };

  const remove = (it: PlaylistItem) =>
    updatePreview((p) => ({ ...p, items: p.items.filter((x) => x.id !== it.id) }));

  const toggleSkip = (it: PlaylistItem) => {
    if (op.live) controller()?.skipItem(it.id, !it.skipped);
    else
      updatePreview((p) => ({
        ...p,
        items: p.items.map((x) => (x.id === it.id ? withSkipped(x, !it.skipped) : x)),
      }));
  };

  const openRowMenu = (e: React.MouseEvent, it: PlaylistItem, i: number) => {
    const first = firstCueOf(i);
    const now: ContextMenuEntry[] =
      first === undefined
        ? []
        : [
            { label: 'Show now', onSelect: () => controller()?.go(first) },
            { label: 'Arm', onSelect: () => controller()?.select(first) },
            { kind: 'separator' },
          ];
    openContextMenu(
      e,
      [
        ...now,
        ...(op.live && actionsOf(it).length
          ? [
              {
                label: live.ran?.by[it.id] ? 'Run again' : 'Run now',
                onSelect: () => controller()?.runTrigger(it.id),
              },
            ]
          : []),
        // A header has nothing to show or skip (0.16.0 SO-1).
        ...(it.kind === 'header'
          ? []
          : [
              {
                label: it.skipped ? 'Don’t skip' : 'Skip',
                disabled: !it.skipped && isItemActive(i),
                onSelect: () => toggleSkip(it),
              },
            ]),
        ...(op.live && it.kind === 'presentation'
          ? [
              {
                label: 'Replace with…',
                onSelect: () => {
                  setReplacing(it);
                  setShowAdd(true);
                },
              },
            ]
          : []),
        ...(op.live
          ? []
          : loopMenu(it, op, (x) =>
              updatePreview((p) => ({ ...p, items: changeRow(p.items, it.id, () => x) })),
            )),
        ...(it.kind === 'presentation' && deckLink(lib, it.presentationId)
          ? [
              {
                label:
                  op.live || deckLink(lib, it.presentationId) !== 'edit'
                    ? 'View presentation…'
                    : 'Edit presentation…',
                onSelect: () => navigate({ name: 'edit', id: it.presentationId, from: { name: 'live' } }),
              },
            ]
          : []),
        ...(op.live
          ? []
          : [
              { kind: 'separator' as const },
              { label: 'Remove from playlist', danger: true, onSelect: () => remove(it) },
            ]),
      ],
      { ariaLabel: `${itemTitle(it, op)} actions` },
    );
  };

  const show = (id: string) => {
    setUi({ selectedPlaylistId: id });
    requestScrollToPlaylistItem(0);
  };
  const make = useMakePlaylist((p) => show(p.id));
  const createPlaylist = async () => {
    const name = await promptDialog({
      title: 'New playlist',
      label: 'Name',
      initial: newPlaylistName(),
      ok: 'Create',
    });
    if (name) await make.create(name);
  };

  const row = (it: PlaylistItem, i: number) => {
    const active = isItemActive(i);
    const newer = op.live ? newerDecks(it, op.presentation, saved) : [];
    return (
      <PlaylistItemRowContent
        item={it}
        index={i}
        number={numbers[i]}
        lookup={op}
        {...(op.playlist ? { playlist: op.playlist } : {})}
        {...(names ? { names } : {})}
        ran={op.live ? ranWords(live, it.id, lib.settings.general) : ''}
        running={op.live}
        isLive={op.live && i === liveItem}
        unsaved={it.kind === 'presentation' && Boolean(unsavedItems[`pres:${it.presentationId}`])}
        leading={<DragHandle label="Drag to reorder" disabled={op.live} {...sort.handle(i)} />}
        trailing={
          // A double click on these is two clicks, never the row's own (which shows the item).
          <span className="row pl-row-actions" onDoubleClick={(e) => e.stopPropagation()}>
            {!op.live && (
              <button
                type="button"
                className="ghost icon-btn row-hover-actions"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(it);
                }}
                title="Remove from playlist"
                aria-label={`Remove ${itemTitle(it, op)}`}
              >
                <Icon name="close" size={12} />
              </button>
            )}
            {newer.length > 0 && (
              <button
                type="button"
                className="small primary"
                onClick={(e) => {
                  e.stopPropagation();
                  takeNewer(newer);
                }}
                title="It was changed since it went live. The slide on screen stays until the next GO; after that it is the new version."
                data-take-newer={it.id}
              >
                Replace
              </button>
            )}
            {it.kind !== 'header' && (
              <button
                type="button"
                className={`ghost small pl-skip${it.skipped ? '' : ' row-hover-actions'}`}
                disabled={!it.skipped && active}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSkip(it);
                }}
                title={
                  it.skipped
                    ? 'Next skips this item. Click to include it again.'
                    : active
                      ? 'On the screens now: it cannot be skipped'
                      : 'Next skips this item'
                }
                data-skip-item={it.id}
              >
                {it.skipped ? 'Don’t skip' : 'Skip'}
              </button>
            )}
          </span>
        }
      />
    );
  };

  return (
    <div className="pane pl-pane pl-pane-alt" style={{ borderRight: 0 }}>
      <div className="pane-head" style={{ alignItems: 'flex-start', padding: '10px 12px 8px' }}>
        <PlaylistPicker
          variant="compact"
          playlists={playlists}
          folders={lib.playlistFolders}
          selectedId={op.playlist?.id}
          locked={op.live}
          busy={make.busy}
          onSelect={show}
          onCreate={() => void createPlaylist()}
          onDuplicate={(p) => void make.duplicate(p)}
          trailing={
            op.playlist && (
              <button
                type="button"
                className="small"
                style={{ minWidth: 46 }}
                onClick={() => navigate({ name: 'playlists', id: op.playlist!.id })}
                title={op.live ? 'View in Playlists' : 'Edit in Playlists'}
              >
                {op.live ? 'View' : 'Edit'}
              </button>
            )
          }
        />
      </div>
      {op.playlist && (
        <div className="pl-golive">
          {op.live ? (
            <span className="row pl-golive-live">
              <span className={`dot sm ${live.rehearsal ? 'amber' : 'red'}`} />
              {live.rehearsal ? 'This playlist is being rehearsed' : 'This playlist is live'}
            </span>
          ) : (
            <button
              type="button"
              className="primary tactical-btn btn-golive"
              disabled={going || items.length === 0}
              aria-busy={going || undefined}
              title={
                going
                  ? undefined
                  : items.length === 0
                    ? 'Add an item first'
                    : room
                      ? `Go live in ${room.name}. Right-click to choose who runs the service.`
                      : undefined
              }
              onContextMenu={goLiveMenu}
              onClick={() => void handleGoLive()}
            >
              <Icon name="live" size={13} />
              {going
                ? 'Getting ready to go live…'
                : room
                  ? `Go live in ${room.name}`
                  : 'Go live with this playlist'}
            </button>
          )}
          {!op.live && band && (
            <button
              type="button"
              className="tactical-btn"
              disabled={going || items.length === 0}
              title="The charts and the stage follow. The audience’s screens stay as they are, and it does not count as played."
              onClick={() => void handleGoLive(undefined, true)}
              data-rehearse
            >
              Rehearse
            </button>
          )}
        </div>
      )}

      {op.live ? (
        <VirtualList
          items={items}
          rowHeight={coarse ? 60 : 44}
          style={{ flex: 1 }}
          keyOf={(it) => it.id}
          scrollToIndex={liveItem}
          rowClass={(_it, i) => `pl-item ${i === viewItem ? 'sel' : ''} ${i === liveItem ? 'live' : ''}`}
          onRowClick={(_it, i) => requestScrollToPlaylistItem(i)}
          onRowDoubleClick={(_it, i) => {
            const c = firstCueOf(i);
            if (c !== undefined) controller()?.go(c);
          }}
          onRowContextMenu={(e, it, i) => openRowMenu(e, it, i)}
          render={row}
        />
      ) : (
        <div ref={sort.ref} className="col" style={{ flex: 1, minHeight: 0, overflow: 'auto', gap: 0 }}>
          {items.map((it, i) => (
            <div
              key={it.id}
              {...sort.item(i)}
              {...sort.mouseArea(i)}
              data-playlist-item={it.id}
              className={`pl-item ${i === viewItem ? 'sel' : ''} ${sort.cls(i)}`}
              style={{ cursor: 'grab' }}
              onClick={() => requestScrollToPlaylistItem(i)}
              onContextMenu={(e) => openRowMenu(e, it, i)}
            >
              {row(it, i)}
            </div>
          ))}
          {items.length === 0 && (
            <div className="muted" style={{ padding: 12, fontSize: 11.5 }}>
              This playlist is empty.
            </div>
          )}
        </div>
      )}

      {showAdd && op.playlist && (
        <div className="pl-add-drawer" data-live-add-popover>
          <AddItemsPanel
            key={replacing?.id ?? 'add'}
            onAdd={addPreviewItems}
            title={
              op.live && replacing
                ? `Replace “${itemTitle(replacing, op)}” with…`
                : op.live
                  ? `Add to this service, after “${items[viewItem] ? itemTitle(items[viewItem], op) : 'the start'}”`
                  : `Add to ${op.playlist.name}`
            }
            addLabel={op.live ? (replacing ? 'Replace with this' : 'Add to this service') : undefined}
            only={op.live && replacing ? 'presentation' : undefined}
            inService={op.live}
          />
        </div>
      )}

      {!op.live && storedBase && <RefusedItems playlist={storedBase} />}
      {!op.live && op.playlist && (
        <PlaylistReadinessStrip
          playlist={op.playlist}
          presentations={lib.presentations}
          media={lib.media}
          unsavedItems={unsavedItems}
          missing={op.missing}
          midiOff={midiOff}
          waiting={waitingLines(op.playlist, lib.presentations, waiting)}
          note={
            selectedId === undefined
              ? op.playlist.serviceDate
                ? 'Chosen for you: the next service by date. Check it before going live.'
                : 'Chosen for you. Check that it is the right playlist before going live.'
              : undefined
          }
          offlineSlot={
            !demoWithoutHub() ? (
              <OfflineControl playlistId={op.playlist.id} rev={op.playlist.rev} />
            ) : undefined
          }
        />
      )}

      {once && (
        <div className="pl-once" data-shown-once>
          <span className="grow">
            <b>{rowTitle(once.item)}</b> is shown this once.
          </span>
          <button
            type="button"
            className="small primary"
            data-once-back
            onClick={() => controller()?.go(once.back.index)}
          >
            Back to {rowTitle(once.back.itemId)}
          </button>
        </div>
      )}

      {op.playlist && (
        <div className="pl-foot">
          {op.live && (
            <button
              type="button"
              className="small"
              title="A song that is not planned, or a passage of the Bible: on the screens at once, then back"
              onClick={() => setUi({ finding: true })}
              data-live-find
            >
              <Icon name="search" size={12} />
              Find a song or verse…
            </button>
          )}
          <button
            type="button"
            className="small"
            title={op.live ? 'Add to this service. What is on the screens stays.' : undefined}
            onClick={() => {
              setReplacing(undefined);
              setShowAdd((v) => !v);
            }}
            data-live-add-toggle
          >
            <Icon name={showAdd ? 'close' : 'plus'} size={12} />
            {showAdd ? (replacing ? 'Cancel' : 'Done adding') : 'Add song, media, timer…'}
          </button>
        </div>
      )}
    </div>
  );
}
