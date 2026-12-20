import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { EVEN_BENT_OUTLINE_ON } from '@ordo/domain/fx016.ts';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { traceCtx, traceDigest } from '../trace.test-util.ts';
import { type GlyphPainter, paintPlan, paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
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
