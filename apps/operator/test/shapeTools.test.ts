/**
 * Track S (design-editor-tools §3.2, §3.5, §4.1, §4.9): the shape tools' pure parts. The gallery catalogue
 * (curated ids exist, All shapes lists all 187 once, names, search aliases, `nearestLegacy`); the adjust label
 * table (every handle of every curated preset named); the handle solver (property test over every preset with
 * handles: a drag to a reachable point lands within 0.5 px, in bounds, `adjWide` + clamped `adj`); the ops
 * (preset shapes, lines and arrows, callout pairs with their words inside the text rectangle, the progress
 * bar's widths, Change shape, adjust clamps, crop to shape, flips), each result parsed by the schema; the
 * colour rule's inputs; recents in a failing storage. Red first: written before the modules were wired.
 */
import {
  DEFAULT_THEME,
  ImageObject,
  Presentation,
  type Rgba,
  ShapeObject,
  type Slide,
  TextObject,
} from '@ordo/domain';
import { PRESET_GEOMS } from '@ordo/renderer/geom/index.ts';
import { describe, expect, it } from 'vitest';
import { hasOpenOutline } from '../src/views/editor/ObjectShapeFields.tsx';
import {
  newArrow,
  newCalloutPair,
  newPresetShape,
  newProgressBar,
  withAdj,
  withMask,
  withPreset,
} from '../src/views/editor/ops/insert.ts';
import {
  canMaskWith,
  formatAmount,
  PROGRESS_TRACK,
  progressShare,
  readableOn,
  textRect,
  canChangeShape,
  canFlip,
  withAdjPairs,
  withFlip,
} from '../src/views/editor/ops/shapes.ts';
import { newChart } from '../src/views/editor/ops/chart.ts';
import { newTable } from '../src/views/editor/ops/index.ts';
import { adjLabel, handleTitle, SHAPE_ADJ_LABELS } from '../src/views/editor/shapeAdjLabels.ts';
import {
  allShapes,
  allShapesCount,
  CURATED,
  categoryOf,
  insertSize,
  LINE_TILES,
  nearestLegacy,
  SHAPE_ROWS,
  searchShapes,
  shapeLabel,
  WITH_TEXT,
} from '../src/views/editor/shapeCatalog.ts';
import {
  ADJ_LIMIT,
  dragHandle,
  effectiveAdj,
  canvasHandles,
  shapeHandles,
  shownHandles,
  storeAdj,
} from '../src/views/editor/shapeHandles.ts';
import {
  inkOn,
  insertBackground,
  insertColours,
  pushRecent,
  RECENTS_KEY,
  readRecents,
  SHAPE_FALLBACK,
} from '../src/views/editor/shapeInsert.ts';

const AT = { cx: 960, cy: 540 };
const BLUE: Rgba = { r: 40, g: 90, b: 200, a: 1 };
const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };
const parses = (o: unknown) => {
  const t = (o as { type: string }).type;
  const S = t === 'shape' ? ShapeObject : t === 'text' ? TextObject : ImageObject;
  const r = S.safeParse(o);
  if (!r.success) throw new Error(JSON.stringify(r.error.issues.slice(0, 3)));
  return r.data;
};
const COLOURS = { fill: { r: 230, g: 160, b: 0, a: 1 }, ink: { r: 255, g: 255, b: 255, a: 1 } };
const shape = (p: Partial<ShapeObject> = {}): ShapeObject =>
  ShapeObject.parse({
    id: 's1',
    type: 'shape',
    box: { x: 100, y: 100, w: 600, h: 400 },
    shape: 'rect',
    ...p,
  });
const picture = (p: Partial<ImageObject> = {}): ImageObject =>
  ImageObject.parse({ id: 'i1', type: 'image', box: { x: 0, y: 0, w: 800, h: 600 }, mediaId: 'm1', ...p });

