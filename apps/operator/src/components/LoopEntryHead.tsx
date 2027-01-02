import type { PlanItem } from '@ordo/domain';
import { itemTitle, type ItemWords } from '../lib/planItems.ts';
import { Icon, planItemIconName } from './Icons.tsx';

/** Over the first tile of each deck, video and picture of a loop (design/37 §5). */
export function LoopEntryHead({ item, op }: { item: PlanItem; op: ItemWords }) {
  const p = item.kind === 'presentation' ? op.presentation(item.presentationId) : undefined;
  return (
    <div className="loop-entry-head" data-loop-entry={item.id}>
      <Icon name={planItemIconName(item.kind, p?.kind)} size={11} />
      <span className="ellipsis">{itemTitle(item, op)}</span>
    </div>
  );
}
