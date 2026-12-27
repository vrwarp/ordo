/**
 * Device-independent bitmaps (MS-WMF 2.2.2.9): 1 to 32 bits a pixel, RLE4 and RLE8, bit fields, and a JPEG or PNG
 * file held as one. Bounded by the pixels the header claims, which the budget takes before they are read.
 */
import type { Bitmap, Color, Encoded, Pixels } from './display.ts';
import { type Budget, type Bytes, METAFILE_LIMITS, unsupported } from './limits.ts';

export type DibColors = { usage: number; palette?: readonly Color[]; text?: Color; back?: Color };

type Header = {
  w: number;
  h: number;
  up: boolean;
  bpp: number;
  comp: number;
  /** Bytes of the header, and the entries and bytes of the colour table after it. */
  size: number;
  colors: number;
  entry: number;
  masks: [number, number, number, number] | undefined;
  maskBytes: number;
};

function header(b: Bytes, usage: number): Header {
  const size = b.u32(0);
  if (size === 12) {
    const bpp = b.u16(10);
    return {
      w: b.u16(4),
      h: b.i16(6),
      up: true,
      bpp,
      comp: 0,
      size,
      colors: bpp <= 8 ? 1 << bpp : 0,
      entry: usage === 1 ? 2 : 3,
      masks: undefined,
      maskBytes: 0,
    };
  }
  if (size < 40 || size > 4096) unsupported('dib:header');
  const h = b.i32(8);
  const bpp = b.u16(14);
  const comp = b.u32(16);
  const used = b.u32(32);
  const maskBytes = size === 40 && comp === 3 ? 12 : size === 40 && comp === 6 ? 16 : 0;
  let masks: Header['masks'];
  if (comp === 3 || comp === 6)
    masks = [b.u32(40), b.u32(44), b.u32(48), size >= 56 || maskBytes === 16 ? b.u32(52) : 0];
  const colors = bpp <= 8 ? (used > 0 ? Math.min(used, 1 << bpp) : 1 << bpp) : Math.min(used, 256);
  return {
    w: b.i32(4),
    h: Math.abs(h),
    up: h > 0,
    bpp,
    comp,
    size,
    colors,
    entry: usage === 1 ? 2 : 4,
    masks,
    maskBytes,
  };
}

const shiftOf = (mask: number): [number, number] => {
  if (!mask) return [0, 0];
  let s = 0;
  while (!((mask >>> s) & 1)) s++;
  return [s, (mask >>> s) >>> 0];
};

/** Decode a bitmap; `bits` absent: they follow the header and its colours (a packed bitmap). */
export function decodeDib(
  info: Bytes,
  bits: Bytes | undefined,
  use: DibColors,
  budget: Budget,
  alpha = false,
): Bitmap {
  const h = header(info, use.usage);
  if (bits === undefined) bits = info.from(h.size + h.maskBytes + h.colors * h.entry);
  if (h.comp === 4 || h.comp === 5) return fileOf(bits.b, budget);
  if (!(h.w > 0 && h.h > 0 && h.w <= METAFILE_LIMITS.side && h.h <= METAFILE_LIMITS.side))
    unsupported('dib:size');
  budget.spend('pixels', h.w * h.h);
  const colors: Color[] = [];
  if (h.bpp <= 8)
    for (let i = 0; i < h.colors; i++) {
      const o = h.size + h.maskBytes + i * h.entry;
      if (use.usage === 1) {
        // Indices into the selected palette; a monochrome pattern without one is in the text colours.
        const c = use.palette?.[info.u16(o)];
        colors.push(c ?? unsupported('dib:palette'));
      } else if (use.usage === 0) colors.push({ r: info.u8(o + 2), g: info.u8(o + 1), b: info.u8(o) });
      else unsupported('dib:usage');
    }
  const rgba = new Uint8Array(h.w * h.h * 4);
  const out: Pixels = { w: h.w, h: h.h, rgba, alpha: false };
  const put = (x: number, y: number, c: Color | undefined) => {
    if (x < 0 || y < 0 || x >= h.w || y >= h.h) return;
    const o = ((h.up ? h.h - 1 - y : y) * h.w + x) * 4;
    rgba[o] = c?.r ?? 0;
    rgba[o + 1] = c?.g ?? 0;
    rgba[o + 2] = c?.b ?? 0;
    rgba[o + 3] = 255;
  };
  if (h.comp === 1 || h.comp === 2) {
    if (h.bpp !== (h.comp === 1 ? 8 : 4)) unsupported('dib:rle');
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
    const c0 = colors[0];
    if (c0) for (let y = 0; y < h.h; y++) for (let x = 0; x < h.w; x++) put(x, y, c0);
    rle(bits, h.comp === 2, h.h, (x, y, i) => put(x, y, colors[i]));
    return out;
  }
  if (h.comp !== 0 && h.comp !== 3 && h.comp !== 6) unsupported(`dib:compression${h.comp}`);
  const stride = Math.ceil((h.w * h.bpp) / 32) * 4;
  // A last row cut short of its padding is still whole.
  const need = stride * (h.h - 1) + Math.ceil((h.w * h.bpp) / 8);
  if (bits.length < need) unsupported('dib:short');
  const src = bits.b;
  if (h.bpp === 1 || h.bpp === 4 || h.bpp === 8) {
    const mask = (1 << h.bpp) - 1;
    for (let y = 0; y < h.h; y++)
      for (let x = 0; x < h.w; x++) {
        const bit = x * h.bpp;
        const byte = src[y * stride + (bit >> 3)]!;
        put(x, y, colors[(byte >> (8 - h.bpp - (bit & 7))) & mask]);
      }
    return out;
  }
  if (h.bpp !== 16 && h.bpp !== 24 && h.bpp !== 32) unsupported('dib:depth');
  const masks = h.masks ?? (h.bpp === 16 ? [0x7c00, 0x3e0, 0x1f, 0] : [0xff0000, 0xff00, 0xff, 0]);
  if (alpha && h.bpp === 32 && !masks[3]) masks[3] = 0xff000000;
  const f = masks.map(shiftOf) as [number, number][];
  const at = (v: number, i: number) => {
    const [s, max] = f[i]!;
    return max ? Math.round((((v & masks[i]!) >>> s) / max) * 255) : 0;
  };
  const wide = h.bpp / 8;
  for (let y = 0; y < h.h; y++)
    for (let x = 0; x < h.w; x++) {
      const p = y * stride + x * wide;
      const o = ((h.up ? h.h - 1 - y : y) * h.w + x) * 4;
      const v =
        (src[p]! |
          (src[p + 1]! << 8) |
          (wide > 2 ? src[p + 2]! << 16 : 0) |
          (wide > 3 ? src[p + 3]! << 24 : 0)) >>>
        0;
      rgba[o] = at(v, 0);
      rgba[o + 1] = at(v, 1);
      rgba[o + 2] = at(v, 2);
      rgba[o + 3] = alpha ? at(v, 3) : 255;
    }
  out.alpha = alpha && h.bpp === 32;
  return out;
}

