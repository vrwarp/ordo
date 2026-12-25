/**
 * Track E's pure parts (design-editor-tools §3.3, §4.1, §4.4, §4.9 "E"): each tile writes its tabled value; Subtle
 * is exactly the 0.14.0 toggle's `DEFAULT_SHAPE_SHADOW`; soft edges are shares of the box's shorter side (rounded,
 * at least 2 px, at most the clamp); the direction chips follow the signs of dx and dy; every write is bounded
 * (`CLAMP.maxEffectPx`, finite numbers, colour channels) whatever it is given; an effect an object does not take
 * leaves it as it is; the rows shown follow both the edit and the draw switches (every combination); each committed
 * effect edit changes the slide's drawn part (the picture is made again) and a random walk of edits always parses.
 * Red first: `withEffect` was track I's stub.
 */
import {
  ImageObject,
  Presentation,
  ShapeObject,
  Slide as SlideSchema,
  type Shadow,
  type SlideObject,
} from '@ordo/domain';
import { drawnPart } from '@ordo/domain/prerender.ts';
import { CLAMP } from '@ordo/renderer';
import { describe, expect, it } from 'vitest';
import {
  DIRECTIONS,
  type EffectName,
  effectRows,
  effectsTarget,
  fxKey,
  GLOW_TILES,
  glowColourFor,
  glowOf,
  glowTileOf,
  INNER_SHADOW_TILES,
  innerShadowTileOf,
  MAX_EFFECT_PX,
  PICTURE_EFFECTS,
  pixelHeavy,
  RANGES,
  REFLECTION_ON,
  reflectionTileOf,
  SHADOW_TILES,
  SHAPE_EFFECTS,
  shadowDirection,
  shadowDistance,
  shadowTileOf,
  SOFT_EDGE_TILES,
  softEdgePx,
  softEdgeShareOf,
  softEdgeTileOf,
  withShadowDirection,
  withShadowDistance,
  withShadowSoftness,
} from '../src/views/editor/effects.ts';
import { DEFAULT_SHAPE_SHADOW, withShadow } from '../src/views/editor/ObjectShapeFields.tsx';
import { withEffect } from '../src/views/editor/ops/insert.ts';

const box = { x: 100, y: 100, w: 800, h: 400, rotation: 0 };
const shape = (over: object = {}): ShapeObject =>
  ShapeObject.parse({
    id: 'sh',
    type: 'shape',
    box,
    shape: 'rect',
    fill: { r: 20, g: 90, b: 200, a: 1 },
    ...over,
  });
const picture = (over: object = {}): ImageObject =>
  ImageObject.parse({ id: 'pic', type: 'image', box, mediaId: 'm1', ...over });
const dark = { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } } as const;
const light = { kind: 'solid', color: { r: 250, g: 250, b: 240, a: 1 } } as const;

