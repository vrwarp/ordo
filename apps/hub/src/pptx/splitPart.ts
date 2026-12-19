/**
 * 0.16.0 HD-4 (`PPTX_SPLIT_ON`): which part of a deck over 2,000 slides one run imports (`NativeImport.partWant`).
 */
import { splitParts } from '@ordo/pptx-scene/deck.ts';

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
