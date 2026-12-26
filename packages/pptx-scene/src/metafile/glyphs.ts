/**
 * Glyph outlines of a TrueType face (`glyf`, `loca`), for text drawn as shapes: an SVG in an `<img>` has only the
 * computer's own fonts, so a picture's words are carried as outlines of the library's faces. A face without them (CFF,
 * a WOFF2 still packed) gives none and the words are written as text. Untrusted, like every font file: bounded reads,
 * undefined for anything malformed.
 */
import { readCmap } from '@ordo/renderer/text/sfnt/cmap.ts';
import { Reader, SFNT_LIMITS, type SfntTables, tablesAt } from '@ordo/renderer/text/sfnt/reader.ts';

/** One contour's commands, in shares of the em, y up. */
export type Outline = (['M' | 'L', number, number] | ['Q', number, number, number, number] | ['Z'])[];
export interface OutlineFace {
  /** The cell above and below the baseline (Windows's own measures), and an average letter's width, in ems. */
  ascent: number;
  descent: number;
  average: number;
  advance(cp: number): number | undefined;
  /** The glyph's outline (empty for a space), or undefined when the face has none for it. */
  outline(cp: number): Outline | undefined;
}
/** A family's face of the library, or undefined. */
export type OutlineSource = (family: string, bold: boolean, italic: boolean) => OutlineFace | undefined;

const MAX_PARTS = 64;
const MAX_POINTS = 20_000;

export function outlineFace(file: Uint8Array): OutlineFace | undefined {
  try {
    const t = tablesAt(file, 0);
    return t && fromTables(t);
  } catch {
    return undefined;
  }
}

