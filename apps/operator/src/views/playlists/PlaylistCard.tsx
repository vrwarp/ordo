import type { Media, Playlist, Presentation } from '@ordo/domain';
import { memo, useMemo } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { serviceItemCount } from '../../lib/playlistItems.ts';
import {
  estimatePlaylistCardHeight,
  extractPlaylistTiles,
  PLAYLIST_TILE_MIN_WIDTH,
  type PreviewTile,
  tilesOverRunning,
} from '../../lib/playlistTiles.ts';
import {
  computePlaylistReadiness,
  isPastServiceDate,
  itemCountLabel,
  serviceDateLabel,
} from '../../lib/playlists.ts';
import { useLive } from '../../state/live.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { SlideThumb } from '../live/SlideThumb.tsx';

export { estimatePlaylistCardHeight, extractPlaylistTiles, type PreviewTile };

const NO_MARKS = { live: false, armed: false } as const;

export const PlaylistCard = memo(function PlaylistCard({
  playlist,
  isLive,
  presentations,
  media,
  presMap,
  mediaMap,
  folderLabel,
  busy,
  onOpen,
  onDuplicate,
  onDelete,
  onMove,
  draggable,
  onDragStart,
}: {
  playlist: Playlist;
  isLive: boolean;
  presentations: readonly Presentation[];
  media: readonly Media[];
  presMap: ReadonlyMap<string, Presentation>;
  mediaMap: ReadonlyMap<string, Media>;
  folderLabel?: string;
  busy?: boolean;
  onOpen: (id: string) => void;
  onDuplicate: (p: Playlist) => void;
  onDelete: (p: Playlist) => void;
  onMove?: (p: Playlist) => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
}) {
  const unsavedItems = useUnsaved((s) => s.items);
  const offlineCheck = useLive((s) => s.offlineChecks[playlist.id]);
  const mediaLookup = (id: string) => mediaMap.get(id);

  const tiles = useMemo(
    () => tilesOverRunning(extractPlaylistTiles(playlist, presMap, mediaMap), playlist, presMap, mediaMap),
    [playlist, presMap, mediaMap],
  );

  const issues = useMemo(
    () => computePlaylistReadiness(playlist, presentations, media, unsavedItems),
    [playlist, presentations, media, unsavedItems],
  );

  const past = !isLive && isPastServiceDate(playlist.serviceDate);
  const dateText = playlist.serviceDate
    ? `${serviceDateLabel(playlist.serviceDate)}${playlist.serviceTime ? ` · ${playlist.serviceTime}` : ''}${past ? ' · past date' : ''}`
    : 'No date';
  const dateTone = past ? 'past' : playlist.serviceDate ? 'upcoming' : 'nodate';
  const offlineReady = offlineCheck?.ok === true && offlineCheck.missing.length === 0;
  const offlineMissing = offlineCheck?.ok === true ? offlineCheck.missing.length : 0;

  return (
    <article
      className={`pl-card${isLive ? ' is-live' : ''}`}
      data-playlist-card={playlist.id}
      draggable={draggable}
      onDragStart={onDragStart}
      onClick={() => onOpen(playlist.id)}
      onContextMenu={(e) => {
        openContextMenu(
          e,
          [
            { label: 'Edit playlist', onSelect: () => onOpen(playlist.id) },
            { label: 'Duplicate', disabled: busy, onSelect: () => onDuplicate(playlist) },
            ...(onMove ? [{ label: 'Move to folder…', onSelect: () => onMove(playlist) }] : []),
            { kind: 'separator' },
            {
              label: 'Delete…',
              danger: true,
              disabled: isLive,
              onSelect: () => onDelete(playlist),
            },
          ],
          { ariaLabel: `${playlist.name} playlist actions` },
        );
      }}
    >
      <div className="pl-card-header">
        <div className="pl-card-head-main">
          <div className="row" style={{ gap: 9, alignItems: 'center', minWidth: 0 }}>
            {isLive && <span className="dot sm red" role="img" aria-label="Live now" title="Live now" />}
            <span className="pl-card-title ellipsis">{playlist.name}</span>
          </div>
          <div className="pl-card-meta">
            <span className={`pl-card-date ${dateTone}`}>
              <Icon name="calendar" size={12} />
              {dateText}
            </span>
            <span className="pl-card-sep" aria-hidden="true">
              ·
            </span>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
              {itemCountLabel(serviceItemCount(playlist.items))}
            </span>
            {folderLabel && <span className="pl-where tag xs">{folderLabel}</span>}
            {isLive && (
              <span className="tag red xs">
                <span className="dot sm red" /> Live now
              </span>
            )}
            {issues.length > 0 ? (
              <span className="tag amber xs" title={issues.map((i) => i.text).join(' · ')}>
                {issues.length === 1 ? issues[0]!.text : `${issues.length} items to check`}
              </span>
            ) : offlineMissing > 0 ? (
              <span className="tag amber xs">{offlineMissing} not offline</span>
            ) : offlineReady ? (
              <>
                <span className="pl-card-sep" aria-hidden="true">
                  ·
                </span>
                <span className="pl-card-ready">
                  <Icon name="check" size={12} /> Ready offline
                </span>
              </>
            ) : null}
          </div>
        </div>

        <div className="pl-card-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="ghost small"
            disabled={busy}
            onClick={() => onDuplicate(playlist)}
            title="Duplicate, dated next Sunday"
          >
            Duplicate
          </button>
          <button type="button" className="primary small" onClick={() => onOpen(playlist.id)}>
            Edit
          </button>
        </div>
      </div>

      <div className="pl-card-visual">
        {tiles.length > 0 ? (
          <div className="pl-card-grid">
            {tiles.map((t) => (
              <div key={t.key} className={`pl-card-tile band-${t.band}`} title={t.label}>
                <SlideThumb
                  slide={t.slide}
                  {...(t.presentationId ? { presentationId: t.presentationId } : {})}
                  isSong={t.isSong}
                  bgMediaId={t.bgMediaId}
                  media={mediaLookup}
                  label={t.label}
                  marks={NO_MARKS}
                  width={PLAYLIST_TILE_MIN_WIDTH}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="pl-card-empty muted small">
            Empty playlist — open to add songs, decks, or media.
          </div>
        )}
      </div>
    </article>
  );
});
