import type { PlaylistItem } from '@ordo/domain';
import { itemTitle, type ItemWords } from '../lib/playlistItems.ts';
import { Icon, playlistItemIconName } from './Icons.tsx';

/** Over the first tile of each deck, video and picture of a loop (design/37 §5). */
export function LoopEntryHead({ item, op }: { item: PlaylistItem; op: ItemWords }) {
  const p = item.kind === 'presentation' ? op.presentation(item.presentationId) : undefined;
  return (
    <div className="loop-entry-head" data-loop-entry={item.id}>
      <Icon name={playlistItemIconName(item.kind, p?.kind)} size={11} />
      <span className="ellipsis">{itemTitle(item, op)}</span>
    </div>
  );
}
