import { CURATED } from '../src/views/editor/shapeCatalog.ts';
import { ShapeObject, type SlideObject } from '@ordo/domain';
import { geomBounds, shapeGeometry } from '@ordo/renderer';
import { describe, expect, it } from 'vitest';
import {
  addCurvePoint,
  drawnLine,
  fromSlide,
  lineOnSlide,
  traceLine,
  toSlide,
  withLength,
  curvePoints,
  hasOwnPoints,
  lineEnds,
  MAX_PIECES,
  moveCurvePoint,
  moveLineEnd,
  pieceMiddles,
  type Pt,
  removeCurvePoint,
  withCurve,
} from '../src/views/editor/lineCurve.ts';
import { dragLineHandle, type LineHandle, lineHandles } from '../src/views/editor/lineHandles.ts';
import { drawn } from '../src/views/editor/drawTool.ts';
import { followLines, snapPoints, snapTo } from '../src/views/editor/lineSnap.ts';
import { newArrow, newPresetShape, tileOf, withPreset } from '../src/views/editor/ops/shapes.ts';
import { anchorPoints, canvasHandles, handleSizes } from '../src/views/editor/shapeHandles.ts';

/** The canvas handles of lines: width and arrowhead sizes (lineHandles.ts). */

const AT = { cx: 960, cy: 540 };
const INK = { r: 0, g: 0, b: 0, a: 1 };
const FINE = handleSizes(false);
const get = (hs: LineHandle[], kind: LineHandle['kind']) => hs.find((h) => h.kind === kind)!;
/** Moved `out` px away from the line and `back` px from the tip. */
const drag = (o: ShapeObject, h: LineHandle, out: number, back = 0, scale = 0.5) =>
  ShapeObject.parse(
    dragLineHandle(o, h, h.out.x * out + h.back.x * back, h.out.y * out + h.back.y * back, scale),
  );

