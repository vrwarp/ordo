import { LOOK_LOWER_THIRD, LOOK_MAIN, type SlideObject } from '@ordo/domain';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CLAMP, clampSlide } from './clamp.ts';
import {
  FRAME_DIRECT_BYTES,
  FRAME_DIRECT_IMAGES,
  FRAME_DIRECT_OBJECTS,
  FRAME_DIRECT_TARGETS,
  FRAME_TARGETS_WITHIN_COUNTS,
  FRAME_MAX_OBJECTS,
  FRAME_WORK_MAX,
  frameSize,
  framesEnabled,
  setFrames,
  splitFrame,
} from './frame.ts';
import { picture, seeded, slideOf, square, squares, textBox, texts } from './frame.test-util.ts';
import { RecPath } from './geom/path2d.test-util.ts';
import { pictureTarget } from './picture.ts';
import { clearUnits, slideUnitsLeft, UNIT_SLIDE_AREAS } from './units.ts';
import { effectsSlide, panel } from './units.effects.test-util.ts';

/*
 * The pure split of the underlay frame (design 29 R1, frame.ts): the direct part is the longest top-down run of
 * objects within the counts, the rest is the frame under it.
 */

beforeAll(() => vi.stubGlobal('Path2D', RecPath));
afterEach(() => {
  clearUnits();
  setFrames(true);
});

const ids = (os: readonly SlideObject[]) => os.map((o) => o.id);

describe('the constants', () => {
  it("are the live clamp's counts and the output's prepared targets", () => {
    expect(FRAME_DIRECT_OBJECTS).toBe(CLAMP.maxObjects);
    expect(FRAME_DIRECT_IMAGES).toBe(CLAMP.maxImagesPerSlide);
    expect(FRAME_DIRECT_BYTES).toBe(CLAMP.maxCueBitmapBytes);
    expect(FRAME_DIRECT_TARGETS).toBe(32);
    // M4 (design 29 live-frame step 6): rule (c) is asked of a slide past another count only.
    expect(FRAME_TARGETS_WITHIN_COUNTS).toBe(false);
    expect(FRAME_MAX_OBJECTS).toBe(20_000);
    expect(FRAME_WORK_MAX).toBe(2);
    expect(UNIT_SLIDE_AREAS).toBe(1);
  });
});

describe('splitFrame by count (rule a)', () => {
  it('400 text boxes: the top 200 are direct, the bottom 200 the frame, in order, none twice', () => {
    const s = slideOf(texts(400));
    const f = splitFrame(s, 1)!;
    expect(f).toBeDefined();
    expect(f.direct.objects).toHaveLength(200);
    expect(f.under).toHaveLength(200);
    expect(ids(f.under)).toEqual(
      texts(400)
        .slice(0, 200)
        .map((o) => o.id),
    );
    expect(ids(f.direct.objects)).toEqual(
      texts(400)
        .slice(200)
        .map((o) => o.id),
    );
    expect(new Set([...ids(f.under), ...ids(f.direct.objects)]).size).toBe(400);
    expect(f.why.objects).toBe(true);
    expect(f.cut).toBe(0);
    // the direct slide is a clamped live slide: drawing it cuts nothing
    expect(clampSlide(f.direct)).toBe(f.direct);
    expect(f.rect).toEqual({ x: 0, y: 0, ...frameSize(1) });
    expect(f.bytes).toBe(1920 * 1080 * 4);
  });

  it('a slide of exactly 200 objects is not split', () => {
    expect(splitFrame(slideOf(texts(200)), 1)).toBeUndefined();
    expect(splitFrame(slideOf(texts(201)), 1)!.under).toHaveLength(1);
  });

  it('the same inputs give the same split (memoised), another scale another', () => {
    const s = slideOf(texts(300));
    expect(splitFrame(s, 2)).toBe(splitFrame(s, 2));
    expect(splitFrame(s, 1)).not.toBe(splitFrame(s, 2));
    expect(splitFrame(s, 2)!.rect.w).toBe(3840);
  });
});

