import { DEFAULT_LYRIC_STYLE, type TextObject, type TextWarpPreset } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { clearWarpMemo } from '../geom/textwarp.ts';
import { type TraceCtx, traceCtx } from '../trace.test-util.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import { paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';
import { makeWarpPainter } from './warp.ts';

/*
 * 0.16.0 BT1 (WARP_SPACING_ON, injected as `makeWarpPainter({ spacing })`): letter spacing on bent text. The painter
 * measures each run's ink with that run's own spacing (it measured every run at the spacing the context held at the
 * first draw), and its per-run cut cache is keyed by spacing too. Off: 0.15.0's calls (warp.calls.test.ts pins them).
 */

const BOX = { x: 200, y: 100, w: 1200, h: 450, rotation: 0 };
function obj(
  preset: TextWarpPreset,
  extra: Partial<TextObject> = {},
  style: Partial<TextObject['style']> = {},
) {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: BOX,
    text: 'Hello world',
    style: { ...DEFAULT_LYRIC_STYLE, fontFamily: 'Golden', fontSizePx: 120, ...style },
    opacity: 1,
    warp: { preset },
    ...extra,
  });
}

/** `ctx` with each measureText reported to `seen` (the text and the letter spacing the context held). */
function recording(ctx: TraceCtx, seen: (text: string, spacing: string) => void): TraceCtx {
  return new Proxy(ctx, {
    get(t, k) {
      const v = Reflect.get(t, k);
      if (k !== 'measureText') return v;
      return (text: string) => {
        seen(text, String(Reflect.get(t, 'letterSpacing')));
        return (v as (s: string) => TextMetrics)(text);
      };
    },
  });
}

/** Draws `o` and lists each measureText of a whole run with the letter spacing the context held. */
function measured(o: TextObject, spacing: boolean): { text: string; spacing: string }[] {
  clearWarpMemo();
  const seen: { text: string; spacing: string }[] = [];
  const ctx = recording(traceCtx(3840, 2160), (text, spacing) => seen.push({ text, spacing }));
  const painter = makeWarpPainter({ spacing });
  const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
  paintRich(ctx, o, l, 1, LEGACY_FONT_ENV, { painter, pictures: false });
  return seen;
}

describe('BT1: the warp painter measures each run with its own letter spacing', () => {
  const twoRuns = obj('textInflate', { runs: [{ start: 0, end: 5, letterSpacing: 12 }] });

  it('switch on: the ink of each run is measured at that run’s spacing', () => {
    const seen = measured(twoRuns, true);
    const first = seen.find((s) => s.text === 'Hello');
    const second = seen.find((s) => s.text.trim() === 'world');
    expect(first?.spacing).toBe('12px');
    expect(second?.spacing).toBe('0px');
  });

  it('switch off: 0.15.0 measures every run at the spacing of the first run drawn', () => {
    const seen = measured(twoRuns, false);
    const ink = seen.slice(0, 2);
    expect(new Set(ink.map((s) => s.spacing)).size).toBe(1);
  });

  it('spacing 0 draws the same calls on and off', () => {
    const draw = (spacing: boolean) => {
      clearWarpMemo();
      const ctx = traceCtx(3840, 2160);
      const o = obj('textArchUp');
      const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
      paintRich(ctx, o, l, 1, LEGACY_FONT_ENV, { painter: makeWarpPainter({ spacing }), pictures: false });
      return JSON.stringify(ctx.trace);
    };
    expect(draw(true)).toBe(draw(false));
  });

  it('the cut cache misses when the same run is drawn under another spacing', () => {
    const o = obj('textInflate', {}, { letterSpacing: 12 });
    const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
    const painter = makeWarpPainter({ spacing: true });
    const draw = (spacing: string) => {
      const seen: string[] = [];
      const ctx = recording(traceCtx(3840, 2160), (t, sp) => {
        if ([...t].length === 1) seen.push(sp);
      });
      // The run's spacing as the plan holds it, then the context's set by the pass: both changed between draws.
      const plan = painter.plan!(o, l, LEGACY_FONT_ENV);
      for (const g of plan.glyphs) (g as { spacing: number }).spacing = Number.parseFloat(spacing);
      paintRich(ctx, o, l, 1, LEGACY_FONT_ENV, { painter, pictures: false });
      return seen;
    };
    expect(draw('12px').length).toBeGreaterThan(0);
    // Re-drawn at another spacing: the graphemes are measured again (red: the cuts cached at 12 px were reused).
    expect(draw('4px')).toContain('4px');
  });
});
