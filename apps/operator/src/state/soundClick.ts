import type { LiveState } from '@ordo/domain';
import { mediaPlayTarget } from '@ordo/live-state';
import { create } from 'zustand';
import { useLive } from './live.ts';

/**
 * A slide's sound that starts "On click", in a show from Decks (design/31 W5): the first Next on its slide plays it, and
 * the one after that goes on. Booth has a key of its own for it (F8), and its Next goes on at once.
 */

/** When the slide went on whose sound a Next has started: one that has ended waits again, and is not for Next. */
const useTaken = create<{ at?: number }>(() => ({}));

const waits = (s: LiveState, taken: number | undefined): boolean =>
  mediaPlayTarget(s) === 'slideSound' && s.layers.slide.at !== taken;

/** Whether Next plays the slide's sound. */
export function useSoundWaits(): boolean {
  const taken = useTaken((s) => s.at);
  return useLive((s) => waits(s.state, taken));
}

/** A Next was pressed: true when it is the sound's. */
export function takeSoundClick(): boolean {
  const { state } = useLive.getState();
  if (!waits(state, useTaken.getState().at)) return false;
  useTaken.setState({ at: state.layers.slide.at });
  return true;
}
