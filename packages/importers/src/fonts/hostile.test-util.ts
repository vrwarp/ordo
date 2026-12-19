/**
 * Hostile embedded font parts for the decoder's tests (C4 deepen, track B): an LZCOMP encoder (the decode side's
 * adaptive Huffman mirrored, `mtx.ts`), so a test can write MicroType Express streams that decompress far past their
 * size (bombs) or rebuild into far more than they hold (CTF amplification), an EOT writer and a minimal sfnt writer.
 * Pure (Uint8Array only), so the same parts reach the decoder in Node and in a browser worker. Never shipped.
 */

const PRELOAD = 2 * 32 * 96 + 4 * 256;

class BitOut {
  private readonly bytes: number[] = [];
  private cur = 0;
  private cnt = 0;
  bit(b: number): void {
    this.cur = (this.cur << 1) | (b & 1);
    if (++this.cnt === 8) {
      this.bytes.push(this.cur);
      this.cur = 0;
      this.cnt = 0;
    }
  }
  value(v: number, n: number): void {
    for (let i = n - 1; i >= 0; i--) this.bit(Math.floor(v / 2 ** i) & 1);
  }
  finish(): Uint8Array {
    // Padding the last byte, then a few bytes so a decoder reading ahead never runs out.
    while (this.cnt) this.bit(0);
    return new Uint8Array([...this.bytes, 0, 0, 0, 0]);
  }
}

/** The spec's adaptive Huffman coder (AHUFF.C), encode side: the same tree as `mtx.ts`'s decoder, step for step. */
class AHuffEnc {
  private readonly up: Int32Array;
  private readonly left: Int32Array;
  private readonly right: Int32Array;
  private readonly code: Int32Array;
  private readonly weight: Float64Array;
  private readonly index: Int32Array;
  constructor(range: number) {
    const n = 2 * range;
    this.up = new Int32Array(n);
    this.left = new Int32Array(n);
    this.right = new Int32Array(n);
    this.code = new Int32Array(n);
    this.weight = new Float64Array(n);
    this.index = new Int32Array(range);
    this.weight[0] = Number.MAX_VALUE;
    for (let i = 2; i < n; i++) {
      this.up[i] = i >> 1;
      this.weight[i] = 1;
    }
    for (let i = 1; i < range; i++) {
      this.left[i] = 2 * i;
      this.right[i] = 2 * i + 1;
    }
    for (let i = 0; i < range; i++) {
      this.code[i] = -1;
      this.code[range + i] = i;
      this.left[range + i] = -1;
      this.right[range + i] = -1;
      this.index[i] = range + i;
    }
    for (let i = range - 1; i >= 1; i--) this.weight[i] = this.weight[2 * i]! + this.weight[2 * i + 1]!;
    if (range > 256 && range < 512) {
      this.update(this.index[256]!);
      this.update(this.index[257]!);
      for (let i = 0; i < 12; i++) this.update(this.index[range - 3]!);
      for (let i = 0; i < 6; i++) this.update(this.index[range - 2]!);
    } else {
      for (let j = 0; j < 2; j++) for (let i = 0; i < range; i++) this.update(this.index[i]!);
    }
  }
  private swap(a: number, b: number): void {
    const { up, left, right, code, weight, index } = this;
    const upa = up[a]!;
    const upb = up[b]!;
    let t = left[a]!;
    left[a] = left[b]!;
    left[b] = t;
    t = right[a]!;
    right[a] = right[b]!;
    right[b] = t;
    t = code[a]!;
    code[a] = code[b]!;
    code[b] = t;
    const w = weight[a]!;
    weight[a] = weight[b]!;
    weight[b] = w;
    up[a] = upa;
    up[b] = upb;
    for (const x of [a, b]) {
      const c = code[x]!;
      if (c < 0) {
        up[left[x]!] = x;
        up[right[x]!] = x;
      } else index[c] = x;
    }
  }
  private update(start: number): void {
    const { up, weight } = this;
    let a = start;
    while (a !== 1) {
      const wa = weight[a]!;
      let b = a - 1;
      if (weight[b] === wa) {
        do b--;
        while (weight[b] === wa);
        b++;
        if (b > 1) {
          this.swap(a, b);
          a = b;
        }
      }
      weight[a] = wa + 1;
      a = up[a]!;
    }
    this.weight[1]!++;
  }
  write(sym: number, out: BitOut): void {
    const path: number[] = [];
    let a = this.index[sym]!;
    while (a !== 1) {
      const p = this.up[a]!;
      path.push(this.right[p] === a ? 1 : 0);
      a = p;
    }
    for (let i = path.length - 1; i >= 0; i--) out.bit(path[i]!);
    this.update(this.index[sym]!);
  }
}

