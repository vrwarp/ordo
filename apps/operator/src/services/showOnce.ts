import { newId, type PlaylistItem } from '@ordo/domain';
import { useLive } from '../state/live.ts';
import { controller } from './controller.ts';

/*
 * "Can we sing that other one?" (design/42 step 8): found, on the screens at once, and then the service goes on from the
 * slide it was at. It is not in the playlist afterwards. A verse is no item at all (passage.ts).
 */

/** On the screens now, over what is there. */
export function showOnce(presentationId: string): void {
  const { state } = useLive.getState();
  if (state.mode !== 'live') return;
  const item: PlaylistItem = { id: newId(), kind: 'presentation', presentationId };
  const after = state.live === undefined ? undefined : state.cues[state.live]?.itemId;
  controller()?.take({ items: [{ item, ...(after ? { after } : {}) }], aside: item.id });
}