describe('tiles write the tabled values (§3.3)', () => {
  it('Subtle is exactly DEFAULT_SHAPE_SHADOW (the 0.14.0 Shadow toggle), so the toggle and the tile agree', () => {
    expect(SHADOW_TILES.subtle).toEqual(DEFAULT_SHAPE_SHADOW);
    expect(shadowTileOf(withShadow(shape(), true).shadow)).toBe('subtle');
  });
  it('shadow tiles: Subtle 4.243/4.243/8 black .4, Strong 8/8/18 black .7; any other shadow is custom', () => {
    expect(withEffect(shape(), 'shadow', SHADOW_TILES.strong).shadow).toEqual({
      dx: 8,
      dy: 8,
      blur: 18,
      color: { r: 0, g: 0, b: 0, a: 0.7 },
    });
    expect(withEffect(picture(), 'shadow', SHADOW_TILES.subtle).shadow).toEqual(DEFAULT_SHAPE_SHADOW);
    expect(shadowTileOf(undefined)).toBeUndefined();
    expect(shadowTileOf(SHADOW_TILES.strong)).toBe('strong');
    expect(shadowTileOf({ ...SHADOW_TILES.strong, blur: 19 })).toBe('custom');
  });
  it('glow tiles: Small 10, Medium 18, Large 28 (the text glow scale), the colour kept when there is one', () => {
    expect(Object.values(GLOW_TILES)).toEqual([10, 18, 28]);
    const g = withEffect(shape(), 'glow', glowOf(GLOW_TILES.medium, undefined, dark));
    expect(g.glow).toEqual({ radius: 18, color: { r: 255, g: 255, b: 255, a: 0.8 } });
    expect(glowTileOf(g.glow)).toBe('medium');
    const red = { r: 200, g: 0, b: 0, a: 1 };
    expect(glowOf(GLOW_TILES.large, red, dark)).toEqual({ radius: 28, color: red });
    expect(glowTileOf({ radius: 12, color: red })).toBe('custom');
  });
  it('a new glow takes the opposite shade of the slide background (white on dark or media, black on light)', () => {
    expect(glowColourFor(dark)).toEqual({ r: 255, g: 255, b: 255, a: 0.8 });
    expect(glowColourFor({ kind: 'media' })).toEqual({ r: 255, g: 255, b: 255, a: 0.8 });
    expect(glowColourFor(light)).toEqual({ r: 0, g: 0, b: 0, a: 0.8 });
    expect(glowColourFor({ kind: 'gradient', stops: [light.color, dark.color] })).toEqual({
      r: 255,
      g: 255,
      b: 255,
      a: 0.8,
    });
  });
  it('soft edges: Small 3 %, Medium 6 %, Large 12 % of the shorter side, rounded, at least 2 px, at most the clamp', () => {
    expect(SOFT_EDGE_TILES).toEqual({ small: 0.03, medium: 0.06, large: 0.12 });
    // 800 x 400: the shorter side is 400.
    expect(softEdgePx(box, SOFT_EDGE_TILES.small)).toBe(12);
    expect(softEdgePx(box, SOFT_EDGE_TILES.medium)).toBe(24);
    expect(softEdgePx(box, SOFT_EDGE_TILES.large)).toBe(48);
    expect(softEdgePx({ ...box, w: 10, h: 30 }, SOFT_EDGE_TILES.small)).toBe(2);
    expect(softEdgePx({ ...box, w: -500, h: 300 }, SOFT_EDGE_TILES.medium)).toBe(18);
    expect(softEdgePx({ ...box, w: 9000, h: 9000 }, SOFT_EDGE_TILES.large)).toBe(CLAMP.maxEffectPx);
    expect(softEdgePx(box, 0)).toBe(0);
    expect(softEdgePx(box, Number.NaN)).toBe(0);
    expect(softEdgeTileOf(box, 24)).toBe('medium');
    expect(softEdgeTileOf(box, 25)).toBe('custom');
    expect(softEdgeTileOf(box, undefined)).toBeUndefined();
    expect(softEdgeShareOf(box, 24)).toBeCloseTo(0.06);
    // The slider's range is 0..25 %: a wider stored soft edge shows at the end.
    expect(softEdgeShareOf(box, 300)).toBe(RANGES.softEdgeShare[1]);
    expect(softEdgeShareOf({ ...box, w: 0 }, 30)).toBe(0);
    expect(withEffect(picture(), 'softEdge', 48).softEdge).toBe(48);
  });
  it('reflection On: stA .5 at 0, endA 0 at .5, blur 1, touching; inner shadow Soft and Strong', () => {
    expect(withEffect(picture(), 'reflection', REFLECTION_ON).reflection).toEqual({
      stA: 0.5,
      stPos: 0,
      endA: 0,
      endPos: 0.5,
      blur: 1,
      dist: 0,
    });
    expect(reflectionTileOf(REFLECTION_ON)).toBe('on');
    expect(reflectionTileOf({ ...REFLECTION_ON, endPos: 0.7 })).toBe('custom');
    expect(INNER_SHADOW_TILES.soft).toEqual({ dx: 4, dy: 4, blur: 10, color: { r: 0, g: 0, b: 0, a: 0.45 } });
    expect(INNER_SHADOW_TILES.strong).toEqual({
      dx: 6,
      dy: 6,
      blur: 16,
      color: { r: 0, g: 0, b: 0, a: 0.7 },
    });
    expect(
      innerShadowTileOf(withEffect(picture(), 'innerShadow', INNER_SHADOW_TILES.strong).innerShadow),
    ).toBe('strong');
  });
  it('None (undefined) removes the field and writes nothing else', () => {
    const p = picture({ shadow: SHADOW_TILES.strong, softEdge: 12, reflection: REFLECTION_ON });
    const q = withEffect(p, 'shadow', undefined);
    expect('shadow' in q).toBe(false);
    const { shadow: _s, ...rest } = p;
    expect(q).toEqual(rest);
  });
});