describe('splitFrame by pictures (rules b, c, d)', () => {
  const grid = (i: number, n = 8) => ({
    x: 10 + (i % n) * 220,
    y: 10 + Math.floor(i / n) * 220,
    w: 200,
    h: 200,
  });

  it('24 distinct pictures: the direct part holds 16 of them', () => {
    const s = slideOf(Array.from({ length: 24 }, (_, i) => picture(`p${i}`, `m${i}`, grid(i))));
    const f = splitFrame(s, 2)!;
    expect(f.direct.objects).toHaveLength(16);
    expect(f.under).toHaveLength(8);
    expect(f.why.images).toBe(true);
    // 16 pictures stay direct whole
    expect(ids(f.direct.objects)).toEqual(Array.from({ length: 16 }, (_, i) => `p${i + 8}`));
  });

  const distinctSizes = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      picture(`p${i}`, `m${i % 10}`, {
        x: 10 + (i % 12) * 150,
        y: 10 + Math.floor(i / 12) * 150,
        w: 100 + i,
        h: 100 + i,
      }),
    );

  it('60 pictures of distinct sizes of a few files at 3840, within every other count: not split by default (M4)', () => {
    // 16 of the 17 slides of the public decks that rule (c) alone would split drew in 36 ms or less at the base: the
    // rule is asked of a slide past another count only (`FRAME_TARGETS_WITHIN_COUNTS`).
    expect(splitFrame(slideOf(distinctSizes(60)), 2)).toBeUndefined();
  });

  it('60 pictures of distinct sizes under 150 other objects (past a count): the direct part holds 32 targets', () => {
    const s = slideOf([...squares(150), ...distinctSizes(60)]);
    const f = splitFrame(s, 2)!;
    expect(f.why.targets).toBe(true);
    expect(f.direct.objects).toHaveLength(FRAME_DIRECT_TARGETS);
    expect(f.under).toHaveLength(178);
  });

  it('60 pictures of distinct sizes of a few files at 3840, rule (c) asked of every slide: the direct part holds 32 targets', () => {
    const s = slideOf(distinctSizes(60));
    const f = splitFrame(s, 2, { targetsWithin: true })!;
    expect(f.why.targets).toBe(true);
    expect(f.direct.objects).toHaveLength(FRAME_DIRECT_TARGETS);
    const keys = new Set(
      f.direct.objects.map(
        (o) => `${(o as { mediaId: string }).mediaId}|${pictureTarget(o as never, 2)!.key}`,
      ),
    );
    expect(keys.size).toBe(FRAME_DIRECT_TARGETS);
  });

  it('a picture repeated at one size is one prepared draw', () => {
    const s = slideOf(
      Array.from({ length: 60 }, (_, i) =>
        picture(`p${i}`, 'm', { x: 10 + (i % 12) * 150, y: 10, w: 100, h: 100 }),
      ),
    );
    expect(splitFrame(s, 2)).toBeUndefined();
  });

  it('12 full-frame pictures at 3840: the prepared bytes bound holds the direct part to six', () => {
    const s = slideOf(
      Array.from({ length: 12 }, (_, i) => picture(`p${i}`, `m${i}`, { x: 0, y: 0, w: 1920, h: 1080 })),
    );
    const f = splitFrame(s, 2)!;
    expect(f.why.bytes).toBe(true);
    expect(f.direct.objects).toHaveLength(6);
    expect(f.direct.objects.length * 3840 * 2160 * 4).toBeLessThanOrEqual(FRAME_DIRECT_BYTES);
    expect(7 * 3840 * 2160 * 4).toBeGreaterThan(FRAME_DIRECT_BYTES);
  });

  it('a picture drawn from its source (turned, no mask) counts once per file', () => {
    const turned = (i: number, media: string) => ({
      ...picture(`p${i}`, media, { x: 10 + (i % 20) * 80, y: 10, w: 70, h: 70 }),
      box: { x: 10 + (i % 20) * 80, y: 10, w: 70, h: 70, rotation: 15 },
    });
    // 40 turned pictures of 3 files: three source draws, no frame
    const few = slideOf(Array.from({ length: 40 }, (_, i) => turned(i, `m${i % 3}`)));
    expect(splitFrame(few, 2)).toBeUndefined();
    // 16 files, still within every count
    const files = slideOf(Array.from({ length: 16 }, (_, i) => turned(i, `m${i}`)));
    expect(splitFrame(files, 2)).toBeUndefined();
  });
});

