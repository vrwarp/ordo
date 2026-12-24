import type { Presentation, Slide } from '@ordo/domain';
import { same } from '../../../lib/jsonEqual.ts';
import { cloneSlide } from '../ops.ts';
import { prepareMerge } from '../merge.ts';

/**
 * Two people changed one deck at once (design/31 W4 "Both versions kept"). Pure. `theirs` is on the hub. A slide
 * only one side changed takes that side's version. A slide both changed stays as theirs, and mine is added right
 * after it as a hidden second version named for its author; one they deleted and I changed comes back the same way.
 * Everything else (order, name, sections) merges as Booth's saves do, theirs winning what cannot. Nothing is asked.
 */
export function keepBoth(
  base: Presentation,
  mine: Presentation,
  theirs: Presentation,
  by: string,
): { p: Presentation; second: { n: number; deleted: boolean }[] } {
  const b = slidesOf(base);
  const t = slidesOf(theirs);
  const extra: { slide: Slide; after?: string; deleted: boolean }[] = [];
  let lastKept: string | undefined;
  // Mine with every slide both sides changed set to theirs: what is left merges slide by slide.
  const eased: Presentation = {
    ...mine,
    sections: mine.sections.map((sec) => ({
      ...sec,
      slides: sec.slides.flatMap((s) => {
        const was = b.get(s.id);
        const now = t.get(s.id);
        if (now) lastKept = s.id;
        if (!was || same(s, was)) return [s];
        if (!now) {
          extra.push({ slide: s, after: lastKept, deleted: true });
          return [];
        }
        if (same(now, was) || same(now, s)) return [s];
        extra.push({ slide: s, after: s.id, deleted: false });
        return [now];
      }),
    })),
  };
  const merged = prepareMerge(base, theirs)(eased, true).merged ?? slideMerge(base, eased, theirs);
  if (!extra.length) return { p: merged, second: [] };

  const second: { n: number; deleted: boolean }[] = [];
  let sections = merged.sections;
  for (const x of extra) {
    const copy: Slide = { ...cloneSlide(x.slide), hidden: true, secondOf: { by, of: x.slide.id } };
    let placed = false;
    sections = sections.map((sec) => {
      const i = x.after === undefined ? -1 : sec.slides.findIndex((s) => s.id === x.after);
      if (i < 0 || placed) return sec;
      placed = true;
      return { ...sec, slides: [...sec.slides.slice(0, i + 1), copy, ...sec.slides.slice(i + 1)] };
    });
    if (!placed && sections[0])
      sections = [{ ...sections[0], slides: [copy, ...sections[0].slides] }, ...sections.slice(1)];
    const all = sections.flatMap((s) => s.slides);
    second.push({ n: all.findIndex((s) => s.id === x.after) + 1, deleted: x.deleted });
  }
  return { p: { ...merged, sections }, second };
}

function slidesOf(p: Presentation): Map<string, Slide> {
  const m = new Map<string, Slide>();
  for (const sec of p.sections) for (const s of sec.slides) m.set(s.id, s);
  return m;
}

/** When the decks do not merge (both renamed it, or moved things about): theirs, with my slides put in. */
function slideMerge(base: Presentation, mine: Presentation, theirs: Presentation): Presentation {
  const b = slidesOf(base);
  const m = slidesOf(mine);
  const t = slidesOf(theirs);
  const sections = theirs.sections.map((sec) => ({
    ...sec,
    slides: sec.slides.flatMap((s) => {
      const was = b.get(s.id);
      const my = m.get(s.id);
      if (!my) return was && same(s, was) ? [] : [s];
      return was && same(s, was) ? [my] : [s];
    }),
  }));
  // My new slides, each after the slide it follows in mine.
  for (const sec of mine.sections)
    sec.slides.forEach((s, i) => {
      if (b.has(s.id) || t.has(s.id)) return;
      const prev = sec.slides[i - 1]?.id;
      const home = sections.find((x) => x.slides.some((y) => y.id === prev)) ?? sections[0];
      if (!home) return;
      const at = home.slides.findIndex((y) => y.id === prev);
      home.slides.splice(at + 1, 0, s);
    });
  return { ...theirs, sections };
}
