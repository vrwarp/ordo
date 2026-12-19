/**
 * Track W's pure parts (design-editor-tools §3.1, §4.1, §4.2): the one text-look table (`textLooks.ts`; its first
 * four looks are the 0.14.0 contrast cards with their exact values), applying a look and telling which look is
 * active, the glow default colour (the opposite shade of the fill), `newWordArt` (parses, unbent, "Your words",
 * a paint stop as `color`, light on dark), `withWarp` (None removes the field; adjust values kept in bounds) and
 * the contrast hint's thresholds and effective background (outline, box, glow and shadow counted; picture and
 * video backgrounds sampled). Red first.
 */
import {
  DEFAULT_THEME,
  Presentation,
  Slide as SlideSchema,
  TEXT_WARPS,
  TextObject,
  TextStyle,
} from '@ordo/domain';
import { drawnPart } from '@ordo/domain/prerender.ts';
import { describe, expect, it } from 'vitest';
import { NOT_BUILT, newWordArt, withWarp } from '../src/views/editor/ops/insert.ts';
import {
  applyLook,
  CARD_OUTLINE,
  CARD_SHADOW,
  GLOW_SIZES,
  glowFor,
  INSERT_LOOK_ORDER,
  insertBackgroundOf,
  lookActive,
  oppositeShade,
  TEXT_LOOKS,
  textLook,
} from '../src/views/editor/textLooks.ts';
import { contrastNeeded, textContrast } from '../src/views/editor/textContrast.ts';
import { clampWarpAdj, withAdjValue } from '../src/views/editor/warpAdjLabels.ts';

const black = { r: 0, g: 0, b: 0, a: 1 };
const white = { r: 255, g: 255, b: 255, a: 1 };
const at = { cx: 960, cy: 540 };
const dark = { kind: 'solid', color: black } as const;

describe('textLooks.ts (track W)', () => {
  it('holds the eight looks; the first four are the 0.14.0 cards with their exact values', () => {
    expect(TEXT_LOOKS.map((l) => l.id)).toEqual([
      'clean',
      'shadow',
      'outline',
      'both',
      'halo',
      'boxed',
      'gold',
      'sky',
    ]);
    expect(CARD_SHADOW).toEqual({ dx: 0, dy: 4, blur: 12, color: { r: 0, g: 0, b: 0, a: 0.7 } });
    expect(CARD_OUTLINE).toEqual({ width: 4, color: { r: 0, g: 0, b: 0, a: 1 } });
    expect(textLook('clean')).toMatchObject({ label: 'Clean' });
    expect(textLook('shadow')!.shadow).toEqual(CARD_SHADOW);
    expect(textLook('outline')!.outline).toEqual(CARD_OUTLINE);
    expect(textLook('both')).toMatchObject({ outline: CARD_OUTLINE, shadow: CARD_SHADOW });
    expect(INSERT_LOOK_ORDER).toEqual(['both', 'outline', 'shadow', 'halo', 'clean', 'boxed', 'gold', 'sky']);
    expect(textLook('nope')).toBeUndefined();
  });

  it('applying a look sets outline, shadow, glow, box and paint and makes its tile active (only it)', () => {
    const base = { ...DEFAULT_THEME.textBoxDefaults, color: white };
    for (const look of TEXT_LOOKS) {
      const s = applyLook(base, look.id);
      expect(TextStyle.safeParse(s).success, look.id).toBe(true);
      const active = TEXT_LOOKS.filter((l) => lookActive(s, l.id)).map((l) => l.id);
      expect(active, look.id).toEqual([look.id]);
    }
    // The colour is ignored for the first six looks; a gradient look sets a paint stop as color.
    expect(lookActive({ ...applyLook(base, 'both'), color: black }, 'both')).toBe(true);
    const gold = applyLook(base, 'gold');
    expect(gold.paint?.stops.map((x) => x.color)).toContainEqual(gold.color);
    // Clean after Gold removes the gradient; the colour stays.
    const clean = applyLook(gold, 'clean');
    expect(clean.paint).toBeUndefined();
    expect('outline' in clean || 'shadow' in clean || 'glow' in clean || 'fill' in clean).toBe(false);
    expect(clean.color).toEqual(gold.color);
  });

  it('the glow default colour is the opposite shade of the fill; Halo uses it', () => {
    expect(oppositeShade(white)).toEqual(black);
    expect(oppositeShade(black)).toEqual(white);
    expect(oppositeShade({ r: 255, g: 230, b: 0, a: 1 })).toEqual(black);
    expect(oppositeShade({ r: 20, g: 40, b: 120, a: 1 })).toEqual(white);
    expect(GLOW_SIZES).toEqual({ small: 10, medium: 18, large: 28 });
    expect(glowFor({ ...DEFAULT_THEME.textBoxDefaults, color: white }, 18)).toEqual({
      radius: 18,
      color: { ...black, a: 0.8 },
    });
    const halo = applyLook({ ...DEFAULT_THEME.textBoxDefaults, color: black }, 'halo');
    expect(halo.glow).toEqual({ radius: 18, color: { ...white, a: 0.8 } });
  });

  it('the insert background: a picture or video, else black (the screens draw no background as black)', () => {
    const s = SlideSchema.parse({ id: 's', objects: [] });
    const p = Presentation.parse({ id: 'p', title: 'T', kind: 'slides', sections: [], arrangements: [] });
    expect(insertBackgroundOf(s, p)).toEqual(dark);
    expect(insertBackgroundOf({ ...s, backgroundMediaId: 'm' }, p)).toEqual({ kind: 'media' });
    expect(insertBackgroundOf(s, { ...p, backgroundMediaId: 'm' })).toEqual({ kind: 'media' });
    expect(insertBackgroundOf(undefined, undefined)).toEqual(dark);
  });
});