describe('catalogue (shapeCatalog.ts)', () => {
  it('every curated tile is a preset or a legacy line tile, about 60 of them, rows in design order', () => {
    expect(SHAPE_ROWS.map((r) => r.label)).toEqual([
      'Lines and arrows',
      'Basic',
      'Arrows',
      'Callouts (with text)',
      'Stars and banners',
      'Symbols',
    ]);
    for (const id of CURATED)
      expect((LINE_TILES as readonly string[]).includes(id) || PRESET_GEOMS.has(id), id).toBe(true);
    expect(CURATED.length).toBeGreaterThanOrEqual(55);
    expect(CURATED.length).toBeLessThanOrEqual(65);
    expect(new Set(CURATED).size).toBe(CURATED.length);
    expect(SHAPE_ROWS[0]!.tiles).toEqual([
      'line',
      'arrow',
      'doubleArrow',
      'bentConnector3',
      'curvedConnector3',
    ]);
  });
  it('All shapes lists every preset once in PowerPoint nine categories', () => {
    const all = allShapes();
    expect(all.map((c) => c.label)).toEqual([
      'Lines',
      'Rectangles',
      'Basic shapes',
      'Block arrows',
      'Equation shapes',
      'Flowchart',
      'Stars and banners',
      'Callouts',
      'Action buttons',
    ]);
    const ids = all.flatMap((c) => c.tiles);
    expect(ids.length).toBe(PRESET_GEOMS.size);
    expect(allShapesCount()).toBe(187);
    expect(new Set(ids).size).toBe(ids.length);
    expect(categoryOf('downArrowCallout')).toBe('arrows');
    expect(categoryOf('wedgeRectCallout')).toBe('callouts');
    expect(categoryOf('star5')).toBe('stars');
    expect(categoryOf('bentConnector3')).toBe('lines');
  });
  it('names read as words; search finds aliases, curated first, bounded', () => {
    expect(shapeLabel('roundRect')).toBe('Rounded rectangle');
    expect(shapeLabel('leftRightArrow')).toBe('Left right arrow');
    expect(shapeLabel('flowChartDecision')).toBe('Flowchart: decision');
    expect(shapeLabel('star5')).toBe('5-point star');
    expect(searchShapes('cross')[0]).toBe('plus');
    expect(searchShapes('speech')).toEqual(
      expect.arrayContaining(['wedgeRectCallout', 'wedgeRoundRectCallout', 'wedgeEllipseCallout']),
    );
    expect(searchShapes('star').slice(0, 5)).toEqual(['star5', 'star6', 'star8', 'star12', 'star24']);
    expect(searchShapes('')).toEqual([]);
    expect(searchShapes('zzzz')).toEqual([]);
    expect(searchShapes('a'.repeat(100_000)).length).toBeLessThanOrEqual(60);
    expect(searchShapes('arrow').length).toBeLessThanOrEqual(60);
  });
  it('nearestLegacy: ellipse-like, open lines, rect otherwise; sizes square or 600 x 400', () => {
    expect(nearestLegacy('ellipse')).toBe('ellipse');
    expect(nearestLegacy('donut')).toBe('ellipse');
    expect(nearestLegacy('wedgeEllipseCallout')).toBe('ellipse');
    expect(nearestLegacy('bentConnector3')).toBe('line');
    expect(nearestLegacy('straightConnector1')).toBe('line');
    expect(nearestLegacy('star5')).toBe('rect');
    expect(nearestLegacy('rightArrow')).toBe('rect');
    expect(insertSize('star5')).toEqual({ w: 400, h: 400 });
    expect(insertSize('rightArrow')).toEqual({ w: 600, h: 400 });
  });
});

describe('adjust labels (shapeAdjLabels.ts)', () => {
  it('every handle of every curated preset has a label for each value it moves', () => {
    const missing: string[] = [];
    for (const id of CURATED) {
      if (!PRESET_GEOMS.has(id)) continue;
      for (const h of shapeHandles(id, 600, 400))
        for (const r of h.refs) if (!adjLabel(id, r.name)) missing.push(`${id}.${r.name}`);
    }
    expect(missing).toEqual([]);
  });
  it('labels only adjust values a handle moves (no hf/vf), and only curated presets', () => {
    const extra: string[] = [];
    for (const [id, t] of Object.entries(SHAPE_ADJ_LABELS)) {
      expect(CURATED, id).toContain(id);
      const moved = new Set(shapeHandles(id, 600, 400).flatMap((h) => h.refs.map((r) => r.name)));
      for (const n of Object.keys(t)) if (!moved.has(n)) extra.push(`${id}.${n}`);
    }
    expect(extra).toEqual([]);
    expect(adjLabel('star5', 'hf')).toBeUndefined();
    expect(adjLabel('gear6', 'adj1')).toBeUndefined();
    expect(adjLabel('__proto__', 'adj')).toBeUndefined();
    expect(handleTitle('star5', ['adj'])).toBe('Drag to change point depth');
    expect(handleTitle('gear6', ['adj1'])).toBe('Drag to adjust');
  });
});