/** One LZCOMP step: literal bytes, or a copy of the `length` bytes just before (a doubling of what is there). */
export type LzStep = { lit: Uint8Array } | { again: number };

const digits = (v: number, base: number): number[] => {
  const d: number[] = [];
  do {
    d.unshift(v % base);
    v = Math.floor(v / base);
  } while (v > 0);
  return d;
};

/**
 * An LZCOMP block (no run-length layer) of `steps`. `{again: n}` repeats the `n` bytes before it (preload included),
 * coded as one copy at distance 1: a few bits for any `n`, so a block of a few dozen bytes decodes to many MiB.
 */
export function lzcompEncode(steps: readonly LzStep[]): Uint8Array {
  let outLen = 0;
  for (const s of steps) outLen += 'lit' in s ? s.lit.length : s.again;
  const out = new BitOut();
  out.bit(0); // no run-length layer
  const dist = new AHuffEnc(8);
  const len = new AHuffEnc(8);
  out.value(outLen, 24);
  let ranges = 1;
  while (2 ** (3 * ranges) < outLen) ranges++;
  const sym = new AHuffEnc(256 + 8 * ranges + 3);
  let pos = PRELOAD;
  for (const s of steps) {
    if ('lit' in s) {
      for (const v of s.lit) sym.write(v, out);
      pos += s.lit.length;
      continue;
    }
    const n = s.again;
    if (n < 2 || n > pos) throw new Error(`a copy of ${n} bytes at ${pos} reaches before the history`);
    const ld = digits(n - 2, 4);
    sym.write(256 + (ld[0]! | (ld.length > 1 ? 4 : 0)), out); // one distance digit: distance 1
    for (let i = 1; i < ld.length; i++) len.write(ld[i]! | (i < ld.length - 1 ? 4 : 0), out);
    dist.write(0, out);
    pos += n;
  }
  return out.finish();
}

/** Steps writing `head` once, then `unit` `count` times (doubling copies: a few bytes for any count). */
export function repeated(head: Uint8Array, unit: Uint8Array, count: number): LzStep[] {
  // A copy is at least 2 bytes: a 1-byte unit is written twice before the first copy.
  const first = Math.min(count, unit.length < 2 ? 2 : 1);
  const steps: LzStep[] = [
    { lit: new Uint8Array([...head, ...Array.from({ length: first }, () => [...unit]).flat()]) },
  ];
  let have = first;
  while (have < count) {
    const n = Math.min(have, count - have);
    steps.push({ again: n * unit.length });
    have += n;
  }
  return steps;
}

/** An MTX stream (version 3) of three LZCOMP blocks (an empty block is left out, as `mtxToTables` reads it). */
export function mtxOf(
  ctf: Uint8Array,
  push: Uint8Array = new Uint8Array(0),
  code: Uint8Array = new Uint8Array(0),
): Uint8Array {
  const off2 = 10 + ctf.length;
  const off3 = off2 + push.length;
  const out = new Uint8Array(off3 + code.length);
  out[0] = 3;
  out.set([(off2 >> 16) & 0xff, (off2 >> 8) & 0xff, off2 & 0xff], 4);
  out.set([(off3 >> 16) & 0xff, (off3 >> 8) & 0xff, off3 & 0xff], 7);
  out.set(ctf, 10);
  out.set(push, off2);
  out.set(code, off3);
  return out;
}

