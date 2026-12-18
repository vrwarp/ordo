/**
 * MicroType Express (W3C Member Submission "MicroType Express (MTX) Font Format", 2008): the compressed form of a
 * TrueType face inside an EOT (flag TTEMBED_TTCOMPRESSED), as PowerPoint embeds fonts (B3 embedded fonts). Pure:
 * bytes in, bytes out, no I/O, every read bounds-checked, every count and the output bounded (`MtxLimits`). Called on
 * the CPU pool only (`eot.ts` `decodeEmbeddedFont`, pool task `eot`), never on the event loop.
 *
 * - `lzcompDecode`: one LZCOMP block (adaptive Huffman over literal, copy and single-byte-copy symbols with a
 *   preloaded history; optional run-length layer), the spec's Appendix C decoder.
 * - `mtxToSfnt`: the three blocks, then the Compact Table Format (CTF) font of block 1 turned back into TrueType: the
 *   `glyf` records rebuilt from their compact form (triplet-encoded points, 255USHORT counts) with their push data
 *   (block 2) and instructions (block 3), `loca` rebuilt (long offsets), `cvt ` deltas decoded. `hdmx`/`VDMX`
 *   (prediction-encoded, optional) are dropped; the caller's sanitiser (`sfntWrite.ts`) keeps only its whitelist.
 */

/** Bounds of one MTX decode. */
export type MtxLimits = {
  /** Decoded bytes of the three blocks together, run-length expansion included. */
  outBytes: number;
  glyphs: number;
  contoursPerGlyph: number;
  pointsPerGlyph: number;
  tables: number;
};

/** A malformed or over-limit MTX/CTF stream (`eot.ts` maps it to `EotError('mtx' | 'ctf' | 'size')`). */
export class MtxError extends Error {
  readonly code: 'mtx' | 'ctf' | 'size';
  constructor(code: 'mtx' | 'ctf' | 'size', message: string) {
    super(message);
    this.code = code;
    this.name = 'MtxError';
  }
}

const PRELOAD = 2 * 32 * 96 + 4 * 256;
const MAX_2BYTE_DIST = 512;

class BitIn {
  private pos = 0;
  private cnt = 0;
  private cur = 0;
  private readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
  }
  bit(): number {
    if (this.cnt === 0) {
      if (this.pos >= this.b.length) throw new MtxError('mtx', 'LZCOMP data ended early');
      this.cur = this.b[this.pos++]!;
      this.cnt = 8;
    }
    this.cnt--;
    return (this.cur >> this.cnt) & 1;
  }
  value(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bit();
    return v;
  }
}

/** The adaptive Huffman coder of the spec (AHUFF.C), decode side only. */
class AHuff {
  private readonly up: Int32Array;
  private readonly left: Int32Array;
  private readonly right: Int32Array;
  private readonly code: Int32Array;
  private readonly weight: Float64Array;
  private readonly index: Int32Array;
  private readonly bits: BitIn;
  constructor(bits: BitIn, range: number) {
    this.bits = bits;
    const n = 2 * range;
    this.up = new Int32Array(n);
    this.left = new Int32Array(n);
    this.right = new Int32Array(n);
    this.code = new Int32Array(n);
    this.weight = new Float64Array(n);
    this.index = new Int32Array(range);
    // Index 0 is unused; a weight no node reaches keeps the sibling scan of `update` from walking past the root.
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
    // The children (or the symbol) of each node now point back at it (no array per swap: this runs for most
    // symbols an LZCOMP block decodes).
    const ca = code[a]!;
    if (ca < 0) {
      up[left[a]!] = a;
      up[right[a]!] = a;
    } else index[ca] = a;
    const cb = code[b]!;
    if (cb < 0) {
      up[left[b]!] = b;
      up[right[b]!] = b;
    } else index[cb] = b;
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
    weight[1]!++;
  }

  read(): number {
    let a = 1;
    let sym: number;
    do {
      a = this.bits.bit() ? this.right[a]! : this.left[a]!;
      if (a < 0) throw new MtxError('mtx', 'LZCOMP Huffman walk left the tree');
      sym = this.code[a]!;
    } while (sym < 0);
    this.update(a);
    return sym;
  }
}

