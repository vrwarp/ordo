/**
 * Fuzzing of the metafile reader (design/25 "Fuzzing"): random bytes, random records and changed small files, for EMF,
 * EMF+ and WMF. Whatever comes in, `convertMetafile` answers within its time with a picture or a reason, never throws,
 * and what it writes is well formed: known elements only, finite numbers, no script, link or outside reference.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { budgetMs } from '@ordo/domain/timing.test-util.ts';
import { convertMetafile, METAFILE_LIMITS } from './index.ts';
import * as b from './metafile.test-util.ts';
import { emf, i, plus, type Rec, rgb, s, wmf } from './metafile.test-util.ts';

const TAGS = /^(svg|defs|clipPath|path|pattern|image|linearGradient|stop|g|text)$/;

async function holds(file: Uint8Array): Promise<void> {
  const got = await convertMetafile(file);
  if ('unsupported' in got) {
    // 'error' is what a bug would be reported as: a reason of the reader's own is wanted.
    expect(got.unsupported).not.toBe('error');
    return;
  }
  const { picture } = got;
  expect(picture.width).toBeGreaterThan(0);
  expect(picture.height).toBeGreaterThan(0);
  if (picture.mime !== 'image/svg+xml') return;
  expect(picture.bytes.length).toBeLessThanOrEqual(4 * METAFILE_LIMITS.svgBytes);
  const doc = new TextDecoder().decode(picture.bytes);
  expect(doc).not.toMatch(/NaN|Infinity|undefined|\bon\w+=/);
  let depth = 0;
  for (const m of doc.matchAll(/<(\/?)([a-zA-Z]+)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g)) {
    expect(m[2]).toMatch(TAGS);
    if (m[1]) depth--;
    else if (!m[4]) depth++;
  }
  expect(depth).toBe(0);
  // Nothing is left that those elements do not hold but the words.
  expect((doc.match(/</g) ?? []).length).toBe(
    [...doc.matchAll(/<\/?[a-zA-Z]+(?:\s+[\w:-]+="[^"<]*")*\s*\/?>/g)].length,
  );
  for (const m of doc.matchAll(/href="([^"]*)"/g)) expect(m[1]).toMatch(/^data:image\/(png|jpeg);base64,/);
}

const num = fc.oneof(
  fc.integer({ min: -400, max: 400 }),
  fc.integer(),
  fc.constantFrom(0, 1, -1, 0x7fffffff, 0x80000005),
);
const fields = fc.array(num, { maxLength: 24 }).map((v) => i(...v));
const words = fc.array(fc.oneof(fc.integer({ min: -400, max: 400 }), fc.integer({ min: 0, max: 0xffff })), {
  maxLength: 20,
});

const small = b.dib(3, 2, (x, y) => (x + y) * 0x112233);
const EMF = emf(200, 100, [
  ...b.brush(1, rgb(255, 0, 0)),
  ...b.pen(2, rgb(0, 0, 255), 3),
  [33],
  [30, i(5, 5, 150, 90)],
  [35, b.f(1, 0.2, 0, 1, 4, 0)],
  [43, i(20, 10, 100, 60)],
  [59],
  [27, i(10, 10)],
  [5, i(0, 0, 0, 0, 3, 40, 10, 60, 40, 90, 90)],
  [60],
  [63, i(0, 0, 100, 100)],
  [34, i(-1)],
  ...b.font(3, -20, 'Arial', { escapement: 300 }),
  b.text(10, 40, 'Words', [10, 10, 10, 10, 10]),
  [
    81,
    [
      ...i(0, 0, -1, -1, 50, 20, 0, 0, 3, 2, 80, 40, 120, small.length - 40, 0, 0x00cc0020, 60, 40),
      ...b.bytes(small),
    ],
  ],
]);
const PLUS = emf(200, 100, [
  plus([
    [0x4001, 0, i(0xdbc01002, 0, 96, 96)],
    [0x4025, 0, i(0)],
    [0x402a, 0, b.f(1, 0, 0, 1, 5, 5)],
    [0x4008, 0x0201, [...i(0xdbc01002, 0, 0, 0), ...b.f(3), ...i(0xdbc01002, 0, 0xff112233)]],
    [0x4008, 0x0302, [...i(0xdbc01002, 3, 0), ...b.f(0, 0, 50, 0, 50, 50), ...b.bytes([0, 1, 0x81, 0])]],
    [0x4032, 0, b.f(0, 0, 90, 90)],
    [0x4014, 0x8002, i(0x80ff0000)],
    [0x4015, 2, i(1)],
    [0x400a, 0xc000, [...i(0xff00ff00, 1), ...s(1, 2, 30, 40)]],
    [0x4026, 0, i(0)],
    [0x4002, 0],
  ]),
]);
const WMF = wmf(1000, 500, [
  [0x020b, s(0, 0)],
  [0x020c, s(500, 1000)],
  [0x02fc, [...s(0), ...i(255), ...s(0)]],
  [0x012d, s(0)],
  [0x0324, s(3, 0, 0, 500, 0, 500, 250)],
  [0x0538, s(2, 3, 3, 0, 0, 50, 0, 50, 25, 9, 9, 80, 9, 80, 70)],
  [0x0830, s(400, 900, 10, 10, 300, 600, 20, 30)],
  [0x001e],
  [0x0418, s(300, 300, 10, 10)],
  [0x0127, s(-1)],
  [0x0a32, [...s(100, 100, 2, 0), ...b.bytes([0x41, 0x42]), ...s(50, 50)]],
]);

/** A file with some of its 32-bit words, or bytes, replaced. */
const changed = (file: Uint8Array) =>
  fc
    .array(
      fc.tuple(
        fc.nat({ max: file.length - 4 }),
        fc.oneof(num, fc.integer({ min: 0, max: 255 })),
        fc.boolean(),
      ),
      {
        minLength: 1,
        maxLength: 6,
      },
    )
    .map((list) => {
      const out = file.slice();
      const v = new DataView(out.buffer);
      for (const [at, n, byte] of list) byte ? v.setUint8(at, n & 255) : v.setInt32(at & ~1, n | 0, true);
      return out;
    });