describe('line handles', () => {
  it('a new line has a width handle; each arrowhead adds one, flat box or tall', () => {
    for (const h of [20, 300])
      for (const coarse of [false, true]) {
        const kinds = (k: 'line' | 'arrow' | 'double') => {
          const o = newArrow(k, AT, INK);
          return lineHandles({ ...o, box: { ...o.box, h } }, 0.5, handleSizes(coarse)).map((x) => x.kind);
        };
        expect(kinds('line')).toEqual(['width']);
        expect(kinds('arrow')).toEqual(['tail', 'width']);
        expect(kinds('double')).toEqual(['tail', 'head', 'width']);
      }
  });

  it('connectors have them beside their bend handle; closed shapes and shapes with no outline have none', () => {
    const end = { type: 'triangle' } as const;
    for (const preset of ['curvedConnector3', 'bentConnector3']) {
      const o = { ...newPresetShape(preset, AT, INK), ends: { head: end, tail: end } };
      const bend = canvasHandles(o, 0.5, false);
      expect(bend).toHaveLength(1);
      const hs = lineHandles(o, 0.5, FINE, bend);
      expect(hs.map((x) => x.kind)).toEqual(['tail', 'head', 'width']);
      // Clear of the anchors and of each other.
      const all = [...bend, ...hs];
      for (const [i, a] of all.entries()) {
        const dist = (b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
        for (const b of anchorPoints(o.box.w, o.box.h)) expect(dist(b)).toBeGreaterThanOrEqual(30 - 1e-6);
        for (const b of all.slice(i + 1)) expect(dist(b)).toBeGreaterThanOrEqual(40 - 1e-6);
      }
    }
    const star = newPresetShape('star5', AT, INK);
    expect(lineHandles(star, 0.5, FINE)).toEqual([]);
    expect(lineHandles({ ...star, stroke: { width: 6, color: INK } }, 0.5, FINE)).toEqual([]);
    const { stroke: _s, ...bare } = newArrow('arrow', AT, INK);
    expect(lineHandles(bare, 0.5, FINE)).toEqual([]);
  });

  it('the width follows the handle on both sides of the line, within 1 to 200', () => {
    const o = newArrow('arrow', AT, INK);
    const h = get(lineHandles(o, 0.5, FINE), 'width');
    expect(drag(o, h, 10).stroke!.width).toBe(26);
    expect(drag(o, h, 10, 50).stroke!.width).toBe(26);
    expect(drag(o, h, -100).stroke!.width).toBe(1);
    expect(drag(o, h, 5_000).stroke!.width).toBe(200);
    expect(dragLineHandle(o, h, Number.NaN, 0, 0.5)).toBe(o);
  });

  it('an arrowhead steps through its sizes, wider away from the line and longer back from the tip, at its own end', () => {
    const o = newArrow('double', AT, INK);
    const hs = lineHandles(o, 0.5, FINE);
    for (const side of ['head', 'tail'] as const) {
      const h = get(hs, side);
      const other = side === 'head' ? 'tail' : 'head';
      expect(h.back.x).toBeCloseTo(side === 'head' ? 1 : -1);
      expect(drag(o, h, 0, 0).ends).toEqual(o.ends);
      expect(drag(o, h, 60).ends![side]).toEqual({ type: 'triangle', w: 'lg', len: 'med' });
      expect(drag(o, h, 0, 60).ends![side]).toEqual({ type: 'triangle', w: 'med', len: 'lg' });
      expect(drag(o, h, -40, -40).ends![side]).toMatchObject({ w: 'sm', len: 'sm' });
      expect(drag(o, h, 60, 60).ends![other]).toEqual(o.ends![other]);
    }
  });
});

/** A box-local point on the slide. */
const onSlide = (o: ShapeObject, p: Pt): Pt => {
  const r = (o.box.rotation * Math.PI) / 180;
  const x = (p.x - o.box.w / 2) * (o.flipH ? -1 : 1);
  const y = (p.y - o.box.h / 2) * (o.flipV ? -1 : 1);
  return {
    x: o.box.x + o.box.w / 2 + x * Math.cos(r) - y * Math.sin(r),
    y: o.box.y + o.box.h / 2 + x * Math.sin(r) + y * Math.cos(r),
  };
};
const near = (a: Pt, b: Pt) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.05);
describe('a curve by its points (lineCurve.ts)', () => {
  const curve = (over: Partial<ShapeObject> = {}) => ({
    ...newPresetShape('curvedConnector3', AT, INK),
    ...over,
  });
  it('a curved connector has its ends, its middle and four controls; other shapes are no curve', () => {
    const pts = curvePoints(curve())!;
    expect(pts).toHaveLength(7);
    expect([pts[0], pts[3], pts[6]]).toEqual([
      { x: 0, y: 0 },
      { x: 300, y: 150 },
      { x: 600, y: 300 },
    ]);
    for (const p of ['bentConnector3', 'star5', 'line', 'arc'])
      expect(curvePoints(newPresetShape(p, AT, INK)), p).toBeUndefined();
  });

  it('every point moves alone on the slide, turned and flipped curves too, and the box fits the curve', () => {
    for (const over of [{}, { flipH: true }, { flipV: true, flipH: true }])
      for (const rotation of [0, -11, 90]) {
        const c = curve(over);
        const o = { ...c, box: { ...c.box, rotation } };
        const pts = curvePoints(o)!;
        for (let i = 0; i < 7; i++) {
          const want = moveCurvePoint(pts, i, { x: pts[i]!.x + 130, y: pts[i]!.y - 220 });
          const next = ShapeObject.parse(withCurve(o, want));
          const got = curvePoints(next)!;
          expect(got).toHaveLength(7);
          for (const [k, p] of got.entries()) near(onSlide(next, p), onSlide(o, want[k]!));
          const b = geomBounds(shapeGeometry(next));
          expect(b.x0).toBeGreaterThan(-1e3);
        }
      }
  });

  it('the line stays smooth where it was: a control turns the one across its point', () => {
    const pts = curvePoints(curve())!;
    const got = moveCurvePoint(pts, 2, { x: 200, y: 50 });
    const a = { x: got[2]!.x - 300, y: got[2]!.y - 150 };
    const b = { x: got[4]!.x - 300, y: got[4]!.y - 150 };
    expect(a.x * b.y - a.y * b.x).toBeCloseTo(0);
    expect(a.x * b.x + a.y * b.y).toBeLessThan(0);
    expect(Math.hypot(b.x, b.y)).toBeCloseTo(75);
  });

  it('a point is added without changing the curve, and taken off again; the ends stay', () => {
    const pts = curvePoints(curve())!;
    const more = addCurvePoint(pts, 0);
    expect(more).toHaveLength(10);
    expect(more[3]).toEqual(pieceMiddles(pts)[0]);
    expect(removeCurvePoint(more, 3)).toHaveLength(7);
    expect(removeCurvePoint(pts, 0)).toEqual(pts);
    expect(removeCurvePoint(pts, 6)).toEqual(pts);
    let many = pts;
    for (let i = 0; i < 20; i++) many = addCurvePoint(many, 0);
    expect((many.length - 1) / 3).toBe(MAX_PIECES);
    expect(curvePoints(ShapeObject.parse(withCurve(curve(), many)))).toHaveLength(many.length);
  });

  it('a straight run keeps a box that draws', () => {
    const flat = [0, 100, 200, 300].map((x) => ({ x, y: 0 }));
    const o = withCurve(curve(), flat);
    expect(o.box.h).toBe(1);
    expect(curvePoints(o)).toHaveLength(4);
  });
});

