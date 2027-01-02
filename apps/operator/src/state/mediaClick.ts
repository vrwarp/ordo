import type { LiveState } from '@ordo/domain';
import { mediaPlayTarget, nextIsStep } from '@ordo/live-state';
import { create } from 'zustand';
import { useLive } from './live.ts';

/**
 * A slide's video or sound that starts "On click", in a show from Decks (design/31 W5). Next makes the slide's own clicks
 * first, in their order (a video may come up with one), then plays what waits, the video before the sound, and goes on
 * after that. Booth has a key of its own for it (F8), and its Next goes on at once.
 */
type Waits = 'video' | 'sound';

/**
 * What was played, and when the slide it is on came up (`layers.slide.at`): a sound that has ended waits for F8 again, and
 * is not for Next.
 */
const useTaken = create<{ at?: number; video?: true; sound?: true }>(() => ({}));

/** Its volume when muted (domain `MUTED_DB`): a press that plays it would seem to do nothing. */
const SILENT_DB = -100;

/** What Next plays now. A file that was not ready when the show began is in no cue, and nothing waits for it. */
export function nextPlays(s: LiveState, taken: ReturnType<typeof useTaken.getState>): Waits | undefined {
  const cue = s.live === undefined ? undefined : s.cues[s.live];
  if (!cue || nextIsStep(s)) return undefined;
  const now = taken.at === s.layers.slide.at ? taken : {};
  const target = mediaPlayTarget(s);
  const m = s.layers.media.content;
  if (target === 'video')
    return cue.mediaStart === 'click' && m?.objectId && m.state === 'paused' && !m.positionMs && !now.video
      ? 'video'
      : undefined;
  return target === 'slideSound' && !now.sound && (cue.slideAudio?.gainDb ?? 0) > SILENT_DB
    ? 'sound'
    : undefined;
}

/** What Next plays, for the presenter view to say. */
export function useNextPlays(): Waits | undefined {
  const taken = useTaken();
  return useLive((s) => nextPlays(s.state, taken));
}

/** A Next was pressed: what it is for, when it is not for going on. */
export function takeMediaClick(): Waits | undefined {
  const { state } = useLive.getState();
  const what = nextPlays(state, useTaken.getState());
  if (what) taken(state, what);
  return what;
}

/** F8 was pressed: a Next after it does not play the same again. */
export function notePlayed(): void {
  const { state } = useLive.getState();
  const target = mediaPlayTarget(state);
  if (target === 'video') taken(state, 'video');
  else if (target === 'slideSound') taken(state, 'sound');
}

function taken(s: LiveState, what: Waits): void {
  const { at } = s.layers.slide;
  useTaken.setState((was) => ({ ...(was.at === at ? was : {}), at, [what]: true }), true);
}
