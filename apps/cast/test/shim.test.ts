import { afterEach, describe, expect, it, vi } from 'vitest';

/** What Chrome 90, a Chromecast's browser, lacks of what the renderer uses (design/46 §3), filled in. */
type Any = Record<string, unknown>;
const LACKS: [Any, string[]][] = [
  [Array.prototype as unknown as Any, ['at', 'findLast', 'findLastIndex']],
  [Object.getPrototypeOf(Int8Array.prototype) as Any, ['at', 'findLast', 'findLastIndex']],
  [String.prototype as unknown as Any, ['at']],
  [Object as unknown as Any, ['hasOwn']],
];
const kept = LACKS.map(([on, names]) => names.map((n) => Object.getOwnPropertyDescriptor(on, n)));

afterEach(() => {
  LACKS.forEach(([on, names], i) => {
    names.forEach((n, k) => {
      if (kept[i]![k]) Object.defineProperty(on, n, kept[i]![k]!);
    });
  });
  vi.unstubAllGlobals();
  vi.resetModules();
});

class Paper {
  calls: [string, ...number[]][] = [];
  moveTo(...a: number[]) {
    this.calls.push(['moveTo', ...a]);
  }
  arcTo(...a: number[]) {
    this.calls.push(['arcTo', ...a]);
  }
  closePath() {
    this.calls.push(['closePath']);
  }
}
type Rounded = Paper & { roundRect(x: number, y: number, w: number, h: number, r: number | number[]): void };

/** The same answers with the browser's own and with what stands in for it. */
function answers(): unknown {
  const list = [1, 2, 3, 2];
  return [
    list.at(-1),
    list.at(9),
    list.at(-9),
    'word'.at(-1),
    new Uint8Array([4, 5]).at(-1),
    list.findLast((x) => x === 2),
    list.findLastIndex((x) => x < 3),
    list.findLastIndex((x) => x > 6),
    [].findLastIndex(() => true),
    Object.hasOwn({ a: 1 }, 'a'),
    Object.hasOwn({ a: 1 }, 'toString'),
    Object.keys([1]),
  ];
}

describe('what an old browser lacks', () => {
  it('is filled in with the same answers', async () => {
    const own = answers();
    for (const [on, names] of LACKS) for (const n of names) delete on[n];
    expect(() => [1].at(0)).toThrow();
    await import('../src/shim.ts');
    expect(answers()).toEqual(own);
    // Not to be met by a loop over an object.
    for (const [on, names] of LACKS) for (const n of names) expect(Object.keys(on)).not.toContain(n);
  });

  it('leaves what is there', async () => {
    const at = Array.prototype.at;
    await import('../src/shim.ts');
    expect(Array.prototype.at).toBe(at);
  });

  it('empties a canvas', async () => {
    const set: number[] = [];
    vi.stubGlobal(
      'OffscreenCanvasRenderingContext2D',
      class {
        canvas = {
          get width() {
            return 7;
          },
          set width(n: number) {
            set.push(n);
          },
        };
      },
    );
    await import('../src/shim.ts');
    new OffscreenCanvasRenderingContext2D().reset();
    expect(set).toEqual([7]);
  });

  it('draws rounded rectangles, no rounder than they are large', async () => {
    vi.stubGlobal('Path2D', class extends Paper {});
    await import('../src/shim.ts');
    const p = new Path2D() as unknown as Rounded;
    p.roundRect(10, 20, 100, 40, 500);
    expect(p.calls.at(-1)).toEqual(['closePath']);
    const arcs = p.calls.filter((c) => c[0] === 'arcTo');
    expect(arcs).toHaveLength(4);
    for (const a of arcs) expect(a.at(-1)).toBe(20);
  });
});
