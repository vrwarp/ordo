/**
 * 0.16.0 N2 (pptweb findings): a shape with `useBgFill="1"` over a gradient or picture slide background is filled with
 * that background as a window onto it, as PowerPoint draws it. A Designer full-slide rectangle hides the layout's
 * decorations behind the slide's gradient (church#17, church#18) or picture (church#19); a smaller shape shows the
 * part of the background under it. Off (`ParseOptions.bgFillWindow: false`): 0.15.0, such a shape draws nothing.
 * Synthetic decks only.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { emitSlides, type ParseOptions, parseDeck } from './index.ts';
import type { Fill, ShapeElement } from './ir.ts';
import { buildDeck, type DeckSpec, imageRel, pictureBg, sp } from './test-util.ts';

const W = 12_192_000;
const H = 6_858_000;

/** A radial background as Designer writes it: two stops from the centre's quarter. */
const RADIAL_BG =
  '<p:bg><p:bgPr><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:srgbClr val="F0E0D0"/></a:gs>' +
  '<a:gs pos="100000"><a:srgbClr val="C0B0A0"/></a:gs></a:gsLst><a:path path="circle">' +
  '<a:fillToRect l="50000" t="50000" r="50000" b="50000"/></a:path></a:gradFill><a:effectLst/></p:bgPr></p:bg>';

/** A left-to-right background from red to blue, its end stop half transparent. */
const LINEAR_BG =
  '<p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs>' +
  '<a:gs pos="100000"><a:srgbClr val="0000FF"><a:alpha val="50000"/></a:srgbClr></a:gs></a:gsLst>' +
  '<a:lin ang="0" scaled="0"/></a:gradFill><a:effectLst/></p:bgPr></p:bg>';

const bgShape = (id: number, x: number, y: number, cx: number, cy: number, extra: { rot?: number } = {}) =>
  sp({ id, x, y, cx, cy, ...extra }).replace('<p:sp>', '<p:sp useBgFill="1">');

/** A layout decoration the background shape is meant to hide. */
const DECO = sp({
  id: 9,
  x: 0,
  y: 0,
  cx: W,
  cy: H / 4,
  fill: '<a:solidFill><a:srgbClr val="203040"/></a:solidFill>',
});

function deck(bg: string, shapes: string, rels = false): DeckSpec {
  return {
    layouts: [{ shapes: DECO }],
    slides: [{ bg, shapes, ...(rels ? { rels: [imageRel('rId9', 'image9.png')] } : {}) }],
  };
}

function scene(spec: DeckSpec, opts: ParseOptions = {}) {
  const s = parseDeck(buildDeck(spec), opts).slides[0]!;
  expect(s.error).toBeUndefined();
  return s;
}

/** The slide's own shapes (the layout's decoration is first). */
function own(spec: DeckSpec, opts: ParseOptions = {}): ShapeElement[] {
  return scene(spec, opts).elements.filter((e) => e.from === 'slide') as ShapeElement[];
}

const gradient = (f: Fill) => {
  expect(f.kind).toBe('gradient');
  return f as Extract<Fill, { kind: 'gradient' }>;
};
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

