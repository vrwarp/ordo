import type { Playlist } from '@ordo/domain';
import { useMemo } from 'react';
import { useLivePlaylistId, useMediaLookup, usePresentationLookup } from '../../hooks.ts';
import { formatDate, t } from '../../i18n/index.ts';
import { routeHash } from '../../lib/route.ts';
import { itemNumbers, itemSubtitle, itemTitle, serviceItemCount } from '../../lib/playlistItems.ts';
import { isPastServiceDate, sortPlaylistsUpcoming } from '../../lib/playlists.ts';
import { useMissingDecks } from '../../state/playlistCheck.ts';
import { useLibrary } from '../../state/library.ts';

/** "Sun 22 Nov · 6 items" (just the count for a plan without a date). */
function planMeta(p: Playlist): string {
  // SO-1: headers are dividers, not items.
  const items = t('plans.items', { n: serviceItemCount(p.items) });
  return p.serviceDate ? t('plans.rowMeta', { date: formatDate(p.serviceDate), items }) : items;
}

/** The plans in the venue PC's order (PlaylistsView): the next service first, past ones after and marked. */
function PlanList({ playlists, liveId }: { playlists: Playlist[]; liveId: string | undefined }) {
  const sorted = useMemo(() => sortPlaylistsUpcoming(playlists), [playlists]);
  if (!sorted.length)
    return (
      <div className="compact-body" data-compact-plans>
        <p className="compact-empty">{t('plans.empty')}</p>
      </div>
    );
  return (
    <div className="compact-body" data-compact-plans>
      <ul className="compact-list">
        {sorted.map((p) => (
          <li key={p.id}>
            <a className="compact-row" href={`#/playlists/${encodeURIComponent(p.id)}`}>
              <span className="compact-row-text">
                <span className="compact-row-title" dir="auto">
                  {p.name}
                </span>
                <span className="compact-row-meta">
                  {p.id !== liveId && isPastServiceDate(p.serviceDate)
                    ? t('plans.past', { meta: planMeta(p) })
                    : planMeta(p)}
                </span>
                {p.id === liveId && (
                  <span className="compact-live" data-plan-live>
                    <span className="dot red sm" aria-hidden="true" /> {t('plans.live')}
                  </span>
                )}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One plan: its items in order; a presentation opens its page, in the order this plan has for it. */
function PlanDetail({ plan }: { plan: Playlist }) {
  const presentation = usePresentationLookup();
  const media = useMediaLookup();
  const missing = useMissingDecks(plan.id);
  const op = useMemo(() => ({ presentation, media, missing }), [presentation, media, missing]);
  const numbers = useMemo(() => itemNumbers(plan.items), [plan.items]);
  return (
    <div className="compact-body" data-compact-plan>
      <p className="compact-note">{planMeta(plan)}</p>
      {!plan.items.length ? (
        <p className="compact-empty">{t('plans.noItems')}</p>
      ) : (
        <ol className="compact-list compact-items">
          {plan.items.map((it, i) => {
            if (it.kind === 'header')
              // 0.16.0 SO-1: a header is a divider row in a compact plan.
              return (
                <li key={it.id} className="compact-divider" data-plan-header>
                  <span className="compact-row-title" dir="auto" style={{ fontWeight: 600 }}>
                    {itemTitle(it, op)}
                  </span>
                </li>
              );
            const text = (
              <>
                <span className="compact-num" aria-hidden="true">
                  {numbers[i]}
                </span>
                <span className="compact-row-text">
                  <span className="compact-row-title" dir="auto">
                    {itemTitle(it, op)}
                  </span>
                  {itemSubtitle(it, op) && (
                    <span className="compact-row-meta" dir="auto">
                      {itemSubtitle(it, op)}
                    </span>
                  )}
                </span>
              </>
            );
            return (
              <li key={it.id}>
                {it.kind === 'presentation' && presentation(it.presentationId) ? (
                  <a
                    className="compact-row"
                    href={routeHash({
                      name: 'view',
                      id: it.presentationId,
                      planId: plan.id,
                      itemId: it.id,
                    })}
                  >
                    {text}
                  </a>
                ) : (
                  <div className="compact-row static">{text}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * The Plans tab in P0 (design/28 §2.2; P1's Plans and Plan with readiness replace it): the plans with their date
 * and item count and the one live at the venue marked; a plan's detail lists its items, numbered (the Live
 * now strip above says when it runs). Read-only: plans are made and changed on a computer or an iPad.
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
  return <PlanDetail plan={plan} />;
}
