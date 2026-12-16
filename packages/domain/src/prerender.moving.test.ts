import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PICTURE_MEDIA_PREFIX, picturedForm } from './content.ts';
import { DEFAULT_LYRIC_STYLE } from './defaults.ts';
import { canonicalJson } from './palette.ts';
import {
  easyPlan,
  LIVE_ANCHORS_MAX,
  liveAnchors,
  livePlan,
  liveSet,
  liveSetHolds,
  type PictureInputs,
  pictureSource,
  planRecord,
  prerenderKey,
} from './prerender.ts';
import type { ImageObject, ShapeObject, Slide, TextObject } from './schemas.ts';

/*
 * B2 "moving slides get pictures" (Q24.a, ADR 0018): the live set a record carries under the gate, the check every
 * key site makes before it keys a live-set record (`liveSetHolds`), and the form an output draws over the picture
 * (`picturedForm`). The gate is passed as `anchored`, never by editing `PRERENDER_ANCHORED`.
 */

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h, rotation: 0 });
function rect(id: string, b = box(0, 0, 10, 10), extra: Partial<ShapeObject> = {}): ShapeObject {
  return {
    id,
    type: 'shape',
    box: b,
    shape: 'rect',
    fill: { r: 200, g: 0, b: 0, a: 1 },
    opacity: 1,
    radius: 0,
    ...extra,
  } as ShapeObject;
}
function text(id: string, t: string, b = box(0, 0, 400, 100), extra: Partial<TextObject> = {}): TextObject {
  return { id, type: 'text', box: b, text: t, style: { ...DEFAULT_LYRIC_STYLE }, opacity: 1, ...extra };
}
function picture(id: string, mediaId: string, b = box(0, 0, 100, 100), extra: Partial<ImageObject> = {}) {
  return {
    id,
    type: 'image',
    box: b,
    mediaId,
    fit: 'contain',
    opacity: 1,
    radius: 0,
    ...extra,
  } as ImageObject;
}
/** `n` rects at distinct boxes on a 40-wide grid of 40 px cells. */
const many = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) =>
    rect(`r${from + i}`, box(((from + i) % 40) * 40, Math.floor((from + i) / 40) * 40, 30, 30)),
  );
const slideOf = (objects: Slide['objects'], extra: Partial<Slide> = {}): Slide => ({
  id: 's',
  objects,
  ...extra,
});
/** A step text box in a clear area (below the grid rows of `many(300)`). */
const steps = (id = 'steps', b = box(100, 900, 600, 100)) =>
  text(id, 'one\ntwo', b, { paras: [null, { hidden: true }] } as Partial<TextObject>);
const video = (id = 'video', b = box(100, 900, 400, 100)) =>
  picture(id, 'poster', b, { play: { mediaId: 'clip' } });
function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}
const inputs = (): PictureInputs => ({ mediaFile: (id) => `${id}-file`, fonts: [] });
const keyOf = (s: Slide, live: string[]) => prerenderKey(pictureSource(s, live, inputs()));

describe('liveAnchors: the lyric option (Q25.a)', () => {
  it('lists the lyric box by default and leaves it out with lyric: false', () => {
    const s = slideOf([text('lyric', 'Amazing grace'), steps()], { lyricObjectId: 'lyric' });
    expect(liveAnchors(s)).toEqual(['lyric', 'steps']);
    expect(liveAnchors(s, { lyric: true })).toEqual(['lyric', 'steps']);
    expect(liveAnchors(s, { lyric: false })).toEqual(['steps']);
    expect(liveSet(s, undefined, { lyric: false })).toEqual(['steps']);
  });
});

