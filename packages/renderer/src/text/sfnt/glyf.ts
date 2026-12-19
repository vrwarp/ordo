/**
 * The TrueType outline reader (C3 X2b, B3a-c1; the `sfnt-outlines` reader named by `reader.ts`): a glyph's quadratic
 * contours in font units (y up) from `loca` + `glyf`, simple and composite glyphs, for the WordArt warp painter, which
 * maps every point through the warp (`text/warp-outline.ts`).
 *
 * - **What is read.** `head` (units per em, `indexToLocFormat`), `maxp` (`numGlyphs`), `loca`, `glyf`, `hhea` +
 *   `hmtx` (advances, for the painter's ligature check) and the `cmap` (`cmap.ts`). No hinting, no shaping (no GSUB).
 * - **Not read (undefined: the painter draws slices).** CFF/CFF2 faces (`OTTO`, no `glyf`), variable faces (`fvar`:
 *   an instance's outlines need `gvar`), WOFF/WOFF2 containers, composite components placed by point matching.
 * - **Bounded.** The bytes are untrusted (uploads, deck-embedded faces): every offset is checked by the `Reader`, a
 *   glyph id must be below `maxp.numGlyphs`, and `GLYF_LIMITS` caps the points (a composite's in all), contours,
 *   components and nesting depth. Any fault is undefined, never an exception. Outlines are memoised per face (at most
 *   `GLYF_LIMITS.cached` glyphs).
 *
 * Pure: bytes in, numbers out; imports only `reader.ts` and `cmap.ts`.
 */
import { readCmap } from './cmap.ts';
import { Reader, SFNT_LIMITS, type SfntTables, tablesAt } from './reader.ts';

export const GLYF_LIMITS = {
  /** Points of one glyph (a composite's in all). */
  points: 4_096,
  /** Contours of one glyph. */
  contours: 512,
  /** Components of one composite glyph (all levels). */
  components: 64,
  /** Composite nesting depth (a composite of composites of ...). */
  depth: 4,
  /** Glyph outlines memoised per face. */
  cached: 4_096,
} as const;

/** One closed contour: its points in font units (y up) and whether each is on the curve. */
export interface Contour {
  x: number[];
  y: number[];
  on: boolean[];
}

/** A glyph's outline. */
export interface GlyphOutline {
  contours: Contour[];
  /** The glyph header's box [xMin, yMin, xMax, yMax] (font units); [0, 0, 0, 0] for an empty glyph. */
  bbox: [number, number, number, number];
}

/** A face opened for outlines. */
export interface OutlineFace {
  upm: number;
  numGlyphs: number;
  /** Code point -> glyph id (0: none). */
  glyphId(cp: number): number;
  /** A glyph's advance in font units (undefined past the face). */
  advance(gid: number): number | undefined;
  /** A glyph's outline, or undefined when it cannot be read within the bounds. */
  outline(gid: number): GlyphOutline | undefined;
}

/** The outline face of a TrueType file (or face `index` of a collection); undefined for anything else. */
export function outlineFace(bytes: Uint8Array, index = 0): OutlineFace | undefined {
  try {
    const r = new Reader(bytes);
    if (!r.ok(0, 12)) return undefined;
    if (r.tag(0) === 'ttcf') {
      const n = r.u32(8);
      if (!(index >= 0 && index < n && n <= SFNT_LIMITS.faces) || !r.ok(12, n * 4)) return undefined;
      const t = tablesAt(bytes, r.u32(12 + index * 4));
      return t ? outlineFaceOfTables(t) : undefined;
    }
    if (r.tag(0) === 'OTTO') return undefined;
    const t = tablesAt(bytes, 0);
    return t ? outlineFaceOfTables(t) : undefined;
  } catch {
    return undefined;
  }
}

