import type { Box, Rgba } from '@ordo/domain';
import type { MediaUnder } from './textContrast.ts';

function pictureAt(url: string): Promise<HTMLImageElement | undefined> {
  if (typeof Image !== 'function' || typeof document === 'undefined') return Promise.resolve(undefined);
  return new Promise((done) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => done(img);
    img.onerror = () => done(undefined);
    img.src = url;
  });
}

/** 16 x 8 colours of the picture or video at `url`, placed on the slide as `m`, under a text box; undefined when it cannot be read. */
export async function samplesUnder(
  url: string,
  m: MediaUnder,
  { x, y, w, h }: Pick<Box, 'x' | 'y' | 'w' | 'h'>,
): Promise<Rgba[] | undefined> {
  const img = await pictureAt(url);
  if (!img) return undefined;
  try {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 8;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    // The picture as the slide draws it (in its box, by its fit), cut to the text box; where the picture does
    // not reach (a contained picture's bars) the canvas stays clear and those samples are skipped.
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const kx = m.fit === 'stretch' ? m.box.w / iw : 0;
    const ky = m.fit === 'stretch' ? m.box.h / ih : 0;
    const k = m.fit === 'cover' ? Math.max(m.box.w / iw, m.box.h / ih) : Math.min(m.box.w / iw, m.box.h / ih);
    const sx = m.fit === 'stretch' ? kx : k;
    const sy = m.fit === 'stretch' ? ky : k;
    const ox = m.box.x + (m.box.w - iw * sx) / 2;
    const oy = m.box.y + (m.box.h - ih * sy) / 2;
    // Slide px -> sample px: the text box onto 16 x 8.
    ctx.setTransform(16 / w, 0, 0, 8 / h, (-x * 16) / w, (-y * 8) / h);
    ctx.beginPath();
    ctx.rect(m.box.x, m.box.y, m.box.w, m.box.h);
    ctx.clip();
    ctx.drawImage(img, ox, oy, iw * sx, ih * sy);
    const d = ctx.getImageData(0, 0, 16, 8).data;
    const out: Rgba[] = [];
    for (let i = 0; i < d.length; i += 4)
      if (d[i + 3]! > 0) out.push({ r: d[i]!, g: d[i + 1]!, b: d[i + 2]!, a: 1 });
    return out;
  } catch {
    // A tainted or unreadable picture.
    return undefined;
  }
}
