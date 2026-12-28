import { type Media, type Playlist, type Presentation, entriesOf, shownDeck } from '@ordo/domain';
import { useEffect, useMemo, useState } from 'react';
import { SegmentedControl } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { itemTitle } from '../../lib/playlistItems.ts';
import { computePlaylistReadiness, isPastServiceDate, sortPlaylistsUpcoming } from '../../lib/playlists.ts';
import { useLive } from '../../state/live.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { estimatePlaylistCardHeight, extractPlaylistTiles, PlaylistCard } from './PlaylistCard.tsx';

type BrowserFilter = 'all' | 'upcoming' | 'issues';

function computeColumnCount(): number {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1440;
  if (w >= 1180) return 3;
  if (w >= 760) return 2;
  return 1;
}

function useColumnCount(): number {
  const [cols, setCols] = useState(computeColumnCount);
  useEffect(() => {
    const onResize = () => setCols(computeColumnCount());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return cols;
}

/**
 * Level 1 Playlists Browser (`#/playlists`):
 * Hybrid visual layout — Live & Upcoming playlists aligned cleanly across the top row,
 * Recent & Other playlists packed in L->R shortest-column Masonry below, using 3xN
 * All Songs & Decks cards with live search-inside-playlists.
 */
export function PlaylistsBrowser({
  playlists,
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
}: {
  playlists: readonly Playlist[];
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
}) {
  const [q, setQ] = useState('');
  const [newName, setNewName] = useState('');
  const [filter, setFilter] = useState<BrowserFilter>('all');
  const colCount = useColumnCount();
  const unsavedItems = useUnsaved((s) => s.items);
  const offlineChecks = useLive((s) => s.offlineChecks);

  const presMap = useMemo(() => new Map(presentations.map((p) => [p.id, p])), [presentations]);
  const mediaMap = useMemo(() => new Map(media.map((m) => [m.id, m])), [media]);
  const sorted = useMemo(() => sortPlaylistsUpcoming(playlists), [playlists]);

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
      if (pl.name.toLowerCase().includes(ql) || pl.serviceDate?.toLowerCase().includes(ql)) return true;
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
  }, [sorted, filter, ql, presMap, mediaMap, presentations, media, liveId, unsavedItems, offlineChecks]);

  const topGroup = useMemo(
    () =>
      filtered.filter(
        (pl) => pl.id === liveId || (Boolean(pl.serviceDate) && !isPastServiceDate(pl.serviceDate)),
      ),
    [filtered, liveId],
  );
  const restGroup = useMemo(
    () =>
      filtered.filter(
        (pl) => !(pl.id === liveId || (Boolean(pl.serviceDate) && !isPastServiceDate(pl.serviceDate))),
      ),
    [filtered, liveId],
  );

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

  const renderCard = (pl: Playlist) => (
    <PlaylistCard
      key={pl.id}
      playlist={pl}
      isLive={pl.id === liveId}
      presentations={presentations}
      media={media}
      presMap={presMap}
      mediaMap={mediaMap}
      busy={busy}
      onOpen={onOpen}
      onDuplicate={onDuplicate}
      onDelete={onDelete}
    />
  );

  return (
    <div className="pl-browser" data-playlists-browser>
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

      <div className="pl-browser-body">
        {notFoundId && (
          <div className="banner amber" style={{ marginBottom: 14 }}>
            This playlist no longer exists. Choose another below or create a new one.
          </div>
        )}

        {playlists.length === 0 ? (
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
              {onPast && (
                <button type="button" className="ghost" onClick={onPast}>
                  <Icon name="clock" size={13} />
                  Past services…
                </button>
              )}
            </div>
          </div>
        ) : filtered.length === 0 ? (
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
                <div className="pl-browser-grid">{topGroup.map(renderCard)}</div>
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
                      {col.items.map(renderCard)}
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