describe('Change shape between lines', () => {
  it('Line has no heads, Arrow one, Double arrow two, from any of them and back', () => {
    const tiles = ['line', 'arrow', 'doubleArrow'] as const;
    const heads = { line: [false, false], arrow: [false, true], doubleArrow: [true, true] };
    for (const from of tiles)
      for (const to of tiles)
        for (const geom of [undefined, { preset: 'line' }]) {
          const o = { ...newPresetShape(from, AT, INK), ...(geom ? { geom } : {}) };
          const got = withPreset(o, to);
          expect([!!got.ends?.head, !!got.ends?.tail], `${from} to ${to}`).toEqual(heads[to]);
          expect(tileOf(got)).toBe(to);
          expect(got.geom).toEqual(geom);
        }
  });
});

describe('Change shape, from every tile to every other', () => {
  const ends = (o: ShapeObject) => {
    const q = lineEnds(o) ?? curvePoints(o);
    return q && ([toSlide(o, q[0]!), toSlide(o, q.at(-1)!)] as const);
  };
  it('what comes out is what was picked: seen, filled or a line, with its own knobs, and back again', () => {
    for (const a of CURATED)
      for (const b of CURATED) {
        const why = `${a} to ${b}`;
        const fresh = newPresetShape(b, AT, INK);
        const o = withPreset(newPresetShape(a, AT, INK), b);
        ShapeObject.parse(o);
        expect([o.shape, o.geom?.preset], why).toEqual([fresh.shape, fresh.geom?.preset]);
        expect(hasOwnPoints(o), why).toBe(hasOwnPoints(fresh));
        if (fresh.fill) expect([!!o.fill, o.ends], why).toEqual([true, undefined]);
        else expect(!!o.stroke, why).toBe(true);
        if (!hasOwnPoints(o)) expect(Math.min(o.box.w, o.box.h), why).toBeGreaterThan(40);
        const back = withPreset(o, a);
        expect([back.shape, back.geom?.preset], `${why} and back`).toEqual(
          Object.values((({ shape, geom }) => ({ shape, p: geom?.preset }))(newPresetShape(a, AT, INK))),
        );
      }
  });
  it('a line changed to another kind of line keeps its two ends', () => {
    const kinds = [
      'line',
      'arrow',
      'doubleArrow',
      'straightConnector1',
      'bentConnector3',
      'curvedConnector3',
    ];
    for (const a of kinds)
      for (const b of kinds)
        for (const [x, y] of [
          [700, 500],
          [100, 120],
          [900, 320],
          [300, 800],
        ] as const) {
          const from = drawnLine(newPresetShape(a, AT, INK), { x: 300, y: 300 }, { x, y })!;
          const [p, q] = ends(from)!;
          const [r, s] = ends(ShapeObject.parse(withPreset(from, b)))!;
          const off = Math.hypot(p.x - r.x, p.y - r.y) + Math.hypot(q.x - s.x, q.y - s.y);
          expect(off, `${a} to ${b} at ${x},${y}`).toBeLessThan(2);
        }
  });
  it('a shape changed to a curve is worked by its points, and edited has no fill to draw', () => {
    const o = withPreset(newPresetShape('ellipse', AT, INK), 'curvedConnector3');
    const pts = curvePoints(o)!;
    const next = ShapeObject.parse(withCurve(o, moveCurvePoint(pts, 0, { x: -50, y: -20 })));
    expect(next.fill).toBeUndefined();
    expect(curvePoints(next)).toHaveLength(pts.length);
  });
});

