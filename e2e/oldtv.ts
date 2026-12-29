import type { BrowserContext, Page } from '@playwright/test';

/**
 * A browser as a Chromecast has one (design/46 §3): Chrome 90, played by taking out of today's what came after it. What
 * the TV's page then uses without filling it in is missing, as it would be there. It also counts what the page holds in
 * pictures: a Chromecast that holds too much has to be unplugged.
 */
const OLD = `
(() => {
  const without = (it, ...names) => { for (const n of names) if (it) delete it[n]; };
  const list = Object.getPrototypeOf(Int8Array.prototype);
  without(Array.prototype, 'at', 'findLast', 'findLastIndex', 'toSorted', 'toReversed', 'toSpliced', 'with');
  without(list, 'at', 'findLast', 'findLastIndex', 'toSorted', 'toReversed', 'with');
  without(String.prototype, 'at', 'isWellFormed', 'toWellFormed');
  without(Object, 'hasOwn', 'groupBy');
  without(Map, 'groupBy');
  without(Array, 'fromAsync');
  without(Promise, 'withResolvers', 'try');
  without(Set.prototype, 'union', 'intersection', 'difference', 'symmetricDifference', 'isSubsetOf', 'isSupersetOf', 'isDisjointFrom');
  without(AbortSignal, 'timeout', 'any');
  without(AbortSignal.prototype, 'throwIfAborted');
  without(Crypto.prototype, 'randomUUID');
  without(Element.prototype, 'checkVisibility', 'setHTMLUnsafe');
  without(Blob.prototype, 'bytes');
  without(Response.prototype, 'bytes');
  for (const c of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D])
    without(c.prototype, 'roundRect', 'reset', 'createConicGradient', 'letterSpacing', 'wordSpacing', 'fontKerning', 'fontStretch', 'fontVariantCaps', 'textRendering', 'lang');
  without(Path2D.prototype, 'roundRect');
  without(Navigator.prototype, 'gpu', 'locks');
  for (const n of ['structuredClone', 'VideoFrame', 'VideoDecoder', 'ImageDecoder', 'reportError', 'scheduler', 'Iterator', 'TransformStreamDefaultController'])
    delete globalThis[n];

  // What it holds: every bitmap that was not closed, and every canvas that has a size.
  const bitmaps = new Map();
  const canvases = [];
  const add = (b) => (bitmaps.set(b, b.width * b.height * 4), b);
  const make = globalThis.createImageBitmap;
  const decoded = [];
  globalThis.createImageBitmap = (...a) => make(...a).then((b) => {
    if (decoded.length < 100) decoded.push(b.width * b.height * 4);
    return add(b);
  });
  const take = OffscreenCanvas.prototype.transferToImageBitmap;
  OffscreenCanvas.prototype.transferToImageBitmap = function () { return add(take.call(this)); };
  const close = ImageBitmap.prototype.close;
  ImageBitmap.prototype.close = function () { bitmaps.delete(this); close.call(this); };
  const Off = OffscreenCanvas;
  globalThis.OffscreenCanvas = class extends Off { constructor(w, h) { super(w, h); canvases.push(new WeakRef(this)); } };
  const el = Document.prototype.createElement;
  Document.prototype.createElement = function (...a) {
    const e = el.apply(this, a);
    if (e instanceof HTMLCanvasElement) canvases.push(new WeakRef(e));
    return e;
  };
  let most = 0;
  const held = () => {
    let n = 0;
    for (const v of bitmaps.values()) n += v;
    const seen = new Set([...document.querySelectorAll('canvas'), ...canvases.map((r) => r.deref())]);
    for (const c of seen) if (c) n += c.width * c.height * 4;
    return n;
  };
  const watch = () => { most = Math.max(most, held()); setTimeout(watch, 5); };
  watch();
  globalThis.pictures = () => ({ now: held(), most, bitmaps: bitmaps.size, decoded });
})();`;

export const oldTv = (room: BrowserContext): Promise<unknown> => room.addInitScript({ content: OLD });

type Held = { now: number; most: number; bitmaps: number; decoded: number[] };
/** In bytes: now, the most at once, and what each picture was that it decoded. */
export const heldPictures = (tv: Page): Promise<Held> =>
  tv.evaluate(() => (globalThis as unknown as { pictures(): Held }).pictures());
