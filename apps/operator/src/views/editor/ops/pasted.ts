import {
  backgroundOf,
  EVERY_LAYOUT,
  FULL_PICTURE,
  isLayoutPart,
  isPictureFrame,
  newId,
  type Presentation,
  type Slide,
  type SlideObject,
} from '@ordo/domain';
import {
  followLayouts,
  nextLayout,
  onBackgroundOf,
  sameBackground,
  slideOf,
  updateLayout,
  withLayouts,
} from './layouts.ts';

/**
 * What was pasted on the slides one by one where the master is for it (design/50 §4.3): the same bar, logo or background on most
 * slides, and not on one that somebody adds. "Save as template" offers to put it on "Every slide".
 */
export type Pasted = {
  key: string;
  /** On how many of the deck's slides it is. */
  on: number;
  of: number;
  background: boolean;
  /** It alone, to show. */
  picture: Slide;
};

/** What an object looks like and where it is, whatever it is called. */
function keyOf(o: SlideObject): string {
  const { id: _i, origin: _o, ...rest } = o;
  return JSON.stringify(rest, sorted);
}
const sorted = (_k: string, v: unknown): unknown =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
    : v;

/** Shapes and pictures that were put on a slide by hand: words are the slide's own, and a box to fill in and what is drawn for it are the layout's. */
const byHand = (s: Slide): SlideObject[] => {
  const back = backgroundOf(s);
  return s.objects.filter(
    (o) => o.type !== 'text' && !o.origin?.ph && !isPictureFrame(o) && !isLayoutPart(o) && !back.includes(o),
  );
};

const counted = (p: Presentation): Slide[] =>
  p.sections.flatMap((x) => x.slides).filter((s) => !s.secondOf && !s.prerender);
const most = (n: number, of: number) => n >= 3 && n > of / 2;

export function pastedOn(p: Presentation): Pasted[] {
  const slides = counted(p);
  const of = slides.length;
  if (of < 3) return [];
  const out: Pasted[] = [];
  // The dark ground of a full-screen image is that layout's, whatever the others are on.
  const own = (s: Slide) => s.layout === FULL_PICTURE;
  const fresh = slideOf(withLayouts(p), nextLayout(p, slides.findLast((s) => !own(s)) ?? slides.at(-1)));
  const has = (s: Slide) => !own(s) && (backgroundOf(s).length > 0 || !!s.backgroundMediaId);
  const groups: Slide[][] = [];
  for (const s of slides) {
    if (!has(s)) continue;
    const g = groups.find(([x]) => sameBackground(x!, s));
    if (g) g.push(s);
    else groups.push([s]);
  }
  const back = groups.sort((a, b) => b.length - a.length)[0];
  if (back && most(back.length, of) && !sameBackground(back[0]!, fresh))
    out.push({
      key: 'background',
      on: back.length,
      of,
      background: true,
      picture: onBackgroundOf({ id: 'pasted-background', objects: [] }, back[0]!),
    });
  const onLayouts = new Set((p.meta.layouts ?? []).flatMap((l) => l.slide.objects.map(keyOf)));
  // Each thing with the slides it is on; those that are on the same slides go together, as the parts of one drawing.
  const where = new Map<string, { o: SlideObject; on: Set<string> }>();
  for (const s of slides)
    for (const o of byHand(s)) {
      const key = keyOf(o);
      if (onLayouts.has(key)) continue;
      const w = where.get(key);
      if (w) w.on.add(s.id);
      else where.set(key, { o, on: new Set([s.id]) });
    }
  const together = new Map<string, SlideObject[]>();
  for (const { o, on } of where.values()) {
    if (!most(on.size, of)) continue;
    const key = [...on].join();
    together.set(key, [...(together.get(key) ?? []), o]);
  }
  for (const [ids, objects] of together)
    out.push({
      key: `objects:${ids}`,
      on: ids.split(',').length,
      of,
      background: false,
      picture: onBackgroundOf({ id: `pasted-${out.length}`, objects }, back?.[0] ?? fresh),
    });
  return out;
}

/** The deck with `x` on "Every slide", and no longer on each of them. */
export function onEverySlide(p: Presentation, x: Pasted): Presentation {
  const q = withLayouts(p);
  if (x.background)
    return followLayouts(
      q,
      updateLayout(q, EVERY_LAYOUT, (l) => ({ ...l, slide: onBackgroundOf(l.slide, x.picture) })),
    );
  const back = backgroundOf(x.picture);
  const put = x.picture.objects.filter((o) => !back.includes(o));
  const keys = new Set(put.map(keyOf));
  const without = (s: Slide): Slide => {
    const gone = new Set(byHand(s).flatMap((o) => (keys.has(keyOf(o)) ? [o.id] : [])));
    if (!gone.size) return s;
    const { build, ...rest } = s;
    // What came in on a click stays from the beginning, as the master does.
    const steps = build?.filter((b) => !b.target || !gone.has(b.target.objectId));
    return {
      ...rest,
      objects: s.objects.filter((o) => !gone.has(o.id)),
      ...(steps?.length ? { build: steps } : {}),
    };
  };
  return updateLayout(
    { ...q, sections: q.sections.map((sec) => ({ ...sec, slides: sec.slides.map(without) })) },
    EVERY_LAYOUT,
    (l) => ({
      ...l,
      slide: {
        ...l.slide,
        objects: [
          ...l.slide.objects,
          ...put.map((o): SlideObject => {
            const { origin: _o, ...rest } = o;
            return { ...rest, id: newId() } as SlideObject;
          }),
        ],
      },
    }),
  );
}