describe('a line by its two ends (lineCurve.ts)', () => {
  it('lines, arrows and connectors have no resize box; shapes with an open outline keep theirs', () => {
    for (const p of [
      'line',
      'arrow',
      'doubleArrow',
      'bentConnector3',
      'straightConnector1',
      'curvedConnector3',
    ])
      expect(hasOwnPoints(newPresetShape(p, AT, INK)), p).toBe(true);
    for (const p of ['star5', 'arc', 'rect', 'leftBracket'])
      expect(hasOwnPoints({ ...newPresetShape(p, AT, INK), stroke: { width: 6, color: INK } }), p).toBe(
        false,
      );
  });

  it('one end goes where it is dragged and the other stays, whatever the turn and the flips', () => {
    for (const preset of ['arrow', 'bentConnector3', 'straightConnector1'])
      for (const rotation of [0, 37, -90])
        for (const flip of [{}, { flipH: true }, { flipV: true }])
          for (const i of [0, 1] as const)
            for (const by of [
              { x: 90, y: 160 },
              { x: -1500, y: -700 },
            ]) {
              const n = newPresetShape(preset, AT, INK);
              const o = { ...n, ...flip, box: { ...n.box, rotation } };
              const ends = lineEnds(o)!;
              const to = { x: ends[i].x + by.x, y: ends[i].y + by.y };
              const next = ShapeObject.parse(moveLineEnd(o, i, to, 1));
              const got = lineEnds(next)!;
              // (A plain line's angle is kept to a hundredth of a degree: under half a pixel at its end.)
              const close = (a: Pt, b: Pt) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.5);
              close(onSlide(next, got[i]), onSlide(o, to));
              close(onSlide(next, got[1 - i]!), onSlide(o, ends[1 - i]!));
            }
  });

  it('a file’s line, of no height, is worked as any other', () => {
    const n = newPresetShape('arrow', AT, INK);
    const o = { ...n, box: { x: 542, y: 504, w: 644, h: 0, rotation: 27 } };
    expect(hasOwnPoints(o)).toBe(true);
    expect(lineHandles(o, 0.5, FINE, lineEnds(o), false).map((h) => h.kind)).toEqual(['tail', 'width']);
    const next = ShapeObject.parse(moveLineEnd(o, 1, { x: 400, y: 0 }, 0.5));
    expect(next.box).toMatchObject({ w: 400, h: 0, rotation: 27 });
    for (const preset of ['line', 'straightConnector1'])
      expect(lineEnds({ ...o, geom: { preset }, box: { ...o.box, w: 0, h: 300 } })).toHaveLength(2);
  });

  it('a nearly level or upright line becomes so; a line of no length still draws', () => {
    const o = newPresetShape('arrow', AT, INK);
    expect(moveLineEnd(o, 1, { x: 1300, y: 13 }, 0.5).box).toMatchObject({ w: 1300, rotation: 0 });
    expect(moveLineEnd(o, 1, { x: 4, y: 500 }, 0.5).box.rotation).toBe(90);
    expect(moveLineEnd(o, 1, { x: 0, y: 10 }, 0.5).box.w).toBe(1);
    // Shift: a multiple of 45 degrees, as long as it was dragged.
    const at45 = moveLineEnd(o, 1, { x: 500, y: 410 }, 0.5, 'steps').box;
    expect(at45.rotation).toBe(45);
    expect(at45.w).toBeCloseTo(Math.hypot(500, 400), 0);
    expect(moveLineEnd({ ...o, locked: true }, 1, { x: 9, y: 9 }, 1).box).toEqual(o.box);
  });
});

