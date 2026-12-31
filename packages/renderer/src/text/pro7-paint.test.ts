import { DEFAULT_LYRIC_STYLE, type Rgba, rgbaCss, type TextObject, type TextStyle } from '@ordo/domain';
import { objectReach as boxReach } from '@ordo/domain/prerender.ts';
import { describe, expect, it } from 'vitest';
import { clampRuns, clampStyle, isRichStyle as clampRich } from '../clamp.ts';
import { objectBounds } from '../scene.ts';
import { objectReach } from '../sprite.ts';
import { drawTextObject } from '../text2d.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { paintPlan } from './paint.ts';
import { paintedBounds } from './pictures.ts';
import { clampTextObject, isRichStyle, layoutRich } from './rich.ts';
import { type CtxOp, type RecordedGradient, recordingCtx, testMeasurer } from './test-util.ts';
import { makeWarpPainter } from './warp.ts';

/*
 * ProPresenter's text paint: mitred outlines (`outline.join`), a shadow the outline casts (`outline.cast`), a
 * gradient over the text block (`paintSpan`) and scrolling boxes (`overflow: 'clip'`), on both drawing paths.
 * Without the fields every call is the one of before. 20 px text, every character 10 px wide.
 */

const rgba = (r: number, g: number, b: number, a = 1): Rgba => ({ r, g, b, a });
const WHITE = rgba(255, 255, 255);
const HOLLOW = rgba(255, 255, 255, 0);
const RED = rgba(200, 0, 0);
const NAVY = rgba(10, 20, 60);
const near = { dx: 4, dy: -4, blur: 5, color: rgba(0, 0, 0, 0.8) };
const far = { ...near, dx: 6, dy: -6 };
const line = (extra: object = {}) => ({ width: 3, color: RED, ...extra });
const PRO = { join: 'miter', cast: true } as const;

function obj(text: string, style: Partial<TextStyle> = {}, extra: Partial<TextObject> = {}): TextObject {
  return {
    id: 't',
    type: 'text',
    box: { x: 100, y: 50, w: 200, h: 100, rotation: 0 },
    text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontSizePx: 20,
      lineHeight: 1,
      padding: 0,
      outline: undefined,
      shadow: undefined,
      color: WHITE,
      align: 'center',
      ...style,
    },
    opacity: 1,
    ...extra,
  };
}

const draw = (o: TextObject, scale = 1, opts?: { clip?: boolean }): CtxOp[] => {
  const ctx = recordingCtx();
  drawTextObject(ctx, o, scale, opts);
  return ctx.ops;
};
const texts = (ops: CtxOp[]) => ops.filter((d) => d.op === 'fillText' || d.op === 'strokeText');
const isShadow = (d: CtxOp) => d.state.shadowColor === rgbaCss(near.color);
/** The two paths: a legacy style, and the same style with a field only the rich engine draws. */
const PATHS: [string, Partial<TextStyle>][] = [
  ['drawText', {}],
  ['the rich engine', { underline: false }],
];

