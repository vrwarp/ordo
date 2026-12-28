/**
 * A QR code of a short text (an invitation's link, design/34 §3.2), drawn here so that no other service ever sees it.
 * ISO/IEC 18004 for what the hub needs: byte mode (UTF-8), error correction M (a phone still reads it with 15 % of it
 * covered), versions 1 to 10, which hold up to 213 bytes. The matrices are checked against another encoder's in
 * test/qr.test.ts.
 */

/** Error correction M, by version: codewords of correction in each block, and the number of blocks. */
const ECC = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
/** Centres of the alignment patterns, by version. */
const ALIGN = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];
const VERSIONS = ECC.length;

/** Every module that holds data or correction: all but the finders, timing, alignment, format and version. */
function dataModules(version: number): number {
  const size = version * 4 + 17;
  const a = ALIGN[version - 1]!.length;
  // Alignment patterns on the timing lines share five modules with them.
  const align = a ? (a * a - 3) * 25 - (a - 2) * 2 * 5 : 0;
  return size * size - 3 * 64 - 2 * (size - 16) - align - 31 - (version >= 7 ? 36 : 0);
}
const codewords = (version: number) => Math.floor(dataModules(version) / 8);
const dataCodewords = (version: number) => codewords(version) - ECC[version - 1]! * BLOCKS[version - 1]!;
/** Bits before the text: the mode, and its length in 8 bits, or 16 from version 10. */
const headerBits = (version: number) => 4 + (version < 10 ? 8 : 16);
/** The longest text a code holds, in bytes. */
export const QR_MAX_BYTES = Math.floor((dataCodewords(VERSIONS) * 8 - headerBits(VERSIONS)) / 8);

// ---- Reed-Solomon over GF(256), polynomial 0x11d ----
const EXP: Uint8Array = /* @__PURE__ */ exponents();
const LOG: Uint8Array = /* @__PURE__ */ logarithms();
function exponents(): Uint8Array {
  const exp = new Uint8Array(512);
  for (let i = 0, x = 1; i < 255; i++) {
    exp[i] = x;
    exp[i + 255] = x;
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
  }
  return exp;
}
function logarithms(): Uint8Array {
  const log = new Uint8Array(256);
  for (let i = 0; i < 255; i++) log[EXP[i]!] = i;
  return log;
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

/** (x - 1)(x - 2)(x - 4)…, without its leading 1. */
function generator(n: number): number[] {
  const g = [...new Array<number>(n - 1).fill(0), 1];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) g[j] = mul(g[j]!, EXP[i]!) ^ (j + 1 < n ? g[j + 1]! : 0);
  return g;
}
function correction(data: readonly number[], n: number): number[] {
  const g = generator(n);
  const rest = new Array<number>(n).fill(0);
  for (const b of data) {
    const f = b ^ rest.shift()!;
    rest.push(0);
    for (let i = 0; i < n; i++) rest[i] = rest[i]! ^ mul(g[i]!, f);
  }
  return rest;
}

/** The codewords of a text, data and correction, in the order they are placed. */
function encode(bytes: Uint8Array, version: number): number[] {
  const room = dataCodewords(version);
  const bits: number[] = [];
  const put = (v: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, headerBits(version) - 4);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);

  // Blocks of equal length, the last ones one codeword longer; read across them.
  const n = BLOCKS[version - 1]!;
  const ecc = ECC[version - 1]!;
  const short = Math.floor(room / n);
  const longFrom = n - (room % n);
  const blocks: number[][] = [];
  for (let i = 0, at = 0; i < n; i++) {
    const len = short + (i >= longFrom ? 1 : 0);
    blocks.push(data.slice(at, at + len));
    at += len;
  }
  const checks = blocks.map((b) => correction(b, ecc));
  const out: number[] = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < ecc; i++) for (const c of checks) out.push(c[i]!);
  return out;
}

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** A BCH code: `v` with its remainder by `poly` behind it. */
function bch(v: number, poly: number, n: number): number {
  let r = v;
  for (let i = 0; i < n; i++) r = (r << 1) ^ ((r >>> (n - 1)) & 1 ? poly : 0);
  return (v << n) | (r & ((1 << n) - 1));
}

type Grid = boolean[][];