describe('bounds on every write (and the legacy fields untouched)', () => {
  it('lengths are clamped to 0..maxEffectPx, offsets to ±maxEffectPx, colours to their channels', () => {
    expect(MAX_EFFECT_PX).toBe(CLAMP.maxEffectPx);
    const big = withEffect(shape(), 'shadow', {
      dx: 1e9,
      dy: -1e9,
      blur: 1e9,
      color: { r: 999, g: -4, b: 3.6, a: 7 },
    });
    expect(big.shadow).toEqual({ dx: 500, dy: -500, blur: 500, color: { r: 255, g: 0, b: 4, a: 1 } });
    expect(withEffect(shape(), 'glow', { radius: -5, color: { r: 1, g: 2, b: 3, a: -1 } }).glow).toEqual({
      radius: 0,
      color: { r: 1, g: 2, b: 3, a: 0 },
    });
    expect(withEffect(shape(), 'softEdge', 1e6).softEdge).toBe(500);
    expect(
      withEffect(picture(), 'reflection', { dist: 1e5, blur: -1, stA: 4, stPos: -2, endA: 0.3, endPos: 9 })
        .reflection,
    ).toEqual({ dist: 500, blur: 0, stA: 1, stPos: 0, endA: 0.3, endPos: 1 });
  });
  it('non-finite numbers never reach the draft: a soft edge that is not a number removes the field', () => {
    const s = withEffect(shape({ softEdge: 10 }), 'softEdge', Number.NaN);
    expect('softEdge' in s).toBe(false);
    expect(withEffect(shape(), 'softEdge', 'x').softEdge).toBeUndefined();
    const sh = withEffect(shape(), 'shadow', { dx: Number.NaN, dy: Infinity, blur: undefined, color: null });
    expect(sh.shadow).toEqual({ dx: 0, dy: 0, blur: 0, color: { r: 0, g: 0, b: 0, a: 1 } });
    expect(withEffect(shape(), 'glow', 'big').glow).toBeUndefined();
    expect(ShapeObject.safeParse(sh).success).toBe(true);
  });
  it('an effect the object does not take leaves it as it is (picture glow is not in the schema, Q5)', () => {
    const p = picture();
    expect(withEffect(p, 'glow', glowOf(10, undefined, dark))).toBe(p);
    const s = shape();
    expect(withEffect(s, 'reflection', REFLECTION_ON)).toBe(s);
    expect(withEffect(s, 'innerShadow', INNER_SHADOW_TILES.soft)).toBe(s);
    // Tables, charts, decorations and videos take none (their bars and sections are their own).
    const video = picture({ play: { mediaId: 'v1' } });
    expect(effectsTarget(video)).toBeUndefined();
    expect(withEffect(video, 'shadow', SHADOW_TILES.subtle)).toBe(video);
    expect(effectsTarget(shape())).toBe('shape');
    expect(effectsTarget(picture())).toBe('picture');
  });
  it('legacy fields (shape, fill, radius, stroke) stay as they are', () => {
    const s = shape({ radius: 12, stroke: { width: 3, color: { r: 1, g: 1, b: 1, a: 1 } } });
    const t = withEffect(withEffect(s, 'glow', glowOf(28, undefined, dark)), 'softEdge', 9);
    expect([t.shape, t.fill, t.radius, t.stroke]).toEqual([s.shape, s.fill, s.radius, s.stroke]);
  });
});

