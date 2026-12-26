/**
 * What bounds the reading and drawing of a Windows metafile (design/27 "Metafiles drawn by ordo"). A deck is
 * untrusted: a file past any of these is refused whole (LibreOffice draws it, as before).
 */
export const METAFILE_LIMITS = {
  /** The file. */
  bytes: 32 * 1024 * 1024,
  /** Records, EMF+ ones counted beside the EMF ones. */
  records: 200_000,
  /** Points of every path, polygon and clip region, the glyph outlines left out. */
  points: 400_000,
  /** Things drawn. */
  ops: 60_000,
  /** Characters of text. */
  chars: 60_000,
  /** Bitmaps, their pixels together, and one side. */
  images: 512,
  pixels: 24_000_000,
  side: 16_384,
  /** Saved states, clips inside each other, and objects. */
  saves: 256,
  clipDepth: 64,
  objects: 65_536,
  /** Points of glyph outlines; text past them is written as text. */
  glyphPoints: 400_000,
  /** The SVG written (the largest one a screen draws, `SVG_SCREEN_MAX_BYTES`). */
  svgBytes: 2 * 1024 * 1024,
} as const;

/** A metafile that ordo does not draw, with the first reason met ('emf:77', 'rop:0x660046', 'malformed'). */
export class MetafileUnsupported extends Error {}

export function unsupported(reason: string): never {
  throw new MetafileUnsupported(reason);
}

/** What one reading may still spend; each spend past the limit refuses the file. */
export class Budget {
  private left: Record<'records' | 'points' | 'ops' | 'chars' | 'images' | 'pixels', number> = {
    records: METAFILE_LIMITS.records,
    points: METAFILE_LIMITS.points,
    ops: METAFILE_LIMITS.ops,
    chars: METAFILE_LIMITS.chars,
    images: METAFILE_LIMITS.images,
    pixels: METAFILE_LIMITS.pixels,
  };
  spend(what: keyof Budget['left'], n = 1): void {
    if (!(n >= 0) || (this.left[what] -= n) < 0) unsupported(`limit:${what}`);
  }
}

/** Little-endian reads within one slice of the file; one past its end refuses the file. */
export class Bytes {
  readonly b: Uint8Array;
  private readonly v: DataView;
  constructor(b: Uint8Array) {
    this.b = b;
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  get length(): number {
    return this.b.length;
  }
  private at(o: number, n: number): number {
    if (!(o >= 0 && o + n <= this.b.length)) unsupported('malformed');
    return o;
  }
  u8(o: number): number {
    return this.v.getUint8(this.at(o, 1));
  }
  u16(o: number): number {
    return this.v.getUint16(this.at(o, 2), true);
  }
  i16(o: number): number {
    return this.v.getInt16(this.at(o, 2), true);
  }
  u32(o: number): number {
    return this.v.getUint32(this.at(o, 4), true);
  }
  i32(o: number): number {
    return this.v.getInt32(this.at(o, 4), true);
  }
  /** A finite 32-bit float. */
  f32(o: number): number {
    const x = this.v.getFloat32(this.at(o, 4), true);
    return Number.isFinite(x) ? x : unsupported('malformed');
  }
  sub(o: number, n: number): Bytes {
    if (!(n >= 0)) unsupported('malformed');
    this.at(o, n);
    return new Bytes(this.b.subarray(o, o + n));
  }
  /** `sub` to the end. */
  from(o: number): Bytes {
    return this.sub(o, this.b.length - o);
  }
}