describe('metafiles from anywhere', () => {
  it('the seeds are drawn, so their changes reach the drawing', async () => {
    for (const file of [EMF, PLUS, WMF]) expect(await convertMetafile(file)).toHaveProperty('picture');
  });
  it('random bytes behind each signature', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 400 }),
        fc.constantFrom(EMF, PLUS, WMF),
        async (tail, seed) => {
          await holds(tail);
          const out = seed.slice(0, Math.min(seed.length, 120 + tail.length));
          out.set(tail.subarray(0, out.length - 120), 120);
          await holds(out);
        },
      ),
      { numRuns: 400 },
    );
  });
  it('random records', async () => {
    const rec = fc.tuple(fc.integer({ min: 1, max: 122 }), fields).map((r): Rec => r);
    const wrec = fc.tuple(
      fc.constantFrom(
        ...[
          0x0201, 0x0324, 0x0325, 0x0538, 0x041b, 0x0418, 0x0817, 0x0830, 0x081a, 0x061c, 0x0213, 0x0214,
          0x012c, 0x0416,
        ],
        ...[
          0x0415, 0x0103, 0x0104, 0x020b, 0x020c, 0x020d, 0x020e, 0x0410, 0x0412, 0x001e, 0x0127, 0x0a32,
          0x0521, 0x0b41,
        ],
        ...[
          0x0f43, 0x0940, 0x061d, 0x0142, 0x01f9, 0x02fa, 0x02fb, 0x02fc, 0x012d, 0x01f0, 0x0035, 0x0234,
          0x06ff, 0x0548,
        ],
      ),
      words.map((w) => s(...w)),
    );
    const prec = fc.tuple(
      fc.integer({ min: 0x4001, max: 0x403b }),
      fc.oneof(fc.integer({ min: 0, max: 0xffff }), fc.constantFrom(0x8000, 0xc000, 0x0100, 0x0200)),
      fields,
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(rec, { maxLength: 12 }),
        fc.array(
          wrec.map((r): Rec => r),
          { maxLength: 12 },
        ),
        fc.array(prec, { maxLength: 8 }),
        async (a, w, p) => {
          await holds(emf(200, 100, a));
          await holds(wmf(1000, 500, w));
          await holds(emf(200, 100, [plus([[0x4001, 0, i(0xdbc01002, 0, 96, 96)], ...p])]));
        },
      ),
      { numRuns: 1_000 },
    );
  });
  it('small files with some of their values changed', async () => {
    const t0 = performance.now();
    for (const file of [EMF, PLUS, WMF])
      await fc.assert(fc.asyncProperty(changed(file), holds), { numRuns: 1_500 });
    expect(performance.now() - t0).toBeLessThan(budgetMs(60_000));
  });
  it('the most work a file within the limits can ask for is done in a few seconds', async () => {
    // Every record a wide pie clipped by a clip of its own.
    const many: Rec[] = [...b.brush(1, 255)];
    for (let k = 0; k < 20_000; k++)
      many.push([33], [30, i(k % 50, 0, 150, 90)], [47, i(0, 0, 200, 100, 200, 50, k % 90, 0)], [34, i(-1)]);
    const t0 = performance.now();
    await holds(emf(200, 100, many));
    // One bitmap drawn again and again.
    const big = b.dib(1500, 1500, (x, y) => x * y);
    const draw: Rec = [
      81,
      [
        ...i(0, 0, -1, -1, 0, 0, 0, 0, 1500, 1500, 80, 40, 120, big.length - 40, 0, 0x00cc0020, 60, 40),
        ...b.bytes(big),
      ],
    ];
    await holds(emf(200, 100, [draw, draw, draw, draw]));
    expect(performance.now() - t0).toBeLessThan(budgetMs(10_000));
  });
});
