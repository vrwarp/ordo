/**
 * A deck's embedded font part decoded into a plain TrueType file (B3 embedded fonts; design/27 §10 M8). PowerPoint
 * stores `ppt/fonts/*.fntdata` as Embedded OpenType (EOT, W3C submission 2008), usually with the face MicroType
 * Express compressed (`mtx.ts`); Word-style parts are ODTTF (an sfnt whose first 32 bytes are XORed with the part
 * name's GUID, ECMA-376 Part 1 §17.8.1); some decks carry a plain sfnt.
 *
 * Pure (bytes in, bytes out), and run only off the main thread: on the hub's CPU pool (`apps/hub/src/pool.ts` task
 * `eot`) and, with ORDO_BROWSER_FONTS (C4), in the operator's font decode worker; a hostile deck never decodes on an
 * event loop or a page. One decoder for both, so their faces are the same bytes. Every read is bounds-checked and
 * every size bounded (`EOT_LIMITS`); the result is rebuilt from a whitelist of tables (`sfntWrite.ts`) and must read
 * back as a face as the hub reads one (`sfntCheck.ts` `readBack`). A face whose licence restricts embedding (OS/2
 * fsType "restricted") is refused.
 */
import { MtxError, mtxToTables } from './mtx.ts';
import { readBack } from './sfntCheck.ts';
import { readSfntTables, SfntError, writeSfnt } from './sfntWrite.ts';

const MiB = 1024 * 1024;

export const EOT_LIMITS = {
  /** One font part as stored in the deck (design/27 :1668). */
  inBytes: 32 * MiB,
  /** The decoded font: LZCOMP output of the three MTX blocks together, and the rebuilt sfnt. */
  outBytes: 64 * MiB,
  glyphs: 65_535,
  contoursPerGlyph: 32_767,
  pointsPerGlyph: 65_535,
  tables: 64,
  /** Bytes of one EOT name string (family, style, version, full name, root string, signature). */
  nameBytes: 1024,
  /** The EOT v2.2 EUDC font block (skipped, never decoded). */
  eudcBytes: 16 * MiB,
} as const;

export type EmbeddedFontKind = 'eot' | 'odttf' | 'sfnt';

export type DecodedFont = {
  ttf: Uint8Array;
  /** OS/2 fsType of the face (or the EOT header's when the face has no OS/2). */
  fsType: number;
  /** The EOT says the face is a subset (TTEMBED_SUBSET). */
  subset: boolean;
  from: EmbeddedFontKind;
  /** The face was MicroType Express compressed. */
  mtx: boolean;
};

export type EotErrorCode = 'header' | 'version' | 'size' | 'mtx' | 'ctf' | 'sfnt' | 'restricted';

export class EotError extends Error {
  readonly code: EotErrorCode;
  constructor(code: EotErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'EotError';
  }
}

const TTEMBED_SUBSET = 0x1;
const TTEMBED_TTCOMPRESSED = 0x4;
const TTEMBED_XORENCRYPTDATA = 0x10000000;
const EOT_VERSIONS = new Set([0x00010000, 0x00020001, 0x00020002]);
const ODTTF_TYPE = 'application/vnd.openxmlformats-officedocument.obfuscatedfont';

