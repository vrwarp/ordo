import { PICTURE_MAX_HEIGHT, PICTURE_MAX_WIDTH } from './picture-contract.ts';

/**
 * The header of a B1 picture file (guidance 54 C1): what a PNG's IHDR or a WebP's VP8/VP8L/VP8X chunk says of its
 * size, alpha and animation, read from its first PICTURE_HEAD_BYTES. The asset worker checks it BEFORE the decode
 * (`refusePicture`), so a file that is too large, not a picture or animated is never handed to createImageBitmap;
 * the queue's size check after the decode stays (a header can lie). Pure: no I/O.
 */

/** The hub's PUT cap for a picture file (guidance 11 A3). */
export const PICTURE_MAX_BYTES = 32 * 1024 * 1024;

/** Enough for a PNG IHDR and a WebP VP8/VP8L/VP8X header. */
export const PICTURE_HEAD_BYTES = 64;

export type PictureHead = {
  type: 'png' | 'webp';
  width: number;
  height: number;
  /** The header allows transparency (PNG colour type 4 or 6, or a tRNS chunk in the head; WebP alpha). */
  alpha: boolean;
  animated: boolean;
};

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function ascii(b: Uint8Array, at: number, s: string): boolean {
  if (b.length < at + s.length) return false;
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
}

const u32be = (b: Uint8Array, at: number) =>
  ((b[at]! << 24) >>> 0) + (b[at + 1]! << 16) + (b[at + 2]! << 8) + b[at + 3]!;
const u16le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u24le = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16);
const u32le = (b: Uint8Array, at: number) => (u24le(b, at) | (b[at + 3]! << 24)) >>> 0;

/** The header of a PNG or WebP; null for anything else, or a header cut short (never a throw). */
export function pictureHead(b: Uint8Array): PictureHead | null {
  if (b.length >= 26 && PNG_SIG.every((v, i) => b[i] === v) && ascii(b, 12, 'IHDR')) {
    const colour = b[25]!;
    // A tRNS chunk can only follow IHDR (and PLTE); one found in the head makes the picture not opaque.
    let trns = false;
    for (let i = 33; i + 4 <= b.length; i++) if (ascii(b, i, 'tRNS')) trns = true;
    return {
      type: 'png',
      width: u32be(b, 16),
      height: u32be(b, 20),
      alpha: colour === 4 || colour === 6 || trns,
      animated: (() => {
        for (let i = 33; i + 4 <= b.length; i++) if (ascii(b, i, 'acTL')) return true;
        return false;
      })(),
    };
  }
  if (!(ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP'))) return null;
  if (ascii(b, 12, 'VP8 ')) {
    if (b.length < 30 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return {
      type: 'webp',
      width: u16le(b, 26) & 0x3fff,
      height: u16le(b, 28) & 0x3fff,
      alpha: false,
      animated: false,
    };
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b.length < 25 || b[20] !== 0x2f) return null;
    const bits = u32le(b, 21);
    return {
      type: 'webp',
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      alpha: ((bits >>> 28) & 1) === 1,
      animated: false,
    };
  }
  if (ascii(b, 12, 'VP8X')) {
    if (b.length < 30) return null;
    const flags = b[20]!;
    return {
      type: 'webp',
      width: u24le(b, 24) + 1,
      height: u24le(b, 27) + 1,
      alpha: (flags & 0x10) !== 0,
      animated: (flags & 0x02) !== 0,
    };
  }
  return null;
}

/** Why a picture file of `size` bytes with this head is refused before its decode; null when it may be decoded. */
export function refusePicture(size: number, head: PictureHead | null): string | null {
  if (!(size > 0) || size > PICTURE_MAX_BYTES) return 'too large';
  if (!head) return 'not a PNG or WebP';
  if (head.animated) return 'animated';
  if (!(head.width > 0 && head.height > 0)) return 'no size';
  if (head.width > PICTURE_MAX_WIDTH || head.height > PICTURE_MAX_HEIGHT) return 'larger than 1920x1080';
  return null;
}
