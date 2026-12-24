import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { EVEN_BENT_OUTLINE_ON } from '@ordo/domain/fx016.ts';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { type TraceEntry, traceCtx, traceDigest } from '../trace.test-util.ts';
import { type GlyphPainter, paintPlan, paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import type { FontEnv } from './types.ts';
import { makeWarpPainter } from './warp.ts';
import { outlineEnv } from './warp-outline.test-util.ts';

/*
 * 0.16.0 judge-40 theme D (EVEN_BENT_OUTLINE_ON, default on) in node with a recording context: the outline pass of a
 * bent text on an affine (Slant) or sliced envelope (Inflate, Wave) preset strokes each grapheme's glyph outline,
 * mapped as its fill is, in the box's own space at the run's line width (an even width), instead of `strokeText` under
 * the warp's non-uniform transform (which scales the width). The fill pass keeps its calls; a path preset (each letter
 * turned, never stretched) and a draw before the glyph outlines are read keep theirs; the painter asks for the outlines
 * of an outlined bent text and keys its pictures by them. The switch is injected (`makeWarpPainter({ evenOutline })`).
 */

const BOX = { x: 200, y: 100, w: 1200, h: 450, rotation: 0 };
const OUTLINED = { outline: { color: { r: 255, g: 0, b: 0, a: 1 }, width: 4 } };
function obj(text: string, preset: TextWarpPreset, style: Partial<TextObject['style']> = {}): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: BOX,
    text,
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Golden',
      fontSizePx: 120,
      shadow: undefined,
      outline: undefined,
      ...style,
    },
    opacity: 1,
    warp: { preset },
  });
}

const on = (opts: Record<string, unknown> = {}) => makeWarpPainter({ evenOutline: true, ...opts } as never);
const off = (opts: Record<string, unknown> = {}) => makeWarpPainter({ evenOutline: false, ...opts } as never);

type Entry = readonly unknown[];
/** The calls of one pass: from the context state's last stroke/fill style assignment of that colour on. */
function draw(o: TextObject, env: FontEnv, painter: ReturnType<typeof makeWarpPainter>) {
  clearWarpMemo();
  const ctx = traceCtx(3840, 2160);
  const l = layoutRich(testMeasurer(), o, env);
  painter.plan?.(o, l, env);
  paintRich(ctx, o, l, 1, env, { painter, pictures: false });
  return ctx;
}
const calls = (trace: readonly Entry[], name: string) =>
  trace.filter((e) => e[0] === 'call' && e[1] === name);
/** The log of the passes but the outline ones: the painter asked for every other pass only. */
function withoutOutline(o: TextObject, env: FontEnv, painter: GlyphPainter): string {
  const only: GlyphPainter = {
    ...painter,
    glyphs: (ctx, g, pass) => {
      if (pass !== 'outline' && pass !== 'glowOutline') painter.glyphs(ctx, g, pass);
    },
  };
  return traceDigest(draw(o, env, only as ReturnType<typeof makeWarpPainter>).trace);
}

