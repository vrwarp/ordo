import {
  type Cue,
  expandCues,
  isHiddenCue,
  isSkippedCue,
  isTitleSlideId,
  type LiveState,
  nextShownCue,
  prevShownCue,
  type ResolvedPlaylist,
  songTitleSlide,
} from '@ordo/domain';

/*
 * Which cue is live, armed and next (part of the reducer, reduce.ts).
 */

/** The cues of a changed copy of what is live; those of decks nobody has read stay (a held slide has a cue of its own). */
export function changedCues(s: LiveState, next: ResolvedPlaylist): Cue[] {
  return expandCues(next, s.held || !s.resolved ? undefined : { resolved: s.resolved, cues: s.cues });
}

/** The cue that what comes next is counted from: the live one, or the place a deleted one had. */
export const onward = (live: number, s: LiveState): number =>
  s.held?.gone !== undefined ? s.held.gone - 1 : live;

/** Whether the live cue's slide is up, or would be but for hidden words. */
export function slideShown(s: LiveState): boolean {
  return s.live !== undefined && (s.blankText === true || s.layers.slide.content?.cueIndex === s.live);
}

/** The clicks made on the live slide while it has more (design/36); undefined when the next step is another cue. */
export function stepOn(s: LiveState): number | undefined {
  const clicks = s.live === undefined ? undefined : s.cues[s.live]?.clicks;
  if (!clicks || s.black || !slideShown(s)) return undefined;
  const n = s.step?.n ?? 0;
  return n < clicks ? n : undefined;
}

/** Whether Next brings up the live slide's next click rather than another cue. */
export function nextIsStep(s: LiveState): boolean {
  return stepOn(s) !== undefined;
}

/**
 * Whether the operator's GO (to the armed cue) should be the live slide's next click: it has one, and the armed cue
 * is only where Next leads, not one the operator picked. So it is with the parts of a passage that is up.
 */
export function goIsStep(s: LiveState): boolean {
  if (!s.passage && !nextIsStep(s)) return false;
  const after = s.live === undefined ? undefined : onward(s.live, s);
  return s.armed === undefined || s.armed === defaultArmed(s.cues, after, s.back);
}

/**
 * The cue a GO goes to while the operator has picked none: the one after the live cue (a loop counts as one step),
 * or the first shown cue before the first GO.
 */
export function defaultArmed(
  cues: readonly Cue[],
  live: number | undefined,
  back?: LiveState['back'],
): number | undefined {
  return live !== undefined ? nextManualCue(cues, live, back) : nextShownCue(cues, -1);
}

/**
 * The armed cue after a live adjustment (skip, hide, arrange) turned `s.cues` into `cues`. A cue the operator
 * picked (it is not the default of the cues as they were) stays armed, at `at` in the new list, unless the
 * adjustment itself skipped or hid it. Any other armed cue was the default, and is the default again: an item
 * skipped and included again, or a slide hidden and shown again, is where Space goes, as if it had never been
 * left out.
 */
export function rearm(
  s: LiveState,
  cues: readonly Cue[],
  live: number | undefined,
  at: number | undefined = s.armed,
): number | undefined {
  const picked = s.armed !== undefined && s.armed !== defaultArmed(s.cues, s.live, s.back);
  const was = s.armed === undefined ? undefined : s.cues[s.armed];
  const now = at === undefined ? undefined : cues[at];
  const lost = !now || (isSkippedCue(now) && !isSkippedCue(was)) || (isHiddenCue(now) && !isHiddenCue(was));
  return picked && !lost ? at : defaultArmed(cues, live, s.back);
}

/** Whether any active layer or live cursor currently points into playlist item `itemIndex`. */
/** The cues that are up in one layer or another. */
export const shownCues = (s: LiveState): number[] =>
  [
    s.live,
    s.layers.slide.content?.cueIndex,
    s.layers.media.content?.cueIndex,
    s.audio.content?.cueIndex,
  ].filter((i) => i !== undefined);

export function isItemActive(s: LiveState, itemIndex: number): boolean {
  if (s.live !== undefined && s.cues[s.live]?.itemIndex === itemIndex) return true;
  if (s.layers.slide.content && s.cues[s.layers.slide.content.cueIndex]?.itemIndex === itemIndex) return true;
  if (s.layers.media.content && s.cues[s.layers.media.content.cueIndex]?.itemIndex === itemIndex) return true;
  if (s.audio.content && s.cues[s.audio.content.cueIndex]?.itemIndex === itemIndex) return true;
  return false;
}

/**
 * The next cue for manual `next` and auto-arming after `from`.
 * For a loop cue (`autoAdvanceMs !== undefined`), manual navigation treats the whole loop as one step and
 * targets the first non-hidden, non-skipped cue of a later playlist item (`undefined` if the loop is the
 * last item, e.g. a post-service loop). Otherwise returns `nextShownCue(cues, from)`.
 */
export function nextManualCue(
  cues: readonly Cue[],
  from: number,
  back?: LiveState['back'],
): number | undefined {
  const next = cueAfter(cues, from);
  // The last slide of what is shown for once: back to where the service was.
  const out =
    back && cues[from]?.itemId === back.itemId && (next === undefined || cues[next]!.itemId !== back.itemId);
  return out && cues[back.cueIndex] ? back.cueIndex : next;
}