describe('drawing a shape or a line (drawTool.ts)', () => {
  const tool = (...objects: SlideObject[]) => ({ objects, edit: false });
  const A = { x: 400, y: 300 };
  it('a line runs from the press to the release, whichever way it is drawn', () => {
    for (const p of ['line', 'arrow', 'bentConnector3', 'curvedConnector3'])
      for (const to of [
        { x: 900, y: 700 },
        { x: 100, y: 120 },
      ]) {
        const [o] = drawn(tool(newPresetShape(p, AT, INK)), A, to) as [ShapeObject];
        ShapeObject.parse(o);
        const ends = lineEnds(o) ?? [curvePoints(o)![0]!, curvePoints(o)!.at(-1)!];
        for (const [got, want] of [
          [onSlide(o, ends[0]!), A],
          [onSlide(o, ends[1]!), to],
        ] as const)
          expect(Math.hypot(got.x - want.x, got.y - want.y)).toBeLessThan(0.5);
      }
    const [flat] = drawn(tool(newPresetShape('line', AT, INK)), A, { x: 900, y: 340 }, true);
    expect(flat!.box.rotation).toBe(0);
  });
  it('a shape fills the box between two corners; Shift makes it equal-sided; a callout takes its words along', () => {
    const star = tool(newPresetShape('star5', AT, INK));
    const box = (to: Pt, shift = false) => drawn(star, A, to, shift)[0]!.box;
    expect(box({ x: 900, y: 500 })).toMatchObject({ x: 400, y: 300, w: 500, h: 200 });
    expect(box({ x: 100, y: 200 })).toMatchObject({ x: 100, y: 200, w: 300, h: 100 });
    expect(box({ x: 100, y: 200 }, true)).toMatchObject({ x: 100, y: 0, w: 300, h: 300 });
    const shape = newPresetShape('wedgeRectCallout', AT, INK);
    const words = { ...shape, id: 'words', box: { ...shape.box, x: shape.box.x + 60, w: shape.box.w / 2 } };
    const [s, t] = drawn(tool(shape, words), A, { x: A.x + shape.box.w * 2, y: 500 });
    expect(t!.box.x - s!.box.x).toBeCloseTo(120);
    expect(t!.box.w).toBeCloseTo(shape.box.w);
  });
});

describe('where a line’s end takes hold (lineSnap.ts)', () => {
  const at = (x: number, y: number, rotation = 0, over = {}) =>
    ({
      ...newPresetShape('star5', AT, INK),
      id: `${x}`,
      box: { x, y, w: 200, h: 100, rotation },
      ...over,
    }) as SlideObject;
  it('the sides’ middles and the corners of each thing, turned ones too; not lines, backgrounds or itself', () => {
    const own = snapPoints([at(100, 100)]);
    expect(own).toHaveLength(8);
    expect(own).toContainEqual({ x: 300, y: 150 });
    const turned = snapPoints([at(100, 100, 90)]);
    expect(turned.some((p) => Math.hypot(p.x - 200, p.y - 250) < 1e-6)).toBe(true);
    const full = { ...at(0, 0), box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 } } as SlideObject;
    expect(snapPoints([full, newPresetShape('arrow', AT, INK), at(5, 5)], '5')).toEqual([]);
  });
  it('the nearest within reach on screen; a place on the slide there and back', () => {
    const pts = snapPoints([at(100, 100)]);
    expect(snapTo(pts, { x: 312, y: 158 }, 0.5)).toEqual({ x: 300, y: 150 });
    expect(snapTo(pts, { x: 312, y: 158 }, 1)).toBeUndefined();
    const o = { ...newPresetShape('arrow', AT, INK), flipH: true };
    const turned = { ...o, box: { ...o.box, rotation: 33 } };
    const back = fromSlide(turned, toSlide(turned, { x: 70, y: -4 }));
    expect(back.x).toBeCloseTo(70);
    expect(back.y).toBeCloseTo(-4);
    // Exactly there, where a line nearly level would have been put level.
    const end = moveLineEnd(newPresetShape('arrow', AT, INK), 1, { x: 1300, y: 13 }, 0.5, 'exact').box;
    expect(end.rotation).not.toBe(0);
  });
});