describe('splitFrame by effect area (rule e, r2a MUST c(2))', () => {
  it('a soft frame and 12 large shadowed panels: the direct units fit one frame, the next object down would pass it', () => {
    const slide = effectsSlide({ w: 1100, h: 700 });
    // the whole slide leaves later effects to their legacy copies for want of area
    expect(slideUnitsLeft(slide.objects, 1)).toContain('area');
    const f = splitFrame(slide, 1)!;
    expect(f).toBeDefined();
    expect(f.why.area).toBe(true);
    expect(slideUnitsLeft(f.direct.objects, 1)).not.toContain('area');
    expect(f.direct.objects.length).toBeGreaterThan(0);
    expect(f.under.length).toBeGreaterThan(0);
    expect(f.direct.objects.length + f.under.length).toBe(slide.objects.length);
    // the next object down would have passed the bound
    const next = f.under[f.under.length - 1]!;
    expect(slideUnitsLeft([next, ...f.direct.objects], 1)).toContain('area');
  });

  it('area: false leaves rule (e) out: the same slide is cut by the counts alone, each answer memoised apart', () => {
    const slide = effectsSlide({ w: 1100, h: 700 });
    const whole = splitFrame(slide, 1)!;
    expect(whole.why.area).toBe(true);
    // Within the counts and past one frame of unit area only: no frame without the rule.
    expect(splitFrame(slide, 1, { area: false })).toBeUndefined();
    expect(splitFrame(slide, 1, { area: true })).toBe(whole);
    expect(splitFrame(slide, 1)).toBe(whole);
    // The counts still cut it: 400 text boxes, the top 200 direct, with or without the rule.
    const crowded = slideOf(
      Array.from({ length: 400 }, (_, i) => textBox(`ar${i}`, `t${i}`, 8, 8 + i, 80, 10)),
    );
    const cut = splitFrame(crowded, 1, { area: false })!;
    expect(cut.direct.objects).toHaveLength(200);
    expect(cut.why.area).toBe(false);
    expect(splitFrame(crowded, 1)!.direct.objects).toHaveLength(200);
  });

  it('20 shadowed panels the budget keeps whole (no unit wanted, no area left) are not split for area', () => {
    const panels: SlideObject[] = [];
    for (let i = 0; i < 20; i++)
      panels.push(panel(`pa${i}`, 100 + (i % 5) * 300, 80 + Math.floor(i / 5) * 240, 640, 390, i));
    const slide = slideOf(panels);
    expect(slideUnitsLeft(slide.objects, 2)).toEqual([]);
    expect(splitFrame(slide, 2)).toBeUndefined();
  });
});

describe('splitFrame leaves an ordinary slide alone', () => {
  it("30 objects and 3 pictures: undefined, today's path", () => {
    const s = slideOf([
      ...squares(24),
      picture('p0', 'a', { x: 0, y: 0, w: 600, h: 400 }),
      picture('p1', 'b', { x: 700, y: 0, w: 600, h: 400 }),
      picture('p2', 'c', { x: 0, y: 500, w: 600, h: 400 }),
      textBox('t', 'Amazing grace'),
    ]);
    expect(splitFrame(s, 1)).toBeUndefined();
    expect(splitFrame(s, 2)).toBeUndefined();
  });

  it('a look that does not draw the slide as authored is not split', () => {
    const s = slideOf(texts(300));
    expect(splitFrame(s, 1, { look: LOOK_LOWER_THIRD })).toBeUndefined();
    expect(splitFrame(s, 1, { look: LOOK_MAIN })).toBeDefined();
  });

  it('is off with setFrames(false)', () => {
    const s = slideOf(texts(300));
    expect(framesEnabled()).toBe(true);
    setFrames(false);
    expect(framesEnabled()).toBe(false);
    expect(splitFrame(s, 1)).toBeUndefined();
    setFrames(true);
    expect(splitFrame(s, 1)).toBeDefined();
  });

  it('an empty slide and non-finite scales are not split', () => {
    expect(splitFrame(slideOf([]), 1)).toBeUndefined();
    expect(splitFrame(slideOf(texts(300)), Number.NaN)).toBeUndefined();
    expect(splitFrame(slideOf(texts(300)), 0)).toBeUndefined();
  });
});