describe('ops/insert.ts: newWordArt and withWarp (track W)', () => {
  it('newWordArt: each look parses, unbent, "Your words", 1200 x 300 at the centre, 120 px bold, its tile active', () => {
    for (const look of TEXT_LOOKS) {
      const o = newWordArt(DEFAULT_THEME, look.id, at, dark);
      expect(TextObject.safeParse(o).success, look.id).toBe(true);
      expect(o.warp).toBeUndefined();
      expect(o.text).toBe('Your words');
      expect(o.box).toEqual({ x: 360, y: 390, w: 1200, h: 300, rotation: 0 });
      expect(o.style).toMatchObject({
        fontSizePx: 120,
        fontWeight: 700,
        fontFamily: DEFAULT_THEME.textBoxDefaults.fontFamily,
        align: 'center',
      });
      expect(lookActive(o.style, look.id), look.id).toBe(true);
      if (o.style.paint) expect(o.style.paint.stops.map((s) => s.color)).toContainEqual(o.style.color);
      else expect(o.style.color).toEqual(white);
    }
    const a = newWordArt(DEFAULT_THEME, 'both', at, dark);
    const b = newWordArt(DEFAULT_THEME, 'both', at, dark);
    expect(a.id).not.toBe(b.id);
  });

  it('newWordArt on a light background takes a deck colour (4.5:1) or black, with a white outline', () => {
    const light = { kind: 'solid', color: white } as const;
    const o = newWordArt(DEFAULT_THEME, 'both', at, light, []);
    expect(o.style.color).toEqual(black);
    expect(o.style.outline?.color).toEqual(white);
    const deck = newWordArt(DEFAULT_THEME, 'outline', at, light, [
      { color: { r: 20, g: 40, b: 160, a: 1 }, uses: 9 },
    ]);
    expect(deck.style.color).toEqual({ r: 20, g: 40, b: 160, a: 1 });
    // Over a picture or video: white with its dark outline/shadow.
    expect(newWordArt(DEFAULT_THEME, 'both', at, { kind: 'media' }).style.color).toEqual(white);
    // An unknown look id is the default look.
    expect(lookActive(newWordArt(DEFAULT_THEME, 'zzz', at, dark).style, 'both')).toBe(true);
  });

  it('withWarp sets a bend (clamped), keeps adjust values that fit, and None removes the field', () => {
    const o = newWordArt(DEFAULT_THEME, 'both', at, dark);
    const bent = withWarp(o, 'textArchUp');
    expect(bent.warp).toEqual({ preset: 'textArchUp' });
    expect(TextObject.safeParse(bent).success).toBe(true);
    const flat = withWarp(bent, undefined);
    expect('warp' in flat).toBe(false);
    expect(withWarp(o, undefined)).toBe(o);
    // A preset not among the 40 is refused (no change).
    expect(withWarp(o, 'nope')).toBe(o);
    // Changing preset drops the old adjust values (they belong to the old preset's handle).
    const adj = {
      ...bent,
      warp: { preset: 'textWave1' as const, adj: [['adj1', 20000]] as [string, number][] },
    };
    expect(withWarp(adj, 'textArchDown').warp).toEqual({ preset: 'textArchDown' });
    expect(() => withWarp(o, 'textCircle')).not.toThrow(NOT_BUILT);
  });
});

