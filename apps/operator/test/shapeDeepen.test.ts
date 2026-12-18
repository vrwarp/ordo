/**
 * Track S, deepen round 1 (correctness): the gaps found after the draft, each written to fail first.
 * - Wide angles: a pie dragged past 166.7° is drawn where its handle is (renderer `geometryAt` reads `adjWide`).
 * - Handles on the canvas: none for a box the renderer draws empty (zero, negative or non-finite size); finite,
 *   in-bounds values on tiny boxes; the handle frame maps box-local points where the renderer draws them for
 *   rotated and flipped boxes (Konva's Group transform against `boxTransform`).
 * - Change shape on legacy shapes: a rounded legacy rectangle is the Rounded rectangle tile; choosing the shape a
 *   shape already is changes nothing (no empty undo step); a line changed to a closed shape gets a box it can be
 *   seen in and its colour as fill.
 * - Progress bar and lines over a picture or video: a dark shadow (§3.2); the label shrinks to one line.
 * - Recents: the Line/Arrow gallery opens on its own row, not on a recent copy of its first tile.
 */
import { DEFAULT_THEME, ImageObject, type Rgba, ShapeObject, TextObject } from '@ordo/domain';
import { legacyGeometry, presetGeometry, storedGeometry } from '@ordo/renderer/geom/index.ts';
import { boxTransform } from '@ordo/renderer/shape.ts';
import { Group } from 'konva/lib/Group.js';
import { describe, expect, it } from 'vitest';
import { newArrow, newPresetShape, newProgressBar, withPreset } from '../src/views/editor/ops/insert.ts';
import { withAdjPairs } from '../src/views/editor/ops/shapes.ts';
import { insertSize, SHAPE_ROWS } from '../src/views/editor/shapeCatalog.ts';
import {
  canvasHandles,
  dragHandle,
  effectiveAdj,
  handleFrame,
  shapeHandles,
} from '../src/views/editor/shapeHandles.ts';
import { insertColours } from '../src/views/editor/shapeInsert.ts';
import { currentTile, openTileIndex, shapeInsert } from '../src/views/editor/ShapeTools.tsx';

const AT = { cx: 960, cy: 540 };
const BLUE: Rgba = { r: 40, g: 90, b: 200, a: 1 };
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const parses = (o: unknown) => {
  const t = (o as { type: string }).type;
  const S = t === 'shape' ? ShapeObject : t === 'text' ? TextObject : ImageObject;
  const r = S.safeParse(o);
  if (!r.success) throw new Error(JSON.stringify(r.error.issues.slice(0, 3)));
  return r.data;
};
const shape = (p: Partial<ShapeObject> = {}): ShapeObject =>
  ShapeObject.parse({
    id: 's1',
    type: 'shape',
    box: { x: 100, y: 100, w: 600, h: 400 },
    shape: 'rect',
    ...p,
  });

describe('wide angles (adjWide) are drawn where the handle puts them', () => {
  it('a pie dragged to 270°: adjWide stored, the drawn geometry is the wide one, the handle on it', () => {
    const w = 400;
    const h = 400;
    // The pie's end-angle handle (adj2) sits on the ellipse; 240° (clockwise from 3 o'clock) is past 166.7°.
    const hd = shapeHandles('pie', w, h).find((x) => x.refs.some((r) => r.name === 'adj2'))!;
    expect(hd).toBeDefined();
    const target = {
      x: 200 + 200 * Math.cos((240 * Math.PI) / 180),
      y: 200 + 200 * Math.sin((240 * Math.PI) / 180),
    };
    const got = dragHandle('pie', w, h, [], hd.index, target);
    const o = withAdjPairs(shape({ box: { x: 0, y: 0, w, h, rotation: 0 }, geom: { preset: 'pie' } }), got);
    parses(o);
    expect(o.geom?.adjWide?.find(([n]) => n === 'adj2')?.[1]).toBeCloseTo(14_400_000, -4);
    const drawn = storedGeometry(o.geom, w, h)!;
    expect(drawn).toEqual(presetGeometry('pie', w, h, effectiveAdj(o.geom)));
    expect(drawn).not.toEqual(presetGeometry('pie', w, h, o.geom?.adj as [string, number][]));
    // The handle sits on the drawn outline's end: the placed handle is where the drag put it.
    const at = shapeHandles('pie', w, h, effectiveAdj(o.geom)).find((x) => x.index === hd.index)!;
    expect(Math.hypot(at.x - target.x, at.y - target.y)).toBeLessThan(1);
  });
});