describe.each(PATHS)('outlines and shadows through %s', (_name, path) => {
  const passes = (style: Partial<TextStyle>) => {
    const t = texts(draw(obj('ab\ncd', { ...path, ...style }), 2));
    return { shadow: t.filter(isShadow).map((d) => d.op), rest: t.filter((d) => !isShadow(d)) };
  };

  it('strokes round joins without `join` and with round, miter with limit 2 for miter (no spikes)', () => {
    const joins = (outline: TextStyle['outline']) =>
      passes({ outline })
        .rest.filter((d) => d.op === 'strokeText')
        .map((d) => [d.state.lineJoin, d.state.miterLimit]);
    expect(joins(line())).toEqual([
      ['round', 2],
      ['round', 2],
    ]);
    expect(joins(line({ join: 'round' }))).toEqual(joins(line()));
    expect(joins(line({ join: 'miter' }))).toEqual([
      ['miter', 2],
      ['miter', 2],
    ]);
  });

  it('without `cast` the fill alone casts, as before', () => {
    expect(passes({ outline: line(), shadow: near }).shadow).toEqual(['fillText', 'fillText']);
    expect(passes({ outline: line(), shadow: near, color: HOLLOW }).shadow).toEqual(['fillText', 'fillText']);
  });

  it('with `cast` the stroke casts, in the outline’s own width and joins', () => {
    const o = obj('ab', { ...path, outline: line(PRO), shadow: near });
    const [s, ...more] = texts(draw(o, 2)).filter(isShadow);
    expect(more).toEqual([]);
    expect(s!.op).toBe('strokeText');
    // Device px: the scale is in the width (drawText) or in the transform (the engine).
    expect((s!.state.lineWidth as number) * s!.transform[0]!).toBe(12);
    expect(s!.state).toMatchObject({
      lineJoin: 'miter',
      miterLimit: 2,
      strokeStyle: rgbaCss(RED),
      shadowOffsetX: 8,
      shadowOffsetY: -8,
      shadowBlur: 10,
    });
  });

  it('casts the fill too once the offset passes the stroke’s width (2 x width)', () => {
    expect(Math.hypot(near.dx, near.dy)).toBeLessThan(6);
    expect(Math.hypot(far.dx, far.dy)).toBeGreaterThan(6);
    expect(passes({ outline: line(PRO), shadow: far }).shadow).toEqual([
      'strokeText',
      'fillText',
      'strokeText',
      'fillText',
    ]);
  });

  it('casts the fill too where a blur wide for the outline would show the hole in the stroke’s shadow', () => {
    const cast = (blur: number, width: number, color = WHITE) =>
      passes({ outline: { ...line(PRO), width }, shadow: { ...near, dx: 0, dy: 0, blur }, color }).shadow;
    const both = ['strokeText', 'fillText', 'strokeText', 'fillText'];
    expect(cast(10, 1)).toEqual(both);
    expect(cast(10, 2)).toEqual(both);
    expect(cast(10, 3)).toEqual(['strokeText', 'strokeText']);
    expect(cast(10, 1, HOLLOW)).toEqual(['strokeText', 'strokeText']);
  });

  it('keeps the casting glyphs off the canvas where they would show through the face', () => {
    const at = (style: Partial<TextStyle>, extra: Partial<TextObject> = {}, shadow = near) => {
      const o = obj('ab', { ...path, outline: line(PRO), shadow, ...style }, extra);
      const t = texts(draw(o, 2));
      const face = t.filter((d) => !isShadow(d))[0]!;
      const x = (d: CtxOp) => d.transform[0]! * (d.args[1] as number) + d.transform[4]!;
      return t.filter(isShadow).map((d) => ({
        // Where the shadow lands, from the painted outline's own place, and how far off its source is.
        dx: x(d) + (d.state.shadowOffsetX as number) - x(face),
        dy: d.state.shadowOffsetY,
        off: x(d) - x(face),
      }));
    };
    const [opaque] = at({});
    expect(opaque).toEqual({ dx: 8, dy: -8, off: 0 });
    const faded = rgba(200, 0, 0, 0.5);
    for (const [s] of [
      at({}, { opacity: 0.5 }),
      at({ outline: { ...line(PRO), color: faded } }),
      at({ color: rgba(255, 255, 255, 0.5) }, {}, { ...far, dx: 4, dy: -4, blur: 15 }),
    ]) {
      expect(s!.dx).toBeCloseTo(8, 9);
      expect(s!.dy).toBe(-8);
      expect(s!.off).toBeGreaterThan(3 * 3840);
      expect(Number.isInteger(s!.off)).toBe(true);
    }
    // Under an opaque outline a clear fill hides nothing of its own: the stroke stays where it is.
    expect(at({ color: HOLLOW })[0]!.off).toBe(0);
    // Without `cast` the shadow is drawn as ever, whatever shows through.
    expect(at({ outline: line({ color: faded }) }, { opacity: 0.5 })[0]!.off).toBe(0);
  });

  it('hollow text casts from its outline alone: no fill ever shows inside it', () => {
    for (const shadow of [near, far]) {
      const p = passes({ outline: line(PRO), shadow, color: HOLLOW });
      expect(p.shadow).toEqual(['strokeText', 'strokeText']);
      for (const d of p.rest) if (d.op === 'fillText') expect(d.fillStyle).toBe(rgbaCss(HOLLOW));
    }
  });

  it('an outline of no width casts nothing of its own', () => {
    expect(passes({ outline: { ...line(PRO), width: 0 }, shadow: near }).shadow).toEqual([
      'fillText',
      'fillText',
    ]);
  });
});

