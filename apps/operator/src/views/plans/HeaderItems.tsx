import { type Cue, type Plan, type PlanItem, runningBackgrounds } from '@ordo/domain';
import { useMemo } from 'react';
import type { MissingDeck } from '../../lib/leftOut.ts';
import { itemNumbers, itemsUnderHeader } from '../../lib/planItems.ts';
import { useLibrary } from '../../state/library.ts';
import { useUi } from '../../state/ui.ts';
import { PlanItemSection, slideOfCue } from '../live/SlideGrid.tsx';
import type { ThumbMarks } from '../live/SlideThumb.tsx';
import { previewPlan } from '../live/useOperatorPlan.ts';

const nothing = () => {};
const marksFor = (c: Cue): ThumbMarks => ({
  live: false,
  armed: false,
  ...(c.clicks && { clicks: { of: c.clicks } }),
});

/** The part of the plan under one header, as the Live page shows it before the service. */
export function HeaderItems(props: {
  plan: Plan;
  headerId: string;
  missing?: (deck: string) => MissingDeck | undefined;
  onChange: (itemId: string, fn: (it: PlanItem) => PlanItem) => void;
  onOpen: (itemId: string) => void;
}) {
  const { plan, headerId, missing } = props;
  const lib = useLibrary((s) => s.data);
  const thumbSize = useUi((s) => s.thumbSize);
  const op = useMemo(() => previewPlan(plan, lib, missing), [plan, lib, missing]);
  const numbers = useMemo(() => itemNumbers(plan.items), [plan.items]);
  const behind = useMemo(() => runningBackgrounds(op.cues, op.media, plan.items), [op, plan.items]);
  const under = itemsUnderHeader(plan.items, headerId);
  return (
    <div data-header-items>
      {under.length === 0 && <div className="muted small">Nothing under this header yet.</div>}
      {under.map(({ item, index }) => (
        <PlanItemSection
          key={item.id}
          item={item}
          itemIndex={index}
          number={numbers[index]}
          op={op}
          cues={op.cues.filter((c) => c.itemIndex === index)}
          behind={behind}
          liveHere={false}
          clickToGo={false}
          thumbSize={thumbSize}
          isLiveItem={false}
          isLooping={false}
          isActiveItem={false}
          slideOf={(c) => slideOfCue(op, c)}
          marksFor={marksFor}
          onClick={nothing}
          onDouble={() => props.onOpen(item.id)}
          onOpen={() => props.onOpen(item.id)}
          onUpdatePreviewItem={(fn) => props.onChange(item.id, fn)}
          onArrangeOpenChange={nothing}
          onStartHotfix={nothing}
        />
      ))}
    </div>
  );
}
