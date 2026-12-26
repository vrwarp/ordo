import type { Playlist } from '@ordo/domain';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useLivePlaylistId, useMediaLookup, usePresentationLookup } from '../../hooks.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { toCheck, venueToday } from '../../lib/planWords.ts';
import { serviceItemCount } from '../../lib/playlistItems.ts';
import { isPastServiceDate, sortPlaylistsUpcoming } from '../../lib/playlists.ts';
import { KEPT_KEY } from '../../state/copies.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';

const PlanPage = lazy(() => import('../plans/PlanPage.tsx'));

/** "Sun 22 Nov · 10:00 · 6 items" (just the count for a plan without a date). */
function planMeta(p: Playlist): string {
  // SO-1: headers are dividers, not items.
  const items = t('plans.items', { n: serviceItemCount(p.items) });
  if (!p.serviceDate) return items;
  const date = [formatDate(p.serviceDate), p.serviceTime].filter(Boolean).join(' · ');
  return t('plans.rowMeta', { date, items });
}

/** A plan in the list; the coming ones say whether something is not ready (design/28 §2.3). */
type Find = typeof import('../../lib/planFindings.ts').planFindings;
function PlanRow({
  find,
  p,
  live,
  checked,
  past,
}: {
  find: Find | undefined;
  p: Playlist;
  live: boolean;
  checked: boolean;
  past: boolean;
}) {
  const presentation = usePresentationLookup();
  const media = useMediaLookup();
  const fonts = useLibrary((s) => s.data.fonts);
  const n = useMemo(
    () => (find && checked && p.items.length ? toCheck(find(p, { presentation, media, fonts })) : undefined),
    [find, checked, p, presentation, media, fonts],
  );
  return (
    <li>
      <a className="compact-row" href={`#/playlists/${encodeURIComponent(p.id)}`}>
        <span className="compact-row-text">
          <span className="compact-row-title" dir="auto">
            {p.name}
          </span>
          <span className="compact-row-meta">
            {past && !live ? t('plans.past', { meta: planMeta(p) }) : planMeta(p)}
          </span>
          {n !== undefined && (
            <span className="compact-row-meta" data-plan-checks={n}>
              <span className={`dot sm ${n ? 'amber' : 'green'}`} aria-hidden="true" />{' '}
              {n ? t('plans.check', { n }) : t('plans.ready')}
            </span>
          )}
          {live && (
            <span className="compact-live" data-plan-live>
              <span className="dot red sm" aria-hidden="true" /> {t('plans.live')}
            </span>
          )}
        </span>
      </a>
    </li>
  );
}

/** The plans in the venue PC's order (PlaylistsView): the next service first, those that are over folded away below. */
function PlanList({ playlists, liveId }: { playlists: Playlist[]; liveId: string | undefined }) {
  const zone = useLibrary((s) => s.data.settings.general.timeZone);
  const today = venueToday(zone);
  // Not with the shell: it reads every slide of the coming plans.
  const [find, setFind] = useState<Find>();
  useEffect(() => {
    void import('../../lib/planFindings.ts').then(
      (m) => setFind(() => m.planFindings),
      () => undefined,
    );
  }, []);
  const connected = useLive((s) => s.hubConnected);
  useEffect(() => {
    if (!connected || !localStorage.getItem(KEPT_KEY)) return;
    // Not at once: what the page itself needs comes first.
    const t = setTimeout(() => void import('../../services/keepOffline.ts').then((m) => m.keepNext()), 3000);
    return () => clearTimeout(t);
  }, [connected]);
  const sorted = useMemo(() => sortPlaylistsUpcoming(playlists, today), [playlists, today]);
  if (!sorted.length)
    return (
      <div className="compact-body" data-compact-plans>
        <p className="compact-empty">{t('plans.empty')}</p>
      </div>
    );
  const over = (p: Playlist) => p.id !== liveId && isPastServiceDate(p.serviceDate, today);
  const now = sorted.filter((p) => !over(p));
  const past = sorted.filter(over);
  const rows = (list: Playlist[]) => (
    <ul className="compact-list">
      {list.map((p) => (
        <PlanRow
          key={p.id}
          find={find}
          p={p}
          live={p.id === liveId}
          checked={!!p.serviceDate && p.serviceDate >= today}
          past={over(p)}
        />
      ))}
    </ul>
  );
  return (
    <div className="compact-body" data-compact-plans>
      {rows(now)}
      {past.length > 0 && (
        // With nothing to come, what was is what one looks for.
        <details className="compact-past" open={!now.length}>
          <summary>{t('plans.earlier', { n: past.length })}</summary>
          {rows(past)}
        </details>
      )}
    </div>
  );
}

/**
 * The Plans tab (design/28 §2.2, §2.3): the plans with their date, item count and whether they are ready, and the one live
 * at the venue marked. A plan opens on a page of its own (views/plans/), where it is changed too.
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