/** A growable output that refuses to pass its budget. */
class Out {
  buf: Uint8Array;
  len = 0;
  private readonly budget: { left: number };
  constructor(initial: number, budget: { left: number }) {
    this.budget = budget;
    this.buf = new Uint8Array(Math.max(16, Math.min(initial, budget.left)));
  }
  private room(n: number): void {
    if (n > this.budget.left) throw new MtxError('size', 'decoded font passes its size bound');
    if (this.len + n <= this.buf.length) return;
    const next = new Uint8Array(
      Math.min(Math.max(this.buf.length * 2, this.len + n), this.len + this.budget.left),
    );
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  push(v: number): void {
    this.room(1);
    this.budget.left--;
    this.buf[this.len++] = v;
  }
  fill(v: number, n: number): void {
    this.room(n);
    this.budget.left -= n;
    this.buf.fill(v, this.len, this.len + n);
    this.len += n;
  }
  bytes(): Uint8Array {
    return this.buf.subarray(0, this.len);
  }
}

/**
 * One LZCOMP block (Appendix C `MTX_LZCOMP_UnPackMemory`/`Decode`). `budget.left` is the bytes the decoded blocks may
 * still take; a block (or its run-length expansion) past it throws `MtxError('size')`.
 */
export function lzcompDecode(data: Uint8Array, budget: { left: number }): Uint8Array {
  const bits = new BitIn(data);
  const runLength = bits.bit() === 1;
  const dist = new AHuff(bits, 8);
  const len = new AHuff(bits, 8);
  const outLen = bits.value(24);
  if (outLen > budget.left) throw new MtxError('size', 'an LZCOMP block passes the decoded size bound');
  let ranges = 1;
  while (2 ** (3 * ranges) < outLen) ranges++;
  const dup2 = 256 + 8 * ranges;
  const sym = new AHuff(bits, dup2 + 3);
  // The whole history (preload + output) in one buffer: the same bytes the spec's ring of `copyLimit` holds for any
  // copy a compressor can emit; a copy reaching before the preload is malformed.
  const win = new Uint8Array(PRELOAD + outLen);
  let i = 0;
  for (let k = 0; k < 32; k++)
    for (let j = 0; j < 96; j++) {
      win[i++] = k;
      win[i++] = j;
    }
  for (let j = 0; j < 256; j++) {
    win[i++] = j;
    win[i++] = j;
    win[i++] = j;
    win[i++] = j;
  }
  if (!runLength) budget.left -= outLen;
  let pos = PRELOAD;
  const end = PRELOAD + outLen;
  while (pos < end) {
    const s = sym.read();
    if (s < 256) win[pos++] = s;
    else if (s === dup2) win[pos] = win[pos++ - 2]!;
    else if (s === dup2 + 1) win[pos] = win[pos++ - 4]!;
    else if (s === dup2 + 2) win[pos] = win[pos++ - 6]!;
    else {
      // Length: 2 bits per symbol while bit 2 is set, the first two in the copy symbol; then the distance's 3-bit
      // symbols, as many as the copy symbol says.
      let bitsv = s - 256;
      const nd = Math.floor(bitsv / 8) + 1;
      bitsv %= 8;
      let length = 0;
      for (;;) {
        length = length * 4 + (bitsv & 3);
        if (length > outLen) throw new MtxError('mtx', 'LZCOMP copy longer than its block');
        if ((bitsv & 4) === 0) break;
        bitsv = len.read();
      }
      length += 2;
      let distance = 0;
      for (let k = 0; k < nd; k++) distance = distance * 8 + dist.read();
      distance += 1;
      if (distance >= MAX_2BYTE_DIST) length++;
      const from = pos - distance - length + 1;
      if (from < 0 || pos + length > end) throw new MtxError('mtx', 'LZCOMP copy outside its block');
      for (let k = 0; k < length; k++) win[pos++] = win[from + k]!;
    }
  }
  const raw = win.subarray(PRELOAD);
  if (!runLength) return raw;
  // The run-length layer: the first byte names the escape; escape 0 is the escape itself, escape n v is n times v.
  const out = new Out(outLen, budget);
  let state = 0;
  let esc = 0;
  let count = 0;
  for (const v of raw) {
    if (state === 0) {
      esc = v;
      state = 1;
    } else if (state === 1) {
      if (v === esc) state = 2;
      else out.push(v);
    } else if (state === 2) {
      count = v;
      if (count === 0) {
        out.push(esc);
        state = 1;
      } else state = 3;
    } else {
      out.fill(v, count);
      state = 1;
    }
  }
  return out.bytes();
}

/** A bounds-checked big-endian reader. */
class Cur {
  readonly b: Uint8Array;
  p: number;
  readonly end: number;
  constructor(b: Uint8Array, p = 0) {
    this.b = b;
    this.p = p;
    this.end = b.length;
  }
  private need(n: number): void {
    if (this.p + n > this.end) throw new MtxError('ctf', 'CTF data ended early');
  }
  u8(): number {
    this.need(1);
    return this.b[this.p++]!;
  }
  u16(): number {
    this.need(2);
    const v = (this.b[this.p]! << 8) | this.b[this.p + 1]!;
    this.p += 2;
    return v;
  }
  i16(): number {
    const v = this.u16();
    return v >= 0x8000 ? v - 0x10000 : v;
  }
  bytes(n: number): Uint8Array {
    this.need(n);
    const out = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return out;
  }
  u255(): number {
    const c = this.u8();
    if (c === 253) return this.u16();
    if (c === 255) return 253 + this.u8();
    if (c === 254) return 506 + this.u8();
    return c;
  }
  s255(): number {
    let c = this.u8();
    if (c === 253) return this.i16();
    let sign = 1;
    if (c === 250) {
      sign = -1;
      c = this.u8();
    }
    let v: number;
    if (c === 255) v = 250 + this.u8();
    else if (c === 254) v = 500 + this.u8();
    else v = c;
    return v * sign;
  }
}

/** A growable big-endian writer (no budget: what it writes is bounded by the CTF it is made from). */
class W {
  b = new Uint8Array(1024);
  n = 0;
  /** Empties it to be written again (its buffer kept: a glyph's scratch writers, not one each). */
  reset(): void {
    this.n = 0;
  }
  private room(k: number): void {
    if (this.n + k <= this.b.length) return;
    const next = new Uint8Array(Math.max(this.b.length * 2, this.n + k));
    next.set(this.b.subarray(0, this.n));
    this.b = next;
  }
  u8(v: number): void {
    this.room(1);
    this.b[this.n++] = v & 0xff;
  }
  u16(v: number): void {
    this.room(2);
    this.b[this.n++] = (v >> 8) & 0xff;
    this.b[this.n++] = v & 0xff;
  }
  bytes(v: Uint8Array): void {
    this.room(v.length);
    this.b.set(v, this.n);
    this.n += v.length;
  }
  pad4(): void {
    while (this.n % 4) this.u8(0);
  }
  out(): Uint8Array {
    return this.b.subarray(0, this.n);
  }
}

/** Push data of one glyph (block 2, spec §6.2.4: 255SHORT values with Hop3/Hop4 codes). */
function readPush(c: Cur, count: number): number[] {
  const v: number[] = [];
  while (v.length < count) {
    const code = c.b[c.p];
    if (code === 251 || code === 252) {
      if (v.length < 2) throw new MtxError('ctf', 'push hop code without a value two back');
      c.p++;
      const a = v[v.length - 2]!;
      v.push(a, c.s255(), a);
      if (code === 252) v.push(c.s255(), a);
    } else v.push(c.s255());
  }
  if (v.length !== count) throw new MtxError('ctf', 'push hop code passes the push count');
  return v;
}

/** TrueType instructions that push `vals` (bytes when all fit 0..255, else words), up to 255 per instruction. */
function pushProgram(vals: number[], w: W): void {
  for (let i = 0; i < vals.length; ) {
    const n = Math.min(255, vals.length - i);
    const chunk = vals.slice(i, i + n);
    i += n;
    const bytes = chunk.every((x) => x >= 0 && x <= 255);
    if (n <= 8) w.u8((bytes ? 0xb0 : 0xb8) + n - 1);
    else {
      w.u8(bytes ? 0x40 : 0x41);
      w.u8(n);
    }
    for (const x of chunk) bytes ? w.u8(x) : w.u16(x & 0xffff);
  }
}

function withSign(flag: number, v: number): number {
  return flag & 1 ? v : -v;
}

type Streams = { glyf: Cur; push: Cur; code: Cur };

/** Writers a decode reuses glyph after glyph: the instructions and the x and y coordinates of the one being made. */
type Scratch = { ins: W; xs: W; ys: W };

/** One glyph's instructions: its push values (block 2) as push instructions, then its code (block 3). */
function instructions(s: Streams, pushCount: number, codeSize: number, w: W): Uint8Array {
  w.reset();
  pushProgram(readPush(s.push, pushCount), w);
  w.bytes(s.code.bytes(codeSize));
  if (w.n > 0xffff) throw new MtxError('ctf', 'glyph instructions too long');
  return w.out();
}

/** One CTF glyph record turned into a TrueType glyph, written at the end of `w` (nothing for an empty glyph). */
function glyph(s: Streams, lim: MtxLimits, maxInstr: { v: number }, w: W, sc: Scratch): void {
  const g = s.glyf;
  let nc = g.i16();
  if (nc === 0) return;
  if (nc < 0) {
    // Composite: the box, the components as in TrueType, then the instruction counts when it has instructions.
    if (nc !== -1) throw new MtxError('ctf', 'composite glyph contour count is not -1');
    w.u16(0xffff);
    w.bytes(g.bytes(8));
    let flags: number;
    let comps = 0;
    do {
      if (++comps > lim.glyphs) throw new MtxError('ctf', 'too many glyph components');
      flags = g.u16();
      w.u16(flags);
      w.u16(g.u16());
      let n = flags & 1 ? 4 : 2;
      if (flags & 0x8) n += 2;
      else if (flags & 0x40) n += 4;
      else if (flags & 0x80) n += 8;
      w.bytes(g.bytes(n));
    } while (flags & 0x20);
    if (flags & 0x100) {
      const pushCount = g.u255();
      const codeSize = g.u255();
      const ins = instructions(s, pushCount, codeSize, sc.ins);
      maxInstr.v = Math.max(maxInstr.v, ins.length);
      w.u16(ins.length);
      w.bytes(ins);
    }
    return;
  }
  let box: number[] | undefined;
  if (nc === 0x7fff) {
    nc = g.i16();
    if (nc <= 0) throw new MtxError('ctf', 'glyph contour count out of range');
    box = [g.i16(), g.i16(), g.i16(), g.i16()];
  }
  if (nc > lim.contoursPerGlyph) throw new MtxError('ctf', 'glyph has too many contours');
  const ends: number[] = [];
  let total = 0;
  for (let i = 0; i < nc; i++) {
    const k = g.u255();
    total += i === 0 ? k + 1 : k;
    if (total > lim.pointsPerGlyph) throw new MtxError('ctf', 'glyph has too many points');
    ends.push(total - 1);
  }
  const flagBytes = g.bytes(total);
  const xs = new Int32Array(total);
  const ys = new Int32Array(total);
  const on = new Uint8Array(total);
  let x = 0;
  let y = 0;
  for (let i = 0; i < total; i++) {
    const f0 = flagBytes[i]!;
    on[i] = f0 >> 7 ? 0 : 1;
    const f = f0 & 0x7f;
    let dx: number;
    let dy: number;
    if (f < 10) {
      dx = 0;
      dy = withSign(f, ((f & 14) << 7) + g.u8());
    } else if (f < 20) {
      dx = withSign(f, (((f - 10) & 14) << 7) + g.u8());
      dy = 0;
    } else if (f < 84) {
      const b0 = f - 20;
      const b1 = g.u8();
      dx = withSign(f, 1 + (b0 & 0x30) + (b1 >> 4));
      dy = withSign(f >> 1, 1 + ((b0 & 0x0c) << 2) + (b1 & 0x0f));
    } else if (f < 120) {
      const b0 = f - 84;
      dx = withSign(f, 1 + (Math.floor(b0 / 12) << 8) + g.u8());
      dy = withSign(f >> 1, 1 + (((b0 % 12) >> 2) << 8) + g.u8());
    } else if (f < 124) {
      const b1 = g.u8();
      const b2 = g.u8();
      const b3 = g.u8();
      dx = withSign(f, (b1 << 4) + (b2 >> 4));
      dy = withSign(f >> 1, ((b2 & 0x0f) << 8) + b3);
    } else {
      const b1 = g.u8();
      const b2 = g.u8();
      const b3 = g.u8();
      const b4 = g.u8();
      dx = withSign(f, (b1 << 8) + b2);
      dy = withSign(f >> 1, (b3 << 8) + b4);
    }
    x += dx;
    y += dy;
    xs[i] = x;
    ys[i] = y;
  }
  const pushCount = g.u255();
  const codeSize = g.u255();
  const ins = instructions(s, pushCount, codeSize, sc.ins);
  maxInstr.v = Math.max(maxInstr.v, ins.length);
  if (!box) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < total; i++) {
      x0 = Math.min(x0, xs[i]!);
      y0 = Math.min(y0, ys[i]!);
      x1 = Math.max(x1, xs[i]!);
      y1 = Math.max(y1, ys[i]!);
    }
    box = total ? [x0, y0, x1, y1] : [0, 0, 0, 0];
  }
  w.u16(nc);
  for (const v of box) w.u16(v & 0xffff);
  for (const e of ends) w.u16(e);
  w.u16(ins.length);
  w.bytes(ins);
  // Flags then coordinates, TrueType's compact form: a short vector when |d| < 256, "same" for a zero delta, a
  // repeat byte for runs of equal flags.
  const flags = new Uint8Array(total);
  const xw = sc.xs;
  const yw = sc.ys;
  xw.reset();
  yw.reset();
  let px = 0;
  let py = 0;
  for (let i = 0; i < total; i++) {
    let f = on[i]!;
    const dx = xs[i]! - px;
    const dy = ys[i]! - py;
    px = xs[i]!;
    py = ys[i]!;
    if (dx === 0) f |= 0x10;
    else if (Math.abs(dx) < 256) {
      f |= 0x02 | (dx > 0 ? 0x10 : 0);
      xw.u8(Math.abs(dx));
    } else xw.u16(dx & 0xffff);
    if (dy === 0) f |= 0x20;
    else if (Math.abs(dy) < 256) {
      f |= 0x04 | (dy > 0 ? 0x20 : 0);
      yw.u8(Math.abs(dy));
    } else yw.u16(dy & 0xffff);
    flags[i] = f;
  }
  for (let i = 0; i < total; ) {
    let run = 0;
    while (i + run + 1 < total && flags[i + run + 1] === flags[i] && run < 255) run++;
    if (run > 0) {
      w.u8(flags[i]! | 0x08);
      w.u8(run);
    } else w.u8(flags[i]!);
    i += run + 1;
  }
  w.bytes(xw.out());
  w.bytes(yw.out());
}