function fromTables(t: SfntTables): OutlineFace | undefined {
  const [head, hhea, hmtx, cmapT, loca, glyf, maxp] = [
    'head',
    'hhea',
    'hmtx',
    'cmap',
    'loca',
    'glyf',
    'maxp',
  ].map(t);
  if (!head || !hhea || !hmtx || !cmapT || !loca || !glyf || !maxp) return undefined;
  if (head.length < 54 || hhea.length < 36 || maxp.length < 6) return undefined;
  const H = new Reader(head);
  const V = new Reader(hhea);
  const upem = H.u16(18);
  const long = H.u16(50) === 1;
  const count = new Reader(maxp).u16(4);
  const metrics = V.u16(34);
  const cmap = readCmap(new Reader(cmapT), SFNT_LIMITS);
  if (!cmap || upem < 16 || upem > 32_768 || !metrics || hmtx.length < metrics * 4) return undefined;
  if (loca.length < (count + 1) * (long ? 4 : 2)) return undefined;
  const M = new DataView(hmtx.buffer, hmtx.byteOffset, hmtx.byteLength);
  const L = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
  const G = new DataView(glyf.buffer, glyf.byteOffset, glyf.byteLength);
  const os2 = t('OS/2');
  const O = os2 && os2.length >= 78 ? new DataView(os2.buffer, os2.byteOffset, os2.byteLength) : undefined;
  const at = (g: number) => (long ? L.getUint32(g * 4) : L.getUint16(g * 2) * 2);

  type Point = { x: number; y: number; on: boolean };
  /** A glyph's contours in font units; parts of a composite are placed by their own transforms. */
  const contours = (g: number, depth: number, left: { parts: number; points: number }): Point[][] => {
    if (g >= count || depth > 6 || --left.parts < 0) throw new Error('glyph');
    const [a, b] = [at(g), at(g + 1)];
    if (b <= a) return [];
    if (b > glyf.length || b - a < 10) throw new Error('glyph');
    const n = G.getInt16(a);
    let p = a + 10;
    if (n < 0) {
      const out: Point[][] = [];
      for (;;) {
        const flags = G.getUint16(p);
        const part = G.getUint16(p + 2);
        p += 4;
        let [dx, dy] = [0, 0];
        if (flags & 1) {
          if (flags & 2) [dx, dy] = [G.getInt16(p), G.getInt16(p + 2)];
          p += 4;
        } else {
          if (flags & 2) [dx, dy] = [G.getInt8(p), G.getInt8(p + 1)];
          p += 2;
        }
        let m = [1, 0, 0, 1];
        const f = (o: number) => G.getInt16(o) / 16384;
        if (flags & 8) {
          m = [f(p), 0, 0, f(p)];
          p += 2;
        } else if (flags & 0x40) {
          m = [f(p), 0, 0, f(p + 2)];
          p += 4;
        } else if (flags & 0x80) {
          m = [f(p), f(p + 2), f(p + 4), f(p + 6)];
          p += 8;
        }
        for (const c of contours(part, depth + 1, left))
          out.push(
            c.map((q) => ({
              x: m[0]! * q.x + m[2]! * q.y + dx,
              y: m[1]! * q.x + m[3]! * q.y + dy,
              on: q.on,
            })),
          );
        if (!(flags & 0x20)) return out;
      }
    }
    if (n === 0) return [];
    const ends: number[] = [];
    for (let i = 0; i < n; i++, p += 2) ends.push(G.getUint16(p));
    const total = ends[n - 1]! + 1;
    if ((left.points -= total) < 0) throw new Error('glyph');
    p += 2 + G.getUint16(p);
    const flags: number[] = [];
    while (flags.length < total) {
      const f = G.getUint8(p++);
      flags.push(f);
      if (f & 8) for (let r = G.getUint8(p++); r > 0 && flags.length < total; r--) flags.push(f);
    }
    const axis = (short: number, same: number) => {
      let v = 0;
      return flags.map((f) => {
        if (f & short) v += f & same ? G.getUint8(p++) : -G.getUint8(p++);
        else if (!(f & same)) {
          v += G.getInt16(p);
          p += 2;
        }
        return v;
      });
    };
    const xs = axis(2, 16);
    const ys = axis(4, 32);
    const out: Point[][] = [];
    let from = 0;
    for (const end of ends) {
      const c: Point[] = [];
      for (let i = from; i <= end; i++) c.push({ x: xs[i]!, y: ys[i]!, on: (flags[i]! & 1) === 1 });
      from = end + 1;
      if (c.length > 1) out.push(c);
    }
    return out;
  };

  const made = new Map<number, Outline | undefined>();
  const u = (v: number) => v / upem;
  const draw = (g: number): Outline => {
    const out: Outline = [];
    for (const c of contours(g, 0, { parts: MAX_PARTS, points: MAX_POINTS })) {
      // From a point on the curve: the first, or halfway between two that are not.
      const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
      let k = c.findIndex((q) => q.on);
      const start = k < 0 ? mid(c[c.length - 1]!, c[0]!) : c[k]!;
      if (k < 0) k = -1;
      out.push(['M', u(start.x), u(start.y)]);
      const n = c.length;
      let off: Point | undefined;
      for (let i = 1; i <= (k < 0 ? n : n - 1); i++) {
        const q = c[(k + i + n) % n]!;
        if (q.on) {
          if (off) out.push(['Q', u(off.x), u(off.y), u(q.x), u(q.y)]);
          else out.push(['L', u(q.x), u(q.y)]);
          off = undefined;
        } else {
          if (off) {
            const h = mid(off, q);
            out.push(['Q', u(off.x), u(off.y), u(h.x), u(h.y)]);
          }
          off = q;
        }
      }
      if (off) out.push(['Q', u(off.x), u(off.y), u(start.x), u(start.y)]);
      out.push(['Z']);
    }
    return out;
  };

  const ascent = O ? O.getUint16(74) / upem : V.i16(4) / upem;
  const descent = O ? O.getUint16(76) / upem : -V.i16(6) / upem;
  const average = O ? O.getInt16(2) / upem : 0.5;
  if (!(ascent + descent > 0.2 && ascent + descent < 5)) return undefined;
  return {
    ascent,
    descent,
    average: average > 0.05 ? average : 0.5,
    advance(cp) {
      const g = cmap(cp);
      return g ? M.getUint16(Math.min(g, metrics - 1) * 4) / upem : undefined;
    },
    outline(cp) {
      const g = cmap(cp);
      if (!g) return undefined;
      if (!made.has(g)) {
        let o: Outline | undefined;
        try {
          o = draw(g);
        } catch {
          o = undefined; // a glyph past the bounds or malformed
        }
        made.set(g, o);
      }
      return made.get(g);
    },
  };
}

/**
 * The two characters of Webdings programs draw charts and legends with, its disc and its square, each filling the em:
 * the ones of a text face are far smaller. Measured from PowerPoint's own drawing of a file that names the font.
 */
export const WEBDINGS: OutlineFace = {
  ascent: 0.8,
  descent: 0.2,
  average: 1,
  advance: (cp) => (cp === 0x25cf || cp === 0x25a0 ? 1 : undefined),
  outline(cp) {
    if (cp === 0x25a0)
      return [['M', 0.01, -0.19], ['L', 0.99, -0.19], ['L', 0.99, 0.79], ['L', 0.01, 0.79], ['Z']];
    if (cp !== 0x25cf) return undefined;
    const out: Outline = [['M', 0.99, 0.3]];
    // Eight parabolas: within a thousandth of the circle.
    const r = 0.49;
    const far = r / Math.cos(Math.PI / 8);
    for (let i = 1; i <= 8; i++) {
      const [a, b] = [((i - 0.5) * Math.PI) / 4, (i * Math.PI) / 4];
      out.push([
        'Q',
        0.5 + far * Math.cos(a),
        0.3 + far * Math.sin(a),
        0.5 + r * Math.cos(b),
        0.3 + r * Math.sin(b),
      ]);
    }
    out.push(['Z']);
    return out;
  },
};
