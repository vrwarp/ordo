/** The pictures, geometry files and drawing code the canvas waits for; each redraws it when it arrives. */
import { fileUrl } from '@ordo/client';
import { GEOM_FILE_MAX_BYTES, isGeomFileRef, type SlideObject } from '@ordo/domain';
import { geomPending, loadShapeDrawers, readGeomFiles, shapeDrawersWanted } from '@ordo/renderer';
import { useEffect, useState } from 'react';
import { onFontsChanged, onOutlinesRead } from '../../../services/fonts.ts';

// ---- image cache (HTMLImageElement per file hash) ----
/** Least recently asked for first. */
const images = new Map<string, HTMLImageElement>();
/** How many stay when the canvas closes: the next deck often shows some of them. */
export const IMAGES_KEPT = 24;
/** Let the oldest go. Only with no canvas open: a picture on one that went would be read again, and blink. */
function trimImages(): void {
  for (const hash of images.keys()) {
    if (images.size <= IMAGES_KEPT) return;
    images.delete(hash);
    settled.delete(hash);
  }
}
/** The files that have arrived, or that cannot be read: nothing more to wait for. */
const settled = new Set<string>();
export const pictureSettled = (hash: string): boolean => settled.has(hash);
export const imageListeners = new Set<() => void>();
export function imageFor(hash: string | undefined): HTMLImageElement | undefined {
  if (!hash) return undefined;
  let img = images.get(hash);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    const done = () => {
      settled.add(hash);
      for (const l of imageListeners) l();
    };
    img.onload = done;
    img.onerror = done;
    img.src = fileUrl(hash);
  }
  images.delete(hash);
  images.set(hash, img);
  return img.complete && img.naturalWidth > 0 ? img : undefined;
}
/**
 * Read the shape file a shape or a picture's mask names (`ShapeGeom.ref`; a decoration's `DecorData.ref`, M9,
 * into the renderer's decoration-file store, loaded the first time a slide has one: no decoration code in the
 * first paint) if it is not yet; the canvas draws again once it is (the shape draws its fallback meanwhile, a
 * filed decoration nothing).
 */
export function readGeomOf(o: SlideObject): void {
  const read = async (hash: string) => {
    const r = await fetch(fileUrl(hash), { credentials: 'same-origin' });
    if (!r.ok) return undefined;
    // A file larger than a shape file can be is refused unread, as the workers refuse it (a ref can name any
    // file of the content store).
    if (Number(r.headers.get('content-length')) > GEOM_FILE_MAX_BYTES) {
      void r.body?.cancel();
      return null;
    }
    const b = await r.blob();
    return b.size > GEOM_FILE_MAX_BYTES ? null : b.text();
  };
  const redraw = (left: ReadonlyMap<string, unknown>) => {
    if (!left.size) for (const l of imageListeners) l();
  };
  const d = o.type === 'shape' ? o.decor : undefined;
  const dref = d?.ref;
  if (isGeomFileRef(dref))
    void import('@ordo/renderer/decor/files.ts').then((f) => {
      if (f.decorPending(d)) void f.readDecorFiles([dref], read).then(redraw);
    });
  const g = o.type === 'shape' ? o.geom : o.type === 'image' ? o.mask : undefined;
  if (!g || !isGeomFileRef(g.ref) || !geomPending(g)) return;
  void readGeomFiles([g.ref], read).then(redraw);
}
/**
 * Load the drawer an M9 object needs (a table's, loaded per kind: `loadShapeDrawers`) if it is not yet; the
 * canvas draws again once it is (the object draws its legacy shape meanwhile, as an older build does).
 */
export function loadDrawerOf(o: SlideObject): void {
  if (!shapeDrawersWanted([o]).length) return;
  void loadShapeDrawers([o]).then((loaded) => {
    if (loaded) for (const l of imageListeners) l();
  });
}
/** Hears of every picture that arrives, until the answer is called. The last to stop lets the old pictures go. */
export function onImages(fn: () => void): () => void {
  imageListeners.add(fn);
  return () => {
    imageListeners.delete(fn);
    if (!imageListeners.size) trimImages();
  };
}
export function useImageTick(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const fn = () => setN((x) => x + 1);
    const offImages = onImages(fn);
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fonts?.addEventListener?.('loadingdone', fn);
    // Canvas text resolves through the page's font resolver: redraw once its faces change.
    const offFonts = onFontsChanged(fn);
    // Judge-40 check gochk-1: a font's glyph outlines read: a text raster drawn before them is drawn again.
    const offOutlines = onOutlinesRead(fn);
    return () => {
      offImages();
      fonts?.removeEventListener?.('loadingdone', fn);
      offFonts();
      offOutlines();
    };
  }, []);
  return n;
}