describe('judge-40 D: an even outline on bent text (EVEN_BENT_OUTLINE_ON)', () => {
  it('is on by default', () => {
    expect(EVEN_BENT_OUTLINE_ON).toBe(true);
  });

  for (const preset of ['textSlantUp', 'textInflate', 'textWave1'] as const) {
    it(`${preset}: the outline pass strokes each grapheme's mapped outline once, unclipped, untransformed`, () => {
      const o = obj('HHHH', preset, OUTLINED);
      const ctx = draw(o, outlineEnv(), on());
      expect(calls(ctx.trace, 'stroke')).toHaveLength(4);
      expect(calls(ctx.trace, 'strokeText')).toHaveLength(0);
      // Stroked at the run's line width, in the box's own space (the paint's scale and the box's turn only).
      const at = ctx.trace.findIndex((e) => e[0] === 'call' && e[1] === 'stroke');
      const widths = ctx.trace.slice(0, at).filter((e) => e[0] === 'set' && e[1] === 'lineWidth');
      expect(widths.at(-1)?.[2]).toBe(2 * OUTLINED.outline.width);
      const before = off();
      const was = draw(o, outlineEnv(), before);
      expect(calls(was.trace, 'strokeText').length).toBeGreaterThan(0);
      expect(calls(was.trace, 'stroke')).toHaveLength(0);
    });

    it(`${preset}: every pass but the outline (the fill, its shadow and glow) draws the calls it drew before`, () => {
      const o = obj('Grace Ag', preset, {
        ...OUTLINED,
        shadow: { color: { r: 0, g: 0, b: 0, a: 0.5 }, blur: 6, dx: 4, dy: 4 },
      });
      expect(withoutOutline(o, outlineEnv(), on())).toBe(withoutOutline(o, outlineEnv(), off()));
    });
  }

  // Judge-40 check gochk-2: a glowing outlined slant text strokes its outline twice a draw (the glow's cast and the
  // outline): the glyph outlines are looked up and mapped once for both, and not again for the next draw of the plan.
  it('textSlantUp: the glow and outline passes share one mapping of the glyph outlines, kept for the next draw', () => {
    let looked = 0;
    const base = outlineEnv();
    const env: FontEnv = {
      ...base,
      outlineFor: (f, cp) => {
        looked++;
        return base.outlineFor!(f, cp);
      },
    };
    const o = obj('HHHH', 'textSlantUp', {
      ...OUTLINED,
      glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } },
    });
    clearWarpMemo();
    const painter = on();
    const l = layoutRich(testMeasurer(), o, env);
    painter.plan?.(o, l, env);
    const ctx = traceCtx(3840, 2160);
    paintRich(ctx, o, l, 1, env, { painter, pictures: false });
    expect(calls(ctx.trace, 'stroke')).toHaveLength(8);
    expect(looked).toBe(4);
    const again = traceCtx(3840, 2160);
    paintRich(again, o, l, 1, env, { painter, pictures: false });
    expect(looked).toBe(4);
    // The same drawing calls (the font set for the measures that placed the graphemes is not set again).
    const drawn = (t: readonly TraceEntry[]) => traceDigest(t.filter((e) => e[0] === 'call'));
    expect(drawn(again.trace)).toBe(drawn(ctx.trace));
    // At another scale the outlines are mapped again (the flattening follows the device scale).
    paintRich(traceCtx(3840, 2160), o, l, 2, env, { painter, pictures: false });
    expect(looked).toBe(8);
  });

  // Judge-40 check gochk-2 (GLOW_REDUCED_BLUR_ON): the glow's cast drawn on a reduced scratch canvas (text/glowBlur.ts,
  // which marks the context with its reduction, `Symbol.for('ordo.glowReducedBy')`) cuts and maps as the device pass
  // does (its device scale counts the reduction back: the mapped outlines are found, not mapped again) and strokes a
  // glyph outline through every k-th point. An unmarked context draws every point, as before.
  it("textSlantUp on a glow's reduced scratch: the device pass's mapping, every other point at 1/2", () => {
    let looked = 0;
    const base = outlineEnv();
    const env: FontEnv = {
      ...base,
      outlineFor: (f, cp) => {
        looked++;
        return base.outlineFor!(f, cp);
      },
    };
    const o = obj('HHHH', 'textSlantUp', {
      ...OUTLINED,
      glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } },
    });
    clearWarpMemo();
    const painter = on();
    const l = layoutRich(testMeasurer(), o, env);
    painter.plan?.(o, l, env);
    const device = traceCtx(3840, 2160);
    paintRich(device, o, l, 2, env, { painter, pictures: false });
    expect(looked).toBe(4);
    // The recorder answers no symbol: wrapped, it answers the reduction's.
    const mark = Symbol.for('ordo.glowReducedBy');
    const reduced = new Proxy(traceCtx(1920, 1080), {
      get: (t, k) => (k === mark ? 2 : Reflect.get(t, k)),
      set: (t, k, v) => Reflect.set(t, k, v),
    });
    paintRich(reduced, o, l, 1, env, { painter, pictures: false });
    expect(looked).toBe(4);
    const full = calls(device.trace, 'lineTo').length;
    const half = calls(reduced.trace, 'lineTo').length;
    expect(full).toBeGreaterThan(100);
    expect(half).toBeLessThan(0.6 * full);
    expect(half).toBeGreaterThan(0.4 * full);
    // The same strokes (one path a grapheme, both passes).
    expect(calls(reduced.trace, 'stroke')).toHaveLength(calls(device.trace, 'stroke').length);
  });

  // Judge-40 check gochk-2: an outline stroked from glyph outlines costs as a bent text does (a glow cast around it, a
  // blurred stroke a grapheme: 26 to 77 ms at 4K), so such a slant text is pictured, as a bent one is (made ahead on the
  // outputs, copied by their draws), and its picture keyed by the outlines read (`variant`). Off, without an outline,
  // or without glyph outlines (drawn as 0.16.0 drew it), an affine text is not pictured (it costs what plain text does).
  it('an outlined slant text drawn from glyph outlines is pictured; off, bare, or without outlines it is not', () => {
    const pictured = (o: TextObject, env: FontEnv, p: ReturnType<typeof makeWarpPainter>) =>
      p.pictured?.(p.plan!(o, layoutRich(testMeasurer(), o, env), env)) ?? false;
    const slant = obj('Rejoice', 'textSlantUp', OUTLINED);
    expect(pictured(slant, outlineEnv(), on())).toBe(true);
    expect(pictured(slant, outlineEnv(), off())).toBe(false);
    expect(pictured(obj('Rejoice', 'textSlantUp'), outlineEnv(), on())).toBe(false);
    const { outlineFor: _none, ...without } = outlineEnv();
    expect(pictured(slant, without, on())).toBe(false);
    // An envelope is pictured either way, as before.
    expect(pictured(obj('Rejoice', 'textInflate', OUTLINED), outlineEnv(), off())).toBe(true);
  });

  // Judge-40 check gochk-4: an envelope run without glyph outlines strokes its outline in slices, which overlap at their
  // seams; a translucent outline shows each overlap. The glow's cast of the outline ('glowOutline', judge-40 B) lies under
  // it: in the glow's colour its body turned the seams into stripes of the two colours. Its body takes the outline's
  // colour (at the glow's alpha, which is what casts the blur: the shadow's colour is the glow's), so a seam shows as on
  // a plain background. Drawn from glyph outlines (no slices) or on a path or affine preset, it keeps the glow's paint.
  it("textInflate without glyph outlines: the glow's cast of the outline takes the outline's colour at the glow's alpha", () => {
    const style = {
      outline: { color: { r: 220, g: 20, b: 20, a: 0.85 }, width: 4 },
      glow: { radius: 10, color: { r: 255, g: 210, b: 0, a: 0.8 } },
    };
    /** The strokeStyle each strokeText of the glow pass (the context's shadow blur set) is drawn with. */
    const castStyles = (o: TextObject, env: FontEnv) => {
      const t = draw(o, env, on()).trace;
      const out: unknown[] = [];
      let st = { stroke: undefined as unknown, blur: 0 as unknown };
      const stack: (typeof st)[] = [];
      for (const e of t) {
        if (e[0] === 'call' && e[1] === 'save') stack.push({ ...st });
        if (e[0] === 'call' && e[1] === 'restore') st = stack.pop() ?? st;
        if (e[0] === 'set' && e[1] === 'strokeStyle') st.stroke = e[2];
        if (e[0] === 'set' && e[1] === 'shadowBlur') st.blur = e[2];
        if (e[0] === 'call' && (e[1] === 'strokeText' || e[1] === 'stroke') && Number(st.blur) > 0)
          out.push(st.stroke);
      }
      return out;
    };
    const legacy = castStyles(obj('Grace', 'textInflate', style), LEGACY_FONT_ENV);
    expect(legacy.length).toBeGreaterThan(0);
    for (const s of legacy) expect(s).toBe('rgba(220,20,20,0.8)');
    const none = castStyles(obj('Grace', 'textInflate', style), {
      ...outlineEnv(),
      outlineFor: () => undefined,
    });
    for (const s of none) expect(s).toBe('rgba(220,20,20,0.8)');
    // From glyph outlines (no slices), and on a path or affine preset: the glow's paint.
    for (const [preset, env] of [
      ['textInflate', outlineEnv()],
      ['textArchUp', LEGACY_FONT_ENV],
      ['textSlantUp', LEGACY_FONT_ENV],
    ] as const) {
      const got = castStyles(obj('Grace', preset, style), env);
      expect(got.length, preset).toBeGreaterThan(0);
      for (const s of got) expect(s, preset).toBe('rgba(255,210,0,0.8)');
    }
  });

  it('a path preset, a text without an outline, and a draw without glyph outlines draw as before', () => {
    const cases: [TextObject, FontEnv][] = [
      [obj('Rejoice', 'textArchUp', OUTLINED), outlineEnv()],
      [obj('Rejoice', 'textSlantUp'), outlineEnv()],
      [obj('Rejoice', 'textInflate'), outlineEnv()],
      [obj('Rejoice', 'textSlantUp', OUTLINED), { ...outlineEnv(), outlineFor: () => undefined }],
      [obj('Rejoice', 'textInflate', OUTLINED), { ...outlineEnv(), outlineFor: () => undefined }],
    ];
    for (const [o, env] of cases)
      expect(traceDigest(draw(o, env, on()).trace)).toBe(traceDigest(draw(o, env, off()).trace));
  });

  it("asks for an outlined bent text's glyph outlines (affine too) and keys its pictures by them", () => {
    const asked: string[] = [];
    let settled = false;
    const env: FontEnv = {
      ...outlineEnv(),
      outlines: (f) => {
        asked.push(f);
        return Promise.resolve();
      },
      outlinesSettled: () => settled,
    };
    for (const preset of ['textSlantUp', 'textInflate'] as const) {
      const o = obj('Rejoice', preset, OUTLINED);
      const l = layoutRich(testMeasurer(), o, env);
      asked.length = 0;
      settled = false;
      const p = on();
      const plan = p.plan!(o, l, env);
      expect(asked.length, preset).toBeGreaterThan(0);
      settled = false;
      const before = p.variant?.(plan) ?? '';
      settled = true;
      expect(p.variant?.(plan) ?? '', preset).not.toBe(before);
      // Off, or without an outline: nothing asked, no variant.
      asked.length = 0;
      const q = off();
      const plain = q.plan!(o, l, env);
      expect(asked, preset).toEqual([]);
      expect(q.variant?.(plain) ?? '').toBe('');
      const bare = obj('Rejoice', preset);
      p.plan!(bare, layoutRich(testMeasurer(), bare, env), env);
      expect(asked, preset).toEqual([]);
      expect(paintPlan(bare, layoutRich(testMeasurer(), bare, env))).toBeDefined();
    }
  });
});