describe('the anchors stay direct', () => {
  it('a playing image at index 40 of 400: the frame is the 40 below it, the rest above is cut by the live clamp as it always was', () => {
    const objs: SlideObject[] = texts(400);
    objs[40] = picture('play', 'vid', { x: 100, y: 100, w: 640, h: 360 });
    const f = splitFrame(slideOf(objs), 1, { video: { objectId: 'play' } })!;
    expect(f.under).toHaveLength(40);
    expect(ids(f.under)).toEqual(ids(objs.slice(0, 40)));
    expect(f.direct.objects[0]!.id).toBe('play');
    expect(f.direct.objects).toHaveLength(CLAMP.maxObjects);
    expect(f.cut).toBe(400 - 40 - CLAMP.maxObjects);
  });

  it('an anchor below the count boundary moves nothing', () => {
    const objs: SlideObject[] = texts(400);
    objs[350] = picture('play', 'vid', { x: 100, y: 100, w: 640, h: 360 });
    const f = splitFrame(slideOf(objs), 1, { video: { objectId: 'play' } })!;
    expect(f.under).toHaveLength(200);
    expect(f.cut).toBe(0);
    expect(f.direct.objects.map((o) => o.id)).toContain('play');
  });

  it('anchors given by id keep their object and everything above it direct', () => {
    const objs = texts(400);
    const f = splitFrame(slideOf(objs), 1, { anchors: [objs[10]!.id] })!;
    expect(f.under).toHaveLength(10);
  });
});

describe('the split is the smallest frame (seeded fuzz of 500 slides)', () => {
  /** An independent statement of the rules over a suffix of the objects. */
  function rules(objs: readonly SlideObject[], scale: number): string[] {
    const broken: string[] = [];
    if (objs.length > FRAME_DIRECT_OBJECTS) broken.push('objects');
    const media = new Set<string>();
    const targets = new Set<string>();
    let bytes = 0;
    for (const o of objs) {
      if (o.type === 'image') {
        media.add(o.mediaId);
        const t = pictureTarget(o, scale);
        const key = t ? `${o.mediaId}|${t.key}` : `${o.mediaId}|source`;
        if (!targets.has(key)) bytes += t ? t.w * t.h * 4 : 0;
        targets.add(key);
      }
    }
    if (media.size > FRAME_DIRECT_IMAGES) broken.push('images');
    if (targets.size > FRAME_DIRECT_TARGETS) broken.push('targets');
    if (bytes > FRAME_DIRECT_BYTES) broken.push('bytes');
    // (e) no object left to its legacy copy for want of one frame of unit area (r2a MUST c(2))
    if (slideUnitsLeft(objs, scale).includes('area')) broken.push('area');
    return broken;
  }

  it('every direct part satisfies the rules and one more object down would break one', () => {
    const rnd = seeded(20260820);
    let split = 0;
    for (let k = 0; k < 500; k++) {
      const n = 20 + Math.floor(rnd() * 380);
      const scale = rnd() < 0.5 ? 1 : 2;
      const objs: SlideObject[] = [];
      for (let i = 0; i < n; i++) {
        const r = rnd();
        if (r < 0.15)
          objs.push(
            picture(`p${i}`, `m${Math.floor(rnd() * 30)}`, {
              x: Math.floor(rnd() * 1500),
              y: Math.floor(rnd() * 800),
              w: 60 + Math.floor(rnd() * 900),
              h: 60 + Math.floor(rnd() * 600),
            }),
          );
        else if (r < 0.2)
          objs.push(
            square(i, {
              box: {
                x: Math.floor(rnd() * 800),
                y: Math.floor(rnd() * 400),
                w: 400 + Math.floor(rnd() * 900),
                h: 300 + Math.floor(rnd() * 600),
                rotation: 0,
              },
              shadow: { dx: 6, dy: 6, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.5 } },
            }),
          );
        else if (r < 0.6) objs.push(square(i));
        else objs.push(textBox(`t${i}`, `L${i}`, 20 + (i % 10) * 180, 20 + Math.floor(i / 10) * 40, 170, 36));
      }
      const slide = slideOf(objs, `fz${k}`);
      const f = splitFrame(slide, scale, { targetsWithin: true });
      const bake = clampSlide(slide, 'bake').objects;
      if (!f) {
        expect(rules(bake, scale), `slide ${k} was not split`).toEqual([]);
        continue;
      }
      split++;
      expect([...f.under, ...f.direct.objects].map((o) => o.id)).toEqual(bake.map((o) => o.id));
      expect(rules(f.direct.objects, scale), `slide ${k} direct`).toEqual([]);
      const next = f.under[f.under.length - 1]!;
      expect(rules([next, ...f.direct.objects], scale).length, `slide ${k} minimal`).toBeGreaterThan(0);
    }
    // the generator makes both kinds of slide
    expect(split).toBeGreaterThan(100);
    expect(split).toBeLessThan(500);
  });
});