describe('handle solver (shapeHandles.ts)', () => {
  it('places handles where the guides put them (star5 point depth on the vertical axis)', () => {
    const [h] = shapeHandles('star5', 400, 400);
    expect(h!.refs.map((r) => r.name)).toEqual(['adj']);
    expect(h!.x).toBeCloseTo(200, 3);
    expect(h!.y).toBeGreaterThan(0);
    expect(h!.y).toBeLessThan(200);
    expect(shapeHandles('rect', 400, 400)).toEqual([]);
    expect(shapeHandles('nope', 400, 400)).toEqual([]);
  });
  it('property: a drag to a reachable point lands within 0.5 px, in bounds, and the shape parses', () => {
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    let presets = 0;
    let cases = 0;
    for (const name of PRESET_GEOMS.keys()) {
      const any = shapeHandles(name, 600, 400);
      if (!any.length) continue;
      presets++;
      for (const [w, h] of [
        [600, 400],
        [400, 400],
        [300, 700],
      ] as const)
        for (const hd of shapeHandles(name, w, h)) {
          let want: [string, number][] = [];
          for (const r of hd.refs) {
            const now = shapeHandles(name, w, h, want).find((x) => x.index === hd.index)!;
            const b = now.refs.find((x) => x.name === r.name)!;
            want = [
              ...want.filter((p) => p[0] !== r.name),
              [r.name, Math.round(b.lo + (b.hi - b.lo) * rnd())],
            ];
          }
          const target = shapeHandles(name, w, h, want).find((x) => x.index === hd.index)!;
          const got = dragHandle(name, w, h, [], hd.index, { x: target.x, y: target.y });
          const at = shapeHandles(name, w, h, got).find((x) => x.index === hd.index)!;
          expect(
            Math.hypot(at.x - target.x, at.y - target.y),
            `${name}#${hd.index} ${w}x${h}`,
          ).toBeLessThanOrEqual(0.5);
          for (const r of at.refs) {
            const v = got.find((p) => p[0] === r.name)![1];
            expect(v).toBeGreaterThanOrEqual(Math.ceil(r.lo));
            expect(v).toBeLessThanOrEqual(Math.floor(r.hi));
            expect(Number.isInteger(v)).toBe(true);
          }
          const o = withAdjPairs(
            shape({ box: { x: 0, y: 0, w, h, rotation: 0 }, geom: { preset: name } }),
            got,
          );
          parses(o);
          expect(effectiveAdj(o.geom)).toEqual(got);
          cases++;
        }
    }
    expect(presets).toBe(120);
    expect(cases).toBeGreaterThan(300);
  });
  it('angles past ±1e7 go to adjWide with the clamped value in adj; hostile pairs are bounded', () => {
    expect(storeAdj([['adj2', 15_000_000]])).toEqual({
      adj: [['adj2', ADJ_LIMIT]],
      adjWide: [['adj2', 15_000_000]],
    });
    expect(storeAdj([['adj', 5]])).toEqual({ adj: [['adj', 5]] });
    expect(storeAdj([['a', Number.NaN]])).toEqual({ adj: [['a', 0]] });
    expect(storeAdj([['a', 1e99]]).adjWide).toEqual([['a', 21_600_000]]);
    const many = Array.from({ length: 50 }, (_, i): [string, number] => [`x${i}`, i]);
    expect(storeAdj(many).adj!.length).toBe(10);
    expect(effectiveAdj({ adj: [['adj2', ADJ_LIMIT]], adjWide: [['adj2', 15_000_000]] })).toEqual([
      ['adj2', 15_000_000],
    ]);
    const blockArc = dragHandle('blockArc', 400, 400, [], 0, { x: 380, y: 260 });
    const o = withAdjPairs(shape({ geom: { preset: 'blockArc' } }), blockArc);
    parses(o);
    expect(dragHandle('star5', 400, 400, [], 99, { x: 0, y: 0 })).toEqual([]);
    expect(dragHandle('star5', 400, 400, [], 0, { x: Number.NaN, y: Number.POSITIVE_INFINITY })).toHaveLength(
      1,
    );
  });
  it('handles hide on boxes too small to hold them and move aside where they would meet a resize anchor', () => {
    const hs = shapeHandles('roundRect', 400, 400);
    expect(shownHandles(hs, 400, 400, 0.1, 20, 12)).toEqual([]);
    // A small arrow (72 px) has its own with a mouse; under a finger there is no room.
    expect(shownHandles(hs, 400, 400, 0.18, 20, 10)).toHaveLength(1);
    expect(shownHandles(hs, 400, 400, 0.18, 44, 30)).toEqual([]);
    expect(shownHandles(hs, 400, 400, 1, 20, 12).length).toBe(1);
    // roundRect's handle sits on the top edge near the corner: under a finger (44 px) it meets the anchor.
    const tight = shapeHandles('roundRect', 400, 400, [['adj', 0]]);
    const [aside] = shownHandles(tight, 400, 400, 1, 44, 30);
    expect(Math.max(aside!.x, aside!.y)).toBeGreaterThanOrEqual(37);
    expect([aside!.x - aside!.dx, aside!.y - aside!.dy]).toEqual([tight[0]!.x, tight[0]!.y]);
  });
  it('every handle of every preset shows at every setting, and none lies on another', () => {
    let seen = 0;
    const wrong: string[] = [];
    for (const id of PRESET_GEOMS.keys())
      for (const [w, h] of [
        [300, 200],
        [400, 400],
        [800, 300],
      ] as const)
        for (const coarse of [false, true]) {
          const scale = coarse ? 1 : 0.5;
          const look = (name: string, v: number) => {
            const o = {
              type: 'shape',
              box: { x: 0, y: 0, w, h },
              geom: { preset: id, ...storeAdj([[name, v]]) },
            } as unknown as ShapeObject;
            const shown = canvasHandles(o, scale, coarse);
            seen++;
            if (shown.length !== shapeHandles(id, w, h, [[name, v]]).length)
              wrong.push(`${id} ${name} ${v}: lost`);
            for (const [i, x] of shown.entries())
              for (const y of shown.slice(0, i))
                if (!(Math.hypot(x.x - y.x, x.y - y.y) * scale >= 13.9))
                  wrong.push(`${id} ${name} ${v}: on another`);
          };
          for (const hd of shapeHandles(id, w, h))
            for (const r of hd.refs)
              for (let k = 0; k <= 12; k++) look(r.name, Math.round(r.lo + ((r.hi - r.lo) * k) / 12));
        }
    expect(seen).toBeGreaterThan(20_000);
    expect(wrong).toEqual([]);
  });

  it('a curved connector keeps its handle wherever it is dragged, the resize anchors included', () => {
    for (const coarse of [false, true])
      for (let adj = -20_000; adj <= 120_000; adj += 1_000) {
        const o = shape({
          shape: 'line',
          box: { x: 0, y: 0, w: 600, h: 300, rotation: 0 },
          geom: { preset: 'curvedConnector3', adj: [['adj1', adj]] },
        });
        const [hd] = canvasHandles(o, 0.5, coarse);
        expect(hd, `${adj}`).toBeDefined();
        const reach = coarse ? 74 : 30;
        for (const x of [0, 600]) expect(Math.abs(hd!.x - x)).toBeGreaterThanOrEqual(reach - 1e-6);
      }
  });
});