describe('N2: useBgFill over a gradient or picture background (switch on, the default)', () => {
  it("a full-slide shape takes the slide's radial gradient as it is", () => {
    const s = scene(deck(RADIAL_BG, bgShape(2, 0, 0, W, H)));
    const [shape] = s.elements.filter((e) => e.from === 'slide') as ShapeElement[];
    expect(shape!.fill).toEqual(s.background.fill);
    expect(gradient(shape!.fill).path).toBe('circle');
  });

  it("a full-slide shape takes the slide's picture as it is", () => {
    const s = scene(deck(pictureBg('rId9'), bgShape(2, 0, 0, W, H), true));
    const [shape] = s.elements.filter((e) => e.from === 'slide') as ShapeElement[];
    expect(s.background.fill.kind).toBe('picture');
    expect(shape!.fill).toEqual(s.background.fill);
  });

  it('lays the gradient stops on white, as the slide background is drawn', () => {
    const [shape] = own(deck(LINEAR_BG, bgShape(2, 0, 0, W, H)));
    const g = gradient(shape!.fill);
    expect(g.stops.map((st) => st.color)).toEqual([
      { r: 255, g: 0, b: 0, a: 1 },
      { r: 128, g: 128, b: 255, a: 1 },
    ]);
  });

  it('a smaller shape shows the part of a linear gradient under it', () => {
    // From a quarter to a half of the slide's width: red→blue at 25 % and 50 %.
    const [shape] = own(deck(LINEAR_BG, bgShape(2, W / 4, 0, W / 4, H)));
    const g = gradient(shape!.fill);
    expect(g.angle).toBe(0);
    expect(g.scaled).toBeUndefined();
    expect(g.stops.map((st) => st.at)).toEqual([0, 1]);
    const blueOnWhite = { r: 128, g: 128, b: 255 };
    const at = (k: number) => ({
      r: 255 + (blueOnWhite.r - 255) * k,
      g: blueOnWhite.g * k,
      b: blueOnWhite.b * k,
    });
    for (const [st, k] of [
      [g.stops[0]!, 0.25],
      [g.stops[1]!, 0.5],
    ] as const) {
      expect(near(st.color.r, at(k).r, 1e-6) && near(st.color.g, at(k).g) && near(st.color.b, at(k).b)).toBe(
        true,
      );
      expect(st.color.a).toBe(1);
    }
  });

  it('a smaller shape at the slide aspect shows the part of a radial gradient under it', () => {
    // The top-left quarter: the slide's centre is the box's bottom-right corner, and the farthest corner from it is
    // as far as the slide's (both at the slide's aspect), so the stops stay where they are.
    const [corner] = own(deck(RADIAL_BG, bgShape(2, 0, 0, W / 2, H / 2)));
    const g = gradient(corner!.fill);
    expect(g.path).toBe('circle');
    const f = g.focus!;
    expect(near((1 + f.l - f.r) / 2, 1) && near((1 + f.t - f.b) / 2, 1)).toBe(true);
    expect(g.stops.map((st) => Math.round(st.at * 1e6) / 1e6)).toEqual([0, 1]);
    // The middle half: the same centre, half the slide's radius, so the box ends halfway between the two colours.
    const [middle] = own(deck(RADIAL_BG, bgShape(2, W / 4, H / 4, W / 2, H / 2)));
    const m = gradient(middle!.fill);
    const c = m.focus!;
    expect(near((1 + c.l - c.r) / 2, 0.5) && near((1 + c.t - c.b) / 2, 0.5)).toBe(true);
    expect(m.stops.map((st) => Math.round(st.at * 1e6) / 1e6)).toEqual([0, 1]);
    expect(m.stops[0]!.color).toEqual({ r: 0xf0, g: 0xe0, b: 0xd0, a: 1 });
    expect(m.stops[1]!.color).toEqual({ r: 0xd8, g: 0xc8, b: 0xb8, a: 1 });
  });

  it('a smaller shape shows the part of a picture background under it (the shape a window onto it)', () => {
    const spec = deck(pictureBg('rId9'), bgShape(2, W / 4, H / 4, W / 2, H / 2), true);
    const [shape] = own(spec);
    expect(shape!.fill.kind).toBe('picture');
    const p = (shape!.fill as Extract<Fill, { kind: 'picture' }>).picture;
    const r = p.fillRect!;
    expect([r.l, r.t, r.r, r.b].map((v) => Math.round(v * 1e9) / 1e9)).toEqual([-0.5, -0.5, -0.5, -0.5]);
    // Emitted: the picture cut to the shape's box, the middle half of the background picture.
    const out = emitSlides(parseDeck(buildDeck(spec)), {});
    const objects = out.slides[0]!.slide.objects as {
      type: string;
      crop?: { l: number; t: number; r: number; b: number };
    }[];
    const images = objects.filter((o) => o.type === 'image');
    const window = images[images.length - 1]!;
    const c = window.crop!;
    expect([c.l, c.t, c.r, c.b].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0.25, 0.25, 0.25, 0.25]);
  });

  it('a turned shape is still filled, and the approximation is said', () => {
    const notes: string[] = [];
    const s = parseDeck(buildDeck(deck(LINEAR_BG, bgShape(2, W / 4, H / 4, W / 4, H / 4, { rot: 30 }))));
    for (const n of s.slides[0]!.notes ?? []) notes.push(n);
    const [shape] = s.slides[0]!.elements.filter((e) => e.from === 'slide') as ShapeElement[];
    expect(shape!.fill.kind).toBe('gradient');
    expect(notes.some((n) => n.includes('background') && n.includes('approximately'))).toBe(true);
  });

  it('no longer says the shape is not drawn', () => {
    const s = parseDeck(buildDeck(deck(RADIAL_BG, bgShape(2, 0, 0, W, H))));
    expect((s.slides[0]!.notes ?? []).some((n) => n.includes('is not drawn'))).toBe(false);
  });

  it('a shape a hair narrower than the slide is exact (church#18 writes x 1, cx short by 3,479 EMU)', () => {
    // Its aspect differs from the slide's by 0.03 %: half a pixel of 1920, not an approximation worth a note.
    const s = parseDeck(buildDeck(deck(RADIAL_BG, bgShape(2, 1, 0, W - 3_479, H))));
    const [shape] = s.slides[0]!.elements.filter((e) => e.from === 'slide') as ShapeElement[];
    expect(gradient(shape!.fill).path).toBe('circle');
    expect(s.slides[0]!.notes.some((n) => n.includes('approximately'))).toBe(false);
  });
});

