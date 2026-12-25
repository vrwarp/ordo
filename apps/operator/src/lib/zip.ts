/**
 * A ZIP written and read in the browser for exports (design/31 W11): files stored as they are, since slide pictures
 * and media are compressed already. Parts stay Blobs, so a deck's videos never sit in memory. No ZIP64: 4 GB at most.
 */
const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

async function crcOf(b: Blob): Promise<number> {
  let c = 0xffffffff;
  const r = b.stream().getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    for (let i = 0; i < value.length; i++) c = TABLE[(c ^ value[i]!) & 255]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export const ZIP_MAX = 0xf0000000;

export async function writeZip(
  files: readonly { name: string; data: Blob | string }[],
  type: string,
): Promise<Blob> {
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  const enc = new TextEncoder();
  let at = 0;
  let centralBytes = 0;
  for (const f of files) {
    const data = typeof f.data === 'string' ? new Blob([f.data]) : f.data;
    const name = enc.encode(f.name);
    if (at + data.size > ZIP_MAX) throw new Error('This deck is too large for one file.');
    const crc = await crcOf(data);
    // The fields the local and the central header share: version, UTF-8 names, stored, 1980-01-01, sizes.
    const common = (v: DataView, o: number) => {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x0800, true);
      v.setUint16(o + 4, 0, true);
      v.setUint16(o + 6, 0, true);
      v.setUint16(o + 8, 0x21, true);
      v.setUint32(o + 10, crc, true);
      v.setUint32(o + 14, data.size, true);
      v.setUint32(o + 18, data.size, true);
      v.setUint16(o + 22, name.length, true);
    };
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    common(local, 4);
    parts.push(local.buffer, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    common(c, 6);
    c.setUint32(42, at, true);
    central.push(c.buffer, name);
    centralBytes += 46 + name.length;
    at += 30 + name.length + data.size;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralBytes, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...central, end.buffer], { type });
}

const NOT_OURS = 'This is not a deck file from ordo, or it is damaged.';

/** The files of a ZIP `writeZip` wrote (stored only), by name. Throws on anything else. */
export async function readZip(zip: Blob, maxFiles = 10_000): Promise<Map<string, Blob>> {
  const view = async (from: number, to: number) => new DataView(await zip.slice(from, to).arrayBuffer());
  if (zip.size < 22) throw new Error(NOT_OURS);
  const end = await view(zip.size - 22, zip.size);
  if (end.getUint32(0, true) !== 0x06054b50) throw new Error(NOT_OURS);
  const count = end.getUint16(10, true);
  const size = end.getUint32(12, true);
  const start = end.getUint32(16, true);
  if (count > maxFiles || size > 50_000_000 || start + size > zip.size) throw new Error(NOT_OURS);
  const dir = await view(start, start + size);
  const out = new Map<string, Blob>();
  const ranges: [number, number][] = [];
  const dec = new TextDecoder();
  let o = 0;
  for (let i = 0; i < count; i++) {
    if (o + 46 > dir.byteLength || dir.getUint32(o, true) !== 0x02014b50) throw new Error(NOT_OURS);
    const method = dir.getUint16(o + 10, true);
    const bytes = dir.getUint32(o + 24, true);
    const nameLen = dir.getUint16(o + 28, true);
    const rest = dir.getUint16(o + 30, true) + dir.getUint16(o + 32, true);
    const at = dir.getUint32(o + 42, true);
    if (method !== 0 || o + 46 + nameLen > dir.byteLength) throw new Error(NOT_OURS);
    const name = dec.decode(new Uint8Array(dir.buffer, o + 46, nameLen));
    const local = await view(at, at + 30);
    if (local.byteLength < 30 || local.getUint32(0, true) !== 0x04034b50) throw new Error(NOT_OURS);
    const from = at + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    if (from + bytes > start) throw new Error(NOT_OURS);
    ranges.push([at, from + bytes]);
    out.set(name, zip.slice(from, from + bytes));
    o += 46 + nameLen + rest;
  }
  // Files that share bytes would make a small file unpack into a huge one.
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges.some((r, i) => i > 0 && r[0] < ranges[i - 1]![1])) throw new Error(NOT_OURS);
  return out;
}