describe('livePlan: the live set a record may carry (no tier demotion)', () => {
  it('a step box with the objects above it that overlap it; ok', () => {
    const s = slideOf([
      ...many(300),
      steps(),
      rect('over', box(150, 950, 20, 20)),
      rect('away', box(1800, 0, 9, 9)),
    ]);
    expect(livePlan(s)).toEqual({ live: ['steps', 'over'], ok: true });
  });

  it('own background only, or no anchor: live [] and ok', () => {
    expect(livePlan(slideOf(many(300), { backgroundMediaId: 'm' }))).toEqual({ live: [], ok: true });
    expect(livePlan(slideOf(many(300)))).toEqual({ live: [], ok: true });
  });

  it('the lyric box is live only in a song (or lyric: any)', () => {
    const s = slideOf([...many(300), text('lyric', 'Grace', box(100, 900, 600, 100))], {
      lyricObjectId: 'lyric',
    });
    expect(livePlan(s).live).toEqual([]);
    expect(livePlan(s, { kind: 'slides' }).live).toEqual([]);
    expect(livePlan(s, { kind: 'song' }).live).toEqual(['lyric']);
    expect(livePlan(s, { lyric: 'any' }).live).toEqual(['lyric']);
  });

  it('refuses what one live draw cannot hold: over 200 live objects, over 16 live pictures, too many anchors', () => {
    // A step box under 300 rects that all overlap it: 301 live objects.
    const big = slideOf([steps('steps', box(0, 0, 1600, 400)), ...many(300)]);
    expect(livePlan(big)).toMatchObject({ ok: false, why: 'objects' });
    // A step box under 17 distinct pictures that overlap it.
    const pics = slideOf([
      steps('steps', box(0, 0, 1600, 400)),
      ...Array.from({ length: 17 }, (_, i) => picture(`p${i}`, `m${i}`, box(i * 50, 0, 40, 40))),
    ]);
    expect(livePlan(pics)).toMatchObject({ ok: false, why: 'pictures' });
    // 16 distinct pictures fit.
    const sixteen = slideOf([
      steps('steps', box(0, 0, 1600, 400)),
      ...Array.from({ length: 16 }, (_, i) => picture(`p${i}`, `m${i}`, box(i * 50, 0, 40, 40))),
    ]);
    expect(livePlan(sixteen).ok).toBe(true);
    // More anchors than a live set keeps: the steps would show from their first step (a demotion).
    const anchors = slideOf(
      Array.from({ length: LIVE_ANCHORS_MAX + 1 }, (_, i) => steps(`s${i}`, box((i % 40) * 40, 0, 30, 30))),
    );
    expect(livePlan(anchors)).toMatchObject({ ok: false, why: 'demoted' });
    // 17 playing pictures: one would show its still in the picture.
    const playing = slideOf(Array.from({ length: 17 }, (_, i) => video(`v${i}`, box(i * 100, 0, 50, 50))));
    expect(livePlan(playing)).toMatchObject({ ok: false, why: 'demoted' });
  });

  it('never throws on junk', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), (a, b) => {
        expect(() => livePlan(a as Slide, b as never)).not.toThrow();
      }),
      { numRuns: 200 },
    );
  });
});