describe('N2 switched off (bgFillWindow: false)', () => {
  it('draws no fill, as 0.15.0', () => {
    for (const spec of [
      deck(RADIAL_BG, bgShape(2, 0, 0, W, H)),
      deck(pictureBg('rId9'), bgShape(2, W / 4, H / 4, W / 2, H / 2), true),
    ]) {
      const [shape] = own(spec, { bgFillWindow: false });
      expect(shape?.fill).toEqual({ kind: 'none' });
    }
  });

  /** The emitted deck as stored JSON, each slide's conversion time left out. */
  const stored = (spec: DeckSpec, opts: ParseOptions) => {
    const out = JSON.parse(JSON.stringify(emitSlides(parseDeck(buildDeck(spec), opts), {})));
    for (const s of out.slides) delete s.ms;
    return JSON.stringify(out);
  };
  const both: DeckSpec = {
    layouts: [{ shapes: DECO }],
    slides: [
      { bg: RADIAL_BG, shapes: bgShape(2, 0, 0, W, H) },
      { bg: LINEAR_BG, shapes: bgShape(2, W / 4, 0, W / 4, H) },
      { bg: pictureBg('rId9'), shapes: bgShape(2, 0, 0, W, H), rels: [imageRel('rId9', 'image9.png')] },
    ],
  };
  const hash = (s: string) => ({ sha256: createHash('sha256').update(s).digest('hex'), length: s.length });

  /** sha256 and length of `stored(both)` at e6e13030 (before N2). */
  const BEFORE = { sha256: '0d05baa9fdb12d93d043709ec9b5ee18fc42719d8d18241bb3233d0cfdeccfa9', length: 2923 };

  it("stores exactly 0.15.0's output", () => {
    expect(hash(stored(both, { bgFillWindow: false }))).toEqual(BEFORE);
  });

  it('on (the default), the stored output differs', () => {
    expect(stored(both, {})).not.toBe(stored(both, { bgFillWindow: false }));
  });
});
