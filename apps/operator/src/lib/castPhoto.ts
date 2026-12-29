/**
 * A photo made the size it has on a TV (design/46 §7): twelve megapixels are 48 MB once they are decoded, however small
 * they are shown, and a TV has half a gigabyte for everything.
 */

/** An SVG is no picture to `createImageBitmap`; an element draws it. */
async function element(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new NoPhoto(url);
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The file is not there or is no picture: it is left out, as on every screen. */
export class NoPhoto extends Error {}

async function read(url: string): Promise<Blob> {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) throw new NoPhoto(url);
  return r.blob();
}

type Size = { w: number; h: number };
const sizes = new Map<string, Promise<Size>>();
const SIZES_KEPT = 200;

export function photoSize(url: string): Promise<Size> {
  let got = sizes.get(url);
  if (!got) {
    got = read(url)
      .then(element)
      .then((img) => ({ w: img.naturalWidth || 1920, h: img.naturalHeight || 1080 }));
    got.catch(() => sizes.delete(url));
    sizes.set(url, got);
    if (sizes.size > SIZES_KEPT) sizes.delete(sizes.keys().next().value!);
  }
  return got;
}

export async function screenPhoto(url: string, w: number, h: number): Promise<Blob> {
  const file = await read(url);
  const picture = await createImageBitmap(file, {
    resizeWidth: w,
    resizeHeight: h,
    resizeQuality: 'high',
  }).catch(() => element(file));
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(picture, 0, 0, w, h);
  if ('close' in picture) picture.close();
  return file.type === 'image/jpeg' || opaque(g.getImageData(0, 0, w, h).data)
    ? c.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
    : c.convertToBlob({ type: 'image/png' });
}

function opaque(d: Uint8ClampedArray): boolean {
  for (let i = 3; i < d.length; i += 4) if (d[i]! < 255) return false;
  return true;
}
