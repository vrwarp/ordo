import { arrangementFor, type Presentation } from '@ordo/domain';
import { useState } from 'react';
import { moveItem, parseArrangement } from '../lib/arrangement.ts';
import { type OrderStep, OrderStrip } from './OrderStrip.tsx';

/**
 * Compact horizontal section-order strip for song items (ADR 0015 / design/28 §3.5).
 * Edits write to `PlaylistItem.sections` (per-service override) without polluting the shared song.
 * Whoever shows it owns the button that opens and closes it.
 */
export function InlineArrangementStrip({
  presentation,
  arrangementId,
  sectionsOverride,
  extra = [],
  locked,
  onChangeSections,
  onPromoteToSong,
}: {
  presentation: Presentation;
  arrangementId?: string;
  sectionsOverride?: readonly string[];
  extra?: readonly { id: string; label: string; short: string }[];
  /** The order only shows: the item is on air, or its playlist is. */
  locked?: boolean;
  onChangeSections: (sections: string[] | null) => void;
  onPromoteToSong?: (sectionIds: string[]) => void;
}) {
  const baseArr = arrangementFor(presentation, arrangementId);
  const activeIds = sectionsOverride ?? baseArr.sectionIds;
  // What only this plan has for the band is moved and taken out like the others (prd/16 PLAN-6).
  const all = [...presentation.sections, ...extra];
  const byId = new Map(all.map((s) => [s.id, s]));
  const sectionById = new Map(presentation.sections.map((s) => [s.id, s]));
  const validIds = activeIds.filter((id) => byId.has(id));
  const isCustom = sectionsOverride !== undefined;
  const canEdit = !locked;
  const [wrong, setWrong] = useState('');

  const seen = new Map<string, number>();
  const steps: OrderStep[] = validIds.map((id) => {
    const sec = byId.get(id)!;
    const occ = seen.get(id) ?? 0;
    seen.set(id, occ + 1);
    return {
      key: `${id}#${occ}`,
      id,
      short: sec.short || sec.label,
      label: sec.label,
      color: sectionById.get(id)?.color,
      removable: validIds.length > 1,
    };
  });

  const currentText = steps.map((s) => s.short).join(' ');
  const available = all.map((s) => ({ id: s.id, short: s.short || s.label, label: s.label }));

  return (
    <OrderStrip
      surface="bar"
      group={`inline-arr-${presentation.id}`}
      steps={steps}
      available={available}
      disabled={!canEdit}
      onMove={(from, to) => onChangeSections(moveItem(validIds, from, to))}
      onRemove={(idx) => onChangeSections(validIds.filter((_, i) => i !== idx))}
      onAdd={(id) => onChangeSections([...validIds, id])}
      textEditor={
        canEdit
          ? {
              value: currentText,
              error: wrong,
              ariaLabel: 'Order',
              title: `Sections: ${available.map((s) => s.short).join(', ')}`,
              onCommit: (text) => {
                const parsed = parseArrangement(text, {
                  sections: all.map((s) => ({ id: s.id, label: s.label, short: s.short, slides: [] })),
                });
                if (parsed.unknown.length) {
                  setWrong(
                    `This song has no ${parsed.unknown.join(', ')}. It has ${available.map((s) => s.short).join(', ')}.`,
                  );
                  return false;
                }
                setWrong('');
                if (parsed.sectionIds.length && parsed.sectionIds.join(',') !== validIds.join(',')) {
                  onChangeSections(parsed.sectionIds);
                }
                return true;
              },
              onCancel: () => setWrong(''),
            }
          : undefined
      }
      trailing={
        isCustom ? (
          <>
            <span className="tag amber xs">Custom order</span>
            {canEdit && (
              <button
                type="button"
                className="ghost small"
                style={{ fontSize: 11 }}
                onClick={() => onChangeSections(null)}
                title="Reset to the song’s arrangement"
              >
                Reset
              </button>
            )}
            {canEdit && onPromoteToSong && (
              <button
                type="button"
                className="ghost small"
                style={{ fontSize: 11 }}
                onClick={() => onPromoteToSong(validIds)}
                title="Save this section order as a reusable arrangement on the song"
              >
                Save to song…
              </button>
            )}
          </>
        ) : undefined
      }
    />
  );
}