const be16 = (v: number) => [(v >> 8) & 0xff, v & 0xff];
const be32 = (v: number) => [(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];

/** A table directory and its tables (CTF and sfnt share the layout), tables 4-byte aligned, no checksums. */
export function sfntOf(
  tables: readonly { tag: string; data: Uint8Array }[],
  version = 0x00010000,
): Uint8Array {
  const head = 12 + 16 * tables.length;
  let size = head;
  const at: number[] = [];
  for (const t of tables) {
    at.push(size);
    size += (t.data.length + 3) & ~3;
  }
  const out = new Uint8Array(size);
  out.set([...be32(version), ...be16(tables.length), 0, 0, 0, 0, 0, 0]);
  tables.forEach((t, i) => {
    const e = 12 + 16 * i;
    out.set(
      [...[...t.tag].map((c) => c.charCodeAt(0)), 0, 0, 0, 0, ...be32(at[i]!), ...be32(t.data.length)],
      e,
    );
    out.set(t.data, at[i]!);
  });
  return out;
}

/**
 * The prefix of a CTF font whose glyf stream is `glyphs` copies of one record (the stream itself is `repeated` after
 * it): `head`, `maxp` (numGlyphs) and `glyf` last, its length set for the whole stream.
 */
export function ctfPrefix(glyphs: number, record: Uint8Array): Uint8Array {
  const head = new Uint8Array(54);
  head.set(be32(0x00010000));
  head.set(be32(0x5f0f3cf5), 12);
  head.set(be16(2048), 18);
  const maxp = new Uint8Array(32);
  maxp.set(be32(0x00010000));
  maxp.set(be16(glyphs), 4);
  const glyfAt = 12 + 3 * 16 + head.length + maxp.length;
  const out = new Uint8Array(glyfAt);
  out.set([...be32(0x00010000), ...be16(3)]);
  const entry = (i: number, tag: string, off: number, len: number) =>
    out.set([...[...tag].map((c) => c.charCodeAt(0)), 0, 0, 0, 0, ...be32(off), ...be32(len)], 12 + 16 * i);
  entry(0, 'head', 12 + 48, head.length);
  entry(1, 'maxp', 12 + 48 + head.length, maxp.length);
  entry(2, 'glyf', glyfAt, glyphs * record.length);
  out.set(head, 12 + 48);
  out.set(maxp, 12 + 48 + head.length);
  return out;
}

/**
 * The CTF amplification: a one-point glyph whose instructions push `2 + 5 × hops` values from block 2, each hop
 * (code 252) three bytes in and five 16-bit pushes out (~3.3 times what it reads), one glyph's program just under
 * TrueType's 64 KiB. Answers the glyf record and the push data of one glyph.
 */
export function pushBombGlyph(hops = 6399): { record: Uint8Array; push: Uint8Array } {
  const count = 2 + 5 * hops;
  // nc = 1, one point (end 0), flag 0 (dx 0, dy one byte), push count as 253 + u16, code size 0.
  const record = new Uint8Array([0, 1, 0, 0, 5, 253, ...be16(count), 0]);
  const push: number[] = [253, ...be16(1000), 253, ...be16(1000)];
  for (let i = 0; i < hops; i++) push.push(252, 1, 2);
  return { record, push: new Uint8Array(push) };
}

/** An EOT (v2.1) around `data`; flags 0x4 says the data is MTX compressed. fsType in the header. */
export function eotOf(data: Uint8Array, o: { flags?: number; fsType?: number } = {}): Uint8Array {
  const fixed = new Uint8Array(82);
  const dv = new DataView(fixed.buffer);
  dv.setUint32(8, 0x00020001, true);
  dv.setUint32(12, o.flags ?? 0, true);
  fixed[26] = 1;
  dv.setUint32(28, 400, true);
  dv.setUint16(32, o.fsType ?? 0, true);
  dv.setUint16(34, 0x504c, true);
  // family (no padding word), style, version, full name, root string: all empty.
  const names = new Uint8Array(2 + 4 * 4);
  const out = new Uint8Array(fixed.length + names.length + data.length);
  out.set(fixed);
  out.set(names, fixed.length);
  out.set(data, fixed.length + names.length);
  const o2 = new DataView(out.buffer);
  o2.setUint32(0, out.length, true);
  o2.setUint32(4, data.length, true);
  return out;
}

/**
 * A `name` table of `count` (at most 5,460: the strings start within 64 KiB) Windows English records, each a distinct name id with `len` bytes at the same offset
 * (record 0 is the family, id 1): small on disk, `count × len` bytes of strings to anyone decoding every record.
 */
export function nameBomb(count = 5_000, len = 65_534): Uint8Array {
  const strOff = 6 + count * 12;
  const name = new Uint8Array(strOff + len);
  const dv = new DataView(name.buffer);
  dv.setUint16(2, count);
  dv.setUint16(4, strOff);
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    dv.setUint16(r, 3);
    dv.setUint16(r + 2, 1);
    dv.setUint16(r + 4, 0x409);
    dv.setUint16(r + 6, i === 0 ? 1 : 100 + i);
    dv.setUint16(r + 8, len);
  }
  for (let i = 0; i + 1 < len; i += 2) dv.setUint16(strOff + i, 0x41 + ((i >> 1) % 26));
  return name;
}

/** `ttf` with its `name` table replaced by `name` (appended; the directory entry points at it). */
export function withNameTable(ttf: Uint8Array, name: Uint8Array): Uint8Array {
  const at = (ttf.length + 3) & ~3;
  const out = new Uint8Array(at + name.length);
  out.set(ttf);
  out.set(name, at);
  const dv = new DataView(out.buffer);
  const n = dv.getUint16(4);
  for (let i = 0; i < n; i++)
    if (dv.getUint32(12 + i * 16) === 0x6e616d65) {
      dv.setUint32(12 + i * 16 + 8, at);
      dv.setUint32(12 + i * 16 + 12, name.length);
    }
  return out;
}