describe('textContrast.ts: the contrast hint (track W, Q6)', () => {
  const style = (over: object) => ({ ...DEFAULT_THEME.textBoxDefaults, ...over });
  const grey = { r: 60, g: 60, b: 60, a: 1 };

  it('needs 3:1 for large text (>= 48 px, or bold >= 37 px), 4.5:1 below', () => {
    expect(contrastNeeded(style({ fontSizePx: 48, fontWeight: 400 }))).toBe(3);
    expect(contrastNeeded(style({ fontSizePx: 47, fontWeight: 400 }))).toBe(4.5);
    expect(contrastNeeded(style({ fontSizePx: 37, fontWeight: 700 }))).toBe(3);
    expect(contrastNeeded(style({ fontSizePx: 36, fontWeight: 700 }))).toBe(4.5);
  });

  it('grey text on black is hard to read; an outline >= 3 px, a box or a strong glow counts as its background', () => {
    const plain = style({ color: grey, fontSizePx: 120 });
    expect(textContrast(plain, dark).ok).toBe(false);
    expect(textContrast({ ...plain, outline: { width: 4, color: white } }, dark).ok).toBe(true);
    expect(textContrast({ ...plain, outline: { width: 2, color: white } }, dark).ok).toBe(false);
    expect(textContrast({ ...plain, fill: { color: white, radius: 0 } }, dark).ok).toBe(true);
    expect(textContrast({ ...plain, glow: { radius: 18, color: { ...white, a: 0.8 } } }, dark).ok).toBe(true);
    expect(textContrast({ ...plain, glow: { radius: 4, color: white } }, dark).ok).toBe(false);
    expect(textContrast({ ...plain, glow: { radius: 18, color: { ...white, a: 0.3 } } }, dark).ok).toBe(
      false,
    );
    // White on black is fine; glow-only text is checked like any other.
    expect(textContrast(style({ color: white }), dark).ok).toBe(true);
  });

  it('a gradient fill counts its worst stop; a gradient background its worst stop', () => {
    const paint = {
      kind: 'linear' as const,
      stops: [
        { at: 0, color: white },
        { at: 1, color: grey },
      ],
    };
    expect(textContrast(style({ color: white, paint, fontSizePx: 120 }), dark).ok).toBe(false);
    expect(
      textContrast(style({ color: white, fontSizePx: 120 }), { kind: 'gradient', stops: [black, white] }).ok,
    ).toBe(false);
  });

  it('a picture or video background is judged from samples (10th percentile); without samples no hint', () => {
    const t = style({ color: white, fontSizePx: 120 });
    expect(textContrast(t, { kind: 'media' }).ok).toBe(true);
    expect(textContrast(t, { kind: 'media' }).ratio).toBeUndefined();
    const mostlyDark = [...Array(128)].map((_, i) => (i < 20 ? white : black));
    expect(textContrast(t, { kind: 'media' }, mostlyDark).ok).toBe(false);
    const fewBright = [...Array(128)].map((_, i) => (i < 5 ? white : black));
    expect(textContrast(t, { kind: 'media' }, fewBright).ok).toBe(true);
    // Hostile samples are skipped.
    expect(textContrast(t, { kind: 'media' }, [null, { r: Number.NaN }] as never).ok).toBe(true);
  });
});

describe('fuzz and stale pictures (track W)', () => {
  it('random looks, glows, bends and adjust values always give a text object that parses', () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const presets = [...TEXT_WARPS, 'nope', undefined];
    const values = [Number.NaN, Number.POSITIVE_INFINITY, -1e12, 1e12, 0, 50_000, 21_599_999, -5];
    let o = newWordArt(DEFAULT_THEME, 'both', at, dark);
    for (let i = 0; i < 2000; i++) {
      const r = rnd();
      if (r < 0.25) o = { ...o, style: applyLook(o.style, TEXT_LOOKS[Math.floor(rnd() * 8)]!.id) };
      else if (r < 0.5) o = withWarp(o, presets[Math.floor(rnd() * presets.length)]);
      else if (r < 0.75 && o.warp) {
        const name = ['adj', 'adj1', 'adj2', 'zz'][Math.floor(rnd() * 4)]!;
        o = { ...o, warp: withAdjValue(o.warp, name, values[Math.floor(rnd() * values.length)]!) ?? o.warp };
      } else
        o = { ...o, style: { ...o.style, glow: glowFor(o.style, [10, 18, 28, 80][Math.floor(rnd() * 4)]!) } };
      const parsed = TextObject.safeParse(o);
      expect(parsed.success, `step ${i}`).toBe(true);
      if (o.warp) expect(clampWarpAdj(o.warp)).toEqual(o.warp);
    }
  });

  it("every committed bend or look changes the slide's drawn part (its picture is made again)", () => {
    const o = newWordArt(DEFAULT_THEME, 'both', at, dark);
    const slide = (x: TextObject) => SlideSchema.parse({ id: 's', objects: [x] });
    const key = (x: TextObject) => JSON.stringify(drawnPart(slide(x), [], { wordart: true }));
    const bent = withWarp(o, 'textArchUp');
    const adjusted = { ...bent, warp: withAdjValue(bent.warp!, 'adj', 9_000_000)! };
    const keys = [o, bent, adjusted, { ...o, style: applyLook(o.style, 'gold') }].map(key);
    expect(new Set(keys).size).toBe(4);
    // None returns to the flat key exactly.
    expect(key(withWarp(adjusted, undefined))).toBe(key(o));
  });
});