describe('easyPlan and planRecord under the gate (anchored, injected)', () => {
  const stepped = () => slideOf([...many(300), steps(), rect('over', box(150, 950, 20, 20))]);

  it('gate on: a heavy step slide is eligible and its record carries the live set; gate off: no record', () => {
    const s = stepped();
    expect(easyPlan(s, { anchored: true })).toMatchObject({
      eligible: true,
      record: true,
      live: ['steps', 'over'],
    });
    expect(planRecord(s, { anchored: true }).prerender).toEqual({ why: ['count'], live: ['steps', 'over'] });
    expect(easyPlan(s, { anchored: false })).toMatchObject({ eligible: false, record: false });
    expect(planRecord(s, { anchored: false })).toBe(s);
  });

  it('gate on: a heavy slide the live draw cannot hold gets no record (today)', () => {
    const big = slideOf([steps('steps', box(0, 0, 1600, 400)), ...many(300)]);
    expect(easyPlan(big, { anchored: true })).toMatchObject({ eligible: false, record: false });
    expect(planRecord(big, { anchored: true })).toBe(big);
  });

  it('own background only: eligible with live [] whichever the gate', () => {
    const s = slideOf(many(300), { backgroundMediaId: 'm' });
    expect(planRecord(s, { anchored: true, isMotion: () => true }).prerender).toEqual({
      why: ['count'],
      live: [],
    });
    expect(planRecord(s, { anchored: false, isMotion: () => true })).toBe(s);
  });

  it('a non-song PowerPoint slide with a lyric box keeps live [] and its B1 key with the gate on', () => {
    const s = slideOf([...many(300), text('lyric', 'Grace', box(100, 900, 600, 100))], {
      lyricObjectId: 'lyric',
    });
    const off = planRecord(s, { kind: 'slides' });
    const on = planRecord(s, { kind: 'slides', anchored: true });
    expect(on.prerender).toEqual({ why: ['count'], live: [] });
    expect(on.prerender).toEqual(off.prerender);
    expect(keyOf(on, on.prerender?.live ?? [])).toBe(keyOf(off, off.prerender?.live ?? []));
    // In a song it is live.
    expect(planRecord(s, { kind: 'song', anchored: true }).prerender?.live).toEqual(['lyric']);
  });

  it('idempotent with the gate on, and a frozen input is not mutated', () => {
    const s = deepFreeze(stepped());
    const once = planRecord(s, { anchored: true });
    expect(planRecord(once, { anchored: true })).toBe(once);
    // With the gate off, the live-set record is left alone (data kept).
    expect(planRecord(once, { anchored: false })).toBe(once);
  });

  it('the key covers the still part only: live text changes leave it, a non-live change moves it', () => {
    const s = planRecord(stepped(), { anchored: true });
    const live = s.prerender?.live ?? [];
    const k = keyOf(s, live);
    const liveEdit = {
      ...s,
      objects: s.objects.map((o) => (o.id === 'steps' ? { ...o, text: 'other\nwords' } : o)),
    };
    expect(keyOf(liveEdit as Slide, live)).toBe(k);
    const stillEdit = { ...s, objects: s.objects.map((o) => (o.id === 'r0' ? { ...o, opacity: 0.5 } : o)) };
    expect(keyOf(stillEdit as Slide, live)).not.toBe(k);
  });
});

describe('liveSetHolds: the check before a live-set record is keyed', () => {
  const fresh = () =>
    planRecord(slideOf([...many(300), steps(), rect('over', box(150, 950, 20, 20))]), { anchored: true });

  it('true for a fresh plan, and for live [] with no anchor', () => {
    const s = fresh();
    expect(liveSetHolds(s, s.prerender?.live ?? [])).toBe(true);
    expect(liveSetHolds(slideOf(many(10)), [])).toBe(true);
  });

  it('false once an edit leaves the set stale', () => {
    const s = fresh();
    const live = s.prerender?.live ?? [];
    // A non-live object above a live one moved over it.
    const withAway = { ...s, objects: [...s.objects, rect('away', box(1800, 0, 9, 9))] };
    expect(liveSetHolds(withAway, live)).toBe(true);
    const moved = {
      ...withAway,
      objects: withAway.objects.map((o) => (o.id === 'away' ? { ...o, box: box(120, 920, 50, 50) } : o)),
    };
    expect(liveSetHolds(moved as Slide, live)).toBe(false);
    // A new step box.
    expect(
      liveSetHolds({ ...s, objects: [...s.objects, steps('steps2', box(1000, 900, 100, 50))] }, live),
    ).toBe(false);
    // A live id deleted.
    expect(liveSetHolds({ ...s, objects: s.objects.filter((o) => o.id !== 'over') }, live)).toBe(false);
    // A live id that is not there, a duplicate, an anchor missing from the list.
    expect(liveSetHolds(s, [...live, 'nope'])).toBe(false);
    expect(liveSetHolds(s, [...live, 'steps'])).toBe(false);
    expect(liveSetHolds(s, ['over'])).toBe(false);
    // live [] on a slide that has an anchor.
    expect(liveSetHolds(s, [])).toBe(false);
  });

  it('a non-live object BELOW a live one may overlap it (it is in the picture, under the live draw)', () => {
    const s = slideOf([rect('under', box(100, 900, 600, 100)), steps()]);
    expect(liveSetHolds(s, ['steps'])).toBe(true);
  });

  it('the lyric rule follows kind', () => {
    const s = slideOf(
      [text('lyric', 'Grace', box(100, 900, 600, 100)), steps('steps', box(900, 900, 100, 50))],
      {
        lyricObjectId: 'lyric',
      },
    );
    expect(liveSetHolds(s, ['steps'])).toBe(true);
    expect(liveSetHolds(s, ['steps'], { kind: 'song' })).toBe(false);
    expect(liveSetHolds(s, ['lyric', 'steps'], { kind: 'song' })).toBe(true);
  });

  it('refuses oversize lists and slides past the file bound without walking them', () => {
    const s = fresh();
    expect(
      liveSetHolds(
        s,
        Array.from({ length: 1001 }, (_, i) => `x${i}`),
      ),
    ).toBe(false);
    const huge = { id: 's', objects: many(20_001) } as Slide;
    expect(liveSetHolds(huge, [])).toBe(false);
  });

  it('never throws on junk', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), fc.anything(), (a, b, c) => {
        expect(() => liveSetHolds(a as Slide, b as string[], c as never)).not.toThrow();
      }),
      { numRuns: 200 },
    );
  });
});

