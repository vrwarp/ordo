/**
 * Rebuild a TrueType/OpenType file from its tables with a whitelist (B3 embedded fonts, `eot.ts`): what an embedded
 * face may keep, re-serialised (sorted directory, 4-byte aligned, checksums and `head.checkSumAdjustment` recomputed),
 * so the store never holds a deck's table directory as it came. Pure; every offset and count bounded.
 */

/** Tables an embedded face keeps; every other table (DSIG, hdmx, VDMX, LTSH, bitmaps, colour, SVG, ...) is dropped. */
export const SFNT_KEEP: ReadonlySet<string> = new Set([
  'cmap',
  'head',
  'hhea',
  'hmtx',
  'maxp',
  'name',
  'OS/2',
  'post',
  'glyf',
  'loca',
  'cvt ',
  'fpgm',
  'prep',
  'gasp',
  'kern',
  'GPOS',
  'GSUB',
  'GDEF',
  'CFF ',
  'VORG',
  'vhea',
  'vmtx',
]);

const REQUIRED = ['head', 'hhea', 'hmtx', 'maxp', 'cmap'];

export class SfntError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SfntError';
  }
}

export type SfntTableIn = { tag: string; data: Uint8Array };

/** The tables of a plain sfnt (`00010000`, `true` or `OTTO`), at most `maxTables`, each inside the file. */
export function readSfntTables(buf: Uint8Array, maxTables: number): SfntTableIn[] {
  if (buf.length < 12) throw new SfntError('font file too short');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const num = dv.getUint16(4);
  if (num > maxTables) throw new SfntError(`font has ${num} tables; the limit is ${maxTables}`);
  if (12 + num * 16 > buf.length) throw new SfntError('font table directory lies outside the file');
  const out: SfntTableIn[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < num; i++) {
    const e = 12 + i * 16;
    const tag = String.fromCharCode(buf[e]!, buf[e + 1]!, buf[e + 2]!, buf[e + 3]!);
    const off = dv.getUint32(e + 8);
    const len = dv.getUint32(e + 12);
    if (off + len > buf.length) throw new SfntError(`font table ${tag.trim()} lies outside the file`);
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push({ tag, data: buf.subarray(off, off + len) });
  }
  return out;
}

/**
 * The sfnt checksum of `b`: the sum of its big-endian 32-bit words, the last one padded with zeros. The whole words
 * are read without a bounds fallback, the last partial word on its own (a 21 MB face: a fifth of its decode was this
 * loop's per-byte `?? 0`).
 */
export function sfntChecksum(b: Uint8Array): number {
  let sum = 0;
  const n = b.length;
  const whole = n & ~3;
  for (let i = 0; i < whole; i += 4)
    sum = (sum + (((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0)) >>> 0;
  if (whole < n) {
    let v = 0;
    for (let k = 0; k < 4; k++) v = (v << 8) | (whole + k < n ? b[whole + k]! : 0);
    sum = (sum + (v >>> 0)) >>> 0;
  }
  return sum;
}

/**
 * The whitelisted tables as one sfnt file. Requires head, hhea, hmtx, maxp, cmap and either glyf+loca or CFF; a
 * `loca` that does not fit `maxp.numGlyphs` and `head.indexToLocFormat`, or a `glyf` offset past its table, is refused.
 */
export function writeSfnt(tables: SfntTableIn[], maxTables: number): Uint8Array {
  const keep = new Map<string, Uint8Array>();
  for (const t of tables) if (SFNT_KEEP.has(t.tag) && !keep.has(t.tag)) keep.set(t.tag, t.data);
  for (const r of REQUIRED) if (!keep.has(r)) throw new SfntError(`font lacks its ${r} table`);
  const head = keep.get('head')!;
  const maxp = keep.get('maxp')!;
  if (head.length < 54) throw new SfntError('font head table too short');
  if (maxp.length < 6) throw new SfntError('font maxp table too short');
  const glyf = keep.get('glyf');
  const loca = keep.get('loca');
  const cff = keep.has('CFF ');
  if (!(glyf && loca) && !cff) throw new SfntError('font has neither glyf+loca nor CFF outlines');
  if (glyf && loca) {
    const numGlyphs = (maxp[4]! << 8) | maxp[5]!;
    const long = ((head[50]! << 8) | head[51]!) === 1;
    const need = (numGlyphs + 1) * (long ? 4 : 2);
    if (loca.length < need) throw new SfntError('font loca table shorter than its glyph count');
    const ld = new DataView(loca.buffer, loca.byteOffset, loca.byteLength);
    let prev = 0;
    for (let i = 0; i <= numGlyphs; i++) {
      const o = long ? ld.getUint32(i * 4) : ld.getUint16(i * 2) * 2;
      if (o < prev || o > glyf.length) throw new SfntError('font loca offsets out of order or past glyf');
      prev = o;
    }
  } else if (!cff) {
    keep.delete('glyf');
    keep.delete('loca');
  }
  const tags = [...keep.keys()].sort();
  if (tags.length > maxTables)
    throw new SfntError(`font has ${tags.length} tables; the limit is ${maxTables}`);
  const num = tags.length;
  let size = 12 + 16 * num;
  for (const t of tags) size += (keep.get(t)!.length + 3) & ~3;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  const sfntVersion = cff && !(glyf && loca) ? 0x4f54544f : 0x00010000;
  dv.setUint32(0, sfntVersion);
  dv.setUint16(4, num);
  let es = 0;
  while (2 ** (es + 1) <= num) es++;
  dv.setUint16(6, 2 ** es * 16);
  dv.setUint16(8, es);
  dv.setUint16(10, num * 16 - 2 ** es * 16);
  let off = 12 + 16 * num;
  let headOff = -1;
  // The file's checksum is its directory's words plus every table's checksum: each table starts on a 4-byte boundary
  // and is padded with zeros, as `sfntChecksum` pads a table's last word. One pass over the bytes, not two (the 21 MB face
  // of the golden decks spent a third of its decode on the second pass).
  let fileSum = 0;
  tags.forEach((t, i) => {
    let data = keep.get(t)!;
    if (t === 'head') {
      data = data.slice();
      data.fill(0, 8, 12);
      headOff = off;
    }
    out.set(data, off);
    const e = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[e + k] = t.charCodeAt(k);
    const sum = sfntChecksum(data);
    fileSum = (fileSum + sum) >>> 0;
    dv.setUint32(e + 4, sum);
    dv.setUint32(e + 8, off);
    dv.setUint32(e + 12, data.length);
    off += (data.length + 3) & ~3;
  });
  fileSum = (fileSum + sfntChecksum(out.subarray(0, 12 + 16 * num))) >>> 0;
  dv.setUint32(headOff + 8, (0xb1b0afba - fileSum) >>> 0);
  return out;
}