describe('ops (ops/shapes.ts through ops/insert.ts)', () => {
  it('newPresetShape: preset with its nearest legacy kind and fill; legacy rect/oval; connectors stroked', () => {
    const star = parses(newPresetShape('star5', AT, BLUE)) as ShapeObject;
    expect(star).toMatchObject({ shape: 'rect', geom: { preset: 'star5' }, fill: BLUE });
    expect(star.box).toMatchObject({ x: 760, y: 340, w: 400, h: 400 });
    const rect = parses(newPresetShape('rect', AT, BLUE)) as ShapeObject;
    expect(rect.geom).toBeUndefined();
    expect(rect).toMatchObject({ shape: 'rect', box: { w: 600, h: 400 } });
    expect((parses(newPresetShape('ellipse', AT, BLUE)) as ShapeObject).shape).toBe('ellipse');
    const elbow = parses(newPresetShape('bentConnector3', AT, WHITE)) as ShapeObject;
    expect(elbow).toMatchObject({
      shape: 'line',
      geom: { preset: 'bentConnector3' },
      stroke: { width: 6, color: WHITE },
    });
    expect(elbow.fill).toBeUndefined();
    expect((parses(newPresetShape('nope', AT, BLUE)) as ShapeObject).geom).toBeUndefined();
    parses(newPresetShape('star5', { cx: Number.NaN, cy: 1e99 }, { r: Number.NaN } as unknown as Rgba));
  });
  it('lines and arrows: legacy lines (1000 x 20), heads at the end or both ends', () => {
    const arrow = parses(newArrow('arrow', AT, WHITE)) as ShapeObject;
    expect(arrow).toMatchObject({
      shape: 'line',
      box: { w: 1000, h: 20 },
      ends: { tail: { type: 'triangle' } },
    });
    expect(arrow.ends?.head).toBeUndefined();
    expect(arrow.geom).toBeUndefined();
    const dbl = parses(newArrow('double', AT, WHITE)) as ShapeObject;
    expect(dbl.ends?.head && dbl.ends.tail).toBeTruthy();
    expect((parses(newPresetShape('line', AT, WHITE)) as ShapeObject).ends).toBeUndefined();
    expect((parses(newPresetShape('arrow', AT, WHITE)) as ShapeObject).ends?.tail).toBeTruthy();
  });
  it('callout pair: the words inside the text rectangle, readable on the fill, 64 px bold', () => {
    for (const id of WITH_TEXT) {
      const [s, t] = newCalloutPair(DEFAULT_THEME, id, AT, BLUE);
      parses(s);
      parses(t);
      const r = textRect(id, s.box.w, s.box.h);
      expect(t.box.x, id).toBe(Math.round(s.box.x + r.l));
      expect(t.box.y, id).toBe(Math.round(s.box.y + r.t));
      expect(t.box.x + t.box.w, id).toBeLessThanOrEqual(s.box.x + s.box.w + 1);
      expect(t.box.y + t.box.h, id).toBeLessThanOrEqual(s.box.y + s.box.h + 1);
      expect(t).toMatchObject({
        text: 'Your words',
        style: { fontSizePx: 64, fontWeight: 700, align: 'center' },
      });
      expect(t.style.color).toEqual(WHITE);
    }
    const [, onYellow] = newCalloutPair(DEFAULT_THEME, 'wedgeRectCallout', AT, {
      r: 255,
      g: 230,
      b: 0,
      a: 1,
    });
    expect(onYellow.style.color).toEqual(BLACK);
    expect(readableOn(BLACK)).toEqual(WHITE);
  });
  it('progress bar: three plain objects; fill width for 0, 40 and 120 %; label above the track', () => {
    const at = (raised: number) =>
      newProgressBar(DEFAULT_THEME, 100_000, raised, '$', AT, BLUE, WHITE, 'en-US');
    const [track, fill, label] = at(40_000);
    for (const o of at(40_000)) parses(o);
    expect(track).toMatchObject({
      box: { w: PROGRESS_TRACK.w, h: PROGRESS_TRACK.h },
      geom: { preset: 'roundRect' },
    });
    expect(track.fill).toBeUndefined();
    expect(track.stroke?.color).toEqual(WHITE);
    expect(fill.box.w).toBe(560);
    expect(fill.fill).toEqual(BLUE);
    expect(fill.box.x).toBe(track.box.x);
    expect(at(0)[1].box.w).toBeLessThanOrEqual(1);
    expect(at(120_000)[1].box.w).toBe(1400);
    expect(label.text).toBe('$40,000 of $100,000');
    expect(label.box.y + label.box.h).toBeLessThan(track.box.y);
    expect(label.style).toMatchObject({ fontSizePx: 64, fontWeight: 700 });
    expect(progressShare(0, 5)).toBe(0);
    expect(progressShare(Number.NaN, 5)).toBe(0);
    expect(progressShare(10, -5)).toBe(0);
    expect(formatAmount(1e99, 'en-US')).toBe('1,000,000,000,000');
    const hostile = newProgressBar(
      DEFAULT_THEME,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '\u0000$$$$$$$$$$$$',
      AT,
      BLUE,
    );
    for (const o of hostile) parses(o);
    expect(hostile[2].text.startsWith('$$$$$$$$0')).toBe(true);
  });
  it('withPreset: radius cleared, ends dropped on closed targets, shape recomputed, paths and ref dropped', () => {
    const rounded = shape({ radius: 40 });
    const star = withPreset(rounded, 'star5');
    expect(star).toMatchObject({ shape: 'rect', radius: 0, geom: { preset: 'star5' } });
    const line = shape({
      shape: 'line',
      stroke: { width: 6, color: WHITE },
      ends: { tail: { type: 'triangle', w: 'med', len: 'med' } },
    });
    expect(withPreset(line, 'rect').ends).toBeUndefined();
    expect(withPreset(line, 'heart').ends).toBeUndefined();
    expect(withPreset(line, 'curvedConnector3').ends?.tail).toBeTruthy();
    expect(withPreset(line, 'arc').ends?.tail).toBeTruthy();
    const custom = shape({
      geom: { paths: [{ d: 'M0 0 L1 1 Z', w: 1, h: 1 }], ref: 'abc', adj: [['adj', 1]] },
      fill: BLUE,
      gradient: undefined,
    });
    const h = withPreset(custom, 'heart');
    expect(h.geom).toEqual({ preset: 'heart' });
    expect(h.fill).toEqual(BLUE);
    expect(withPreset(shape({ geom: { preset: 'ellipse' } }), 'donut').shape).toBe('ellipse');
    const back = withPreset(shape({ geom: { preset: 'star5', adj: [['adj', 1]] }, fill: BLUE }), 'rect');
    expect(back.geom).toBeUndefined();
    expect(back).toMatchObject({ shape: 'rect', fill: BLUE });
    expect(withPreset(shape(), 'ellipse')).toMatchObject({ shape: 'ellipse' });
    const toArrow = withPreset(shape({ fill: BLUE }), 'arrow');
    expect(toArrow).toMatchObject({
      shape: 'line',
      stroke: { color: BLUE },
      ends: { tail: { type: 'triangle' } },
    });
    const locked = shape({ locked: true });
    expect(withPreset(locked, 'star5')).toBe(locked);
    expect(withPreset(shape(), 'nope').geom).toBeUndefined();
    const g = shape({
      gradient: {
        kind: 'linear',
        angle: 90,
        stops: [
          { at: 0, color: BLUE },
          { at: 1, color: WHITE },
        ],
      },
      shadow: { dx: 1, dy: 1, blur: 2, color: BLACK },
      dash: 'dash',
    });
    expect(withPreset(g, 'star5')).toMatchObject({ gradient: g.gradient, shadow: g.shadow, dash: 'dash' });
    for (const id of [...CURATED, ...PRESET_GEOMS.keys()]) parses(withPreset(line, id));
    expect(hasOpenOutline(withPreset(shape(), 'heart'))).toBe(false);
  });
  it('withAdj clamps to the handle bounds; unknown names and non-presets unchanged', () => {
    const s = shape({ geom: { preset: 'star5' } });
    const deep = withAdj(s, 'adj', 1e9);
    parses(deep);
    const [, hi] = [0, shapeHandles('star5', 600, 400)[0]!.refs[0]!.hi];
    expect(deep.geom?.adj).toEqual([['adj', Math.round(hi)]]);
    expect(withAdj(s, 'adj', -5).geom?.adj).toEqual([['adj', 0]]);
    expect(withAdj(s, 'nope', 5)).toBe(s);
    expect(withAdj(s, 'adj', Number.NaN)).toBe(s);
    const plain = shape();
    expect(withAdj(plain, 'adj', 5)).toBe(plain);
  });
  it('withMask: any closed preset, none removes, lines refused; flips toggle', () => {
    const p = picture();
    expect(withMask(p, 'heart').mask).toEqual({ preset: 'heart' });
    expect(withMask(withMask(p, 'heart'), undefined).mask).toBeUndefined();
    expect(withMask(p, 'line')).toBe(p);
    expect(withMask(p, 'arc')).toBe(p);
    expect(withMask(p, 'nope')).toBe(p);
    expect(canMaskWith('star5')).toBe(true);
    expect(canMaskWith('bentConnector3')).toBe(false);
    parses(withMask(p, 'star5'));
    const s = shape();
    expect(withFlip(s, 'h').flipH).toBe(true);
    expect(withFlip(withFlip(s, 'h'), 'h').flipH).toBeUndefined();
    expect(withFlip(p, 'v').flipV).toBe(true);
    const locked = shape({ locked: true });
    expect(withFlip(locked, 'h')).toBe(locked);
  });
  it('flips and Change shape only what draws them: never a table or a chart (review finding ux-3)', () => {
    const chart = shape({ chart: newChart('column', COLOURS, 'Inter').chart });
    const table = newTable(DEFAULT_THEME, { rows: 2, cols: 2 });
    // The table and chart drawers ignore flipH/flipV: a flip would be an invisible write and undo step.
    expect(withFlip(chart, 'h')).toBe(chart);
    expect(withFlip(table, 'v')).toBe(table);
    expect(canFlip(chart)).toBe(false);
    expect(canFlip(table)).toBe(false);
    expect(canFlip(shape())).toBe(true);
    expect(canFlip(picture())).toBe(true);
    expect(canChangeShape(chart)).toBe(false);
    expect(canChangeShape(table)).toBe(false);
    expect(canChangeShape({ ...shape(), decor: {} as never })).toBe(false);
    expect(canChangeShape(shape())).toBe(true);
  });
});

