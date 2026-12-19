/**
 * The embedded-font decoder's read-back check (`eot.ts` `sanitise`), pure so that it runs in a browser too (C4, track
 * B): a port of the two checks the hub's Node reader made (`apps/hub/src/fonts/sfnt.ts` `readFontFace` and
 * `metricTables`, which use `node:zlib` and `Buffer`), for the plain sfnt `writeSfnt` writes (never WOFF, WOFF2 or a
 * collection). It throws exactly when they throw, with the same bounds (`FONT_LIMITS`), and finds the same family;
 * `apps/hub/test/sfnt-check.test.ts` holds it equal to them on every decoded golden face and seeded mutations.
 *
 * Buffer semantics kept: a 16/32-bit read past the end throws (DataView does too); a table's bytes are clamped to the
 * file (`subarray`); a tag read past the end is shorter (never a match); a later directory entry of a tag replaces an
 * earlier one; names decode UTF-16BE for platforms 0 and 3, else latin1 byte for byte (`String.fromCharCode`, never
 * `TextDecoder('latin1')`, which browsers map to windows-1252).
 */

/** The hub reader's bounds (`apps/hub/src/fonts/sfnt.ts` `FONT_LIMITS`; a test pins them equal). */
export const FONT_LIMITS = {
  maxTables: 256,
  maxTableBytes: 4 * 1024 * 1024,
  maxWoff2Bytes: 64 * 1024 * 1024,
  maxNameRecords: 10_000,
} as const;

const u16 = (b: Uint8Array, o: number): number => {
  if (o < 0 || o + 2 > b.length) throw new RangeError(`offset ${o} is out of range`);
  return (b[o]! << 8) | b[o + 1]!;
};
const u32 = (b: Uint8Array, o: number): number => {
  if (o < 0 || o + 4 > b.length) throw new RangeError(`offset ${o} is out of range`);
  return ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
};
const latin1 = (b: Uint8Array, from: number, to: number): string => {
  let s = '';
  for (let i = Math.max(0, from); i < Math.min(to, b.length); i++) s += String.fromCharCode(b[i]!);
  return s;
};
/** `Buffer.subarray` clamping: both ends into [0, length]. */
const clamp = (b: Uint8Array, from: number, to: number): Uint8Array =>
  b.subarray(Math.min(from, b.length), Math.min(Math.max(to, from), b.length));

/** The tables of `want` (plain sfnt directory); a table of `optional` past the bound is left out, any other throws. */
function tablesOf(
  b: Uint8Array,
  want: ReadonlySet<string>,
  optional?: ReadonlySet<string>,
): Map<string, Uint8Array> {
  const sig = latin1(b, 0, 4);
  if (sig === 'wOFF' || sig === 'wOF2' || sig === 'ttcf')
    throw new Error('only a plain sfnt is read back here');
  const num = u16(b, 4);
  if (num > FONT_LIMITS.maxTables)
    throw new Error(`font has ${num} tables; the limit is ${FONT_LIMITS.maxTables}`);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < num; i++) {
    const e = 12 + i * 16;
    const t = latin1(b, e, e + 4);
    if (!want.has(t)) continue;
    const off = u32(b, e + 8);
    const len = u32(b, e + 12);
    if (len > FONT_LIMITS.maxTableBytes) {
      if (optional?.has(t)) continue;
      throw new Error(`font table ${t.trim()} is ${len} bytes; the limit is ${FONT_LIMITS.maxTableBytes}`);
    }
    out.set(t, clamp(b, off, off + len));
  }
  return out;
}

function decodeName(raw: Uint8Array, platform: number): string {
  if (platform === 0 || platform === 3) {
    let s = '';
    for (let i = 0; i + 1 < raw.length; i += 2) s += String.fromCharCode(u16(raw, i));
    return s;
  }
  return latin1(raw, 0, raw.length);
}

/** The name ids the read-back looks at: the typographic family (16), else the family (1). */
const FAMILY_IDS: ReadonlySet<number> = new Set([1, 16]);

/**
 * name table: id → best string (Windows English first, then Windows, Unicode, Mac English), as the hub reads it, for
 * the family ids only. Every record's fields are read (a record past the table throws as the hub's reader throws), but
 * only a family record's string is decoded: a hostile table of thousands of records at one 64 KiB string would
 * otherwise be decoded thousands of times (C4 deepen: 5,000 records took 1.4 s and 10,000 took 6.4 s and 1 GB).
 */
function readNames(name: Uint8Array): Map<number, string> {
  const count = u16(name, 2);
  if (count > FONT_LIMITS.maxNameRecords) throw new Error(`font name table has ${count} records`);
  const strOff = u16(name, 4);
  const best = new Map<number, { score: number; value: string }>();
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    const platform = u16(name, r);
    const lang = u16(name, r + 4);
    const id = u16(name, r + 6);
    const len = u16(name, r + 8);
    const off = u16(name, r + 10);
    if (!FAMILY_IDS.has(id)) continue;
    const score =
      platform === 3 && lang === 0x409
        ? 4
        : platform === 3
          ? 3
          : platform === 0
            ? 2
            : platform === 1 && lang === 0
              ? 1
              : 0;
    const cur = best.get(id);
    if (cur && cur.score >= score) continue;
    const raw = clamp(name, strOff + off, strOff + off + len);
    const value = decodeName(raw, platform).replace(/\0/g, '').trim();
    if (value) best.set(id, { score, value });
  }
  return new Map([...best].map(([k, v]) => [k, v.value]));
}

const FACE_TABLES = new Set(['name', 'OS/2', 'head']);
const METRIC_TABLES = new Set(['head', 'hhea', 'hmtx', 'cmap', 'OS/2', 'GPOS', 'kern']);
const OPTIONAL = new Set(['OS/2', 'GPOS', 'kern']);

/**
 * Check that a decoded face reads back as the hub reads a face: its name, OS/2 and head tables (a family name
 * present), then its measured tables. Throws as the hub's reader would; answers the family it found.
 */
export function readBack(ttf: Uint8Array): { family: string } {
  const name = tablesOf(ttf, FACE_TABLES).get('name');
  if (!name) throw new Error('font has no name table');
  const names = readNames(name);
  const family = names.get(16) ?? names.get(1);
  if (!family) throw new Error('font has no family name');
  tablesOf(ttf, METRIC_TABLES, OPTIONAL);
  return { family };
}