/** The outline face of a face's tables; undefined without `glyf`/`loca`, with `fvar`, or with a bad header. */
export function outlineFaceOfTables(table: SfntTables): OutlineFace | undefined {
  try {
    const head = table('head');
    const maxp = table('maxp');
    const loca = table('loca');
    const glyf = table('glyf');
    const hhea = table('hhea');
    const hmtx = table('hmtx');
    const cmapT = table('cmap');
    if (!head || !maxp || !loca || !glyf || !hhea || !hmtx || !cmapT || table('fvar')) return undefined;
    const h = new Reader(head);
    if (!h.ok(0, 54)) return undefined;
    const upm = h.u16(18);
    if (upm < 16 || upm > 16_384) return undefined;
    const longLoca = h.i16(50) === 1;
    const mp = new Reader(maxp);
    if (!mp.ok(4, 2)) return undefined;
    const numGlyphs = mp.u16(4);
    const lr = new Reader(loca);
    if (numGlyphs < 1 || !lr.ok(0, (numGlyphs + 1) * (longLoca ? 4 : 2))) return undefined;
    const hh = new Reader(hhea);
    if (!hh.ok(34, 2)) return undefined;
    const longs = hh.u16(34);
    const mt = new Reader(hmtx);
    if (longs < 1 || !mt.ok(0, longs * 4)) return undefined;
    const cmap = readCmap(new Reader(cmapT), SFNT_LIMITS);
    if (!cmap) return undefined;
    const gr = new Reader(glyf);
    const valid = (gid: number) => Number.isInteger(gid) && gid >= 0 && gid < numGlyphs;
    const range = (gid: number): [number, number] | undefined => {
      const a = longLoca ? lr.u32(gid * 4) : lr.u16(gid * 2) * 2;
      const b = longLoca ? lr.u32(gid * 4 + 4) : lr.u16(gid * 2 + 2) * 2;
      if (b < a || !gr.ok(a, b - a)) return undefined;
      return [a, b];
    };
    const cache = new Map<number, GlyphOutline | undefined>();
    return {
      upm,
      numGlyphs,
      glyphId(cp) {
        if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return 0;
        const g = cmap(cp);
        return valid(g) ? g : 0;
      },
      advance(gid) {
        if (!valid(gid)) return undefined;
        return mt.u16(Math.min(gid, longs - 1) * 4);
      },
      outline(gid) {
        if (!valid(gid)) return undefined;
        if (cache.has(gid)) return cache.get(gid);
        let out: GlyphOutline | undefined;
        try {
          const budget = { points: GLYF_LIMITS.points, components: GLYF_LIMITS.components };
          const contours = readGlyph(gr, range, valid, gid, 0, budget);
          const rg = contours ? range(gid) : undefined;
          if (contours && rg) {
            const bbox: GlyphOutline['bbox'] =
              rg[1] - rg[0] >= 10
                ? [gr.i16(rg[0] + 2), gr.i16(rg[0] + 4), gr.i16(rg[0] + 6), gr.i16(rg[0] + 8)]
                : [0, 0, 0, 0];
            out = { contours, bbox };
          }
        } catch {
          out = undefined;
        }
        if (cache.size < GLYF_LIMITS.cached) cache.set(gid, out);
        return out;
      },
    };
  } catch {
    return undefined;
  }
}

type Budget = { points: number; components: number };

/** A glyph's contours (a composite's flattened), within the budget; undefined on any fault. */
function readGlyph(
  r: Reader,
  range: (gid: number) => [number, number] | undefined,
  valid: (gid: number) => boolean,
  gid: number,
  depth: number,
  budget: Budget,
): Contour[] | undefined {
  if (depth > GLYF_LIMITS.depth || !valid(gid)) return undefined;
  const rg = range(gid);
  if (!rg) return undefined;
  const [start, end] = rg;
  if (end === start) return [];
  if (end - start < 10) return undefined;
  const n = r.i16(start);
  return n >= 0
    ? simpleGlyph(r, start + 10, end, n, budget)
    : compositeGlyph(r, range, valid, start + 10, end, depth, budget);
}