function isSfnt(b: Uint8Array): boolean {
  if (b.length < 4) return false;
  const t = (b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!;
  return t === 0x00010000 || t === 0x74727565 || t === 0x4f54544f;
}

/** The GUID of an ODTTF part name (`{...}.odttf` or a bare GUID base), or undefined. */
function guidOf(partName: string): string | undefined {
  const base = (partName.split('/').pop() ?? '').replace(/\.[^.]*$/, '');
  const m = /^\{?([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})\}?$/i.exec(base);
  return m ? m.slice(1).join('') : undefined;
}

/** An ODTTF part's bytes with the first 32 de-obfuscated (key: the GUID's 16 bytes, last first, used twice). */
export function deobfuscateOdttf(buf: Uint8Array, guid: string): Uint8Array {
  const key: number[] = [];
  for (let i = 0; i < 16; i++) key.push(Number.parseInt(guid.slice(30 - 2 * i, 32 - 2 * i), 16));
  const out = buf.slice();
  for (let i = 0; i < 32 && i < out.length; i++) out[i] = out[i]! ^ key[i % 16]!;
  return out;
}

/** Little-endian bounded reader of the EOT header. */
class LE {
  readonly b: Uint8Array;
  p = 0;
  constructor(b: Uint8Array) {
    this.b = b;
  }
  need(n: number): void {
    if (this.p + n > this.b.length) throw new EotError('header', 'EOT header ends early');
  }
  u16(): number {
    this.need(2);
    const v = this.b[this.p]! | (this.b[this.p + 1]! << 8);
    this.p += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v =
      (this.b[this.p]! |
        (this.b[this.p + 1]! << 8) |
        (this.b[this.p + 2]! << 16) |
        (this.b[this.p + 3]! << 24)) >>>
      0;
    this.p += 4;
    return v;
  }
  skip(n: number): void {
    this.need(n);
    this.p += n;
  }
  /** A padding word then a sized string (skipped), its size bounded. */
  sized(limit: number, padded = true): void {
    if (padded) this.u16();
    const n = this.u16();
    if (n > limit) throw new EotError('header', 'EOT name string too long');
    this.skip(n);
  }
}

type EotHeader = { data: Uint8Array; flags: number; fsType: number };

/** The EOT header (v1, v2.1, v2.2) and its FontData. */
function readEot(buf: Uint8Array): EotHeader {
  const r = new LE(buf);
  const eotSize = r.u32();
  const fontDataSize = r.u32();
  const version = r.u32();
  const flags = r.u32();
  r.skip(10 + 1 + 1 + 4); // PANOSE, charset, italic, weight
  const fsType = r.u16();
  const magic = r.u16();
  if (magic !== 0x504c) throw new EotError('header', 'not an EOT (magic)');
  if (!EOT_VERSIONS.has(version))
    throw new EotError('version', `EOT version 0x${version.toString(16)} not known`);
  if (eotSize > buf.length || buf.length - eotSize > 4)
    throw new EotError('header', 'EOT size does not match the part');
  r.skip(16 + 8 + 4 + 16); // unicode ranges, code page ranges, checksum adjustment, reserved
  r.u16(); // padding 1
  r.sized(EOT_LIMITS.nameBytes, false); // family
  r.sized(EOT_LIMITS.nameBytes); // style
  r.sized(EOT_LIMITS.nameBytes); // version
  r.sized(EOT_LIMITS.nameBytes); // full name
  if (version >= 0x00020001) r.sized(EOT_LIMITS.nameBytes); // root string
  if (version === 0x00020002) {
    r.skip(8); // root string checksum, EUDC code page
    r.sized(EOT_LIMITS.nameBytes); // signature
    r.skip(4); // EUDC flags
    const eudc = r.u32();
    if (eudc > EOT_LIMITS.eudcBytes) throw new EotError('header', 'EOT EUDC block too large');
    r.skip(eudc);
  }
  if (r.p + fontDataSize > eotSize) throw new EotError('header', 'EOT font data lies outside the part');
  let data = buf.subarray(r.p, r.p + fontDataSize);
  if (flags & TTEMBED_XORENCRYPTDATA) data = data.map((v) => v ^ 0x50);
  return { data, flags, fsType };
}

function fsTypeOf(ttf: Uint8Array): number | undefined {
  const dv = new DataView(ttf.buffer, ttf.byteOffset, ttf.byteLength);
  const num = dv.getUint16(4);
  for (let i = 0; i < num; i++) {
    const e = 12 + i * 16;
    if (dv.getUint32(e) !== 0x4f532f32) continue;
    const off = dv.getUint32(e + 8);
    if (dv.getUint32(e + 12) < 10) return undefined;
    return dv.getUint16(off + 8);
  }
  return undefined;
}

/**
 * Restricted-licence embedding (OS/2 fsType usage bits 0-3 say "restricted" and grant nothing less restrictive:
 * OpenType says the least restrictive bit set applies).
 */
export function isRestricted(fsType: number): boolean {
  return (fsType & 0x0002) !== 0 && (fsType & 0x000c) === 0;
}

function sanitise(tables: { tag: string; data: Uint8Array }[]): Uint8Array {
  let ttf: Uint8Array;
  try {
    ttf = writeSfnt(tables, EOT_LIMITS.tables);
  } catch (e) {
    if (e instanceof SfntError) throw new EotError('sfnt', e.message);
    throw e;
  }
  if (ttf.length > EOT_LIMITS.outBytes) throw new EotError('size', 'decoded font passes its size bound');
  try {
    readBack(ttf);
  } catch (e) {
    throw new EotError(
      'sfnt',
      `decoded font does not read back: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return ttf;
}

function plainTables(b: Uint8Array): { tag: string; data: Uint8Array }[] {
  try {
    return readSfntTables(b, EOT_LIMITS.tables);
  } catch (e) {
    if (e instanceof SfntError) throw new EotError('sfnt', e.message);
    throw e;
  }
}

/**
 * One embedded font part as a sanitised TrueType/OpenType file. The kind is decided by the bytes (the content type
 * is advisory: only an ODTTF needs it or a GUID part name). Throws `EotError` for anything not used.
 */
export function decodeEmbeddedFont(buf: Uint8Array, partName: string, contentType?: string): DecodedFont {
  try {
    return decode(buf, partName, contentType);
  } catch (e) {
    // Any other failure of a hostile part (a read past a table the checks let through) is a refusal too.
    if (e instanceof EotError) throw e;
    throw new EotError('sfnt', `font part not readable: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function decode(buf: Uint8Array, partName: string, contentType?: string): DecodedFont {
  if (buf.length > EOT_LIMITS.inBytes) throw new EotError('size', 'font part too large');
  let out: Omit<DecodedFont, 'fsType'> & { headerFsType?: number };
  if (isSfnt(buf)) out = { ttf: sanitise(plainTables(buf)), subset: false, from: 'sfnt', mtx: false };
  else if (buf.length >= 36 && buf[34] === 0x4c && buf[35] === 0x50) {
    const h = readEot(buf);
    let tables: { tag: string; data: Uint8Array }[];
    const mtx = (h.flags & TTEMBED_TTCOMPRESSED) !== 0;
    if (mtx) {
      try {
        tables = mtxToTables(h.data, EOT_LIMITS);
      } catch (e) {
        if (e instanceof MtxError) throw new EotError(e.code, e.message);
        throw e;
      }
    } else if (isSfnt(h.data)) tables = plainTables(h.data);
    else throw new EotError('header', 'EOT font data is not a font');
    out = {
      ttf: sanitise(tables),
      subset: (h.flags & TTEMBED_SUBSET) !== 0,
      from: 'eot',
      mtx,
      headerFsType: h.fsType,
    };
  } else {
    const guid = guidOf(partName);
    const odttf = guid !== undefined || contentType?.toLowerCase() === ODTTF_TYPE;
    if (!odttf || !guid) throw new EotError('header', 'font part is neither EOT, ODTTF nor a font');
    const plain = deobfuscateOdttf(buf, guid);
    if (!isSfnt(plain)) throw new EotError('header', 'ODTTF part does not de-obfuscate to a font');
    out = { ttf: sanitise(plainTables(plain)), subset: false, from: 'odttf', mtx: false };
  }
  const fsType = fsTypeOf(out.ttf) ?? out.headerFsType ?? 0;
  if (isRestricted(fsType)) throw new EotError('restricted', 'the font licence restricts embedding');
  return { ttf: out.ttf, fsType, subset: out.subset, from: out.from, mtx: out.mtx };
}

/** The pool task's answer: the decoded face, or why the part is not used (the reason code survives the thread). */
export type EotTaskOutput = DecodedFont | { refused: EotErrorCode; message: string };

/** The pool task `eot` (`cpu.worker.ts`): `decodeEmbeddedFont` with a refusal returned, not thrown. */
export function eotTask(input: { buf: Uint8Array; part: string; contentType?: string }): EotTaskOutput {
  try {
    return decodeEmbeddedFont(input.buf, input.part, input.contentType);
  } catch (e) {
    if (e instanceof EotError) return { refused: e.code, message: e.message };
    throw e;
  }
}
