/**
 * What the renderer uses and a Chromecast's browser of 2021 (Chrome 90) lacks (design/46 §3). First of the renderer's
 * imports. `test/shim.test.ts` holds the list against what the code uses.
 */
const add = (to: object, name: string, value: unknown) => {
  if (!(name in to)) Object.defineProperty(to, name, { configurable: true, writable: true, value });
};

function at(this: ArrayLike<unknown>, i: number): unknown {
  const n = Math.trunc(i) || 0;
  return this[n < 0 ? this.length + n : n];
}
add(Array.prototype, 'at', at);
add(String.prototype, 'at', at);
add(Object.getPrototypeOf(Int8Array.prototype), 'at', at);

type Test = (v: unknown, i: number, a: unknown[]) => unknown;
function findLastIndex(this: unknown[], fn: Test): number {
  for (let i = this.length - 1; i >= 0; i--) if (fn(this[i], i, this)) return i;
  return -1;
}
add(Array.prototype, 'findLastIndex', findLastIndex);
add(Array.prototype, 'findLast', function (this: unknown[], fn: Test): unknown {
  return this[findLastIndex.call(this, fn)];
});
// biome-ignore lint/suspicious/noPrototypeBuiltins: this is `Object.hasOwn`; written with itself it never ends
add(Object, 'hasOwn', (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k));

type Paths = Pick<CanvasPath, 'moveTo' | 'arcTo' | 'closePath'>;
/** As far as ordo asks for it: one radius, or one for each corner from the top left on. */
function roundRect(this: Paths, x: number, y: number, w: number, h: number, r: number | number[] = 0): void {
  const given = typeof r === 'number' ? [r] : r;
  const [a = 0, b = a, c = a, d = b] = given;
  // Corners that would meet shrink together.
  const k = Math.min(
    1,
    Math.abs(w) / Math.max(a + b, c + d, 1e-9),
    Math.abs(h) / Math.max(a + d, b + c, 1e-9),
  );
  this.moveTo(x + a * k, y);
  this.arcTo(x + w, y, x + w, y + h, b * k);
  this.arcTo(x + w, y + h, x, y + h, c * k);
  this.arcTo(x, y + h, x, y, d * k);
  this.arcTo(x, y, x + w, y, a * k);
  this.closePath();
}
/** As far as ordo asks for it: the canvas empty, and everything set anew. */
function reset(this: { canvas: { width: number } }): void {
  // Also where it is the same number.
  const { canvas } = this;
  canvas.width = Number(canvas.width);
}
for (const c of ['CanvasRenderingContext2D', 'OffscreenCanvasRenderingContext2D', 'Path2D']) {
  const it = (globalThis as Record<string, unknown>)[c] as { prototype: object } | undefined;
  if (it) add(it.prototype, 'roundRect', roundRect);
  if (it && c !== 'Path2D') add(it.prototype, 'reset', reset);
}
