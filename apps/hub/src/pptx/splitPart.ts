/**
 * 0.16.0 HD-4 (`PPTX_SPLIT_ON`): which part of a deck over 2,000 slides one run imports (`NativeImport.partWant`).
 */
import { MAX_LISTED, MAX_SLIDES, splitParts } from '@ordo/pptx-scene/deck.ts';

export type DeckPart = { from: number; to: number; k: number; n: number };

/** A part's "Title (part k of n)" suffix, as `splitParts` writes it. */
const PART_TITLE = /\(part (\d+) of (\d+)\)\s*$/;

/**
 * The part a run of a deck listing `count` slides imports, the parts it queues and the title it saves under.
 * - `given` (the payload's or the resume point's part): that part, nothing queued.
 * - `rebuild` (a re-import of a stored part: Re-import, Reset slide, the HD-5 finish job): the part its stored
 *   slides came from (their deck `indexes`), else the one its title names, else part 1; never queues the others and
 *   keeps the stored title.
 * - Otherwise (a first import): part 1, the others queued once, titled "Title (part 1 of n)".
 */
export function planPart(
  count: number,
  title: string,
  given: DeckPart | undefined,
  rebuild?: { indexes: readonly number[] },
): { part: DeckPart; queue: DeckPart[]; title: string } {
  const parts = splitParts(count, title);
  const window = (p: (typeof parts)[number]): DeckPart => ({ from: p.from, to: p.to, k: p.k, n: p.n });
  if (given) return { part: given, queue: [], title: rebuild ? title : (parts[given.k - 1]?.title ?? title) };
  if (rebuild) {
    const lo = rebuild.indexes.length ? Math.min(...rebuild.indexes) : -1;
    let hit = parts.find((p) => lo >= p.from && lo < p.to);
    if (!hit) {
      const m = PART_TITLE.exec(title);
      if (m && Number(m[2]) === parts.length) hit = parts[Number(m[1]) - 1];
    }
    return { part: window(hit ?? parts[0]!), queue: [], title };
  }
  return { part: window(parts[0]!), queue: parts.slice(1).map(window), title: parts[0]!.title };
}

/**
 * The window of listed slides a run of a split deck scans before it knows how many slides the deck lists (the scan is
 * the first pool call; `planPart` runs on its answer). It is the window `planPart` then picks: the given part, a
 * rebuild's part from its stored slides' deck indexes (else its title), else part 1. A deck of 2,000 or fewer reads
 * [0, 2,000), which is the whole deck.
 */
export function scanWindow(
  given: DeckPart | undefined,
  title: string,
  rebuild?: { indexes: readonly number[] },
): { from: number; to: number } {
  if (given) return { from: given.from, to: given.to };
  let k = 1;
  if (rebuild) {
    const lo = rebuild.indexes.length ? Math.min(...rebuild.indexes) : -1;
    if (lo >= 0) k = Math.floor(lo / MAX_SLIDES) + 1;
    else {
      const m = PART_TITLE.exec(title);
      if (m && Number(m[1]) >= 1 && Number(m[1]) <= Number(m[2])) k = Number(m[1]);
    }
  }
  const from = Math.min((k - 1) * MAX_SLIDES, MAX_LISTED - MAX_SLIDES);
  return { from, to: from + MAX_SLIDES };
}

/**
 * What a part of a split deck may take of a budget the whole import has (pictures, clips, spill bytes): the budget less
 * what the parts before it take, each at most what was left for it (`earlier`: their own need, in part order). A part
 * whose pictures are concentrated in its own window keeps all the one import would have kept, and the parts together
 * never take more than the one import (review imp-d1-split-share: a fixed share by slide count left pictures out while
 * most of the budget went unused). Part 1 (and a deck of one part) keeps the whole budget, as 0.15.0's import of the
 * first 2,000 slides did; when the deck needs more than the budget, the earlier slides keep theirs, as there.
 */
export function partShare(budget: number, earlier: readonly number[]): number {
  let left = Math.max(0, budget);
  for (const need of earlier) left -= Math.min(Math.max(0, need), left);
  return left;
}
