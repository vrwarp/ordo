import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { type TraceCtx, traceCtx } from '../trace.test-util.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import type { RichLayout } from './types.ts';
import { testMeasurer } from './test-util.ts';
import { makeWarpPainter } from './warp.ts';

/*
 * e0b618ea (judge-40 D on a hinting machine) draws an envelope run's slices unhinted (`textRendering =
 * 'geometricPrecision'`). Its rule: the unhinted setting is for the raster only, a grapheme's place is never read back
 * from it. On CI's Chromium measureText follows `textRendering` (unhinted advances differ from hinted ones), so a run
 * measured under it puts its letters elsewhere than the Boxed look's box (`warpedBox`, hinted) measured them, and the
 * per-run cuts (`cutsOf`, cached by run, scale and font) depended on which of the two filled them first (golden
 * wordart cells Deflate and Wave1). A recording context whose measureText gives other, per-letter-uneven widths under
 * 'geometricPrecision' pins it: every call of the draw is the one a context measuring the same in both settings logs,
 * the box is the same whichever caller cut the run first, and the envelope fill is still drawn unhinted.
 */

const BOX = { x: 200, y: 100, w: 1200, h: 450, rotation: 0 };
function obj(preset: TextWarpPreset, boxed = false): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: BOX,
    text: 'Amazing grace',
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Golden',
      fontSizePx: 120,
      shadow: undefined,
      outline: undefined,
      ...(boxed
        ? { fill: { color: { r: 0, g: 0, b: 255, a: 1 }, radius: 0 }, insets: { l: 10, t: 10, r: 10, b: 10 } }
        : {}),
    },
    opacity: 1,
    warp: { preset },
  });
}

type HintCtx = TraceCtx & { measured: string[]; fills: [text: string, rendering: string][] };

/**
 * `traceCtx` with a `textRendering` property ('auto' at first). With `drift`, measureText under 'geometricPrecision'
 * gives each code point its own extra width (as unhinted advances differ from hinted ones by letter); without, the same
 * widths in both settings. Logs the setting each fillText ran under.
 */
function hintCtx(drift: boolean): HintCtx {
  const inner = traceCtx(3840, 2160);
  inner.textRendering = 'auto';
  const measured: string[] = [];
  const fills: [string, string][] = [];
  const get = (k: string) => (inner as unknown as Record<string, unknown>)[k];
  return new Proxy(inner, {
    get(t, k) {
      if (k === 'measured') return measured;
      if (k === 'fills') return fills;
      if (k === 'measureText')
        return (text: string) => {
          const rendering = String(get('textRendering'));
          measured.push(rendering);
          const m = t.measureText(text);
          if (!drift || rendering !== 'geometricPrecision') return m;
          const size = Number(/(\d+(?:\.\d+)?)px/.exec(String(get('font')))?.[1] ?? 10);
          const extra = [...text].reduce(
            (a, ch) => a + (((ch.codePointAt(0)! % 3) - 1) * 0.06 + 0.02) * size,
            0,
          );
          return { ...m, width: m.width + extra, actualBoundingBoxRight: m.actualBoundingBoxRight + extra };
        };
      if (k === 'fillText')
        return (...a: unknown[]) => {
          fills.push([String(a[0]), String(get('textRendering'))]);
          return (t as unknown as Record<string, (...x: unknown[]) => unknown>).fillText!(...a);
        };
      return Reflect.get(t, k);
    },
  }) as HintCtx;
}

function draw(
  o: TextObject,
  drift: boolean,
  box: boolean,
  l: RichLayout = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV),
) {
  const ctx = hintCtx(drift);
  paintRich(ctx, o, l, 1, LEGACY_FONT_ENV, { painter: makeWarpPainter({ box }), pictures: false });
  return ctx;
}

/** The box `paintRich` fills first: [x, y, w, h] of its first rect. */
const boxOf = (ctx: HintCtx) =>
  ctx.trace.find((e) => e[0] === 'call' && (e[1] === 'rect' || e[1] === 'roundRect'))?.slice(2, 6);

const ENVELOPES: TextWarpPreset[] = ['textWave1', 'textDeflate', 'textInflate'];

describe('e0b618ea: measuring for layout never happens under the unhinted setting', () => {
  for (const preset of ENVELOPES)
    for (const box of [false, true])
      it(`${preset}${box ? ' (Boxed)' : ''}: the draw is the one a context measuring alike in both settings gives`, () => {
        clearWarpMemo();
        const ref = draw(obj(preset, box), false, box);
        clearWarpMemo();
        const got = draw(obj(preset, box), true, box);
        expect(got.trace).toEqual(ref.trace);
        expect(got.measured).not.toContain('geometricPrecision');
      });

  for (const preset of ENVELOPES)
    it(`${preset}: the Boxed look's box is the same whether the fill or the box cut the run first`, () => {
      const o = obj(preset, true);
      clearWarpMemo();
      const fresh = boxOf(draw(o, true, true));
      // The same layout (its plan and runs memoised by it): a draw without the box hook cuts the run first.
      const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
      clearWarpMemo();
      draw(o, true, false, l);
      expect(boxOf(draw(o, true, true, l))).toEqual(fresh);
    });

  it('the envelope fill is still drawn unhinted; affine and path runs keep their hinting', () => {
    for (const preset of ENVELOPES) {
      clearWarpMemo();
      const f = draw(obj(preset), true, false).fills;
      expect(f.length).toBeGreaterThan(0);
      expect(new Set(f.map(([, r]) => r))).toEqual(new Set(['geometricPrecision']));
    }
    for (const preset of ['textPlain', 'textSlantUp', 'textArchUp', 'textCircle'] as TextWarpPreset[]) {
      clearWarpMemo();
      const f = draw(obj(preset), true, false).fills;
      expect(f.length).toBeGreaterThan(0);
      expect(new Set(f.map(([, r]) => r))).toEqual(new Set(['auto']));
    }
  });
});
