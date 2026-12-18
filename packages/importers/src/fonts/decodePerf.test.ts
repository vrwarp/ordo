/**
 * Deepen round 2 (K4, 4K performance pass): the decoder's faster paths make the same bytes as the plain ones.
 * - `sfntChecksum` reads whole words without a per-byte fallback and the last partial word on its own: the same sum
 *   as the spec's word-by-word sum with zero padding, for every tail length and offset into a shared buffer.
 * - The CTF rebuild reuses one set of writers glyph after glyph (instructions, x and y coordinates): a font of many
 *   glyphs of different sizes, rebuilt twice and in another order of decodes, gives the same tables each time, and a
 *   glyph's bytes do not depend on the glyph before it.
 * The golden faces' bytes are pinned by apps/hub/test/eot-parity.test.ts and eotCharacter.ts (sha256 per part).
 */
import { describe, expect, it } from 'vitest';
import { lzcompEncode, mtxOf, sfntOf } from './hostile.test-util.ts';
import { ctfToTables, mtxToTables } from './mtx.ts';
import { sfntChecksum } from './sfntWrite.ts';

/** The spec's checksum: big-endian words, the last padded with zeros (as before K4). */
function plainChecksum(b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) {
    const v = ((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0);
    sum = (sum + (v >>> 0)) >>> 0;
  }
  return sum;
}

const LIM = {
  outBytes: 64 * 2 ** 20,
  glyphs: 65_535,
  contoursPerGlyph: 4_096,
  pointsPerGlyph: 65_535,
  tables: 64,
};

/** CTF's 255USHORT. */
function u255(v: number): number[] {
  if (v < 253) return [v];
  if (v < 506) return [255, v - 253];
  if (v < 759) return [254, v - 506];
  return [253, (v >> 8) & 0xff, v & 0xff];
}

/** A CTF glyph record: `contours` contours of `points` points each (triplet flag 11: dx only), `push` values, `code` bytes. */
function glyphRecord(contours: number, points: number, push: number, code: number): number[] {
  if (contours === 0) return [0, 0];
  const out = [0, contours];
  for (let c = 0; c < contours; c++) out.push(...u255(c === 0 ? points - 1 : points));
  const n = contours * points;
  for (let i = 0; i < n; i++) out.push(i % 3 === 0 ? 0x80 | 11 : 11);
  for (let i = 0; i < n; i++) out.push((i * 37) & 0xff);
  out.push(...u255(push), ...u255(code));
  return out;
}

/** A CTF font (head, maxp, glyf) of the glyph records given. */
function ctfOf(records: readonly number[][]): Uint8Array {
  const head = new Uint8Array(54);
  head.set([0, 1, 0, 0], 0);
  const maxp = new Uint8Array(32);
  maxp.set([0, 1, 0, 0, (records.length >> 8) & 0xff, records.length & 0xff], 0);
  return sfntOf([
    { tag: 'head', data: head },
    { tag: 'maxp', data: maxp },
    { tag: 'glyf', data: new Uint8Array(records.flat()) },
  ]);
}

describe('K4 decoder fast paths keep the bytes', () => {
  it('sfntChecksum equals the word-by-word sum with zero padding for every tail and offset', () => {
    let seed = 7;
    const rnd = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return seed & 0xff;
    };
    const big = new Uint8Array(4_099);
    for (let i = 0; i < big.length; i++) big[i] = rnd();
    for (let off = 0; off < 5; off++)
      for (let len = 0; len <= 37; len++) {
        const b = big.subarray(off, off + len);
        expect(sfntChecksum(b), `offset ${off} length ${len}`).toBe(plainChecksum(b));
      }
    expect(sfntChecksum(big)).toBe(plainChecksum(big));
    const ones = new Uint8Array(4_097).fill(0xff);
    expect(sfntChecksum(ones)).toBe(plainChecksum(ones));
  });

  it('the CTF rebuild writes each glyph the same whatever glyph came before it (reused writers)', () => {
    // Glyphs of growing, then shrinking size: a writer reused after a large glyph must not leak its bytes into a small one.
    const shapes = [
      [1, 3, 2, 1],
      [4, 300, 40, 60],
      [1, 4, 0, 0],
      [2, 2000, 300, 400],
      [1, 5, 1, 2],
      [0, 0, 0, 0],
      [3, 7, 9, 5],
    ] as const;
    const records = shapes.map(([c, p, push, code]) => glyphRecord(c, p, push, code));
    const pushData = new Uint8Array(shapes.reduce((n, s) => n + s[2], 0)).map((_, i) => (i * 11) % 240);
    const codeData = new Uint8Array(shapes.reduce((n, s) => n + s[3], 0)).map((_, i) => (i * 5) & 0xff);
    const ctfFor = (order: number[]) => ctfOf(order.map((i) => records[i]!));
    const tablesOf = (order: number[]) => {
      const pushes = order.flatMap((i) => [...pushData.subarray(...range(shapes, i, 2))]);
      const codes = order.flatMap((i) => [...codeData.subarray(...range(shapes, i, 3))]);
      return ctfToTables(ctfFor(order), new Uint8Array(pushes), new Uint8Array(codes), LIM);
    };
    const glyphsOf = (order: number[]) => {
      const t = tablesOf(order);
      const glyf = t.find((x) => x.tag === 'glyf')!.data;
      const loca = t.find((x) => x.tag === 'loca')!.data;
      const dv = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
      return order.map((_, k) => [...glyf.subarray(dv.getUint32(k * 4), dv.getUint32(k * 4 + 4))]);
    };
    const forward = [0, 1, 2, 3, 4, 5, 6];
    const alone = forward.map((i) => glyphsOf([i])[0]);
    expect(glyphsOf(forward)).toEqual(alone);
    const backward = [...forward].reverse();
    expect(glyphsOf(backward)).toEqual(backward.map((i) => alone[i]));
    expect(tablesOf(forward)).toEqual(tablesOf(forward));
  });

  it('an MTX decode gives the same tables twice in a row and after another font', () => {
    const ctf = ctfOf([glyphRecord(2, 40, 0, 0), glyphRecord(1, 5, 0, 0)]);
    const mtx = mtxOf(lzcompEncode([{ lit: ctf }]));
    const first = mtxToTables(mtx, LIM);
    mtxToTables(mtxOf(lzcompEncode([{ lit: ctfOf([glyphRecord(3, 900, 0, 0)]) }])), LIM);
    expect(mtxToTables(mtx, LIM)).toEqual(first);
  });
});

/** The [start, end) of glyph `i`'s slice of a stream whose per-glyph length is `shapes[*][col]`. */
function range(shapes: readonly (readonly number[])[], i: number, col: number): [number, number] {
  let a = 0;
  for (let k = 0; k < i; k++) a += shapes[k]![col]!;
  return [a, a + shapes[i]![col]!];
}
