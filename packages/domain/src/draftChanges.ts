import type { Presentation, Slide } from './schemas.ts';

/** A slide a draft changes: `was` in the version it was made from, `now` in the draft; one of them only: new or gone. */
export type SlideChange = {
  id: string;
  was?: Slide;
  now?: Slide /** Its place in the deck that has it, from 1. */;
  n: number;
};

const slidesOf = (p: Presentation): Slide[] => p.sections.flatMap((s) => s.slides);

/**
 * What a draft (design/28 §17.4) does to the deck it was made from, slide by slide in the draft's order, the slides it
 * takes away last. `moved`: slides both have stand in another order.
 */
export function draftChanges(
  base: Presentation,
  draft: Presentation,
): { slides: SlideChange[]; moved: boolean; renamed: boolean } {
  const before = slidesOf(base);
  const after = slidesOf(draft);
  const was = new Map(before.map((s) => [s.id, s]));
  const kept = new Set(after.map((s) => s.id));
  const slides: SlideChange[] = [];
  after.forEach((now, i) => {
    const old = was.get(now.id);
    if (!old) slides.push({ id: now.id, now, n: i + 1 });
    else if (old !== now && JSON.stringify(old) !== JSON.stringify(now))
      slides.push({ id: now.id, was: old, now, n: i + 1 });
  });
  before.forEach((s, i) => {
    if (!kept.has(s.id)) slides.push({ id: s.id, was: s, n: i + 1 });
  });
  const order = before.filter((s) => kept.has(s.id));
  const now = after.filter((s) => was.has(s.id));
  return { slides, moved: order.some((s, i) => now[i]?.id !== s.id), renamed: base.title !== draft.title };
}
