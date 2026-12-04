import { describe, expect, it } from 'vitest';
import { installBitmapCounter, noCount } from './bitmap-count.ts';

/** Fake worker globals: a bitmap class, a canvas that makes bitmaps and an async createImageBitmap. */
function fakeGlobals() {
  let realCloses = 0;
  class FakeBitmap {
    close(): void {
      realCloses++;
    }
  }
  class FakeCanvas {
    transferToImageBitmap(): object {
      return new FakeBitmap();
    }
  }
  const g = {
    createImageBitmap: (() => Promise.resolve(new FakeBitmap())) as (...a: never[]) => Promise<object>,
    ImageBitmap: FakeBitmap as unknown as { prototype: { close(): void } },
    OffscreenCanvas: FakeCanvas as unknown as { prototype: { transferToImageBitmap(): object } },
  };
  return { g, FakeBitmap, FakeCanvas, realCloses: () => realCloses };
}

describe('installBitmapCounter (guidance 73 1c)', () => {
  it('counts a created bitmap once and its close once', async () => {
    const f = fakeGlobals();
    const c = installBitmapCounter(f.g);
    const b = (await f.g.createImageBitmap()) as { close(): void };
    b.close();
    b.close();
    expect(c.counts()).toEqual({ created: 1, received: 0, closed: 1, transferred: 0 });
    expect(f.realCloses()).toBe(2);
  });

  it('a transferred bitmap closed later is not a close', async () => {
    const f = fakeGlobals();
    const c = installBitmapCounter(f.g);
    const b = (await f.g.createImageBitmap()) as { close(): void };
    c.transferred([b, 'not a bitmap', null]);
    b.close();
    expect(c.counts()).toEqual({ created: 1, received: 0, closed: 0, transferred: 1 });
  });

  it('a received bitmap closed by code that never saw the counter', () => {
    const f = fakeGlobals();
    const c = installBitmapCounter(f.g);
    const b = new f.FakeBitmap();
    c.received(b);
    f.FakeBitmap.prototype.close.call(b);
    expect(c.counts()).toEqual({ created: 0, received: 1, closed: 1, transferred: 0 });
  });

  it('transferToImageBitmap counts as created', () => {
    const f = fakeGlobals();
    const c = installBitmapCounter(f.g);
    const b = new f.FakeCanvas().transferToImageBitmap() as { close(): void };
    expect(c.counts().created).toBe(1);
    b.close();
    expect(c.counts()).toEqual({ created: 1, received: 0, closed: 1, transferred: 0 });
  });

  it("a foreign bitmap's close is not counted", () => {
    const f = fakeGlobals();
    const before = new f.FakeBitmap();
    const c = installBitmapCounter(f.g);
    before.close();
    expect(c.counts()).toEqual({ created: 0, received: 0, closed: 0, transferred: 0 });
  });

  it('noCount changes nothing', async () => {
    const f = fakeGlobals();
    const create = f.g.createImageBitmap;
    const close = f.FakeBitmap.prototype.close;
    const transfer = f.FakeCanvas.prototype.transferToImageBitmap;
    const b = (await create()) as { close(): void };
    noCount.received(b);
    noCount.transferred([b]);
    b.close();
    expect(f.g.createImageBitmap).toBe(create);
    expect(f.FakeBitmap.prototype.close).toBe(close);
    expect(f.FakeCanvas.prototype.transferToImageBitmap).toBe(transfer);
    expect(noCount.counts()).toEqual({ created: 0, received: 0, closed: 0, transferred: 0 });
  });
});
