import type { CountdownSpec, Slide } from '@ordo/domain';
import { create } from 'zustand';
import { useLibrary } from '../../state/library.ts';

/**
 * A slide's drawn countdown is chosen as an object is, though it is none (design/38): it fills the slide behind them.
 * The slide whose countdown is chosen, or none.
 */
export const useCountdownPick = create<{ slideId?: string }>(() => ({}));

export const pickCountdown = (slideId: string | undefined): void => useCountdownPick.setState({ slideId });

/** The countdown that fills a slide. */
export function useSlideCountdown(
  slide: Pick<Slide, 'backgroundMediaId'> | undefined,
): CountdownSpec | undefined {
  const id = slide?.backgroundMediaId;
  return useLibrary((s) => (id ? s.data.media.find((m) => m.id === id)?.countdown : undefined));
}
