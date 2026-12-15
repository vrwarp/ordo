/**
 * Test helpers for embedded font parts (B3 embedded fonts): an uncompressed EOT written around a TrueType file, and an
 * ODTTF made from one, so the decoder and the import are tested on fonts built from the CI image's DejaVu faces (no
 * font file committed).
 */

function utf16le(s: string): Buffer {
  return Buffer.from(s, 'utf16le');
}

export type EotOptions = {
  version?: 0x00010000 | 0x00020001 | 0x00020002;
  flags?: number;
  fsType?: number;
  family?: string;
};

/** An EOT (no MTX) carrying `ttf` as its FontData; flag 0x10000000 XORs the data with 0x50 as the format says. */
export function writeEot(ttf: Uint8Array, o: EotOptions = {}): Buffer {
  const version = o.version ?? 0x00020001;
  const flags = o.flags ?? 0;
  const fixed = Buffer.alloc(82);
  fixed.writeUInt32LE(version, 8);
  fixed.writeUInt32LE(flags, 12);
  fixed[26] = 1; // charset
  fixed.writeUInt32LE(400, 28);
  fixed.writeUInt16LE(o.fsType ?? 0, 32);
  fixed.writeUInt16LE(0x504c, 34);
  const name = (s: string, padded = true) => {
    const b = utf16le(s);
    const h = Buffer.alloc(padded ? 4 : 2);
    h.writeUInt16LE(b.length, padded ? 2 : 0);
    return Buffer.concat([h, b]);
  };
  const parts: Buffer[] = [
    fixed.subarray(0, 82),
    name(o.family ?? 'Test', false),
    name('Regular'),
    name('Version 1'),
    name(`${o.family ?? 'Test'} Regular`),
  ];
  if (version >= 0x00020001) parts.push(name(''));
  if (version === 0x00020002) parts.push(Buffer.alloc(8), name(''), Buffer.alloc(8));
  let data = Buffer.from(ttf);
  if (flags & 0x10000000) data = Buffer.from(data.map((v) => v ^ 0x50));
  const head = Buffer.concat(parts);
  const out = Buffer.concat([head, data]);
  out.writeUInt32LE(out.length, 0);
  out.writeUInt32LE(data.length, 4);
  return out;
}

/** An ODTTF part of `ttf` for the part name's GUID (ECMA-376 §17.8.1: the first 32 bytes XORed with the key). */
export function writeOdttf(ttf: Uint8Array, guid: string): Buffer {
  const hex = guid.replace(/[{}-]/g, '');
  const key: number[] = [];
  for (let i = 0; i < 16; i++) key.push(Number.parseInt(hex.slice(30 - 2 * i, 32 - 2 * i), 16));
  const out = Buffer.from(ttf);
  for (let i = 0; i < 32; i++) out[i] = out[i]! ^ key[i % 16]!;
  return out;
}

/** Set a plain sfnt's OS/2 fsType (a copy). */
export function withFsType(ttf: Uint8Array, fsType: number): Buffer {
  const b = Buffer.from(ttf);
  const n = b.readUInt16BE(4);
  for (let i = 0; i < n; i++) {
    const e = 12 + i * 16;
    if (b.toString('latin1', e, e + 4) === 'OS/2') b.writeUInt16BE(fsType, b.readUInt32BE(e + 8) + 8);
  }
  return b;
}