describe('a line by numbers (LinePlace.tsx)', () => {
  const made = (preset: 'arrow' | 'bentConnector3', a: [number, number], b: [number, number]) =>
    drawnLine(newPresetShape(preset, AT, INK), { x: a[0], y: a[1] }, { x: b[0], y: b[1] })!;
  it('starts and ends where it was drawn, whichever way it runs', () => {
    for (const to of [
      [900, 700],
      [100, 700],
      [100, 50],
      [900, 50],
      [900, 300],
      [500, 900],
    ] as [number, number][]) {
      const [a, b] = lineOnSlide(made('arrow', [500, 300], to))!;
      for (const [p, q] of [
        [a, [500, 300]],
        [b, to],
      ] as const) {
        expect(Math.hypot(p.x - q[0]!, p.y - q[1]!), `${to}`).toBeLessThan(0.3);
      }
      // An elbow has at least a px of height.
      const [c, d] = lineOnSlide(made('bentConnector3', [500, 300], to))!;
      expect(Math.hypot(c.x - 500, c.y - 300) + Math.hypot(d.x - to[0], d.y - to[1]), `${to}`).toBeLessThan(
        1.2,
      );
    }
  });
  it('a length keeps its start and direction; none, or a wrong one, changes nothing', () => {
    const o = made('arrow', [500, 300], [800, 700]);
    const [a, b] = lineOnSlide(ShapeObject.parse(withLength(o, 250)))!;
    expect(Math.hypot(a.x - 500, a.y - 300)).toBeLessThan(0.3);
    expect(Math.hypot(b.x - 650, b.y - 500)).toBeLessThan(0.3);
    for (const n of [0, -4, Number.NaN]) expect(withLength(o, n)).toBe(o);
  });
});

describe('a line goes with what its end is on (lineSnap.ts followLines)', () => {
  const box = (id: string, x: number, y: number, over = {}) =>
    ({
      ...newPresetShape('rect', AT, INK),
      id,
      box: { x, y, w: 200, h: 100, rotation: 0 },
      ...over,
    }) as ShapeObject;
  const ends = (o: SlideObject) => {
    const q = lineEnds(o as ShapeObject) ?? curvePoints(o as ShapeObject)!;
    return [toSlide(o as ShapeObject, q[0]!), toSlide(o as ShapeObject, q.at(-1)!)] as const;
  };
  const put = (o: SlideObject, to: object): SlideObject =>
    ({ ...o, box: { ...o.box, ...to } }) as SlideObject;
  const gap = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  const a = box('a', 100, 100);
  const b = box('b', 800, 500);
  const KINDS = ['line', 'arrow', 'straightConnector1', 'bentConnector3', 'curvedConnector3'];
  const join = (kind: string) =>
    drawnLine({ ...newPresetShape(kind, AT, INK), id: 'l' }, { x: 300, y: 150 }, { x: 800, y: 550 })!;

  it('every kind: one end goes with its box and the other stays, moved, resized or turned', () => {
    for (const kind of KINDS) {
      const l = join(kind);
      for (const [to, want] of [
        [
          { x: 900, y: 130 },
          { x: 900, y: 180 },
        ],
        [
          { x: 700, w: 400, h: 300 },
          { x: 700, y: 650 },
        ],
        [{ rotation: 90 }, { x: 900, y: 450 }],
      ] as const) {
        const [, , got] = followLines([a, b, l], [a, put(b, to), l]);
        ShapeObject.parse(got);
        expect(gap(ends(got!)[0], { x: 300, y: 150 }), kind).toBeLessThan(1);
        expect(gap(ends(got!)[1], want), `${kind} ${JSON.stringify(to)}`).toBeLessThan(1);
      }
      // Both boxes the same way: the whole line, as it is.
      const both = followLines(
        [a, b, l],
        [put(a, { x: 140, y: 90 }), put(b, { x: 840, y: 490 }), l],
      )[2] as ShapeObject;
      expect({ ...both, box: l.box }).toEqual(l);
      expect([both.box.x - l.box.x, both.box.y - l.box.y].map(Math.round)).toEqual([40, -10]);
    }
  });
  it('a curve of its own points keeps what lies between', () => {
    const c = join('curvedConnector3');
    const own = withCurve(c, moveCurvePoint(curvePoints(c)!, 3, { x: 200, y: 260 }));
    const mid = toSlide(own, curvePoints(own)![3]!);
    const got = followLines([a, b, own], [a, put(b, { x: 1000 }), own])[2] as ShapeObject;
    expect(gap(ends(got)[1], { x: 1000, y: 550 })).toBeLessThan(1);
    expect(gap(toSlide(got, curvePoints(got)![3]!), mid)).toBeLessThan(1);
  });
  it('many small moves do not wear the line off its box', () => {
    for (const kind of KINDS) {
      let all: readonly SlideObject[] = [a, b, join(kind)];
      for (let i = 0; i < 200; i++) {
        const next = put(all[1]!, {
          x: all[1]!.box.x + (i % 3) - 0.3,
          y: all[1]!.box.y - 1.7,
          rotation: i % 7,
        });
        all = followLines(all, [all[0]!, next, all[2]!]);
      }
      const t = all[1]!;
      expect(gap(ends(all[2]!)[1], toSlide({ box: t.box }, { x: 0, y: 50 })), kind).toBeLessThan(1);
    }
  });
  it('stays: off the box, on one that stayed too, locked, deleted from, or moved by the same edit', () => {
    const l = join('arrow');
    const to = put(b, { x: 1000 });
    const same = (before: SlideObject[], after: SlideObject[]) =>
      expect(followLines(before, after)).toBe(after);
    const off = { ...l, box: { ...l.box, x: l.box.x + 5 } };
    same([b, off], [to, off]);
    const twin = { ...b, id: 'twin' };
    same([b, twin, l], [to, twin, l]);
    for (const over of [{ locked: true }, { lock: 'all' }] as const) {
      const held = { ...l, ...over } as SlideObject;
      same([b, held], [to, held]);
    }
    same([a, b, l], [a, l]);
    same([a, b, l], [a, to, put(l, { y: 9 })]);
    // A flip turns the picture in the box over, not the box.
    same([b, l], [{ ...b, flipH: true }, l]);
  });
});