describe('a slide the frame cannot hold whole', () => {
  it('a slide past the slide-file bound is cut there', () => {
    const many = Array.from({ length: 20_050 }, (_, i) => textBox(`t${i}`, 'x', 0, 0, 10, 10));
    const f = splitFrame(slideOf(many), 1)!;
    expect(f.under.length + f.direct.objects.length).toBe(FRAME_MAX_OBJECTS);
  });
});

/*
 * Close fix round 1 (review finding correct-K-chart-slide-budget-frame-path-per-object): a slide's charts are held to
 * `CHART_SLIDE_COST` together on every path. The underlay frame drew each under chart judged alone, so a slide whose
 * charts are over the budget showed one more chart in the output's frame than on the editor canvas and thumbnails.
 * Red first.
 */
describe('splitFrame keeps the slide-wide chart budget', () => {
  // 8 series x 24 points with data labels: 384 units, the most the editor's grid makes; six are 2,304 > 2,048.
  const chartOf = (i: number): SlideObject =>
    square(i, {
      id: `ch${i}`,
      chart: {
        unit: 2,
        categories: Array.from({ length: 24 }, (_, j) => `c${j}`),
        groups: [
          {
            kind: 'bar',
            dir: 'col',
            labels: { show: ['value'] },
            series: Array.from({ length: 8 }, () => ({ values: Array(24).fill(1) })),
          },
        ],
        fills: [{ color: { r: 0, g: 0, b: 0, a: 1 } }],
        lines: [],
        texts: [{ fontFamily: 'Inter', fontSizePx: 36, color: { r: 0, g: 0, b: 0, a: 1 } }],
      },
    } as Partial<SlideObject> as never);
  const charted = (os: readonly SlideObject[]) => os.map((o) => o.type === 'shape' && !!o.chart);

  it('six charts under 200 text boxes: the sixth is its legacy rect in the frame, as the whole slide draws it', () => {
    const s = slideOf([...Array.from({ length: 6 }, (_, i) => chartOf(i)), ...texts(200)]);
    const f = splitFrame(s, 1)!;
    expect(ids(f.under)).toEqual(['ch0', 'ch1', 'ch2', 'ch3', 'ch4', 'ch5']);
    expect(charted(f.under)).toEqual([true, true, true, true, true, false]);
  });

  it('charts on both sides of the frame share one budget: the direct part never draws one past it', () => {
    const s = slideOf([
      ...Array.from({ length: 3 }, (_, i) => chartOf(i)),
      ...texts(197),
      ...Array.from({ length: 3 }, (_, i) => chartOf(i + 3)),
    ]);
    const f = splitFrame(s, 1)!;
    expect(charted(f.under)).toEqual([true, true, true]);
    expect(charted(f.direct.objects.slice(-3))).toEqual([true, true, false]);
  });
});
