/**
 * Windows metafiles drawn by ordo (design/27 "Metafiles drawn by ordo"): an EMF, EMF+ or WMF picture becomes an SVG
 * picture, or the bitmap it holds when it is nothing else. A file with a record, an operation or an object this
 * reader does not know is refused whole, with the reason: LibreOffice converts it, as before.
 *
 * Pure: bytes in, bytes out. Untrusted input: `METAFILE_LIMITS`, and nothing but a refusal comes out of a bad file.
 */
import type { Display, Op } from './display.ts';
import { isEmf, readEmf } from './emf.ts';
import type { OutlineSource } from './glyphs.ts';
import { METAFILE_LIMITS, MetafileUnsupported } from './limits.ts';
import { pngOf } from './png.ts';
import { metafileSvgAt, recolorSvg, svgOf } from './svg.ts';
import { isWmf, readWmf } from './wmf.ts';

export { outlineFace, type OutlineFace, type OutlineSource } from './glyphs.ts';
export { METAFILE_LIMITS, metafileSvgAt, recolorSvg };

/**
 * What a drawn metafile became: an SVG of shapes alone, one that carries bitmaps too, or the bitmap it held. A blip's
 * colour effects can be applied to the first by its colours (`recolorSvg`) and to the last as to any picture.
 */
export type MetafileKind = 'vector' | 'mixed' | 'raster';
export type MetafilePicture = {
  kind: MetafileKind;
  mime: 'image/svg+xml' | 'image/png' | 'image/jpeg';
  bytes: Uint8Array;
  /** The size it asks to be drawn at, or has. */
  width: number;
  height: number;
};
export type MetafileResult = { picture: MetafilePicture } | { unsupported: string };

/** The longer side an SVG asks for until where it is shown is known (`metafileSvgAt`). */
export const METAFILE_LONG = 1920;

export function isMetafileBytes(b: Uint8Array): boolean {
  return isEmf(b) || isWmf(b);
}

/** What a metafile draws, or why ordo does not draw it. */
export function readMetafile(b: Uint8Array): { display: Display } | { unsupported: string } {
  try {
    if (b.length > METAFILE_LIMITS.bytes) return { unsupported: 'limit:bytes' };
    if (!isMetafileBytes(b)) return { unsupported: 'format' };
    const display = isEmf(b) ? readEmf(b) : readWmf(b);
    return display.ops.length ? { display } : { unsupported: 'empty' };
  } catch (e) {
    // A `RangeError` is a list too long for the platform; anything else is a bug that must not fail an import.
    return { unsupported: e instanceof MetafileUnsupported ? e.message : 'error' };
  }
}

/** The metafile as a picture; words in the outlines of `fonts`, or as text without them. */
export async function convertMetafile(b: Uint8Array, fonts?: OutlineSource): Promise<MetafileResult> {
  const read = readMetafile(b);
  if ('unsupported' in read) return read;
  try {
    const p = read.display;
    const only = onlyBitmap(p);
    if (only) {
      if ('rgba' in only)
        return {
          picture: {
            kind: 'raster',
            mime: 'image/png',
            bytes: await pngOf(only),
            width: only.w,
            height: only.h,
          },
        };
      return {
        picture: { kind: 'raster', mime: only.mime, bytes: only.file, width: only.w, height: only.h },
      };
    }
    const svg = await svgOf(p, fonts, METAFILE_LONG);
    const k = METAFILE_LONG / Math.max(p.w, p.h);
    return {
      picture: {
        kind: p.images.length ? 'mixed' : 'vector',
        mime: 'image/svg+xml',
        bytes: new TextEncoder().encode(svg),
        width: Math.max(1, Math.round(p.w * k)),
        height: Math.max(1, Math.round(p.h * k)),
      },
    };
  } catch (e) {
    return { unsupported: e instanceof MetafileUnsupported ? e.message : 'error' };
  }
}

/**
 * The bitmap a metafile is a wrapper of: one upright image that fills the picture, with nothing over it (a screenshot
 * pasted as a metafile). It is stored as that bitmap, at its own size, however large.
 */
function onlyBitmap(p: Display): Display['images'][number] | undefined {
  // What it covers whole is not seen, unless it lets through.
  const op = p.ops[p.ops.length - 1]!;
  if (op.k !== 'image' || op.alpha !== undefined || op.clip) return undefined;
  const b = p.images[op.image]!;
  const clear = 'rgba' in b ? b.alpha : b.mime === 'image/png';
  if (p.ops.length > 1 && (clear || !p.ops.slice(0, -1).every((o: Op) => o.k !== 'text'))) return undefined;
  const [a, m1, m2, d, e, f] = op.m;
  if (Math.abs(m1) + Math.abs(m2) > 1e-6 || a <= 0 || d <= 0) return undefined;
  // To within a hundredth of the picture: frames are in rounded millimetres, and count a pixel less than they hold.
  const [tx, ty] = [p.w / 100, p.h / 100];
  const fits =
    Math.abs(e) <= tx && Math.abs(f) <= ty && Math.abs(e + a - p.w) <= tx && Math.abs(f + d - p.h) <= ty;
  return fits ? b : undefined;
}