// B2 deepen (plan §4.3 bar table, security bounds): the check walks the slide once and tests each object against
// the live objects below it, so its cost is objects x live. A live list longer than a live draw may draw
// (`PICTURE_COUNTS.objects`, 200) can never hold, so it is refused before the walk: the worst case is then
// FILE_OBJECTS_MAX x 200 rect tests, never x 1000 (the schema's live bound).
describe('liveSetHolds: bounded on file-form sized slides', () => {
  it('a live list longer than a live draw holds is refused before the slide is walked', () => {
    const objects = many(20_000);
    const s = slideOf(objects);
    let reached = 0;
    const reach = (o: { box: { x: number; y: number; w: number; h: number } }) => {
      reached++;
      return { x: o.box.x, y: o.box.y, w: o.box.w, h: o.box.h };
    };
    const live = objects.slice(19_000).map((o) => o.id);
    expect(liveSetHolds(s, live, { reach })).toBe(false);
    expect(reached, 'not one object walked').toBe(0);
    // At 200 live objects it walks (and holds: nothing non-live is above the top 200 of the grid).
    const top = objects.slice(19_800).map((o) => o.id);
    expect(liveSetHolds(s, top, { reach })).toBe(true);
    expect(reached).toBeLessThanOrEqual(objects.length);
  });
});

// B2 perf round 2 (plan §6 "liveSetHolds cost", tools/b2/moving-bench.ts): the walk tests each object first against the
// live set's bounding box, so a slide whose other objects lie away from its live objects costs a few rect reads per
// object, not one rect test per live object (20,000 x 200 before). Counted by the reads of the rects' edges.
describe('liveSetHolds: cost (counted work)', () => {
  it('objects away from the live set are each tested once against its bounding box, not against every live object', () => {
    const live = Array.from({ length: 199 }, (_, i) => rect(`l${i}`, box(0, i * 10, 4, 4)));
    const away = Array.from({ length: 19_800 }, (_, i) =>
      rect(`a${i}`, box(1000 + (i % 100) * 8, Math.floor(i / 100) * 8, 4, 4)),
    );
    // The step box (an anchor) is drawn first: everything above it is walked.
    const s = slideOf([steps('st', box(0, 2000, 4, 4)), ...live, ...away]);
    let reads = 0;
    const reach = (o: { box: { x: number; y: number; w: number; h: number } }) => {
      const b = o.box;
      return {
        get x() {
          reads++;
          return b.x;
        },
        get y() {
          reads++;
          return b.y;
        },
        get w() {
          reads++;
          return b.w;
        },
        get h() {
          reads++;
          return b.h;
        },
      };
    };
    const ids = ['st', ...live.map((o) => o.id)];
    expect(liveSetHolds(s, ids, { reach })).toBe(true);
    // The 200 live reaches are read a few times each (the box); each of the 19,800 others at most four times.
    expect(reads).toBeLessThanOrEqual(200 * 8 + 19_800 * 4);
  });

  it('answers as the plain walk (every non-live object above a live one tested against each), boxes of any sign', () => {
    const plain = (objects: Slide['objects'], live: string[]) => {
      const set = new Set(live);
      const below: { x: number; y: number; w: number; h: number }[] = [];
      for (const o of objects) {
        const r = o.box;
        if (set.has(o.id)) below.push(r);
        else if (below.some((b) => r.x < b.x + b.w && b.x < r.x + r.w && r.y < b.y + b.h && b.y < r.y + r.h))
          return false;
      }
      return true;
    };
    const edge = fc.oneof(
      { weight: 8, arbitrary: fc.integer({ min: -300, max: 300 }) },
      fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
    );
    const arbRect = fc.record({ x: edge, y: edge, w: edge, h: edge });
    fc.assert(
      fc.property(fc.array(fc.tuple(arbRect, fc.boolean()), { minLength: 1, maxLength: 30 }), (xs) => {
        const objects = xs.map(([b, _], i) => rect(`o${i}`, { ...b, rotation: 0 }));
        const live = xs.flatMap(([, l], i) => (l ? [`o${i}`] : []));
        const reach = (o: { box: { x: number; y: number; w: number; h: number } }) => ({ ...o.box });
        expect(liveSetHolds(slideOf(objects), live, { reach })).toBe(plain(objects, live));
      }),
      { numRuns: 1000 },
    );
  });
});

