import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { traceCtx, traceDigest } from '../trace.test-util.ts';
import { paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import type { FontEnv } from './types.ts';
import { WARP_PAINTER } from './warp.ts';
import { outlineEnv } from './warp-outline.test-util.ts';

/*
 * C3 X2 (B3a-c1) in node with a recording context: with `WARP_OUTLINE_ON` false (as shipped until the gate) the warp
 * painter's calls equal 0.14.0's even where glyph outlines are at hand (digests recorded at 2dfdd8f before any X2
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
      const ctx = draw(o, outlineEnv());
      expect(`${traceDigest(ctx.trace)}:${ctx.trace.length}`).toBe(digest);
    });
});