/** The CTF `cvt ` table (spec §5.2) as TrueType FWORDs. */
function cvt(c: Cur): Uint8Array {
  const n = c.u16();
  const w = new W();
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const code = c.u8();
    let v: number;
    if (code < 238) v = code;
    else if (code >= 248) v = 238 * (code - 247) + c.u8();
    else if (code >= 239) v = -(238 * (code - 239) + c.u8());
    else v = c.i16();
    prev = (prev + v) & 0xffff;
    w.u16(prev);
  }
  return w.out();
}

export type SfntTable = { tag: string; data: Uint8Array };

/**
 * An MTX stream (the EOT's FontData) as TrueType tables: `hdmx` and `VDMX` left out, `loca` long, `head` set to
 * long offsets, `maxp.maxSizeOfInstructions` raised to the rebuilt programs' longest. The tables are serialised by
 * `sfntWrite.ts`.
 */
export function mtxToTables(buf: Uint8Array, lim: MtxLimits): SfntTable[] {
  if (buf.length < 10) throw new MtxError('mtx', 'MTX header too short');
  if (buf[0] !== 3) throw new MtxError('mtx', `MTX version ${buf[0]} is not 3`);
  const u24 = (o: number) => (buf[o]! << 16) | (buf[o + 1]! << 8) | buf[o + 2]!;
  const off2 = u24(4);
  const off3 = u24(7);
  if (!(10 <= off2 && off2 <= off3 && off3 <= buf.length))
    throw new MtxError('mtx', 'MTX block offsets out of order');
  const budget = { left: lim.outBytes };
  const block = (a: number, b: number) =>
    b > a ? lzcompDecode(buf.subarray(a, b), budget) : new Uint8Array(0);
  const ctf = block(10, off2);
  const push = block(off2, off3);
  const code = block(off3, buf.length);
  return ctfToTables(ctf, push, code, lim);
}