describe('where a line is pressed (lineCurve.ts traceLine)', () => {
  const trace = (o: ShapeObject) => {
    const pts: Pt[] = [];
    const add = (...n: number[]) => void pts.push({ x: n.at(-2)!, y: n.at(-1)! });
    return traceLine({ moveTo: add, lineTo: add, bezierCurveTo: add }, o) ? pts : undefined;
  };
  it('runs from end to end whichever way it was drawn, a file’s of no height too; no other shape is a line', () => {
    for (const kind of ['line', 'arrow', 'straightConnector1', 'bentConnector3', 'curvedConnector3'])
      for (const [x, y] of [
        [700, 500],
        [100, 120],
        [900, 100],
        [100, 900],
        [800, 300],
      ] as const) {
        const o = drawnLine(newPresetShape(kind, AT, INK), { x: 300, y: 300 }, { x, y })!;
        const pts = trace(o)!;
        // The flips are in the trace, so the box is read without them.
        const on = (p: Pt) => toSlide({ box: o.box }, p);
        expect(Math.hypot(on(pts[0]!).x - 300, on(pts[0]!).y - 300), `${kind} ${x},${y}`).toBeLessThan(1.5);
        expect(Math.hypot(on(pts.at(-1)!).x - x, on(pts.at(-1)!).y - y), `${kind} ${x},${y}`).toBeLessThan(
          1.5,
        );
        if (kind === 'bentConnector3' && y !== 300) expect(pts).toHaveLength(4);
      }
    const flat = { ...newPresetShape('arrow', AT, INK), box: { x: 0, y: 0, w: 500, h: 0, rotation: 0 } };
    expect(trace(flat)).toEqual([
      { x: 0, y: 0 },
      { x: 500, y: 0 },
    ]);
    for (const p of ['rect', 'star5', 'arc', 'downArrow'])
      expect(trace(newPresetShape(p, AT, INK))).toBeUndefined();
  });
});
