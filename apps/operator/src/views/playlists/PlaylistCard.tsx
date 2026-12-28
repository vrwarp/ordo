import { type Media, type Playlist, type Presentation, type Slide, entriesOf, shownDeck } from '@ordo/domain';
import { memo, useMemo } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { itemTitle } from '../../lib/playlistItems.ts';
import {
  computePlaylistReadiness,
  isPastServiceDate,
  itemCountLabel,
  serviceDateLabel,
} from '../../lib/playlists.ts';
import { useLive } from '../../state/live.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { SlideThumb } from '../live/SlideThumb.tsx';

export type PreviewTile = {
  key: string;
  label: string;
  band: 'song' | 'deck' | 'loop';
  slide?: Slide;
  presentationId?: string;
  isSong: boolean;
  bgMediaId?: string;
};

function firstVisibleSlide(p: Presentation): Slide | undefined {
  let first: Slide | undefined;
  for (const sec of p.sections) {
    for (const sl of sec.slides) {
      if (!first) first = sl;
      if (!sl.hidden) return sl;
    }
  }
  return first;
}

/**
 * Extracts one visual preview tile per song (title/first slide) and per deck / loop entry / visual media item
 * in chronological service order — zero hero-extraction guesswork and zero `+X more` overlays.
 */
export function extractPlaylistTiles(
  playlist: Playlist,
  presMap: ReadonlyMap<string, Presentation>,
  mediaMap: ReadonlyMap<string, Media>,
): PreviewTile[] {
  const tiles: PreviewTile[] = [];
  for (const it of playlist.items) {
    if (it.skipped || it.kind === 'header' || it.kind === 'action') continue;
    if (it.kind === 'presentation') {
      const raw = presMap.get(it.presentationId);
      if (!raw) continue;
      const p = shownDeck(raw);
      const isSong = p.kind === 'song';
      tiles.push({
        key: it.id,
        label: p.title,
        band: isSong ? 'song' : 'deck',
        slide: firstVisibleSlide(p),
        presentationId: p.id,
        isSong,
        bgMediaId: it.backgroundMediaId ?? p.backgroundMediaId,
      });
    } else if (it.kind === 'loop') {
      for (const e of entriesOf(it)) {
        if (e.kind === 'presentation') {
          const raw = presMap.get(e.presentationId);
          if (!raw) continue;
          const p = shownDeck(raw);
          tiles.push({
            key: e.id,
            label: p.title,
            band: 'loop',
            slide: firstVisibleSlide(p),
            presentationId: p.id,
            isSong: p.kind === 'song',
            bgMediaId: e.backgroundMediaId ?? p.backgroundMediaId,
          });
        } else {
          const m = mediaMap.get(e.mediaId);
          if (!m || m.kind === 'audio') continue;
          tiles.push({
            key: e.id,
            label: m.name,
            band: 'loop',
            isSong: false,
            bgMediaId: m.id,
          });
        }
      }
    } else if (it.kind === 'media') {
      const m = mediaMap.get(it.mediaId);
      if (!m || m.kind === 'audio') continue;
      tiles.push({
        key: it.id,
        label: m.name,
        band: 'deck',
        isSong: false,
        bgMediaId: m.id,
      });
    } else if (it.kind === 'timer' && it.mediaId) {
      const m = mediaMap.get(it.mediaId);
      tiles.push({
        key: it.id,
        label: it.timer.label ?? m?.name ?? 'Countdown',
        band: 'deck',
        isSong: false,
        bgMediaId: it.mediaId,
      });
    }
  }
  return tiles;
}

/** Estimate relative height in mini-row units for shortest-column L->R Masonry packing. */
export function estimatePlaylistCardHeight(tileCount: number): number {
  const rows = tileCount === 0 ? 1 : Math.ceil(tileCount / 3);
  return 2.2 + rows;
}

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
    () => extractPlaylistTiles(playlist, presMap, mediaMap),
    [playlist, presMap, mediaMap],
  );

  const issues = useMemo(
    () => computePlaylistReadiness(playlist, presentations, media, unsavedItems),
    [playlist, presentations, media, unsavedItems],
  );

  const fingerprint = useMemo(() => {
    const lookup = {
      presentation: (id: string) => {
        const p = presMap.get(id);
        return p ? shownDeck(p) : undefined;
      },
      media: (id: string) => mediaMap.get(id),
    };
    const names: string[] = [];
    for (const it of playlist.items) {
      if (it.kind === 'header' || it.skipped) continue;
      const t = itemTitle(it, lookup);
      if (t) names.push(t);
      if (names.length >= 3) break;
    }
    return names.join(' · ');
  }, [playlist.items, presMap, mediaMap]);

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
        <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
          <span className="row grow" style={{ gap: 7, minWidth: 0 }}>
            {isLive && <span className="dot sm red" role="img" aria-label="Live now" title="Live now" />}
            <span className="pl-card-title ellipsis">{playlist.name}</span>
          </span>
          <span className="muted small" style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
            {itemCountLabel(playlist.items.length)}
          </span>
        </div>
        <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
          <span className={`pl-card-date ${dateTone}`}>
            <Icon name="calendar" size={11} />
            {dateText}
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
            <span className="tag green xs">
              <Icon name="check" size={10} /> Ready offline
            </span>
          ) : null}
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
                  width={128}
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

      <div className="pl-card-foot" onClick={(e) => e.stopPropagation()}>
        <span className="muted small ellipsis grow" title={fingerprint || undefined}>
          {fingerprint || 'No items yet'}
        </span>
        <div className="row" style={{ gap: 6, flexShrink: 0 }}>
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
    </article>
  );
});
