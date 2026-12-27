import { copiedItem, type LoopItem, type Playlist } from '@ordo/domain';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { loopName, loopSubtitle } from '../../lib/loops.ts';
import type { ItemWords } from '../../lib/playlistItems.ts';

/** "Copy a loop from another playlist…": the loops there are, latest services first (design/37 §5). */
export function CopyLoopDialog({
  loops,
  op,
  onCopy,
  onClose,
}: {
  loops: readonly { playlist: Playlist; loop: LoopItem }[];
  op: ItemWords;
  onCopy: (loop: LoopItem) => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="Copy a loop from another playlist" onClose={onClose}>
      <div className="col" style={{ gap: 4 }} data-copy-loop>
        {loops.map(({ playlist, loop }) => (
          <button
            key={`${playlist.id} ${loop.id}`}
            type="button"
            className="ghost loop-pick"
            onClick={() => onCopy(copiedItem(loop))}
          >
            <Icon name="loop" size={13} />
            <span className="col grow" style={{ gap: 0, minWidth: 0, alignItems: 'flex-start' }}>
              <span className="ellipsis">{loopName(loop, op)}</span>
              <span className="muted small ellipsis">
                {playlist.name || 'Untitled'} · {loopSubtitle(loop, op)}
              </span>
            </span>
          </button>
        ))}
        <span className="muted small">The copy is this playlist’s own: changing it changes no other.</span>
      </div>
    </Dialog>
  );
}
