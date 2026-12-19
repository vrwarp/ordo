import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GLYF_LIMITS, type GlyphOutline, outlineFace, outlineFaceOfTables } from './glyf.ts';
import { tablesAt } from './reader.ts';

/**
 * C3 X2b: the bounded TrueType outline reader (`glyf.ts`): `loca` + `glyf` simple and composite glyphs as quadratic
 * contours in font units. Untrusted bytes: every fault is undefined, never an exception.
 */
const SANS = new Uint8Array(readFileSync('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf'));

const bboxOf = (g: GlyphOutline) => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of g.contours)
    for (let i = 0; i < c.x.length; i++) {
      x0 = Math.min(x0, c.x[i]!);
      x1 = Math.max(x1, c.x[i]!);
      y0 = Math.min(y0, c.y[i]!);
      y1 = Math.max(y1, c.y[i]!);
    }
  return [x0, y0, x1, y1];
};

describe('the glyf outline reader (C3 X2b)', () => {
  const face = outlineFace(SANS)!;

  it('opens a TrueType face: units per em, a cmap, advances', () => {
    expect(face).toBeDefined();
    expect(face.upm).toBe(2048);
    const h = face.glyphId('H'.codePointAt(0)!);
    expect(h).toBeGreaterThan(0);
    expect(face.advance(h)).toBe(1479);
    expect(face.glyphId(0x10ffff)).toBe(0);
  });

  it("reads simple glyphs: 'H' one contour of straight lines, 'O' two, 'g' curves; the points' box is the glyph's box", () => {
    for (const [ch, contours] of [
      ['H', 1],
      ['O', 2],
      ['g', 2],
    ] as const) {
      const g = face.outline(face.glyphId(ch.codePointAt(0)!))!;
      expect(g, ch).toBeDefined();
      expect(g.contours.length, ch).toBe(contours);
      expect(bboxOf(g), ch).toEqual(g.bbox);
      for (const c of g.contours) expect(c.on.length, ch).toBe(c.x.length);
    }
    const H = face.outline(face.glyphId(72))!;
    expect(H.contours[0]!.x.length).toBe(12);
    expect(H.contours[0]!.on.every(Boolean)).toBe(true);
    const O = face.outline(face.glyphId(79))!;
    expect(O.contours.some((c) => c.on.some((v) => !v))).toBe(true);
  });

  it("reads a composite glyph ('Ä': the A and the dieresis), offsets applied", () => {
    const a = face.outline(face.glyphId(0xc4))!;
    const A = face.outline(face.glyphId(0x41))!;
    expect(a).toBeDefined();
    expect(a.contours.length).toBeGreaterThan(A.contours.length);
    expect(bboxOf(a)).toEqual(a.bbox);
    expect(a.bbox[3]).toBeGreaterThan(A.bbox[3]);
  });

  it('a space has no contours; glyph ids past the face are undefined', () => {
    const sp = face.outline(face.glyphId(32))!;
    expect(sp.contours).toEqual([]);
    expect(face.outline(face.numGlyphs)).toBeUndefined();
    expect(face.outline(-1)).toBeUndefined();
    expect(face.outline(1.5)).toBeUndefined();
  });

  it('bounds: a truncated file, a loca past the glyf table, too deep or too many points are undefined', () => {
    expect(outlineFace(SANS.subarray(0, 5_000))).toBeUndefined();
    expect(outlineFace(new Uint8Array(12))).toBeUndefined();
    const t = tablesAt(SANS, 0)!;
    // loca whose offsets all point past the glyf table.
    const loca = new Uint8Array(t('loca')!);
    const big = loca.slice();
    for (let i = 0; i < big.length; i++) big[i] = 0xff;
    const bad = outlineFaceOfTables((tag) => (tag === 'loca' ? big : t(tag)))!;
    expect(bad === undefined || bad.outline(bad.glyphId(72)) === undefined).toBe(true);
    // A composite that names itself: depth past the limit.
    const glyf = new Uint8Array(t('glyf')!);
    const self = selfComposite(t, glyf);
    const f = outlineFaceOfTables((tag) =>
      tag === 'glyf' ? self.glyf : tag === 'loca' ? self.loca : t(tag),
    )!;
    expect(f.outline(self.gid)).toBeUndefined();
    expect(GLYF_LIMITS).toMatchObject({ points: 4_096, contours: 512, components: 64, depth: 4 });
    // Too many points: a simple glyph claiming 4,097.
    const many = manyPoints(t, glyf);
    const g = outlineFaceOfTables((tag) =>
      tag === 'glyf' ? many.glyf : tag === 'loca' ? many.loca : t(tag),
    )!;
    expect(g.outline(many.gid)).toBeUndefined();
  });

  it('a CFF face or a variable face has no glyf outlines (slices draw it)', () => {
    const t = tablesAt(SANS, 0)!;
    expect(outlineFaceOfTables((tag) => (tag === 'glyf' ? undefined : t(tag)))).toBeUndefined();
    expect(outlineFaceOfTables((tag) => (tag === 'fvar' ? new Uint8Array(16) : t(tag)))).toBeUndefined();
  });
});

/** The face's tables with glyph 'H' replaced by a composite that names itself (long loca kept). */
function patched(t: (tag: string) => Uint8Array | undefined, glyf: Uint8Array, body: Uint8Array) {
  const head = t('head')!;
  const long = ((head[50]! << 8) | head[51]!) === 1;
  const loca = t('loca')!;
  const face = outlineFaceOfTables(t)!;
  const gid = face.glyphId(72);
  const out = new Uint8Array(glyf.length + body.length);
  out.set(glyf);
  out.set(body, glyf.length);
  const l = new Uint8Array(loca);
  const dv = new DataView(l.buffer);
  if (long) {
    dv.setUint32(gid * 4, glyf.length);
    dv.setUint32((gid + 1) * 4, glyf.length + body.length);
  } else {
    dv.setUint16(gid * 2, glyf.length / 2);
    dv.setUint16((gid + 1) * 2, (glyf.length + body.length) / 2);
  }
  return { glyf: out, loca: l, gid };
}

function selfComposite(t: (tag: string) => Uint8Array | undefined, glyf: Uint8Array) {
  const gid = outlineFaceOfTables(t)!.glyphId(72);
  const b = new Uint8Array(10 + 8);
  const dv = new DataView(b.buffer);
  dv.setInt16(0, -1);
  // flags: ARG_1_AND_2_ARE_WORDS | ARGS_ARE_XY_VALUES; glyph index = itself.
  dv.setUint16(10, 0x0003);
  dv.setUint16(12, gid);
  return patched(t, glyf, b);
}

function manyPoints(t: (tag: string) => Uint8Array | undefined, glyf: Uint8Array) {
  const n = 4_097;
  const b = new Uint8Array(10 + 2 + 2 + n * 3 + 2);
  const dv = new DataView(b.buffer);
  dv.setInt16(0, 1);
  dv.setUint16(10, n - 1);
  dv.setUint16(12, 0);
  for (let i = 0; i < n; i++) b[14 + i] = 0x01 | 0x10 | 0x20; // on curve, x and y same
  return patched(t, glyf, b);
}
