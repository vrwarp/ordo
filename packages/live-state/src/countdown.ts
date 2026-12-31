import { type Cue, type LiveState, nextCountdownTurn } from '@ordo/domain';
import { triggerCountdown } from './triggers.ts';

/*
 * The countdown over a loop, and its turn (part of the reducer, reduce.ts).
 */

/** What a state that starts afresh keeps: which drawing the last countdown had. */
export const turnOf = (s: LiveState): Pick<LiveState, 'countdownTurn'> =>
  s.countdownTurn === undefined ? {} : { countdownTurn: s.countdownTurn };

/** `s` with the next drawing, where the background that comes up is a drawn countdown. */
export const countdownUp = (s: LiveState, mediaId: string, at: number): LiveState =>
  s.resolved?.media[mediaId]?.countdown ? { ...s, countdownTurn: nextCountdownTurn(s.countdownTurn, at) } : s;

/** Whether the background on the screens is a drawn countdown timer (design/38). */
export const onCountdown = (s: LiveState): boolean => {
  const id = s.layers.background.content?.mediaId;
  return !!id && !!s.resolved?.media[id]?.countdown;
};

export function shouldAutoClearCountdown(
  s: LiveState,
  nextCue: Cue,
  activeTimerId: string | undefined,
): boolean {
  if (!activeTimerId || s.live === undefined) return false;
  const prevCue = s.cues[s.live];
  if (!prevCue || prevCue.itemId === nextCue.itemId) return false;
  // A section's lasts as long as the section (`triggersAt`).
  if (triggerCountdown(s, activeTimerId)) return false;
  // Across a trigger row: that of the item before it is over with it.
  if (prevCue.kind === 'trigger')
    return s.cues.some(
      (c) => c.kind !== 'timer' && c.timerId === activeTimerId && c.itemId !== nextCue.itemId,
    );
  if (prevCue.kind === 'timer') return false;
  const prevItemStartedIt = s.cues.some(
    (c) => c.itemId === prevCue.itemId && c.kind !== 'timer' && c.timerId === activeTimerId,
  );
  if (prevItemStartedIt) return true;
  return prevCue.autoAdvanceMs !== undefined && nextCue.autoAdvanceMs === undefined;
}
