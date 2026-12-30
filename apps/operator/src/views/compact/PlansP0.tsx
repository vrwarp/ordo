import { fileUrl } from '@ordo/client';
import { deckIdsOf, type Media, type Playlist, type Presentation, shownDeck } from '@ordo/domain';
import { lazy, memo, Suspense, useEffect, useMemo, useState } from 'react';
import { useLivePlaylistId, useMediaLookup, usePresentationLookup } from '../../hooks.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { toCheck, venueToday } from '../../lib/planWords.ts';
import { type FolderNode, folderPath, playlistTree } from '../../lib/playlistFolders.ts';
import { itemTitle, serviceItemCount } from '../../lib/playlistItems.ts';
import { extractPlaylistTiles, type PreviewTile, tilesOverRunning } from '../../lib/playlistTiles.ts';
import { isPastServiceDate, sortPlaylistsUpcoming } from '../../lib/playlists.ts';
import { stillHash, tileHash, useThumb } from '../../services/thumbs.ts';
import { KEPT_KEY } from '../../state/copies.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';

import { looksOnly, useSession } from '../../state/session.ts';

const PlanPage = lazy(() => import('../plans/PlanPage.tsx'));
const NewPlanSheet = lazy(() =>
  import('../plans/MobileCreateSheets.tsx').then((m) => ({ default: m.NewPlanSheet })),
);

/** "Sun 22 Nov · 10:00 · 6 items" (just the count for a plan without a date). */
function planMeta(p: Playlist): string {
  // SO-1: headers are dividers, not items.
  const items = t('plans.items', { n: serviceItemCount(p.items) });
  if (!p.serviceDate) return items;
  const date = [formatDate(p.serviceDate), p.serviceTime].filter(Boolean).join(' · ');
  return t('plans.rowMeta', { date, items });
}

/** One 16:9 preview tile inside a phone plan card, rendered via the shared thumbnail worker. */
const PlanTile = memo(function PlanTile({
  tile,
  media,
}: {
  tile: PreviewTile;
  media: (id: string) => Media | undefined;
}) {
  const bg = tile.bgMediaId ?? tile.slide?.backgroundMediaId;
  const url = useThumb(
    tile.slide,
    {
      isSong: tile.isSong,
      ...(tile.presentationId ? { presentationId: tile.presentationId } : {}),
      media,
      bg: bg ? stillHash(media(bg)) : undefined,
      width: 240,
    },
    Boolean(tile.slide),
  );
  const still = !tile.slide && tile.bgMediaId ? tileHash(media(tile.bgMediaId)) : undefined;
  const src = url ?? (still && fileUrl(still));
  return (
    <span className={`compact-plan-tile band-${tile.band}`} aria-hidden="true">
      {src ? (
        <img src={src} alt="" loading="lazy" decoding="async" />
      ) : (
        <span className="compact-plan-tile-fallback">{tile.label}</span>
      )}
    </span>
  );
});