describe('handles on the canvas: edge boxes', () => {
  it('none on a box the renderer draws empty (zero, negative, non-finite sizes)', () => {
    for (const [bw, bh] of [
      [-600, 400],
      [600, -400],
      [0, 400],
      [Number.NaN, 400],
      [600, Number.POSITIVE_INFINITY],
    ]) {
      // Built past the schema (an untrusted object reaching the canvas): the box as given.
      const o = { ...shape({ geom: { preset: 'star5' } }), box: { x: 0, y: 0, w: bw!, h: bh!, rotation: 0 } };
      expect(canvasHandles(o, 1, false), `${bw}x${bh}`).toEqual([]);
    }
    const ok = shape({ box: { x: 0, y: 0, w: 600, h: 400, rotation: 0 }, geom: { preset: 'star5' } });
    expect(canvasHandles(ok, 1, false)).toHaveLength(1);
    expect(canvasHandles(ok, 1, true)).toHaveLength(1);
    // A wide angle's handle is placed from adjWide.
    const pie = withAdjPairs(
      shape({ box: { x: 0, y: 0, w: 400, h: 400, rotation: 0 }, geom: { preset: 'pie' } }),
      [['adj2', 14_400_000]],
    );
    const placed = canvasHandles(pie, 1, false).find((x) => x.refs.some((r) => r.name === 'adj2'))!;
    // 240°: up and to the left of the centre, not at the clamped 166.7° (left, just below the middle).
    expect(placed.x).toBeCloseTo(100, 0);
    expect(placed.y).toBeCloseTo(200 - 200 * Math.sin(Math.PI / 3), 0);
  });

  it('tiny boxes: every handle of every preset solves to finite, whole, in-bounds values', () => {
    let n = 0;
    for (const [w, h] of [
      [1, 1],
      [3, 2],
      [8, 8],
      [0.5, 40],
    ] as const)
      for (const name of ['star5', 'roundRect', 'pie', 'blockArc', 'rightArrow', 'wedgeRectCallout', 'can']) {
        for (const hd of shapeHandles(name, w, h)) {
          const got = dragHandle(name, w, h, [], hd.index, { x: w * 0.3, y: h * 0.7 });
          for (const [, v] of got) {
            expect(Number.isFinite(v)).toBe(true);
            expect(Number.isInteger(v)).toBe(true);
          }
          const at = shapeHandles(name, w, h, got).find((x) => x.index === hd.index)!;
          for (const r of at.refs) {
            const v = got.find((p) => p[0] === r.name)![1];
            expect(v).toBeGreaterThanOrEqual(Math.ceil(r.lo));
            expect(v).toBeLessThanOrEqual(Math.floor(r.hi));
          }
          parses(
            withAdjPairs(shape({ box: { x: 0, y: 0, w, h, rotation: 0 }, geom: { preset: name } }), got),
          );
          n++;
        }
      }
    expect(n).toBeGreaterThan(20);
  });

  it('rotated and flipped boxes: the handle frame puts a box-local point where the renderer draws it', () => {
    for (const rotation of [0, 30, -135, 270, 359.5])
      for (const flipH of [false, true])
        for (const flipV of [false, true]) {
          const o = shape({
            box: { x: 210, y: -40, w: 500, h: 260, rotation },
            geom: { preset: 'star5' },
            ...(flipH ? { flipH: true } : {}),
            ...(flipV ? { flipV: true } : {}),
          });
          const g = new Group(handleFrame(o)).getTransform();
          const m = boxTransform(o.box, 1, flipH, flipV);
          for (const [x, y] of [
            [0, 0],
            [500, 0],
            [123, 200],
            [250, 130],
          ] as const) {
            const k = g.point({ x, y });
            expect(k.x, `${rotation} ${flipH} ${flipV}`).toBeCloseTo(m.a * x + m.c * y + m.e, 6);
            expect(k.y, `${rotation} ${flipH} ${flipV}`).toBeCloseTo(m.b * x + m.d * y + m.f, 6);
          }
        }
  });
});