describe('colours and recents (shapeInsert.ts)', () => {
  const slide = (p: Partial<Slide>): Slide => ({ id: 's', objects: [], ...p }) as Slide;
  const pres = Presentation.parse({
    id: 'p',
    title: 'T',
    kind: 'slides',
    sections: [{ id: 'a', label: 'Main', short: 'M', slides: [] }],
  });
  it('the background: media, a background shape, else black', () => {
    expect(insertBackground(pres, slide({ backgroundMediaId: 'm' }))).toEqual({ kind: 'media' });
    expect(insertBackground({ ...pres, backgroundMediaId: 'm' }, slide({}))).toEqual({ kind: 'media' });
    const bgShape = shape({ box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 }, fill: WHITE });
    expect(insertBackground(pres, slide({ objects: [bgShape] }))).toEqual({ kind: 'solid', color: WHITE });
    expect(insertBackground(pres, slide({}))).toEqual({ kind: 'solid', color: BLACK });
    expect(inkOn({ kind: 'solid', color: WHITE })).toEqual(BLACK);
    expect(inkOn({ kind: 'media' })).toEqual(WHITE);
  });
  it('new shape colours: a deck colour with 3:1, else the fallback; lines white or black', () => {
    const red = { r: 200, g: 30, b: 30, a: 1 };
    expect(insertColours([], { kind: 'solid', color: BLACK }).fill).toEqual(SHAPE_FALLBACK);
    expect(insertColours([{ color: red, uses: 1 }], { kind: 'solid', color: WHITE }).fill).toEqual(red);
    expect(insertColours([], { kind: 'solid', color: BLACK }).line).toEqual(WHITE);
    expect(insertColours([], { kind: 'solid', color: WHITE }).line).toEqual(BLACK);
    expect(insertColours([], { kind: 'media' })).toMatchObject({ fill: WHITE, line: WHITE, ink: WHITE });
  });
  it('recents: newest first, at most 8, unknown ids dropped, storage failures ignored', () => {
    const map = new Map<string, string>();
    const store = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
    for (const id of [
      'star5',
      'heart',
      'star5',
      'arrow',
      'a',
      'b',
      'c',
      'cube',
      'can',
      'moon',
      'sun',
      'plus',
      'frame',
    ])
      pushRecent(id, store);
    expect(readRecents(store)).toEqual(['frame', 'plus', 'sun', 'moon', 'can', 'cube', 'arrow', 'star5']);
    map.set(RECENTS_KEY, '{"x":1}');
    expect(readRecents(store)).toEqual([]);
    map.set(RECENTS_KEY, 'not json');
    expect(readRecents(store)).toEqual([]);
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readRecents(broken)).toEqual([]);
    expect(pushRecent('star5', broken)).toEqual(['star5']);
    expect(readRecents(undefined)).toEqual([]);
  });
});