describe('shadow Options: softness, distance and the direction chips (dx/dy signs)', () => {
  it('each chip sets the signs of dx and dy and keeps the distance; a chip is pressed from the signs', () => {
    const s = SHADOW_TILES.strong;
    for (const d of DIRECTIONS) {
      const t = withShadowDirection(s, d.id);
      expect([Math.sign(t.dx), Math.sign(t.dy)], d.id).toEqual([d.sx, d.sy]);
      expect(shadowDistance(t)).toBeCloseTo(shadowDistance(s), 2);
      expect(shadowDirection(t)).toBe(d.id);
    }
    // Its arrow (an up arrow turned clockwise by `turn`) points where the shadow falls.
    for (const d of DIRECTIONS) {
      const a = (d.turn * Math.PI) / 180;
      expect([Math.sign(Math.sin(a)), Math.sign(-Math.cos(a))], d.id).toEqual([d.sx, d.sy]);
    }
    expect(shadowDirection({ ...s, dx: 0 })).toBeUndefined();
    expect(shadowDirection({ ...s, dx: -3, dy: 2 })).toBe('bl');
  });
  it('distance keeps the direction; from 0 it falls down right; clamped', () => {
    const up: Shadow = { ...SHADOW_TILES.subtle, dx: -3, dy: -4 };
    const far = withShadowDistance(up, 50);
    expect(far.dx).toBeCloseTo(-30);
    expect(far.dy).toBeCloseTo(-40);
    const z = withShadowDistance({ ...up, dx: 0, dy: 0 }, 10);
    expect(shadowDirection(z)).toBe('br');
    expect(shadowDistance(z)).toBeCloseTo(10, 2);
    expect(shadowDistance(withShadowDistance(up, 1e9))).toBeLessThanOrEqual(Math.SQRT2 * 500);
    expect(withShadowDistance(up, Number.NaN)).toMatchObject({ dx: 0, dy: 0 });
  });
  it('softness is the blur, bounded', () => {
    expect(withShadowSoftness(SHADOW_TILES.subtle, 30).blur).toBe(30);
    expect(withShadowSoftness(SHADOW_TILES.subtle, -3).blur).toBe(0);
    expect(withShadowSoftness(SHADOW_TILES.subtle, 1e7).blur).toBe(500);
  });
  it('the ranges are the design values and within the clamp', () => {
    expect(RANGES).toEqual({
      shadowSoftness: [0, 60],
      shadowDistance: [0, 60],
      glowSize: [0, 80],
      softEdgeShare: [0, 0.25],
      reflectionSize: [0.2, 0.9],
      reflectionGap: [0, 24],
    });
    for (const [lo, hi] of Object.values(RANGES))
      expect(lo >= 0 && hi <= MAX_EFFECT_PX && lo < hi).toBe(true);
  });
});

describe('rows shown only when drawn: the edit switch and the draw switches, every combination', () => {
  it.each([
    [false, false, false],
    [false, false, true],
    [false, true, false],
    [false, true, true],
    [true, false, false],
    [true, false, true],
    [true, true, false],
    [true, true, true],
  ])('effects=%s pictureShadow=%s pictureFx=%s', (effects, pictureShadow, pictureFx) => {
    const sw = { effects, pictureShadow, pictureFx };
    const pic = effectRows('picture', sw);
    expect(pic).toEqual(
      PICTURE_EFFECTS.filter((e) =>
        e === 'shadow' || e === 'softEdge' ? effects && pictureShadow : effects && pictureFx,
      ),
    );
    expect(effectRows('shape', sw)).toEqual(effects ? [...SHAPE_EFFECTS] : []);
  });
  it('the draw switches default to the build constants (both on in 0.15.0)', () => {
    expect(effectRows('picture', { effects: true })).toEqual([...PICTURE_EFFECTS]);
  });
  it('pixel-heavy effects: picture soft edge and inner shadow only (no hover, 100 ms throttle)', () => {
    const heavy = (['picture', 'shape'] as const).flatMap((t) =>
      (['shadow', 'glow', 'softEdge', 'reflection', 'innerShadow'] as EffectName[])
        .filter((e) => pixelHeavy(t, e))
        .map((e) => `${t}:${e}`),
    );
    expect(heavy).toEqual(['picture:softEdge', 'picture:innerShadow']);
    expect(fxKey('a1', 'shadow')).toBe('fx:a1:shadow');
  });
});

