/**
 * B1 test mode (guidance 73 1c, 12 B1): counters of the ImageBitmaps one worker makes, receives, closes and hands
 * on, so an arm can see a bitmap leak that its process memory does not show. Installed only in test mode
 * (`installBitmapCounter`); production uses `noCount`, which does nothing.
 *
 * The counter patches three globals of its worker, once: `createImageBitmap` (each bitmap it resolves is created),
 * `OffscreenCanvas.prototype.transferToImageBitmap` (created) and `ImageBitmap.prototype.close` (a counted open
 * bitmap closed). Patching the prototype is what covers the closes inside packages/renderer without touching it.
 * By construction `created + received - closed - transferred` is the number of counted bitmaps this worker still
 * holds open. A second close, or the close of a bitmap that left in a transfer, is not counted; neither is a bitmap
 * made before the install.
 */

export type BitmapCounts = { created: number; received: number; closed: number; transferred: number };

export type BitmapCounter = {
  counts(): BitmapCounts;
  /** A bitmap that arrived in a message. */
  received(b: object | null | undefined): void;
  /** Bitmaps about to leave in a transfer list (members that are not counted open bitmaps are ignored). */
  transferred(list: readonly unknown[]): void;
};

/** Production: every method does nothing; counts are all zero. */
export const noCount: BitmapCounter = {
  counts: () => ({ created: 0, received: 0, closed: 0, transferred: 0 }),
  received: () => {},
  transferred: () => {},
};

/** The globals the counter patches (a worker's `self`; fakes in the unit tests). */
export type CounterGlobals = {
  createImageBitmap?: (...a: never[]) => Promise<object>;
  ImageBitmap?: { prototype: { close(): void } };
  OffscreenCanvas?: { prototype: { transferToImageBitmap(): object } };
};

/** Install the counter on `g` (its three globals patched once); returns it. */
export function installBitmapCounter(g: CounterGlobals): BitmapCounter {
  const c: BitmapCounts = { created: 0, received: 0, closed: 0, transferred: 0 };
  const open = new WeakSet<object>();
  const made = (b: unknown): void => {
    if (b && typeof b === 'object' && !open.has(b)) {
      open.add(b);
      c.created++;
    }
  };
  const realCreate = g.createImageBitmap;
  if (realCreate) {
    g.createImageBitmap = ((...a: never[]) =>
      realCreate.apply(g, a).then((b) => {
        made(b);
        return b;
      })) as typeof realCreate;
  }
  const oc = g.OffscreenCanvas?.prototype;
  if (oc) {
    const realTransfer = oc.transferToImageBitmap;
    oc.transferToImageBitmap = function (this: unknown): object {
      const b = realTransfer.call(this);
      made(b);
      return b;
    };
  }
  const ib = g.ImageBitmap?.prototype;
  if (ib) {
    const realClose = ib.close;
    ib.close = function (this: object): void {
      if (open.has(this)) {
        open.delete(this);
        c.closed++;
      }
      realClose.call(this);
    };
  }
  return {
    counts: () => ({ ...c }),
    received: (b) => {
      if (!b || open.has(b)) return;
      open.add(b);
      c.received++;
    },
    transferred: (list) => {
      for (const b of list) {
        if (b && typeof b === 'object' && open.has(b)) {
          open.delete(b);
          c.transferred++;
        }
      }
    },
  };
}
