import { DEFAULT_LYRIC_STYLE, type Rgba, type TextObject, type TextStyle } from '@ordo/domain';
import { GLOW_AROUND_OUTLINE_ON } from '@ordo/domain/fx016.ts';
import { describe, expect, it } from 'vitest';
import { objectBounds } from '../scene.ts';
import { richTextReach } from '../sprite.ts';
import { traceCtx, traceDigest } from '../trace.test-util.ts';
import { LEGACY_FONT_ENV } from './fonts.ts';
import * as paintModule from './paint.ts';
import { type GlyphPainter, PLAIN_PAINTER, paintPlan, paintRich } from './paint.ts';
import { clampTextObject, layoutRich } from './rich.ts';
import { testMeasurer } from './test-util.ts';

/*
 * 0.16.0 judge-40 theme B (GLOW_AROUND_OUTLINE_ON, default on): the glow pass casts the outlined letter, not the bare
 * glyph fill. With the switch on, the glow pass (shadow blur = the glow's radius) also strokes each outlined run at the
 * outline's line width (pass 'glowOutline', the glow's paint), so the outline no longer covers the glow; the reach
 * estimates grow by the outline's width. Off: the glow pass draws exactly 0.16.0's calls. The switch is injected
 * (paint.ts `setGlowAroundOutline`), never edited.
 */

type Setter = (on: boolean) => () => void;
const setGlow = (on: boolean) =>
  (paintModule as unknown as { setGlowAroundOutline?: Setter }).setGlowAroundOutline?.(on) ?? (() => {});

const rgba = (r: number, g: number, b: number, a = 1): Rgba => ({ r, g, b, a });
const GLOW = { radius: 10, color: rgba(255, 210, 0, 0.8) };
const OUTLINE = { width: 8, color: rgba(200, 30, 30) };

function obj(style: Partial<TextStyle> = {}, extra: Partial<TextObject> = {}): TextObject {
  return clampTextObject({
    id: 't',
    type: 'text',
    box: { x: 100, y: 80, w: 900, h: 300, rotation: 0 },
    text: 'Amazing grace\nhow sweet',
    style: {
      ...DEFAULT_LYRIC_STYLE,
      fontFamily: 'Golden',
      fontSizePx: 48,
      outline: undefined,
      shadow: undefined,
      lang: 'en',
      ...style,
    },
    opacity: 1,
    ...extra,
  });
}

/** The glyph passes a recording painter is asked for, with the state the context holds then. */
function passes(o: TextObject, scale = 1) {
  const seen: { pass: string; text: string; lineWidth: unknown; stroke: unknown; blur: unknown }[] = [];
  const painter: GlyphPainter = {
    kind: 'warp',
    glyphs(ctx, g, pass) {
      seen.push({
        pass,
        text: g.text,
        lineWidth: ctx.lineWidth,
        stroke: ctx.strokeStyle,
        blur: ctx.shadowBlur,
      });
      PLAIN_PAINTER.glyphs(ctx, g, pass);
    },
    rect: (ctx, r, pass) => PLAIN_PAINTER.rect(ctx, r, pass),
  };
  const ctx = traceCtx();
  const l = layoutRich(testMeasurer(), o, LEGACY_FONT_ENV);
  paintRich(ctx, o, l, scale, LEGACY_FONT_ENV, { painter });
  return { seen, plan: paintPlan(o, l), trace: ctx.trace };
}

describe('judge-40 B: the glow around an outlined letter (GLOW_AROUND_OUTLINE_ON)', () => {
  it('is on by default', () => {
    expect(GLOW_AROUND_OUTLINE_ON).toBe(true);
  });

  it('switch on: the glow pass strokes every outlined run at the outline width in the glow paint, blurred', () => {
    const o = obj({ glow: GLOW, outline: OUTLINE }, { runs: [{ start: 0, end: 7, outline: null }] });
    const off = setGlow(true);
    try {
      for (const scale of [1, 2]) {
        const { seen, plan } = passes(o, scale);
        const cast = [...plan.glyphs, ...plan.bullets];
        const outlined = cast.filter((g) => g.outline);
        expect(outlined.length).toBeGreaterThan(0);
        expect(outlined.length).toBeLessThan(cast.length);
        const strokes = seen.filter((s) => s.pass === 'glowOutline');
        expect(strokes.map((s) => s.text)).toEqual(outlined.map((g) => g.text));
        for (const s of strokes) {
          expect(s.lineWidth).toBe(2 * OUTLINE.width);
          expect(s.stroke).toBe(plan.glow!.fill);
          expect(s.blur).toBe(GLOW.radius * scale);
        }
        // Cast in the glow pass: after its fill of the same run, before any outline or fill pass.
        const firstFace = seen.findIndex((s) => s.pass === 'outline' || s.pass === 'fill');
        const lastGlow = seen.map((s) => s.pass).lastIndexOf('glowOutline');
        expect(lastGlow).toBeLessThan(firstFace);
        // The face's outline pass is drawn as before (no shadow, the outline's colour).
        for (const s of seen.filter((x) => x.pass === 'outline')) expect(s.blur ?? 0).toBe(0);
      }
    } finally {
      off();
    }
  });

  it('switch off: no glowOutline pass (the pinned calls of 0.16.0: paint.hooks.test.ts, switch off)', () => {
    const o = obj({ glow: GLOW, outline: OUTLINE });
    const off = setGlow(false);
    let offTrace: string;
    try {
      const { seen, trace } = passes(o);
      expect(seen.some((s) => s.pass === 'glowOutline')).toBe(false);
      offTrace = traceDigest(trace);
    } finally {
      off();
    }
    const on = setGlow(true);
    try {
      expect(traceDigest(passes(o).trace)).not.toBe(offTrace);
    } finally {
      on();
    }
  });

  it('text with only a glow or only an outline draws the same calls on and off', () => {
    for (const style of [{ glow: GLOW }, { outline: OUTLINE }]) {
      const o = obj(style);
      const a = setGlow(true);
      const on = traceDigest(passes(o).trace);
      a();
      const b = setGlow(false);
      const offD = traceDigest(passes(o).trace);
      b();
      expect(on).toBe(offD);
    }
  });

  it('the reach estimates hold the glow around the outline (switch on), as before (switch off)', () => {
    const o = obj({ glow: GLOW, outline: OUTLINE });
    const ctx = traceCtx();
    const a = setGlow(true);
    const reachOn = richTextReach(ctx, o)!;
    const boundsOn = objectBounds(o);
    a();
    const b = setGlow(false);
    const reachOff = richTextReach(ctx, o)!;
    const boundsOff = objectBounds(o);
    b();
    expect(reachOn.x).toBeCloseTo(reachOff.x - OUTLINE.width, 6);
    expect(reachOn.w).toBeCloseTo(reachOff.w + 2 * OUTLINE.width, 6);
    expect(boundsOn.x).toBeCloseTo(boundsOff.x - OUTLINE.width, 6);
    expect(boundsOn.w).toBeCloseTo(boundsOff.w + 2 * OUTLINE.width, 6);
  });
});
