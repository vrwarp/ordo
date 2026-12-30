import { expandCues, isHiddenCue, type LiveState, nextShownCue, type ResolvedPlaylist } from '@ordo/domain';
import { settleTextEdits } from './textEdits.ts';
import { carry, follower } from './carry.ts';
import { nextManualCue, onward } from './cues.ts';
import { retimed, stageTimersOf } from './stageTimers.ts';
import { goTo } from './goTo.ts';

/*
 * The running service takes a newer version of its playlist (part of the reducer, reduce.ts).
 */

/** **Update show**: `resolved` is a newer version of what is live (carry.ts). */
export function takeNewer(s: LiveState, resolved: ResolvedPlaylist, at: number, aside?: string): LiveState {
  if (s.mode !== 'live' || s.resolved?.manifestId === resolved.manifestId) return s;
  // Whoever made `resolved` made the fixes that were waiting in it. A deck that is another version now has none.
  const { pendingTextEdits: _p, fixedTexts: _f, stalePictures: _s, ...rest } = s;
  const { fixedTexts, stalePictures } = settleTextEdits(s, true);
  const fixed = fixedTexts?.filter(
    ({ presentationId: id }) =>
      !!s.resolved?.presentations[id] && s.resolved.presentations[id].rev === resolved.presentations[id]?.rev,
  );
  const kept: LiveState = {
    ...rest,
    ...(fixed?.length ? { fixedTexts: fixed } : {}),
    ...(stalePictures ? { stalePictures } : {}),
  };
  if (s.live === undefined) {
    const cues = expandCues(resolved);
    const out = { ...kept, resolved, cues, armed: nextShownCue(cues, -1) };
    return aside ? shownForOnce(out, aside, undefined, at) : out;
  }
  const next = carry(kept, resolved, at);
  if (next?.live === undefined) return s;
  const to = s.back && follower(s.cues, next.cues)(s.back.cueIndex);
  const { back: _b, ...out } = next;
  const back = s.back && to !== undefined ? { back: { ...s.back, cueIndex: to } } : {};
  const armed = armedStill(s, next) ?? nextManualCue(next.cues, onward(next.live, next), back.back);
  const now = retimed(s, { ...out, ...back, armed }, at);
  if (!aside) return now;
  // Another one while one is up: afterwards the service goes on where it was before the first.
  const from = now.back && now.cues[next.live]?.itemId === now.back.itemId ? now.back.cueIndex : undefined;
  return shownForOnce(now, aside, from ?? next.held?.gone ?? next.live, at);
}

/** Item `aside` goes on the screens, and after it comes cue `to`. */
function shownForOnce(s: LiveState, aside: string, to: number | undefined, at: number): LiveState {
  const first = s.cues.find((c) => c.itemId === aside && !isHiddenCue(c));
  if (!first) return s;
  const shown = goTo(s, first.index, at);
  const own = s.resolved?.playlist.items[first.itemIndex];
  // What is up for once leaves the speaker's timer as it is, unless it has one of its own.
  const out = own && 'stageTimer' in own && own.stageTimer ? shown : { ...shown, ...stageTimersOf(s) };
  if (to === undefined) return out;
  const back = { itemId: aside, cueIndex: Math.min(to, out.cues.length - 1) };
  return { ...out, back, armed: nextManualCue(out.cues, first.index, back) };
}

/** The cue somebody armed on purpose, where it is now; undefined: only what Next leads to was armed, or it is gone. */
function armedStill(was: LiveState, now: LiveState): number | undefined {
  if (was.armed === undefined || was.live === undefined) return undefined;
  if (was.armed === nextManualCue(was.cues, onward(was.live, was), was.back)) return undefined;
  const at = follower(was.cues, expandCues(now.resolved!))(was.armed);
  return at === undefined || isHiddenCue(now.cues[at]) ? undefined : at;
}