describe('stale pictures: every committed effect edit changes the drawn part (the slide is pictured again)', () => {
  const deck = (o: SlideObject) =>
    Presentation.parse({
      id: 'd',
      title: 'D',
      kind: 'slides',
      sections: [
        { id: 'sec', label: 'Main', short: 'M', slides: [SlideSchema.parse({ id: 's1', objects: [o] })] },
      ],
      arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
    }).sections[0]!.slides[0]!;
  const key = (o: SlideObject) => JSON.stringify(drawnPart(deck(o), []));
  it.each([
    ['shape', 'shadow', SHADOW_TILES.subtle],
    ['shape', 'glow', { radius: 18, color: { r: 255, g: 255, b: 255, a: 0.8 } }],
    ['shape', 'softEdge', 12],
    ['picture', 'shadow', SHADOW_TILES.strong],
    ['picture', 'softEdge', 24],
    ['picture', 'reflection', REFLECTION_ON],
    ['picture', 'innerShadow', INNER_SHADOW_TILES.soft],
  ] as const)('%s %s', (kind, effect, value) => {
    const o = kind === 'shape' ? shape() : picture();
    const on = withEffect(o, effect, value);
    expect(key(on)).not.toBe(key(o));
    // and back to None restores the key exactly (no stray field left behind)
    expect(key(withEffect(on, effect, undefined))).toBe(key(o));
  });
});

describe('fuzz: random effect edits always give a schema-valid object', () => {
  // A small seeded generator (no Math.random: the run is reproducible).
  let seed = 0x5eed;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const wild = (): unknown => {
    const r = rnd();
    if (r < 0.1) return Number.NaN;
    if (r < 0.15) return Infinity;
    if (r < 0.2) return -1e12;
    if (r < 0.25) return 'x';
    if (r < 0.3) return undefined;
    return (rnd() - 0.3) * 2000;
  };
  const colour = () => ({ r: wild(), g: wild(), b: wild(), a: wild() });
  const valueFor = (e: EffectName): unknown => {
    if (rnd() < 0.1) return undefined;
    switch (e) {
      case 'shadow':
      case 'innerShadow':
        return { dx: wild(), dy: wild(), blur: wild(), color: colour() };
      case 'glow':
        return { radius: wild(), color: colour() };
      case 'reflection':
        return { dist: wild(), blur: wild(), stA: wild(), stPos: wild(), endA: wild(), endPos: wild() };
      case 'softEdge':
        return wild();
    }
  };
  it('2,000 edits on a shape and a picture, mixed with the Options helpers', () => {
    let s: ShapeObject = shape();
    let p: ImageObject = picture();
    const all: EffectName[] = ['shadow', 'glow', 'softEdge', 'reflection', 'innerShadow'];
    for (let i = 0; i < 2000; i++) {
      const e = all[Math.floor(rnd() * all.length)]!;
      s = withEffect(s, e, valueFor(e));
      p = withEffect(p, e, valueFor(e));
      if (p.shadow && rnd() < 0.3)
        p = withEffect(p, 'shadow', withShadowDistance(p.shadow, wild() as number));
      if (s.shadow && rnd() < 0.3)
        s = withEffect(s, 'shadow', withShadowDirection(s.shadow, DIRECTIONS[i % 4]!.id));
      if (s.shadow && rnd() < 0.3)
        s = withEffect(s, 'shadow', withShadowSoftness(s.shadow, wild() as number));
      const sr = ShapeObject.safeParse(s);
      const pr = ImageObject.safeParse(p);
      expect(sr.success, JSON.stringify(s)).toBe(true);
      expect(pr.success, JSON.stringify(p)).toBe(true);
      // Parsing changes nothing: the written values are already within the schema's bounds.
      expect(sr.data).toEqual(s);
      expect(pr.data).toEqual(p);
    }
  });
});