describe('mitred and casting runs', () => {
  it('sets each run’s own joins, and bullets take their paragraph’s first run’s', () => {
    const o = obj(
      'ab cd',
      { outline: line(), shadow: near },
      {
        runs: [{ start: 0, end: 2, outline: line(PRO) }],
        paras: [{ bullet: { char: '•' } }],
      },
    );
    const strokes = texts(draw(o)).filter((d) => d.op === 'strokeText');
    const of = (shadow: boolean) =>
      strokes.filter((d) => isShadow(d) === shadow).map((d) => [String(d.args[0]).trim(), d.state.lineJoin]);
    expect(of(true)).toEqual([
      ['ab', 'miter'],
      ['•', 'miter'],
    ]);
    expect(of(false)).toEqual([
      ['ab', 'miter'],
      ['cd', 'round'],
      ['•', 'miter'],
    ]);
  });

  it('the warp painter strokes the cast whole, never in slices whose clips would cut the shadow', () => {
    const o = clampTextObject(
      obj('Ab', { outline: line(PRO), shadow: near }, { warp: { preset: 'textWave1' } }),
    );
    const p = makeWarpPainter({ outline: false });
    const plan = p.plan!(o, layoutRich(testMeasurer(), o, LEGACY_FONT_ENV), LEGACY_FONT_ENV);
    const ctx = recordingCtx();
    p.glyphs(ctx, plan.glyphs[0]!, 'castOutline');
    expect(ctx.ops.map((d) => d.op)).toEqual(['strokeText', 'strokeText']);
  });
});

describe('the clamps', () => {
  it('keep known values only, and copy nothing that is the default', () => {
    const o = { ...line(), join: 'bevel', cast: 'yes' } as unknown as TextStyle['outline'];
    expect(clampStyle({ ...obj('a').style, outline: o }).outline).toEqual(line());
    expect(clampStyle({ ...obj('a').style, outline: line({ join: 'round', cast: false }) }).outline).toEqual(
      line(),
    );
    expect(clampStyle({ ...obj('a').style, outline: line(PRO) }).outline).toEqual(line(PRO));
    expect(clampRuns([{ start: 0, end: 1, outline: line(PRO) }], 1, 20)[0]!.outline).toEqual(line(PRO));
    const s = clampStyle({ ...obj('a').style, paintSpan: 'text', overflow: 'visible' });
    expect(s).not.toHaveProperty('paintSpan'); // no gradient to span
    expect(s).not.toHaveProperty('overflow');
  });

  it('only a clip needs the rich engine', () => {
    for (const rich of [isRichStyle, clampRich]) {
      expect(rich(obj('a', { overflow: 'clip' }).style)).toBe(true);
      expect(rich(obj('a', { overflow: 'visible', outline: line(PRO) }).style)).toBe(false);
    }
  });
});