/** The format bits (level M and the mask), twice, and the module that is always dark. */
function putFormat(m: Grid, mask: number): void {
  const size = m.length;
  const bits = bch(mask, 0x537, 10) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) m[i]![8] = bit(i);
  m[7]![8] = bit(6);
  m[8]![8] = bit(7);
  m[8]![7] = bit(8);
  for (let i = 9; i < 15; i++) m[8]![14 - i] = bit(i);
  for (let i = 0; i < 8; i++) m[8]![size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) m[size - 15 + i]![8] = bit(i);
  m[size - 8]![8] = true;
}

/** How hard a pattern is to read (the standard's four rules): the lowest of the eight masks is used. */
function penalty(m: Grid): number {
  const size = m.length;
  let p = 0;
  let dark = 0;
  for (const read of [(a: number, b: number) => m[a]![b]!, (a: number, b: number) => m[b]![a]!])
    for (let a = 0; a < size; a++) {
      let run = 0;
      /** The last eleven modules of this line, as bits. */
      let last = 0;
      for (let b = 0; b < size; b++) {
        const v = read(a, b);
        run = b > 0 && v === read(a, b - 1) ? run + 1 : 1;
        if (run === 5) p += 3;
        else if (run > 5) p++;
        last = ((last << 1) & 0x7ff) | (v ? 1 : 0);
        // Four light modules beside a finder's 1:1:3:1:1.
        if (b >= 10 && (last === 0x5d0 || last === 0x05d)) p += 40;
      }
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = m[y]![x]!;
      if (v) dark++;
      if (x && y && v === m[y]![x - 1] && v === m[y - 1]![x] && v === m[y - 1]![x - 1]) p += 3;
    }
  return p + 10 * Math.abs(Math.ceil((dark * 100) / (size * size) / 5) - 10);
}

/**
 * The code's modules, row by row, true for dark, without the quiet zone. Throws for a text over `QR_MAX_BYTES`. `mask`:
 * one of the eight patterns, for the tests; without it, the one that reads best.
 */
export function qrMatrix(text: string, mask?: number): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= VERSIONS && headerBits(version) + bytes.length * 8 > dataCodewords(version) * 8)
    version++;
  if (version > VERSIONS) throw new RangeError(`too long for a QR code: ${bytes.length} bytes`);
  const size = version * 4 + 17;
  const m: Grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  /** The modules that are not data. */
  const fixed: Grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const put = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    m[y]![x] = dark;
    fixed[y]![x] = true;
  };
  for (let i = 0; i < size; i++) {
    put(6, i, i % 2 === 0);
    put(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const)
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        put(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  const centres = ALIGN[version - 1]!;
  const far = centres[centres.length - 1];
  for (const cy of centres)
    for (const cx of centres) {
      // Three corners belong to the finders.
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === far) || (cx === far && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) put(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  for (let i = 0; i < 9; i++) {
    fixed[8]![i] = true;
    fixed[i]![8] = true;
    if (i < 8) {
      fixed[8]![size - 1 - i] = true;
      fixed[size - 1 - i]![8] = true;
    }
  }
  if (version >= 7) {
    const v = bch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const dark = ((v >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      put(a, b, dark);
      put(b, a, dark);
    }
  }

  const words = encode(bytes, version);
  let at = 0;
  // Two columns at a time from the right, up and down in turn, past the timing column.
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let i = 0; i < size; i++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = up ? size - 1 - i : i;
        if (fixed[y]![x]) continue;
        m[y]![x] = at < words.length * 8 && ((words[at >>> 3]! >>> (7 - (at & 7))) & 1) === 1;
        at++;
      }
  }

  const masked = (k: number): Grid => {
    const out = m.map((row, y) => row.map((v, x) => (fixed[y]![x] ? v : v !== MASKS[k]!(x, y))));
    putFormat(out, k);
    return out;
  };
  if (mask !== undefined) return masked(mask);
  let best = masked(0);
  let least = penalty(best);
  for (let k = 1; k < MASKS.length; k++) {
    const g = masked(k);
    const p = penalty(g);
    if (p < least) [best, least] = [g, p];
  }
  return best;
}

/** The light border a reader needs, in modules. */
export const QR_QUIET = 4;

/** The dark modules as one SVG path, a rectangle for each run in a row, inside the quiet zone. */
export function qrPath(m: readonly (readonly boolean[])[]): string {
  let d = '';
  m.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const from = x;
      while (row[x + 1]) x++;
      d += `M${from + QR_QUIET} ${y + QR_QUIET}h${x - from + 1}v1h-${x - from + 1}z`;
    }
  });
  return d;
}