function cueAfter(cues: readonly Cue[], from: number): number | undefined {
  const cur = cues[from];
  if (cur?.autoAdvanceMs !== undefined) {
    for (let i = from + 1; i < cues.length; i++) {
      const c = cues[i]!;
      if (c.itemIndex > cur.itemIndex && !isHiddenCue(c) && !isSkippedCue(c)) return i;
    }
    return undefined;
  }
  return nextShownCue(cues, from);
}

/**
 * The previous cue for manual `prev` from `from`.
 * Treats loop items (`autoAdvanceMs !== undefined`) as a single unit:
 * - From inside a loop, jumps to the previous playlist item (or restarts the loop's first shown slide if first).
 * - Stepping back into a loop lands on the loop's first shown slide instead of its last.
 */
export function prevManualCue(cues: readonly Cue[], from: number): number | undefined {
  const cur = cues[from];
  if (!cur) return undefined;
  let prev: number | undefined;
  if (cur.autoAdvanceMs !== undefined) {
    const firstOfItem = cues.findIndex((c) => c.itemIndex === cur.itemIndex);
    prev = prevShownCue(cues, firstOfItem);
    if (prev === undefined) {
      return cues.find((c) => c.itemIndex === cur.itemIndex && !isHiddenCue(c) && !isSkippedCue(c))?.index;
    }
  } else {
    prev = prevShownCue(cues, from);
    if (prev === undefined) return undefined;
  }
  const prevCue = cues[prev]!;
  if (prevCue.autoAdvanceMs !== undefined) {
    return (
      cues.find((c) => c.itemIndex === prevCue.itemIndex && !isHiddenCue(c) && !isSkippedCue(c))?.index ??
      prev
    );
  }
  return prev;
}

/** Q152: whether a picture row of a slide was made of words a live text fix replaced. */
export function isStale(
  s: Pick<LiveState, 'stalePictures'>,
  r: { presentationId: string; slideId: string; key: string },
): boolean {
  return (s.stalePictures ?? []).some(
    (x) => x.key === r.key && x.slideId === r.slideId && x.presentationId === r.presentationId,
  );
}

/**
 * For loops and slides with a timing: when the live cue should auto-advance and to which cue: the next cue of the item
 * that is not hidden, wrapping within the item (a hidden slide a click showed advances too). Returns null
 * when the live cue does not auto-advance, its layer is not showing it, or every cue of the item is
 * hidden. A video of a loop moves on when it ends (`media.ended`); this is the latest time for it, in case nobody
 * reports that, and there is none while it is paused.
 */
export function autoAdvance(s: LiveState): { dueAt: number; target: number } | null {
  if (s.live === undefined) return null;
  const cue = s.cues[s.live];
  if (!cue?.autoAdvanceMs && !cue?.advanceMs) return null;
  if (cue.kind === 'media') {
    const m = s.layers.media.content;
    if (!m || m.cueIndex !== s.live || m.state !== 'playing' || !cue.autoAdvanceMs) return null;
    const target = nextInLoop(s, cue);
    return target === undefined ? null : { dueAt: m.startedAt + cue.autoAdvanceMs, target };
  }
  const slide = s.layers.slide.content;
  if (!slide || slide.cueIndex !== s.live) return null;
  if (!cue.autoAdvanceMs) {
    // A slide's own timing outside a loop (design/36): on to the item's next slide, once its clicks are made and what
    // the last one started has ended; the item's last slide stays.
    if (stepOn(s) !== undefined) return null;
    const target = nextShownCue(s.cues, onward(s.live, s));
    if (target === undefined || s.cues[target]!.itemIndex !== cue.itemIndex) return null;
    const played = s.step ? s.step.at + (cue.stepMs?.[s.step.n] ?? 0) : 0;
    return { dueAt: Math.max(s.layers.slide.at + cue.advanceMs!, played), target };
  }
  const target = nextInLoop(s, cue);
  return target === undefined ? null : { dueAt: s.layers.slide.at + cue.autoAdvanceMs, target };
}

/** The cue after `cue` in its loop: the next that is not hidden, from the start again after the last; itself when alone. */
export function nextInLoop(s: LiveState, cue: Cue): number | undefined {
  const sameItem = s.cues.filter((c) => c.itemIndex === cue.itemIndex);
  const pos = sameItem.findIndex((c) => c.index === cue.index);
  for (let k = 1; k <= sameItem.length; k++) {
    const c = sameItem[(pos + k) % sameItem.length]!;
    if (!isHiddenCue(c)) return c.index;
  }
  return undefined;
}

/** The cue that is live, if any. */
export function liveCue(s: LiveState): Cue | undefined {
  return s.live === undefined ? undefined : s.cues[s.live];
}

/** Resolve a cue's slide object from the resolved playlist. */
export function slideFor(s: LiveState, presentationId: string, slideId: string) {
  const p = s.resolved?.presentations[presentationId];
  if (!p) return undefined;
  for (const sec of p.sections) for (const sl of sec.slides) if (sl.id === slideId) return sl;
  if (p.kind === 'song' && p.meta?.titleSlide && isTitleSlideId(slideId)) return songTitleSlide(p);
  return undefined;
}
