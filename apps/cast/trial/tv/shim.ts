/** What ordo's renderer uses and a Chromecast's browser of 2021 (Chrome 90) lacks. */
const list = Array.prototype as unknown as Record<string, unknown>;
if (!list.findLastIndex)
  Object.defineProperty(Array.prototype, 'findLastIndex', {
    configurable: true,
    writable: true,
    value(this: unknown[], fn: (v: unknown, i: number, a: unknown[]) => unknown): number {
      for (let i = this.length - 1; i >= 0; i--) if (fn(this[i], i, this)) return i;
      return -1;
    },
  });
