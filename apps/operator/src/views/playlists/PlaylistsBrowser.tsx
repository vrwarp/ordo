import { type Media, type Playlist, type Presentation, entriesOf, shownDeck } from '@ordo/domain';
import type { Folder } from '@ordo/protocol';
import { type DragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { SegmentedControl } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import {
  type Filing,
  type FolderNode,
  folderPath,
  type Moving,
  playlistTree,
} from '../../lib/playlistFolders.ts';
import { itemTitle } from '../../lib/playlistItems.ts';
import { computePlaylistReadiness, isPastServiceDate, sortPlaylistsUpcoming } from '../../lib/playlists.ts';
import { computeMasonryColumnCount } from '../../lib/playlistTiles.ts';
import { useLive } from '../../state/live.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { estimatePlaylistCardHeight, extractPlaylistTiles, PlaylistCard } from './PlaylistCard.tsx';

type BrowserFilter = 'all' | 'upcoming' | 'issues';

const OPEN_FOLDERS_KEY = 'ordo.playlists.openFolders';
const DRAG_MIME = 'application/x-ordo-playlist-move';
/** Horizontal padding on `.pl-browser-body` (`18px` left + `18px` right). */
const BROWSER_BODY_PADDING_X = 36;

function readOpenFolders(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(OPEN_FOLDERS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((x): x is string => typeof x === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

function writeOpenFolders(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(OPEN_FOLDERS_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore storage errors
  }
}

function fallbackAvailableWidth(): number {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1440;
  return w - BROWSER_BODY_PADDING_X;
}

function useColumnCount(bodyRef: React.RefObject<HTMLDivElement | null>): number {
  const [cols, setCols] = useState(() => computeMasonryColumnCount(fallbackAvailableWidth()));
  useEffect(() => {
    const el = bodyRef.current;
    const measure = () => {
      const avail = el ? el.clientWidth - BROWSER_BODY_PADDING_X : fallbackAvailableWidth();
      setCols(computeMasonryColumnCount(avail));
    };
    measure();
    if (el && typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [bodyRef]);
  return cols;
}

/**
 * Level 1 Playlists Browser (`#/playlists`):
 * Hybrid visual layout — Live & Upcoming playlists aligned cleanly across the top row,
 * collapsible Folders (when present), and Recent & Other playlists packed in L->R
 * shortest-column Masonry below, using 3xN All Songs & Decks cards with live search.
 */
export function PlaylistsBrowser({
  playlists,
  folders = [],
  filing,
  presentations,
  media,
  liveId,
  busy,
  notFoundId,
  onOpen,
  onCreate,
  onDuplicate,
  onDelete,
  onPast,
  onReady,
  top,
}: {
  playlists: readonly Playlist[];
  folders?: readonly Folder[];
  filing?: Filing;
  presentations: readonly Presentation[];
  media: readonly Media[];
  liveId?: string;
  busy?: boolean;
  notFoundId?: string;
  onOpen: (id: string) => void;
  onCreate: (name?: string) => void;
  onDuplicate: (p: Playlist) => void;
  onDelete: (p: Playlist) => void;
  onPast?: () => void;
  onReady?: () => void;
  /** What stands above the plans. */
  top?: ReactNode;
}) {
  const [q, setQ] = useState('');
  const [newName, setNewName] = useState('');
  const [filter, setFilter] = useState<BrowserFilter>('all');
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(readOpenFolders);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const colCount = useColumnCount(bodyRef);
  const unsavedItems = useUnsaved((s) => s.items);
  const offlineChecks = useLive((s) => s.offlineChecks);

  const presMap = useMemo(() => new Map(presentations.map((p) => [p.id, p])), [presentations]);
  const mediaMap = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const sorted = useMemo(() => sortPlaylistsUpcoming(playlists), [playlists]);

  const toggleFolder = (id: string) => {
    setOpenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      writeOpenFolders(next);
      return next;
    });
  };

  const ql = q.trim().toLowerCase();
  const filtered = useMemo(() => {
    const lookup = {
      presentation: (id: string) => {
        const p = presMap.get(id);
        return p ? shownDeck(p) : undefined;
      },
      media: (id: string) => mediaMap.get(id),
    };
    return sorted.filter((pl) => {
      const liveOrUpcoming =
        pl.id === liveId || (Boolean(pl.serviceDate) && !isPastServiceDate(pl.serviceDate));
      if (filter === 'upcoming' && !liveOrUpcoming) return false;
      if (filter === 'issues') {
        const check = offlineChecks[pl.id];
        const attention =
          (pl.id !== liveId && isPastServiceDate(pl.serviceDate)) ||
          computePlaylistReadiness(pl, presentations, media, unsavedItems).length > 0 ||
          Boolean(check?.ok && check.missing.length > 0);
        if (!attention) return false;
      }
      if (!ql) return true;
      const where = folderPath(folders, pl.folderId).toLowerCase();
      if (
        pl.name.toLowerCase().includes(ql) ||
        pl.serviceDate?.toLowerCase().includes(ql) ||
        (where && where.includes(ql))
      )
        return true;
      for (const it of pl.items) {
        if (itemTitle(it, lookup).toLowerCase().includes(ql)) return true;
        if (it.kind === 'loop') {
          for (const e of entriesOf(it)) {
            if (e.kind === 'presentation') {
              if (presMap.get(e.presentationId)?.title.toLowerCase().includes(ql)) return true;
            } else if (mediaMap.get(e.mediaId)?.name.toLowerCase().includes(ql)) {
              return true;
            }
          }
        }
      }
      return false;
    });
  }, [
    sorted,
    folders,
    filter,
    ql,
    presMap,
    mediaMap,
    presentations,
    media,
    liveId,
    unsavedItems,
    offlineChecks,
  ]);

  const showFolderTree = folders.length > 0 && !ql && filter === 'all';
  const tree = useMemo(
    () => (showFolderTree ? playlistTree(playlists, folders) : undefined),
    [showFolderTree, playlists, folders],
  );

  const topGroup = useMemo(
    () =>
      filtered.filter(
        (pl) => pl.id === liveId || (Boolean(pl.serviceDate) && !isPastServiceDate(pl.serviceDate)),
      ),
    [filtered, liveId],
  );
  const topIds = useMemo(() => new Set(topGroup.map((p) => p.id)), [topGroup]);

  const restGroup = useMemo(() => {
    if (tree) return tree.top.filter((pl) => !topIds.has(pl.id));
    return filtered.filter((pl) => !topIds.has(pl.id));
  }, [tree, filtered, topIds]);

  const masonryCols = useMemo(() => {
    const cols: { id: string; h: number; items: Playlist[] }[] = Array.from({ length: colCount }, (_, i) => ({
      id: `col-${i}`,
      h: 0,
      items: [],
    }));
    for (const pl of restGroup) {
      let best = 0;
      for (let i = 1; i < cols.length; i++) {
        if (cols[i]!.h < cols[best]!.h) best = i;
      }
      const tileCount = extractPlaylistTiles(pl, presMap, mediaMap).length;
      cols[best]!.items.push(pl);
      cols[best]!.h += estimatePlaylistCardHeight(tileCount);
    }
    return cols;
  }, [restGroup, colCount, presMap, mediaMap]);

  const submitCreate = () => {
    if (busy) return;
    onCreate(newName);
    setNewName('');
  };

  const dragItem = (what: Moving) => (e: DragEvent) => {
    const payload =
      'playlist' in what
        ? { kind: 'playlist', id: what.playlist.id }
        : { kind: 'folder', id: what.folder.id };
    e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'move';
  };

  const readDrop = (e: DragEvent): Moving | undefined => {
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (!raw) return undefined;
    try {
      const p = JSON.parse(raw) as { kind: string; id: string };
      if (p.kind === 'playlist') {
        const pl = playlists.find((x) => x.id === p.id);
        return pl ? { playlist: pl } : undefined;
      }
      if (p.kind === 'folder') {
        const f = folders.find((x) => x.id === p.id);
        return f ? { folder: f } : undefined;
      }
    } catch {
      return undefined;
    }
    return undefined;
  };

  const renderCard = (pl: Playlist, showWhere = true) => {
    const where = showWhere ? folderPath(folders, pl.folderId) : '';
    return (
      <PlaylistCard
        key={pl.id}
        playlist={pl}
        isLive={pl.id === liveId}
        presentations={presentations}
        media={media}
        presMap={presMap}
        mediaMap={mediaMap}
        {...(where ? { folderLabel: where } : {})}
        busy={busy}
        onOpen={onOpen}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
        {...(filing && folders.length ? { onMove: (p: Playlist) => filing.ask({ playlist: p }) } : {})}
        {...(filing ? { draggable: true, onDragStart: dragItem({ playlist: pl }) } : {})}
      />
    );
  };

  const renderFolderNode = (node: FolderNode) => {
    const isOpen = openFolders.has(node.folder.id);
    const isOver = dropTarget === node.folder.id;
    return (
      <div key={node.folder.id} className="col" style={{ gap: 8, marginLeft: node.depth * 18 }}>
        <button
          type="button"
          className={`pl-folder row${isOver ? ' drop-over' : ''}`}
          data-playlist-folder={node.folder.name}
          aria-expanded={isOpen}
          draggable={Boolean(filing)}
          onDragStart={filing ? dragItem({ folder: node.folder }) : undefined}
          onDragOver={(e) => {
            if (!filing) return;
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(node.folder.id);
          }}
          onDragLeave={() => setDropTarget((cur) => (cur === node.folder.id ? null : cur))}
          onDrop={(e) => {
            if (!filing) return;
            e.preventDefault();
            e.stopPropagation();
            setDropTarget(null);
            const what = readDrop(e);
            if (what) filing.move(what, node.folder.id);
          }}
          onClick={() => toggleFolder(node.folder.id)}
          onContextMenu={(e) => {
            if (!filing) return;
            openContextMenu(
              e,
              [
                { label: 'New subfolder…', onSelect: () => filing.create(node.folder.id) },
                { label: 'Rename…', onSelect: () => filing.rename(node.folder) },
                { label: 'Move to folder…', onSelect: () => filing.ask({ folder: node.folder }) },
                { kind: 'separator' },
                { label: 'Delete…', danger: true, onSelect: () => filing.remove(node.folder) },
              ],
              { ariaLabel: `${node.folder.name} folder actions` },
            );
          }}
          style={{
            justifyContent: 'flex-start',
            gap: 8,
            padding: '7px 10px',
            borderRadius: 6,
            background: isOver ? 'var(--accent-bg)' : 'var(--bg2)',
            border: `1px solid ${isOver ? 'var(--accent)' : 'var(--line)'}`,
          }}
        >
          <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} className="muted" />
          <Icon name="folder" size={14} className="muted" />
          <span className="bold small ellipsis">{node.folder.name}</span>
          <span className="muted xs" style={{ fontVariantNumeric: 'tabular-nums' }}>
            ({node.count})
          </span>
        </button>
        {isOpen && (
          <div className="col" style={{ gap: 10, paddingLeft: 6 }}>
            {node.folders.map(renderFolderNode)}
            {node.playlists.length > 0 && (
              <div className="pl-browser-grid">{node.playlists.map((pl) => renderCard(pl, false))}</div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="pl-browser" data-playlists-browser>
      {top}
      <div className="pl-browser-toolbar">
        <div className="row pl-browser-search">
          <Icon name="search" size={13} className="muted pl-browser-search-ico" />
          <input
            className="grow"
            placeholder="Search playlists, songs, decks…"
            aria-label="Search playlists, songs, decks"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q && (
            <button
              type="button"
              className="ghost icon-btn pl-browser-search-clear"
              onClick={() => setQ('')}
              aria-label="Clear search"
            >
              <Icon name="close" size={11} />
            </button>
          )}
        </div>

        <SegmentedControl<BrowserFilter>
          size="xs"
          ariaLabel="Filter playlists"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `All (${playlists.length})` },
            { value: 'upcoming', label: 'Live & upcoming' },
            { value: 'issues', label: 'Needs attention' },
          ]}
        />

        <span className="spacer" />

        {filing && (
          <button type="button" className="ghost small" onClick={() => filing.create()}>
            <Icon name="folder" size={12} />
            New folder…
          </button>
        )}

        {onReady && (
          <button type="button" className="ghost small" data-open-ready onClick={onReady}>
            <Icon name="check" size={12} />
            Run without the hub…
          </button>
        )}

        {onPast && (
          <button type="button" className="ghost small" onClick={onPast}>
            <Icon name="clock" size={12} />
            Past services…
          </button>
        )}

        <div className="row pl-browser-create" style={{ gap: 6 }}>
          <input
            placeholder="New playlist name"
            aria-label="New playlist name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submitCreate()}
          />
          <button
            type="button"
            className="primary small"
            disabled={busy}
            onClick={submitCreate}
            title="Create playlist"
          >
            <Icon name="plus" size={13} />
            New playlist
          </button>
        </div>
      </div>

      <div ref={bodyRef} className="pl-browser-body">
        {notFoundId && (
          <div className="banner amber" style={{ marginBottom: 14 }}>
            This playlist no longer exists. Choose another below or create a new one.
          </div>
        )}

        {playlists.length === 0 && folders.length === 0 ? (
          <div className="pl-zero-card" data-zero-playlists-card>
            <div className="pl-zero-ico">
              <Icon name="playlists" size={24} />
            </div>
            <h3>No playlists yet</h3>
            <p className="muted small">
              Create your first playlist to arrange songs, sermon slides, pre-service loops, and timers for a
              service.
            </p>
            <div className="row" style={{ gap: 8, marginTop: 6 }}>
              <button type="button" className="primary" disabled={busy} onClick={submitCreate}>
                <Icon name="plus" size={14} />
                Create your first playlist
              </button>
            </div>
          </div>
        ) : filtered.length === 0 && (!tree || tree.folders.length === 0) ? (
          <div className="center muted small" style={{ padding: 40 }}>
            {q ? `No playlists match “${q}”.` : 'No playlists match this filter.'}
          </div>
        ) : (
          <>
            {topGroup.length > 0 && (
              <section className="pl-browser-section">
                <div className="pl-browser-group-head">
                  Live &amp; upcoming <span className="muted">({topGroup.length})</span>
                </div>
                <div className="pl-browser-grid">{topGroup.map((pl) => renderCard(pl, true))}</div>
              </section>
            )}

            {tree && tree.folders.length > 0 && (
              <section
                className="pl-browser-section pl-folders"
                onDragOver={(e) => {
                  if (!filing) return;
                  e.preventDefault();
                }}
                onDrop={(e) => {
                  if (!filing) return;
                  e.preventDefault();
                  setDropTarget(null);
                  const what = readDrop(e);
                  if (what) filing.move(what, undefined);
                }}
              >
                <div className="pl-browser-group-head">
                  Folders <span className="muted">({tree.folders.length})</span>
                </div>
                <div className="col" style={{ gap: 8 }}>
                  {tree.folders.map(renderFolderNode)}
                </div>
              </section>
            )}

            {restGroup.length > 0 && (
              <section className="pl-browser-section">
                <div className="pl-browser-group-head">
                  Recent &amp; other <span className="muted">({restGroup.length})</span>
                </div>
                <div className="pl-masonry-cols">
                  {masonryCols.map((col) => (
                    <div key={col.id} className="pl-masonry-col">
                      {col.items.map((pl) => renderCard(pl, !showFolderTree))}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