/** A plan card in the list: prominent title + date/readiness, 3xN All Songs & Decks preview grid, and fingerprint. */
type Find = typeof import('../../lib/planFindings.ts').planFindings;
function PlanRow({
  find,
  p,
  live,
  checked,
  past,
  where,
  presMap,
  mediaMap,
}: {
  find: Find | undefined;
  p: Playlist;
  live: boolean;
  checked: boolean;
  past: boolean;
  /** The folder it is in, where the list does not say so itself. */
  where?: string;
  presMap: ReadonlyMap<string, Presentation>;
  mediaMap: ReadonlyMap<string, Media>;
}) {
  const presentation = usePresentationLookup();
  const media = useMediaLookup();
  const fonts = useLibrary((s) => s.data.fonts);
  const n = useMemo(
    () => (find && checked && p.items.length ? toCheck(find(p, { presentation, media, fonts })) : undefined),
    [find, checked, p, presentation, media, fonts],
  );
  const tiles = useMemo(
    () => tilesOverRunning(extractPlaylistTiles(p, presMap, mediaMap), p, presMap, mediaMap),
    [p, presMap, mediaMap],
  );
  const fingerprint = useMemo(() => {
    const lookup = {
      presentation: (id: string) => {
        const d = presMap.get(id);
        return d ? shownDeck(d) : undefined;
      },
      media: (id: string) => mediaMap.get(id),
    };
    const names: string[] = [];
    for (const it of p.items) {
      if (it.kind === 'header' || it.skipped) continue;
      const label = itemTitle(it, lookup);
      if (label) names.push(label);
      if (names.length >= 3) break;
    }
    return names.join(' · ');
  }, [p.items, presMap, mediaMap]);

  return (
    <li>
      <a
        className={`compact-row compact-plan-card${live ? ' is-live' : ''}`}
        href={`#/playlists/${encodeURIComponent(p.id)}`}
      >
        <span className="compact-row-text">
          <span className="compact-plan-head">
            <span className="compact-row-title" dir="auto">
              {p.name}
            </span>
            {live && (
              <span className="compact-live" data-plan-live>
                <span className="dot red sm" aria-hidden="true" /> {t('plans.live')}
              </span>
            )}
          </span>
          <span className="compact-plan-meta-row">
            <span className="compact-row-meta">
              {past && !live ? t('plans.past', { meta: planMeta(p) }) : planMeta(p)}
            </span>
            {where && (
              <span className="compact-row-meta compact-plan-pill" dir="auto" data-plan-folder>
                {where}
              </span>
            )}
            {n !== undefined && (
              <span className="compact-row-meta" data-plan-checks={n}>
                <span className={`dot sm ${n ? 'amber' : 'green'}`} aria-hidden="true" />{' '}
                {n ? t('plans.check', { n }) : t('plans.ready')}
              </span>
            )}
          </span>
        </span>
        {tiles.length > 0 && (
          <span className="compact-plan-grid">
            {tiles.map((tile) => (
              <PlanTile key={tile.key} tile={tile} media={media} />
            ))}
          </span>
        )}
        {fingerprint && (
          <span className="compact-plan-foot" dir="auto">
            {fingerprint}
          </span>
        )}
      </a>
    </li>
  );
}