// B2 deepen (plan §6 "liveSetHolds fuzz"): on any slide of rects, step boxes, clips and a lyric box, with any live
// list (ids of the slide, junk, duplicates), the check never throws, answers a boolean, walks each object at most
// once, and a true answer means what the key sites rely on: every anchor live, every live id on the slide, within the
// live counts, and no non-live object above a live one overlapping it. And the planner's own live set always holds.
describe('liveSetHolds: fuzz', () => {
  const arbBox = fc.record({
    x: fc.integer({ min: -200, max: 2000 }),
    y: fc.integer({ min: -200, max: 1200 }),
    w: fc.integer({ min: 0, max: 900 }),
    h: fc.integer({ min: 0, max: 600 }),
  });
  const arbObject = fc
    .tuple(fc.constantFrom('rect', 'steps', 'video', 'lyric', 'pic'), arbBox)
    .map(([k, b]) => ({ k, b: box(b.x, b.y, b.w, b.h) }));
  const arbSlide = fc.array(arbObject, { maxLength: 40 }).map((xs) => {
    const objects = xs.map(({ k, b }, i) =>
      k === 'steps'
        ? steps(`o${i}`, b)
        : k === 'video'
          ? video(`o${i}`, b)
          : k === 'lyric'
            ? text(`o${i}`, 'Grace', b)
            : k === 'pic'
              ? picture(`o${i}`, `m${i % 20}`, b)
              : rect(`o${i}`, b),
    );
    const lyric = xs.findIndex((x) => x.k === 'lyric');
    return slideOf(objects, lyric >= 0 ? { lyricObjectId: `o${lyric}` } : {});
  });
  const arbLive = (s: Slide) =>
    fc.array(fc.oneof(fc.constantFrom(...s.objects.map((o) => o.id), 'nope'), fc.string({ maxLength: 4 })), {
      maxLength: 50,
    });
  const kinds = [undefined, 'song', 'slides'] as const;

  it('never throws, walks each object at most once, and a true answer keeps every promise', () => {
    fc.assert(
      fc.property(
        arbSlide.chain((s) => fc.tuple(fc.constant(s), arbLive(s), fc.constantFrom(...kinds))),
        ([s, live, kind]) => {
          let reached = 0;
          const reach = (o: { box: { x: number; y: number; w: number; h: number } }) => {
            reached++;
            return { x: o.box.x, y: o.box.y, w: o.box.w, h: o.box.h };
          };
          const opts = kind ? { kind, reach } : { reach };
          let out: unknown;
          expect(() => {
            out = liveSetHolds(s, live, opts as never);
          }).not.toThrow();
          expect(typeof out).toBe('boolean');
          expect(reached).toBeLessThanOrEqual(s.objects.length);
          if (!out) return;
          const ids = new Set(s.objects.map((o) => o.id));
          const set = new Set(live);
          expect(set.size).toBe(live.length);
          for (const id of live) expect(ids.has(id)).toBe(true);
          for (const a of liveAnchors(s, { lyric: kind === 'song' })) expect(set.has(a)).toBe(true);
          expect(live.length).toBeLessThanOrEqual(200);
          // no non-live object above a live one overlaps it
          const hit = (a: Slide['objects'][number]['box'], b: Slide['objects'][number]['box']) =>
            a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
          s.objects.forEach((o, i) => {
            if (set.has(o.id)) return;
            for (let j = 0; j < i; j++) {
              const l = s.objects[j]!;
              if (set.has(l.id) && o.box.w > 0 && o.box.h > 0 && l.box.w > 0 && l.box.h > 0)
                expect(hit(o.box, l.box), `${o.id} above live ${l.id}`).toBe(false);
            }
          });
        },
      ),
      { numRuns: 400 },
    );
  });

  it("the planner's live set always holds for the slide it was planned on", () => {
    fc.assert(
      fc.property(arbSlide, fc.constantFrom(...kinds), (s, kind) => {
        const planned = planRecord(s, { anchored: true, ...(kind ? { kind } : {}) });
        const live = planned.prerender?.live;
        if (!planned.prerender || !live) return;
        expect(liveSetHolds(planned, live, kind ? { kind } : {})).toBe(true);
      }),
      { numRuns: 400 },
    );
  });

  it('never throws on junk options and junk objects', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.anything(),
            arbObject.map(({ b }) => rect('x', b)),
          ),
          { maxLength: 20 },
        ),
        fc.array(fc.oneof(fc.string(), fc.anything()), { maxLength: 20 }),
        fc.anything(),
        (objects, live, opts) => {
          expect(() =>
            liveSetHolds({ id: 's', objects } as Slide, live as string[], opts as never),
          ).not.toThrow();
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('picturedForm: the live set over the picture, for the output composite', () => {
  it('only live objects in z order, the picture as the page, no record, no PowerPoint picture switch', () => {
    const s: Slide = {
      ...slideOf([rect('a'), steps(), rect('b'), rect('over', box(150, 950, 20, 20))], {
        lyricObjectId: 'a',
        backgroundMediaId: 'bgm',
        prerender: { why: ['count'], live: ['over', 'steps'] },
      }),
    };
    const frozen = deepFreeze(structuredClone(s));
    const before = canonicalJson(frozen);
    const out = picturedForm(frozen, ['over', 'steps'], `${PICTURE_MEDIA_PREFIX}abc`);
    expect(out.objects.map((o) => o.id)).toEqual(['steps', 'over']);
    expect(out.imported?.imageMediaId).toBe('pic:abc');
    expect(out.prerender).toBeUndefined();
    expect(out.lyricObjectId).toBeUndefined();
    expect(out.backgroundMediaId).toBe('bgm');
    expect(canonicalJson(frozen)).toBe(before);
    expect(picturedForm(frozen, ['a'], 'pic:x').lyricObjectId).toBe('a');
  });

  it('a reference-picture slide keeps only the operator objects, and draws no reference picture', () => {
    const s: Slide = slideOf(
      [
        rect('imp', box(0, 0, 10, 10), { origin: { src: 'pptx', role: 'shape' } } as Partial<ShapeObject>),
        steps('mine'),
      ],
      {
        pptx: { fileId: 'f', index: 0, class: 'native', version: 3, refMediaId: 'ref', show: 'picture' },
      },
    );
    const out = picturedForm(s, ['imp', 'mine'], 'pic:h');
    expect(out.objects.map((o) => o.id)).toEqual(['mine']);
    expect(out.pptx?.show).toBeUndefined();
    expect(out.pptx?.refMediaId).toBe('ref');
    expect(out.imported?.imageMediaId).toBe('pic:h');
  });
});