/** The CTF font of block 1 with its push data and instruction blocks, as TrueType tables. */
export function ctfToTables(
  ctf: Uint8Array,
  push: Uint8Array,
  code: Uint8Array,
  lim: MtxLimits,
): SfntTable[] {
  const d = new Cur(ctf);
  d.p = 4;
  const num = d.u16();
  if (num > lim.tables) throw new MtxError('ctf', `CTF font has ${num} tables`);
  const dir = new Map<string, Uint8Array>();
  for (let i = 0; i < num; i++) {
    const e = 12 + i * 16;
    const c = new Cur(ctf, e);
    const tag = String.fromCharCode(...c.bytes(4));
    c.p += 4;
    const o = (c.u16() * 65536 + c.u16()) >>> 0;
    const l = (c.u16() * 65536 + c.u16()) >>> 0;
    if (tag === 'loca') continue;
    if (o + l > ctf.length) throw new MtxError('ctf', `CTF table ${tag.trim()} lies outside the font`);
    dir.set(tag, ctf.subarray(o, o + l));
  }
  const head = dir.get('head');
  const maxp = dir.get('maxp');
  const glyfIn = dir.get('glyf');
  if (!head || head.length < 54 || !maxp || maxp.length < 6)
    throw new MtxError('ctf', 'CTF font lacks head or maxp');
  const numGlyphs = (maxp[4]! << 8) | maxp[5]!;
  if (numGlyphs > lim.glyphs) throw new MtxError('ctf', `font has ${numGlyphs} glyphs`);
  const glyf = new W();
  const loca = new W();
  const maxInstr = { v: 0 };
  if (glyfIn) {
    // TrueType outlines: rebuilt glyph by glyph. A CFF-flavoured face (no glyf) keeps its tables as they are.
    const s: Streams = { glyf: new Cur(glyfIn), push: new Cur(push), code: new Cur(code) };
    const sc: Scratch = { ins: new W(), xs: new W(), ys: new W() };
    const offs: number[] = [];
    for (let i = 0; i < numGlyphs; i++) {
      offs.push(glyf.n);
      glyph(s, lim, maxInstr, glyf, sc);
      glyf.pad4();
    }
    offs.push(glyf.n);
    for (const o of offs) {
      loca.u16(Math.floor(o / 65536));
      loca.u16(o & 0xffff);
    }
  }
  const out: SfntTable[] = [];
  for (const [tag, data] of dir) {
    if (tag === 'hdmx' || tag === 'VDMX') continue;
    if (tag === 'glyf') out.push({ tag, data: glyf.out() });
    else if (tag === 'cvt ') out.push({ tag, data: cvt(new Cur(data)) });
    else if (tag === 'head' && glyfIn) {
      const h = data.slice();
      h[50] = 0;
      h[51] = 1;
      out.push({ tag, data: h });
    } else if (tag === 'maxp' && data.length >= 32) {
      const m = data.slice();
      const cur = (m[26]! << 8) | m[27]!;
      const v = Math.max(cur, maxInstr.v);
      m[26] = v >> 8;
      m[27] = v & 0xff;
      out.push({ tag, data: m });
    } else out.push({ tag, data });
  }
  if (glyfIn) out.push({ tag: 'loca', data: loca.out() });
  return out;
}