/** The plans in the venue PC's order (PlaylistsView): the next service first, those that are over folded away below. */
function PlanList({ playlists, liveId }: { playlists: Playlist[]; liveId: string | undefined }) {
  const folders = useLibrary((s) => s.data.playlistFolders);
  const presentations = useLibrary((s) => s.data.presentations);
  const mediaList = useLibrary((s) => s.data.media);
  const zone = useLibrary((s) => s.data.settings.general.timeZone);
  const reads = useSession(looksOnly);
  const connected = useLive((s) => s.hubConnected);
  const today = venueToday(zone);
  const presMap = useMemo(() => new Map(presentations.map((p) => [p.id, p])), [presentations]);
  const mediaMap = useMemo(() => new Map(mediaList.map((m) => [m.id, m])), [mediaList]);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  // Not with the shell: it reads every slide of the coming plans.
  const [find, setFind] = useState<Find>();
  useEffect(() => {
    void import('../../lib/planFindings.ts').then(
      (m) => setFind(() => m.planFindings),
      () => undefined,
    );
  }, []);
  useEffect(() => {
    if (!connected || !localStorage.getItem(KEPT_KEY)) return;
    // Not at once: what the page itself needs comes first.
    const t = setTimeout(() => void import('../../services/keepOffline.ts').then((m) => m.keepNext()), 3000);
    return () => clearTimeout(t);
  }, [connected]);
  const sorted = useMemo(() => sortPlaylistsUpcoming(playlists, today), [playlists, today]);
  const query = q.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!query) return sorted;
    return sorted.filter((p) => {
      if (p.name.toLowerCase().includes(query)) return true;
      if (p.serviceDate?.includes(query)) return true;
      for (const id of deckIdsOf(p)) {
        const pr = presMap.get(id);
        if (pr?.title.toLowerCase().includes(query)) return true;
      }
      return false;
    });
  }, [sorted, query, presMap]);

  const canCreate = !reads && connected;
  if (!sorted.length)
    return (
      <div className="compact-body" data-compact-plans>
        {canCreate && (
          <div className="compact-toolbar">
            <button
              type="button"
              className="primary compact-wide"
              data-new-plan
              onClick={() => setCreating(true)}
            >
              + {t('plans.new')}
            </button>
          </div>
        )}
        <p className="compact-empty">{t('plans.empty')}</p>
        <Suspense>{creating && <NewPlanSheet onClose={() => setCreating(false)} />}</Suspense>
      </div>
    );
  const over = (p: Playlist) => p.id !== liveId && isPastServiceDate(p.serviceDate, today);
  const now = filtered.filter((p) => !over(p));
  const past = filtered.filter(over);
  const rows = (list: Playlist[], inFolder = false) => (
    <ul className="compact-list compact-plan-list">
      {list.map((p) => (
        <PlanRow
          key={p.id}
          find={find}
          p={p}
          live={p.id === liveId}
          checked={!!p.serviceDate && p.serviceDate >= today}
          past={over(p)}
          where={inFolder ? undefined : folderPath(folders, p.folderId)}
          presMap={presMap}
          mediaMap={mediaMap}
        />
      ))}
    </ul>
  );
  const folder = (n: FolderNode) => (
    <li key={n.folder.id}>
      <details className="compact-past" data-plan-folder-row={n.folder.name}>
        <summary dir="auto">
          {n.folder.name} ({n.count})
        </summary>
        {n.folders.length > 0 && <ul className="compact-list">{n.folders.map(folder)}</ul>}
        {n.playlists.length > 0 && rows(n.playlists, true)}
        {!n.folders.length && !n.playlists.length && (
          <p className="compact-empty">{t('plans.emptyFolder')}</p>
        )}
      </details>
    </li>
  );
  return (
    <div className="compact-body" data-compact-plans>
      <div className="compact-toolbar">
        <input
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder={t('plans.search')}
          aria-label={t('plans.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {canCreate && (
          <button type="button" className="primary" data-new-plan onClick={() => setCreating(true)}>
            + {t('plans.new')}
          </button>
        )}
      </div>
      {now.length > 0 && rows(now)}
      {past.length > 0 && (
        // With nothing to come, what was is what one looks for.
        <details className="compact-past" open={!now.length || !!query}>
          <summary>{t('plans.earlier', { n: past.length })}</summary>
          {rows(past)}
        </details>
      )}
      {!query && folders.length > 0 && (
        <details className="compact-past" data-plan-folders>
          <summary>{t('plans.folders')}</summary>
          <ul className="compact-list">{playlistTree(playlists, folders, today).folders.map(folder)}</ul>
        </details>
      )}
      <Suspense>{creating && <NewPlanSheet onClose={() => setCreating(false)} />}</Suspense>
    </div>
  );
}

/**
 * The Plans tab (design/28 §2.2, §2.3): the plans with their date, item count, 3xN slide preview grid,
 * and whether they are ready, with the one live at the venue marked. A plan opens on a page of its own
 * (views/plans/), where it is changed too.
 */
export function PlansP0({ id }: { id?: string }) {
  const playlists = useLibrary((s) => s.data.playlists);
  const loaded = useLibrary((s) => s.loaded);
  const liveId = useLivePlaylistId();
  if (!loaded)
    return (
      <div className="compact-body">
        <p className="compact-empty" data-not-loaded>
          {t('library.notLoaded')}
        </p>
      </div>
    );
  if (!id) return <PlanList playlists={playlists} liveId={liveId} />;
  const plan = playlists.find((p) => p.id === id);
  if (!plan)
    return (
      <div className="compact-body">
        <p className="compact-empty">{t('plans.missing')}</p>
      </div>
    );
  return (
    <Suspense fallback={<div className="compact-body" data-plan-opens />}>
      <PlanPage key={id} plan={plan} />
    </Suspense>
  );
}
