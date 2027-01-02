import type { Presentation, Slide, SlideObject } from '@ordo/domain';
import { contrastRatio } from '../../../components/colorMath.ts';
import { deckColorCounts } from '../../../components/deckSwatches.ts';
import { setChartFollow } from '../store/charts.ts';
import { insertBackground, insertColours } from '../shapeInsert.ts';
import { inColours } from './chart.ts';
import { fitCharts } from './chartFit.ts';
import { onSomething } from './readableText.ts';
import { userLockOf } from './userLock.ts';

/*
 * The charts made in ordo after the deck's theme or a slide's background changed, in the same step: the colours ordo
 * gave them, and their words and lines, are those a new chart would get there. Colours someone chose stay, and an
 * imported chart is left as its file has it.
 */

const made = (o: SlideObject) =>
  o.type === 'shape' &&
  !!o.chart &&
  !o.locked &&
  (o.origin?.src ?? 'ordo') === 'ordo' &&
  userLockOf(o) !== 'all';

/** The deck without its charts: what a new chart takes its colour from is its words, not another chart. */
const bare = (p: Presentation): Presentation => ({
  ...p,
  sections: p.sections.map((sec) => ({
    ...sec,
    slides: sec.slides.map((s) =>
      s.objects.some(made) ? { ...s, objects: s.objects.filter((o) => !made(o)) } : s,
    ),
  })),
});

/**
 * `next` with its charts in the colours of its theme; of slides `only`, where given, and there only
 * where its words or its first colour could not be seen any more.
 */
export function chartsInTheme(next: Presentation, only?: (s: Slide) => boolean): Presentation {
  if (!next.sections.some((sec) => sec.slides.some((s) => (only?.(s) ?? true) && s.objects.some(made))))
    return next;
  const colours = deckColorCounts(bare(next));
  const one = (s: Slide): Slide => {
    if (!s.objects.some(made) || (only && !only(s))) return s;
    const bg = insertBackground(next, s);
    const c = insertColours(colours, bg);
    let changed = false;
    const objects = s.objects.map((o) => {
      if (o.type !== 'shape' || !o.chart || !made(o) || onSomething(s, o)) return o;
      const d = o.chart;
      // On a picture nothing tells which words could be read: they stay, and its background is no theme's.
      if (only && bg.kind === 'media') return o;
      const on = bg.kind === 'solid' ? [bg.color] : bg.kind === 'gradient' ? bg.stops : [];
      const first = d.fills.find((f) => f.color.a >= 0.9 && f.was === undefined)?.color;
      const ink = d.texts[0]?.color;
      const seen =
        !!first &&
        ink?.r === c.ink.r &&
        ink.g === c.ink.g &&
        ink.b === c.ink.b &&
        on.every((x) => contrastRatio(first, x) >= 3);
      const chart = inColours(d, c, !only || !seen);
      if (chart === d) return o;
      changed = true;
      return { ...o, chart };
    });
    return changed ? { ...s, objects } : s;
  };
  return {
    ...next,
    sections: next.sections.map((sec) => {
      const slides = sec.slides.map(one);
      return slides.some((s, i) => s !== sec.slides[i]) ? { ...sec, slides } : sec;
    }),
  };
}

/** What an edit brings with it for the charts made in ordo: another theme, another background, other names or sizes. */
export function chartsAfter(was: Presentation, next: Presentation): Presentation {
  if (was.sections === next.sections) return next;
  if (next.kind === 'song') return fitCharts(was, next);
  if (next.meta.look && JSON.stringify(was.meta.look) !== JSON.stringify(next.meta.look))
    return fitCharts(was, chartsInTheme(next));
  const old = new Map(was.sections.flatMap((sec) => sec.slides).map((s) => [s.id, s]));
  const painted = (s: Slide) => {
    const o = old.get(s.id);
    return (
      !!o && o !== s && JSON.stringify(insertBackground(was, o)) !== JSON.stringify(insertBackground(next, s))
    );
  };
  return fitCharts(was, chartsInTheme(next, painted));
}
setChartFollow(chartsAfter);
