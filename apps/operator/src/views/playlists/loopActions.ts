import type { PlaylistItem } from '@ordo/domain';
import { confirmDialog } from '../../components/Confirm.tsx';
import type { ContextMenuEntry } from '../../components/ContextMenu.tsx';
import type { ItemWords } from '../../lib/playlistItems.ts';
import { LOOP_HOLDS, loopable, lostWithLoop, playAsLoop, playByHand, type Refused } from '../../lib/loops.ts';
import { toast } from '../../state/toasts.ts';

/** "Play as a loop" for a deck, a video or a picture, and back for a loop with one thing in it (design/37 §5). */
export function loopMenu(
  it: PlaylistItem,
  op: ItemWords,
  change: (it: PlaylistItem) => void,
  disabled = false,
): (ContextMenuEntry & { label: string; onSelect: () => void })[] {
  if (it.kind === 'loop') {
    const alone = playByHand(it);
    if (!alone) return [];
    return [
      {
        label: 'Play by hand',
        disabled,
        onSelect: () =>
          void (async () => {
            const lost = lostWithLoop(it);
            if (
              lost &&
              !(await confirmDialog(
                'Play by hand?',
                `Only a loop has them: ${lost} will be gone.`,
                'Play by hand',
              ))
            )
              return;
            change(alone);
          })(),
      },
    ];
  }
  const loop = loopable(it, op) ? playAsLoop(it) : undefined;
  return loop ? [{ label: 'Play as a loop', disabled, onSelect: () => change(loop) }] : [];
}

/** Says why something did not go into a loop. */
export function sayRefused(refused: Refused | undefined): void {
  if (refused === 'kind') toast(`${LOOP_HOLDS} The rest is under it.`, 'warn');
  if (refused === 'full') toast('This loop is full. The rest is under it.', 'warn');
}
