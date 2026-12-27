/** A PNG of straight pixels, for the bitmaps an SVG carries and a metafile that is one bitmap. */
import type { Pixels } from './display.ts';

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** zlib, by the platform's own stream (Node and browsers alike). */
async function deflate(b: Uint8Array): Promise<Uint8Array> {
  const s = new Blob([b as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function pngOf(p: Pixels): Promise<Uint8Array> {
  const n = p.alpha ? 4 : 3;
  const raw = new Uint8Array(p.h * (p.w * n + 1));
  let o = 0;
  for (let y = 0; y < p.h; y++) {
    // Each byte less the one a pixel before it.
    raw[o++] = 1;
    for (let x = 0; x < p.w; x++) {
      const at = (y * p.w + x) * 4;
      for (let k = 0; k < n; k++) raw[o++] = p.rgba[at + k]! - (x ? p.rgba[at - 4 + k]! : 0);
    }
  }
  const data = await deflate(raw);
  const out = new Uint8Array(8 + 25 + 12 + data.length + 12);
  const v = new DataView(out.buffer);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8;
  const chunk = (type: string, body: Uint8Array) => {
    v.setUint32(at, body.length);
    for (let i = 0; i < 4; i++) out[at + 4 + i] = type.charCodeAt(i);
    out.set(body, at + 8);
    v.setUint32(at + 8 + body.length, crc(out.subarray(at + 4, at + 8 + body.length)));
    at += 12 + body.length;
  };
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, p.w);
  hv.setUint32(4, p.h);
  head.set([8, n === 4 ? 6 : 2, 0, 0, 0], 8);
  chunk('IHDR', head);
  chunk('IDAT', data);
  chunk('IEND', new Uint8Array(0));
  return out;
}

export function base64(b: Uint8Array): string {
  let s = '';
  // `fromCharCode` takes a bounded number of arguments.
  for (let i = 0; i < b.length; i += 24_576) s += btoa(String.fromCharCode(...b.subarray(i, i + 24_576)));
  return s;
}
