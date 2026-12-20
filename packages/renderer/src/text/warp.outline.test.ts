import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { traceCtx, traceDigest } from '../trace.test-util.ts';
import { paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import type { FontEnv } from './types.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { makeWarpPainter, WARP_PAINTER } from './warp.ts';
import { fakeOutlineFace, outlineEnv } from './warp-outline.test-util.ts';

/*
 * C3 X2 (B3a-c1) in node with a recording context: with `WARP_OUTLINE_ON` false (as shipped until the gate) and
 * `EVEN_BENT_OUTLINE_ON` false (judge-40 D) the warp painter's calls equal 0.14.0's even where glyph outlines are at hand (digests recorded at 2dfdd8f before any X2
 * change, with the outline environment below: 0.14.0 ignores it).
 */
const BOX = { x: 200, y: 100, w: 1200, h: 450, rotation: 0 };
function obj(text: string, preset: TextWarpPreset, style: Partial<TextObject['style']> = {}): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: BOX,
    text,
    style: { ...DEFAULT_LYRIC_STYLE, fontFamily: 'Golden', fontSizePx: 120, ...style },
    opacity: 1,
    warp: { preset },
  });
}
const OUTLINED = { outline: { color: { r: 255, g: 0, b: 0, a: 1 }, width: 4 } };
const SHADOWED = { shadow: { color: { r: 0, g: 0, b: 0, a: 0.5 }, blur: 6, dx: 4, dy: 4 } };

const OFF_CASES: readonly [name: string, o: TextObject, digest: string][] = [
  ['Wave 1 outlined', obj('HHHH', 'textWave1', OUTLINED), 'd907d507352b93e1:888'],
  [
    'Inflate with a shadow, two lines',
    obj('Grace\nupon grace', 'textInflate', SHADOWED),
    '0d4f986faec5e252:4894',
  ],
  ['Arch Up (path)', obj('Rejoice', 'textArchUp', OUTLINED), '052589e67ef8dd74:116'],
  ['Stop', obj('Agq', 'textStop'), 'acc9936a8ce637e0:2942'],
];

function draw(o: TextObject, env: FontEnv, painter = WARP_PAINTER) {
  clearWarpMemo();
  const ctx = traceCtx(3840, 2160);
  const l = layoutRich(testMeasurer(), o, env);
  painter.warm?.(o);
  paintRich(ctx, o, l, 1, env, { painter });
  return ctx;
}

describe('the warp outline switch off (C3 X2)', () => {
  for (const [name, o, digest] of OFF_CASES)
    it(`${name}: the call log equals 0.14.0's with outlines at hand`, () => {
      // Judge-40 D: with EVEN_BENT_OUTLINE_ON off too (on, the outline of an envelope is stroked from the outlines).
      const ctx = draw(o, outlineEnv(), makeWarpPainter({ evenOutline: false }));
      expect(`${traceDigest(ctx.trace)}:${ctx.trace.length}`).toBe(digest);
    });
});

const ON = makeWarpPainter({ outline: true });
const names = (ctx: { trace: readonly (readonly unknown[])[] }, kind: string) =>
  ctx.trace.filter((e) => e[0] === 'call' && e[1] === kind);
const texts = (ctx: { trace: readonly (readonly unknown[])[] }) =>
  ctx.trace.filter((e) => e[0] === 'call' && (e[1] === 'fillText' || e[1] === 'strokeText')).map((e) => e[2]);

