import type { Cue } from '@ordo/domain';

/** What was on when Follow live last looked. */
export type Followed = { cues: readonly Cue[]; live: number | undefined };

const sameSlide = (a: Cue | undefined, b: Cue | undefined) =>
  !!a && !!b && a.itemId === b.itemId && a.entryId === b.entryId && a.slideId === b.slideId;

/**
 * Whether what is on changed because someone went on (GO, Next), and not because a song got another order: then the
 * list of cues is new and the same slide stays up, maybe at another place. Follow live leaves an open order alone only
 * in the second case.
 */
export function wentOn(was: Followed, now: Followed): boolean {
  if (now.live === undefined) return false;
  if (was.cues === now.cues) return was.live !== now.live;
  const before = was.live === undefined ? undefined : was.cues[was.live];
  return !sameSlide(before, now.cues[now.live]);
}