describe('Change shape on legacy shapes', () => {
  it('a rounded legacy rectangle is the Rounded rectangle tile; the shape it already is changes nothing', () => {
    const rounded = shape({ radius: 40, fill: BLUE });
    expect(currentTile(rounded)).toBe('roundRect');
    expect(withPreset(rounded, 'roundRect')).toBe(rounded);
    // The rectangle tile squares it (the legacy object, radius 0).
    expect(withPreset(rounded, 'rect')).toMatchObject({ shape: 'rect', radius: 0 });
    const cases: [ShapeObject, string][] = [
      [shape({ fill: BLUE }), 'rect'],
      [shape({ shape: 'ellipse', fill: BLUE }), 'ellipse'],
      [shape({ geom: { preset: 'star5', adj: [['adj', 30_000]] }, fill: BLUE }), 'star5'],
      [newArrow('line', AT, WHITE), 'line'],
      [newArrow('arrow', AT, WHITE), 'arrow'],
      [newArrow('double', AT, WHITE), 'doubleArrow'],
    ];
    for (const [o, id] of cases) {
      expect(currentTile(o), id).toBe(id);
      expect(withPreset(o, id), id).toBe(o);
    }
    // A rounded legacy rectangle draws as the Rounded rectangle preset at its corner.
    expect(legacyGeometry('rect', 40, 600, 400)).toEqual(
      presetGeometry('roundRect', 600, 400, [['adj', (40 / 400) * 100_000]]),
    );
  });

  it('a line changed to a closed shape: a box it can be seen in (centre and rotation kept), its colour as fill', () => {
    const line = { ...newArrow('line', AT, BLUE), box: { x: 400, y: 600, w: 1000, h: 20, rotation: 30 } };
    const star = parses(withPreset(line, 'star5')) as ShapeObject;
    const size = insertSize('star5');
    expect(star.box).toEqual({
      x: 900 - size.w / 2,
      y: 610 - size.h / 2,
      w: size.w,
      h: size.h,
      rotation: 30,
    });
    expect(star.fill).toEqual(BLUE);
    expect(star.geom).toEqual({ preset: 'star5' });
    // An arrow to a rectangle: the same, and the heads go.
    const rect = parses(withPreset(newArrow('arrow', AT, BLUE), 'rect')) as ShapeObject;
    expect(Math.min(rect.box.w, rect.box.h)).toBeGreaterThanOrEqual(400);
    expect(rect).toMatchObject({ shape: 'rect', fill: BLUE });
    expect(rect.ends).toBeUndefined();
    // To an open shape (an arc) the box grows too, with no fill (an outline only).
    const arc = parses(withPreset(line, 'arc')) as ShapeObject;
    expect(Math.min(arc.box.w, arc.box.h)).toBeGreaterThanOrEqual(400);
    expect(arc.fill).toBeUndefined();
    // A connector to a line stays as it is sized; a shape with a box and a fill keeps both.
    const conn = newPresetShape('bentConnector3', AT, BLUE);
    expect(withPreset(conn, 'line').box).toEqual(conn.box);
    const filled = shape({ fill: BLUE, geom: { preset: 'heart' } });
    expect(withPreset(filled, 'star5')).toMatchObject({ box: filled.box, fill: BLUE });
    // An outline-only shape (the progress track) stays outline-only.
    const outline = shape({ geom: { preset: 'roundRect' }, stroke: { width: 6, color: WHITE } });
    expect(withPreset(outline, 'star5').fill).toBeUndefined();
  });
});

describe('legibility over a picture or video', () => {
  it('lines, connectors and the progress bar get a dark shadow on media; none on a plain background', () => {
    const media = insertColours([], { kind: 'media' });
    const solid = insertColours([], { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } });
    expect(media.shadow).toBeDefined();
    expect(media.shadow!.color.r + media.shadow!.color.g + media.shadow!.color.b).toBe(0);
    expect(solid.shadow).toBeUndefined();
    for (const id of ['line', 'arrow', 'doubleArrow', 'bentConnector3'] as const) {
      const [o] = shapeInsert(DEFAULT_THEME, id, media).objects as ShapeObject[];
      expect(parses(o!), id).toMatchObject({ shadow: media.shadow });
      const [plain] = shapeInsert(DEFAULT_THEME, id, solid).objects as ShapeObject[];
      expect(plain!.shadow, id).toBeUndefined();
    }
    const [track, fill, label] = newProgressBar(
      DEFAULT_THEME,
      100_000,
      40_000,
      '$',
      AT,
      media.fill,
      media.ink,
      'en-US',
      media.shadow,
    );
    for (const o of [track, fill, label]) parses(o);
    expect(track.shadow).toEqual(media.shadow);
    expect(fill.shadow).toEqual(media.shadow);
    expect(label.style.shadow).toEqual(media.shadow);
    const plain = newProgressBar(DEFAULT_THEME, 100_000, 40_000, '$', AT, BLUE, WHITE, 'en-US');
    expect(plain[0].shadow).toBeUndefined();
    expect(plain[2].style.shadow).toBeUndefined();
  });

  it('the progress label shrinks to its one line (the largest amounts never wrap onto the track)', () => {
    const [, , label] = newProgressBar(DEFAULT_THEME, 1e12, 1e12, '$$$$$$$$', AT, BLUE, WHITE, 'en-US');
    expect(label.style.autofit).toBe('shrink');
    // Two lines never fit the label's box at 64 px, one does: shrinking settles on one line.
    expect(label.box.h).toBeLessThan(2 * label.style.fontSizePx);
    expect(label.box.h).toBeGreaterThanOrEqual(label.style.fontSizePx * (label.style.lineHeight ?? 1.2));
  });
});

describe('recents', () => {
  it('Line/Arrow opens on its own row, not on a recent copy of its first tile', () => {
    const lines = SHAPE_ROWS.find((r) => r.id === 'lines')!;
    const sections = [
      { id: 'recent', label: 'Recent', tiles: ['star5', lines.tiles[0]!] },
      ...SHAPE_ROWS.map((r) => ({ id: r.id, label: r.label, tiles: r.tiles })),
    ];
    expect(openTileIndex(sections, 'lines')).toBe(2);
    expect(openTileIndex(sections, undefined)).toBe(0);
    expect(openTileIndex([], 'lines')).toBe(0);
  });
});