describe('the warp outline path on (C3 X2b, injected)', () => {
  it("draws each grapheme's mapped outline: one stroke a grapheme in the outline pass, no slice clip, no transform", () => {
    const ctx = draw(obj('HHHH', 'textWave1', { ...OUTLINED, shadow: undefined }), outlineEnv(), ON);
    expect(names(ctx, 'stroke')).toHaveLength(4);
    expect(names(ctx, 'fill').length).toBeGreaterThanOrEqual(4);
    expect(names(ctx, 'clip')).toHaveLength(0);
    expect(names(ctx, 'transform')).toHaveLength(0);
    expect(texts(ctx).filter((t) => t === 'H')).toHaveLength(0);
    // Every mapped point is finite and many: the bend is followed point by point.
    const pts = names(ctx, 'lineTo');
    expect(pts.length).toBeGreaterThan(4 * 8);
    for (const p of pts) expect(Number.isFinite(p[2]) && Number.isFinite(p[3])).toBe(true);
  });

  it('a shadow and a glow pass fill the same path', () => {
    const ctx = draw(obj('HH', 'textWave1', { ...SHADOWED, outline: undefined }), outlineEnv(), ON);
    expect(texts(ctx).filter((t) => t === 'H')).toHaveLength(0);
    expect(names(ctx, 'fill').length).toBeGreaterThanOrEqual(4);
  });

  it('a grapheme with no outline keeps its slices; the others are outlined', () => {
    const ctx = draw(obj('HqH', 'textWave1', OUTLINED), outlineEnv(fakeOutlineFace({ missing: 'q' })), ON);
    expect(texts(ctx)).toContain('q');
    expect(texts(ctx)).not.toContain('H');
  });

  it('a glyph whose advance differs from the canvas advance by more than 2 % keeps its slices (ligatures, shaping)', () => {
    const ctx = draw(obj('HH', 'textWave1', OUTLINED), outlineEnv(fakeOutlineFace({ advance: 520 })), ON);
    expect(texts(ctx)).toContain('H');
    expect(names(ctx, 'stroke')).toHaveLength(0);
  });

  it('a letter-spaced run is outlined: the spacing the canvas adds after a grapheme is not taken for a ligature (deepen)', () => {
    for (const spacing of [12, -6]) {
      const ctx = draw(obj('HH', 'textWave1', { ...OUTLINED, letterSpacing: spacing }), outlineEnv(), ON);
      expect(texts(ctx), `${spacing}`).not.toContain('H');
      expect(names(ctx, 'stroke'), `${spacing}`).toHaveLength(2);
    }
  });

  it('a path warp (Arch, Circle, Button) maps every outline point along its path: no glyph drawn as text, no affine', () => {
    for (const preset of ['textArchUp', 'textArchDown', 'textCircle', 'textButton'] as const) {
      const ctx = draw(obj('Rejoice', preset, OUTLINED), outlineEnv(), ON);
      expect(texts(ctx), preset).toHaveLength(0);
      expect(names(ctx, 'transform'), preset).toHaveLength(0);
      expect(names(ctx, 'stroke'), preset).toHaveLength(7);
      for (const p of names(ctx, 'lineTo')) expect(Number.isFinite(p[2]) && Number.isFinite(p[3])).toBe(true);
    }
  });

  it('without outlines in the environment the slices are drawn as with the switch off', () => {
    for (const [o, env] of [
      [obj('Agq', 'textStop'), LEGACY_FONT_ENV],
      [obj('Rejoice', 'textArchUp', OUTLINED), LEGACY_FONT_ENV],
    ] as const) {
      const off = draw(o, env);
      const on = draw(o, env, ON);
      expect(traceDigest(on.trace)).toBe(traceDigest(off.trace));
    }
  });

  it('keys its pictures by which fonts had outlines settled (a sliced picture never serves an outline draw)', () => {
    const o = obj('HH', 'textWave1', OUTLINED);
    let settled = false;
    const env = { ...outlineEnv(), outlinesSettled: () => settled } as FontEnv;
    const l = layoutRich(testMeasurer(), o, env);
    const plan = ON.plan!(o, l, env);
    const before = ON.variant!(plan);
    settled = true;
    const after = ON.variant!(plan);
    expect(before).not.toBe(after);
    expect(after).toBe('|o1');
    const off = makeWarpPainter({ evenOutline: false });
    expect(off.variant?.(off.plan!(o, l, env)) ?? '').toBe('');
    // Judge-40 D (EVEN_BENT_OUTLINE_ON, the default): an outlined envelope text's outline is stroked from the outlines
    // with the outline switch off too, so its pictures are keyed by them as well.
    expect(WARP_PAINTER.variant?.(WARP_PAINTER.plan!(o, l, env)) ?? '').toBe('|o1');
  });
});
