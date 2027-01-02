import type { Media, Plan, Presentation } from '@ordo/domain';
import { memo, useMemo } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { serviceItemCount } from '../../lib/planItems.ts';
import {
  estimatePlanCardHeight,
  extractPlanTiles,
  PLAN_TILE_MIN_WIDTH,
  type PreviewTile,
  tilesOverRunning,
} from '../../lib/planTiles.ts';
import {
  computePlanReadiness,
  isPastServiceDate,
  itemCountLabel,
  serviceDateLabel,
} from '../../lib/plans.ts';
import { useLive } from '../../state/live.ts';
import { useUnsaved } from '../../state/unsaved.ts';
import { SlideThumb } from '../live/SlideThumb.tsx';

export { estimatePlanCardHeight, extractPlanTiles, type PreviewTile };

const NO_MARKS = { live: false, armed: false } as const;

export const PlanCard = memo(function PlanCard({
  plan,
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
  plan: Plan;
  isLive: boolean;
  presentations: readonly Presentation[];
  media: readonly Media[];
  presMap: ReadonlyMap<string, Presentation>;
  mediaMap: ReadonlyMap<string, Media>;
  folderLabel?: string;
  busy?: boolean;
  onOpen: (id: string) => void;
  onDuplicate: (p: Plan) => void;
  onDelete: (p: Plan) => void;
  onMove?: (p: Plan) => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
}) {
  const unsavedItems = useUnsaved((s) => s.items);
  const offlineCheck = useLive((s) => s.offlineChecks[plan.id]);
  const mediaLookup = (id: string) => mediaMap.get(id);

  const tiles = useMemo(
    () => tilesOverRunning(extractPlanTiles(plan, presMap, mediaMap), plan, presMap, mediaMap),
    [plan, presMap, mediaMap],
  );

  const issues = useMemo(
    () => computePlanReadiness(plan, presentations, media, unsavedItems),
    [plan, presentations, media, unsavedItems],
  );

  const past = !isLive && isPastServiceDate(plan.serviceDate);
  const dateText = plan.serviceDate
    ? `${serviceDateLabel(plan.serviceDate)}${plan.serviceTime ? ` · ${plan.serviceTime}` : ''}${past ? ' · past date' : ''}`
    : 'No date';
  const dateTone = past ? 'past' : plan.serviceDate ? 'upcoming' : 'nodate';
  const offlineReady = offlineCheck?.ok === true && offlineCheck.missing.length === 0;
  const offlineMissing = offlineCheck?.ok === true ? offlineCheck.missing.length : 0;

  return (
    <article
      className={`pl-card${isLive ? ' is-live' : ''}`}
      data-plan-card={plan.id}
      draggable={draggable}
      onDragStart={onDragStart}
      onClick={() => onOpen(plan.id)}
      onContextMenu={(e) => {
        openContextMenu(
          e,
          [
            { label: 'Edit plan', onSelect: () => onOpen(plan.id) },
            { label: 'Duplicate', disabled: busy, onSelect: () => onDuplicate(plan) },
            ...(onMove ? [{ label: 'Move to folder…', onSelect: () => onMove(plan) }] : []),
            { kind: 'separator' },
            {
              label: 'Delete…',
              danger: true,
              disabled: isLive,
              onSelect: () => onDelete(plan),
            },
          ],
          { ariaLabel: `${plan.name} plan actions` },
        );
      }}
    >
      <div className="pl-card-header">
        <div className="pl-card-head-main">
          <div className="row" style={{ gap: 9, alignItems: 'center', minWidth: 0 }}>
            {isLive && <span className="dot sm red" role="img" aria-label="Live now" title="Live now" />}
            <span className="pl-card-title ellipsis">{plan.name}</span>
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
              {itemCountLabel(serviceItemCount(plan.items))}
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
            onClick={() => onDuplicate(plan)}
            title="Duplicate, dated next Sunday"
          >
            Duplicate
          </button>
          <button type="button" className="primary small" onClick={() => onOpen(plan.id)}>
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
                  width={PLAN_TILE_MIN_WIDTH}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="pl-card-empty muted small">Empty plan — open to add songs, decks, or media.</div>
        )}
      </div>
    </article>
  );
});
