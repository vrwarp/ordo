import { describe, expect, it } from 'vitest';
import { PICTURE_HEAD_BYTES, PICTURE_MAX_BYTES, pictureHead, refusePicture } from './picture-head.ts';

/** B1 picture header check (guidance 54 C1): heads built by hand, as the files' specs lay them out. */

function png(w: number, h: number, colour: number, extra = ''): Uint8Array {
  const b = new Uint8Array(PICTURE_HEAD_BYTES);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0, 0, 0, 13], 8);
  b.set(
    [...'IHDR'].map((c) => c.charCodeAt(0)),
    12,
  );
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b[24] = 8;
  b[25] = colour;
  if (extra)
    b.set(
      [...extra].map((c) => c.charCodeAt(0)),
      37,
    );
  return b;
}

function riff(tag: string): Uint8Array {
  const b = new Uint8Array(PICTURE_HEAD_BYTES);
  b.set(
    [...'RIFF'].map((c) => c.charCodeAt(0)),
    0,
  );
  b.set(
    [...'WEBP'].map((c) => c.charCodeAt(0)),
    8,
  );
  b.set(
    [...tag].map((c) => c.charCodeAt(0)),
    12,
  );
  return b;
}

function vp8(w: number, h: number): Uint8Array {
  const b = riff('VP8 ');
  b.set([0x9d, 0x01, 0x2a], 23);
  new DataView(b.buffer).setUint16(26, w, true);
  new DataView(b.buffer).setUint16(28, h, true);
  return b;
}

function vp8l(w: number, h: number, alpha: boolean): Uint8Array {
  const b = riff('VP8L');
  b[20] = 0x2f;
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14) | ((alpha ? 1 : 0) << 28);
  new DataView(b.buffer).setUint32(21, bits >>> 0, true);
  return b;
}

function vp8x(w: number, h: number, flags: number): Uint8Array {
  const b = riff('VP8X');
  b[20] = flags;
  const set24 = (at: number, v: number) => b.set([v & 255, (v >> 8) & 255, (v >> 16) & 255], at);
  set24(24, w - 1);
  set24(27, h - 1);
  return b;
}

describe('pictureHead', () => {
  it('reads width, height and alpha from a PNG IHDR', () => {
    expect(pictureHead(png(1920, 1080, 2))).toEqual({
      type: 'png',
      width: 1920,
      height: 1080,
      alpha: false,
      animated: false,
    });
    expect(pictureHead(png(1280, 720, 6))).toMatchObject({ width: 1280, height: 720, alpha: true });
    expect(pictureHead(png(1920, 1080, 2, 'tRNS'))?.alpha).toBe(true);
    expect(pictureHead(png(1920, 1080, 2, 'acTL'))?.animated).toBe(true);
  });

  it('reads VP8, VP8L and VP8X WebP headers', () => {
    expect(pictureHead(vp8(1920, 1080))).toEqual({
      type: 'webp',
      width: 1920,
      height: 1080,
      alpha: false,
      animated: false,
    });
    expect(pictureHead(vp8l(1920, 1080, true))).toMatchObject({ width: 1920, height: 1080, alpha: true });
    expect(pictureHead(vp8x(1920, 1080, 0x10))).toMatchObject({ width: 1920, height: 1080, alpha: true });
    expect(pictureHead(vp8x(1920, 1080, 0x02))?.animated).toBe(true);
  });

  it('a header cut short is null, never a throw; anything else is null', () => {
    // Each head is read from its first `need` bytes; every shorter prefix is null.
    const heads: [Uint8Array, number][] = [
      [png(1920, 1080, 2), 26],
      [vp8(1920, 1080), 30],
      [vp8l(1920, 1080, false), 25],
      [vp8x(1920, 1080, 0), 30],
    ];
    for (const [full, need] of heads) {
      for (let n = 0; n < need; n++) expect(pictureHead(full.slice(0, n)), `${n}`).toBe(null);
      expect(pictureHead(full.slice(0, need))?.width).toBe(1920);
    }
    const jpeg = new Uint8Array(PICTURE_HEAD_BYTES);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0], 0);
    expect(pictureHead(jpeg)).toBe(null);
    const mp4 = new Uint8Array(PICTURE_HEAD_BYTES);
    mp4.set(
      [...'ftypisom'].map((c) => c.charCodeAt(0)),
      4,
    );
    expect(pictureHead(mp4)).toBe(null);
  });
});

describe('refusePicture', () => {
  it.each([
    ['empty', 0, png(1920, 1080, 2), 'too large'],
    ['33 MiB', PICTURE_MAX_BYTES + 1, png(1920, 1080, 2), 'too large'],
    ['not a picture', 1000, null, 'not a PNG or WebP'],
    ['animated', 1000, vp8x(1920, 1080, 0x02), 'animated'],
    ['1921x1080', 1000, png(1921, 1080, 2), 'larger than 1920x1080'],
    ['1920x1081', 1000, vp8(1920, 1081), 'larger than 1920x1080'],
    ['1920x1080', 1000, png(1920, 1080, 2), null],
    ['1280x720', 1000, vp8l(1280, 720, false), null],
  ])('%s', (_name, size, head, why) => {
    expect(refusePicture(size, head instanceof Uint8Array ? pictureHead(head) : head)).toBe(why);
  });
});
