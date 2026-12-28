import type { Cue, LiveState } from '@ordo/domain';

/** What is shown for once now, and where the service goes on after it. */
export function shownOnce(s: LiveState): { item: string; back: Cue } | undefined {
  const back = s.back && s.cues[s.back.cueIndex];
  const cue = s.live === undefined ? undefined : s.cues[s.live];
  return back && cue?.itemId === s.back?.itemId ? { item: s.back!.itemId, back } : undefined;
}