describe('a gradient over the text block (paintSpan)', () => {
  const paint = {
    kind: 'linear' as const,
    angle: 0,
    stops: [
      { at: 0, color: RED },
      { at: 1, color: NAVY },
    ],
  };
  const grads = (o: TextObject) => texts(draw(o)).map((d) => (d.fillStyle as RecordedGradient).args);

  it('absent or box: the box', () => {
    expect(grads(obj('abcd', { paint, align: 'right' }))).toEqual([[100, 100, 300, 100]]);
    expect(grads(obj('abcd', { paint, align: 'right', paintSpan: 'box' }))).toEqual([[100, 100, 300, 100]]);
  });

  it('text: the laid-out line, where its alignment puts it', () => {
    // 4 characters, right-aligned: 260 to 300.
    const [g] = grads(obj('abcd', { paint, align: 'right', paintSpan: 'text' }));
    expect([g![0], g![2]]).toEqual([260, 300]);
  });

  it('text: one gradient over all lines, from 0.8 em above the first baseline to 0.2 em below the last', () => {
    const o = clampTextObject(obj('abcdef\nab', { paint, align: 'left', paintSpan: 'text' }));
    const fills = texts(draw(o));
    expect(new Set(fills.map((d) => d.fillStyle)).size).toBe(1);
    const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
    const [a, b] = l.lines;
    expect(paintPlan(o, l).paintBox).toEqual({
      x: 100,
      y: a!.baseline - 16,
      w: 60,
      h: b!.baseline - a!.baseline + 20,
    });
  });

  it('text: over every line of a split reveal, so the ones shown keep their colours at each step', () => {
    const at = (shown: number) => {
      const paras = [0, 1, 2].map((i) => (i < shown ? null : { hidden: true }));
      const o = clampTextObject(obj('ab\ncdef\ngh', { paint, paintSpan: 'text' }, { paras }));
      const plan = paintPlan(o, layoutRich(testMeasurer(), o, LEGACY_FONT_ENV));
      expect(new Set(plan.glyphs.map((g) => g.line)).size).toBe(shown);
      return plan.paintBox;
    };
    expect(at(3)).toMatchObject({ x: 180, w: 40 });
    expect(at(1)).toEqual(at(3));
    expect(at(2)).toEqual(at(3));
  });

  it('the box for a warped text, whose glyphs are not where the layout puts them', () => {
    const o = clampTextObject(obj('ab', { paint, paintSpan: 'text' }, { warp: { preset: 'textWave1' } }));
    expect(paintPlan(o, layoutRich(testMeasurer(), o, LEGACY_FONT_ENV)).paintBox).toBeNull();
  });
});