function simpleGlyph(r: Reader, at: number, end: number, n: number, budget: Budget): Contour[] | undefined {
  if (n > GLYF_LIMITS.contours) return undefined;
  if (n === 0) return [];
  const within = (off: number, len: number) => off + len <= end && r.ok(off, len);
  if (!within(at, n * 2 + 2)) return undefined;
  const ends: number[] = [];
  for (let i = 0; i < n; i++) {
    const e = r.u16(at + i * 2);
    if (i > 0 && e <= ends[i - 1]!) return undefined;
    ends.push(e);
  }
  const count = ends[n - 1]! + 1;
  if (count > budget.points) return undefined;
  budget.points -= count;
  const instr = r.u16(at + n * 2);
  let p = at + n * 2 + 2 + instr;
  if (!within(at, n * 2 + 2 + instr)) return undefined;
  const flags = new Uint8Array(count);
  for (let i = 0; i < count; ) {
    if (!within(p, 1)) return undefined;
    const f = r.b[r.start + p++]!;
    flags[i++] = f;
    if (f & 0x08) {
      if (!within(p, 1)) return undefined;
      let rep = r.b[r.start + p++]!;
      if (i + rep > count) return undefined;
      while (rep-- > 0) flags[i++] = f;
    }
  }
  const coords = (short: number, same: number): number[] | undefined => {
    const out: number[] = [];
    let v = 0;
    for (let i = 0; i < count; i++) {
      const f = flags[i]!;
      if (f & short) {
        if (!within(p, 1)) return undefined;
        const d = r.b[r.start + p++]!;
        v += f & same ? d : -d;
      } else if (!(f & same)) {
        if (!within(p, 2)) return undefined;
        v += r.i16(p);
        p += 2;
      }
      out.push(v);
    }
    return out;
  };
  const xs = coords(0x02, 0x10);
  if (!xs) return undefined;
  const ys = coords(0x04, 0x20);
  if (!ys) return undefined;
  const out: Contour[] = [];
  let s = 0;
  for (const e of ends) {
    const c: Contour = { x: [], y: [], on: [] };
    for (let i = s; i <= e; i++) {
      c.x.push(xs[i]!);
      c.y.push(ys[i]!);
      c.on.push((flags[i]! & 0x01) !== 0);
    }
    out.push(c);
    s = e + 1;
  }
  return out;
}

function compositeGlyph(
  r: Reader,
  range: (gid: number) => [number, number] | undefined,
  valid: (gid: number) => boolean,
  at: number,
  end: number,
  depth: number,
  budget: Budget,
): Contour[] | undefined {
  const within = (off: number, len: number) => off + len <= end && r.ok(off, len);
  const out: Contour[] = [];
  let p = at;
  for (;;) {
    if (--budget.components < 0 || !within(p, 4)) return undefined;
    const flags = r.u16(p);
    const gid = r.u16(p + 2);
    p += 4;
    // Placed by point matching (ARGS_ARE_XY_VALUES clear): not read.
    if (!(flags & 0x0002)) return undefined;
    let dx: number;
    let dy: number;
    if (flags & 0x0001) {
      if (!within(p, 4)) return undefined;
      dx = r.i16(p);
      dy = r.i16(p + 2);
      p += 4;
    } else {
      if (!within(p, 2)) return undefined;
      const b = r.b;
      dx = (b[r.start + p]! << 24) >> 24;
      dy = (b[r.start + p + 1]! << 24) >> 24;
      p += 2;
    }
    const f2 = (off: number) => r.i16(off) / 16_384;
    let a = 1;
    let bb = 0;
    let c = 0;
    let d = 1;
    if (flags & 0x0008) {
      if (!within(p, 2)) return undefined;
      a = d = f2(p);
      p += 2;
    } else if (flags & 0x0040) {
      if (!within(p, 4)) return undefined;
      a = f2(p);
      d = f2(p + 2);
      p += 4;
    } else if (flags & 0x0080) {
      if (!within(p, 8)) return undefined;
      a = f2(p);
      bb = f2(p + 2);
      c = f2(p + 4);
      d = f2(p + 6);
      p += 8;
    }
    const parts = readGlyph(r, range, valid, gid, depth + 1, budget);
    if (!parts) return undefined;
    for (const k of parts) {
      if (out.length >= GLYF_LIMITS.contours) return undefined;
      const t: Contour = { x: [], y: [], on: k.on.slice() };
      for (let i = 0; i < k.x.length; i++) {
        t.x.push(a * k.x[i]! + c * k.y[i]! + dx);
        t.y.push(bb * k.x[i]! + d * k.y[i]! + dy);
      }
      out.push(t);
    }
    if (!(flags & 0x0020)) return out;
  }
}