function rle(b: Bytes, four: boolean, rows: number, put: (x: number, y: number, i: number) => void): void {
  let x = 0;
  let y = 0;
  let p = 0;
  const src = b.b;
  const pair = (v: number, i: number) => (four ? (i & 1 ? v & 15 : v >> 4) : v);
  while (p + 1 < src.length && y < rows) {
    const n = src[p]!;
    const v = src[p + 1]!;
    p += 2;
    if (n) {
      for (let i = 0; i < n; i++) put(x++, y, pair(v, i));
    } else if (v === 0) {
      x = 0;
      y++;
    } else if (v === 1) return;
    else if (v === 2) {
      x += src[p] ?? 0;
      y += src[p + 1] ?? 0;
      p += 2;
    } else {
      for (let i = 0; i < v; i++) put(x++, y, pair(src[p + (four ? i >> 1 : i)] ?? 0, i));
      const bytes = four ? (v + 1) >> 1 : v;
      p += bytes + (bytes & 1);
    }
  }
}

/** A JPEG or PNG file, its size from its own header. */
export function encodedFile(b: Uint8Array): Omit<Encoded, 'file'> | undefined {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b.length > 33) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { w: v.getUint32(16), h: v.getUint32(20), mime: 'image/png' };
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let p = 2;
  for (let i = 0; i < 4096 && p + 9 < b.length; i++) {
    if (b[p] !== 0xff) return undefined;
    const m = b[p + 1]!;
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { h: (b[p + 5]! << 8) | b[p + 6]!, w: (b[p + 7]! << 8) | b[p + 8]!, mime: 'image/jpeg' };
    p += 2 + ((b[p + 2]! << 8) | b[p + 3]!);
  }
  return undefined;
}

export function fileOf(b: Uint8Array, budget: Budget): Bitmap {
  const f = encodedFile(b);
  if (!f || !(f.w > 0 && f.h > 0 && f.w <= METAFILE_LIMITS.side && f.h <= METAFILE_LIMITS.side))
    return unsupported('image:file');
  budget.spend('pixels', f.w * f.h);
  return { ...f, file: b };
}

/** The part of a bitmap a record draws; undefined when it is all of it. */
export function crop(p: Pixels, x: number, y: number, w: number, h: number): Pixels {
  if (x === 0 && y === 0 && w === p.w && h === p.h) return p;
  if (!(w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= p.w && y + h <= p.h))
    return unsupported('image:source');
  const rgba = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) {
    const o = ((y + r) * p.w + x) * 4;
    rgba.set(p.rgba.subarray(o, o + w * 4), r * w * 4);
  }
  return { w, h, rgba, alpha: p.alpha };
}

/** Whether every pixel is black or white (a mask). */
export function isMask(p: Pixels): boolean {
  for (let i = 0; i < p.rgba.length; i += 4) {
    const v = p.rgba[i]!;
    if ((v !== 0 && v !== 255) || p.rgba[i + 1] !== v || p.rgba[i + 2] !== v) return false;
  }
  return true;
}

/** `color` (or the picture's own pixels) where the mask is `on` (0 black, 255 white), nothing elsewhere. */
export function masked(from: Pixels | Color, mask: Pixels, on: 0 | 255): Pixels {
  const size = 'rgba' in from ? from : mask;
  const rgba = new Uint8Array(size.w * size.h * 4);
  for (let y = 0; y < size.h; y++) {
    const my = size === mask ? y : Math.min(mask.h - 1, Math.floor(((y + 0.5) * mask.h) / size.h));
    for (let x = 0; x < size.w; x++) {
      const mx = size === mask ? x : Math.min(mask.w - 1, Math.floor(((x + 0.5) * mask.w) / size.w));
      if (mask.rgba[(my * mask.w + mx) * 4] !== on) continue;
      const o = (y * size.w + x) * 4;
      if ('rgba' in from) {
        rgba[o] = from.rgba[o]!;
        rgba[o + 1] = from.rgba[o + 1]!;
        rgba[o + 2] = from.rgba[o + 2]!;
      } else {
        rgba[o] = from.r;
        rgba[o + 1] = from.g;
        rgba[o + 2] = from.b;
      }
      rgba[o + 3] = 255;
    }
  }
  return { w: size.w, h: size.h, rgba, alpha: true };
}