describe("overflow: 'clip'", () => {
  const LONG = 'abcdefghij klmnopqrst uvwxyz'; // 280 px in a 200 px box
  const scroll = { wrap: false, overflow: 'clip' } as const;
  const x = (text: string, style: Partial<TextStyle>) => {
    const o = clampTextObject(obj(text, style));
    return layoutRich(testMeasurer(), o, LEGACY_FONT_ENV).lines[0]!.x;
  };

  it('an overlong unwrapped line starts at its start edge; one that fits keeps its alignment', () => {
    for (const align of ['left', 'center', 'right'] as const) expect(x(LONG, { ...scroll, align })).toBe(100);
    expect(x('abcd', scroll)).toBe(180);
    expect(x('abcd', { ...scroll, align: 'right' })).toBe(260);
  });

  it('without the clip the line grows from its alignment, as before', () => {
    expect(x(LONG, { wrap: false })).toBe(60);
    expect(x(LONG, { wrap: false, align: 'right' })).toBe(20);
  });

  it('a right-to-left line starts at the right edge', () => {
    const at = x('שלום עולם ברוך הבא מה שלומך', { ...scroll, align: 'left' });
    expect(at).toBe(300 - 270);
  });

  it('clips to the box before anything is painted, turned with it', () => {
    const o = obj(
      LONG,
      { ...scroll, shadow: near, outline: line(PRO), lineMask: { style: 'fullWidth', fill: NAVY } },
      { box: { x: 100, y: 50, w: 200, h: 100, rotation: 30 } },
    );
    const ops = draw(o, 2);
    const at = ops.findIndex((d) => d.op === 'clip');
    expect(ops.slice(0, at + 1).map((d) => d.op)).toEqual(['beginPath', 'rect', 'clip']);
    expect(ops[1]!.args).toEqual([100, 50, 200, 100]);
    const text = texts(ops);
    expect(text.length).toBeGreaterThan(0);
    // The clip's space is the glyphs' own: turned by 30 degrees about the box's centre.
    expect(ops[at]!.transform).toEqual(text[0]!.transform);
    expect(ops[at]!.transform[1]).toBeCloseTo(2 * Math.sin(Math.PI / 6), 9);
  });

  it('an editor draws it whole, at the same place', () => {
    const o = obj(LONG, scroll);
    const whole = draw(o, 1, { clip: false });
    expect(whole.some((d) => d.op === 'clip')).toBe(false);
    expect(texts(whole)).toEqual(texts(draw(o)));
  });

  it('a box without it is never clipped', () => {
    expect(draw(obj(LONG, { wrap: false })).some((d) => d.op === 'clip')).toBe(false);
    expect(draw(obj(LONG, { wrap: false, overflow: 'visible' })).some((d) => d.op === 'clip')).toBe(false);
  });

  it('reaches no further than its box, turned or not', () => {
    const at = (style: Partial<TextStyle>, rotation = 0) =>
      objectReach(recordingCtx(), obj(LONG, style, { box: { x: 100, y: 50, w: 200, h: 100, rotation } }), 1)!;
    const loose = at({ wrap: false, shadow: near });
    expect(loose.x).toBeLessThan(60);
    const r = at({ ...scroll, shadow: near });
    expect([r.x, r.x + r.w]).toEqual([100, 300]);
    expect(r.y).toBeGreaterThanOrEqual(50);
    expect(r.y + r.h).toBeLessThanOrEqual(150);
    const turned = at(scroll, 90);
    expect(turned.y).toBeCloseTo(0, 6);
    expect(turned.h).toBeCloseTo(200, 6);
  });

  it('bounds of a paint (text pictures) follow the clip', () => {
    const o = clampTextObject(obj(LONG, scroll));
    const m = recordingCtx();
    const b = paintedBounds(m, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, undefined, (c) =>
      drawTextObject(c, o, 1),
    )!;
    expect(b.x0).toBeGreaterThanOrEqual(97);
    expect(b.x1).toBeLessThanOrEqual(303);
  });
});

describe('bounds of a paint (text pictures)', () => {
  it('leave out a casting source that is off the canvas, not its shadow', () => {
    const bounds = (opacity: number) =>
      paintedBounds(recordingCtx(), { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, undefined, (c) =>
        drawTextObject(c, obj('ab', { underline: false, outline: line(PRO), shadow: near }, { opacity }), 1),
      );
    expect(bounds(0.5)).toEqual(bounds(1));
  });
});

describe('how far the paint reaches', () => {
  const grown = (outline: TextStyle['outline'], shadow?: TextStyle['shadow']) => {
    const o = obj('ab', { outline, shadow });
    const none = obj('ab');
    const by = (f: (o: TextObject) => { x: number }) => f(none).x - f(o).x;
    return [by((v) => objectReach(recordingCtx(), v, 1)!), by(objectBounds), by(boxReach)];
  };

  it('a round outline by its width, a mitred one by its corners’ limit', () => {
    for (const d of grown(line())) expect(d).toBeCloseTo(3, 9);
    for (const d of grown(line({ join: 'miter' }))) expect(d).toBeCloseTo(6, 9);
  });

  it('a cast shadow by the outline that casts it, everywhere the bounds are taken', () => {
    for (const d of grown(line(), near)) expect(d).toBeCloseTo(14, 9);
    for (const d of grown(line({ cast: true }), near)) expect(d).toBeCloseTo(17, 9);
    for (const d of grown(line(PRO), near)) expect(d).toBeCloseTo(20, 9);
  });
});
