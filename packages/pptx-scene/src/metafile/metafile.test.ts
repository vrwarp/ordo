/**
 * Windows metafiles read into pictures (`metafile/`): each group of records on small files built here, what makes a file
 * LibreOffice's (whole, with its reason), the limits, and that nothing but numbers and escaped text reaches the SVG.
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  convertMetafile,
  isMetafileBytes,
  METAFILE_LIMITS,
  metafileSvgAt,
  type OutlineSource,
  outlineFace,
  readMetafile,
  recolorSvg,
} from './index.ts';
import * as b from './metafile.test-util.ts';
import { emf, i, plus, type Rec, rgb, s, svgText, wmf } from './metafile.test-util.ts';
import { pngOf } from './png.ts';

const RED = rgb(255, 0, 0);
const BLUE = rgb(0, 0, 255);
/** A rectangle's record. */
const rect = (x0: number, y0: number, x1: number, y1: number): Rec => [43, i(x0, y0, x1, y1)];

async function svg(file: Uint8Array, fonts?: OutlineSource): Promise<string> {
  const got = await convertMetafile(file, fonts);
  if ('unsupported' in got) throw new Error(got.unsupported);
  expect(got.picture.mime).toBe('image/svg+xml');
  return svgText(got.picture.bytes);
}
async function why(file: Uint8Array): Promise<string | undefined> {
  const got = await convertMetafile(file);
  return 'unsupported' in got ? got.unsupported : undefined;
}
const paths = (doc: string) =>
  [...doc.matchAll(/<path d="([^"]*)"([^>]*)\/>/g)].map((m) => ({ d: m[1]!, a: m[2]! }));
/** The numbers of a path, as shares of the picture's width. */
const shares = (d: string) => (d.match(/-?[\d.]+/g) ?? []).map((n) => Number(n) / 4096);
const near = (a: number[], want: number[], by = 0.006) => {
  expect(a.length).toBe(want.length);
  for (const [k, v] of a.entries())
    expect(Math.abs(v - want[k]!), `${a} is not ${want}`).toBeLessThanOrEqual(by);
};

describe('EMF', () => {
  it('fills and outlines shapes in the selected colours', async () => {
    const doc = await svg(
      emf(200, 100, [
        ...b.brush(1, RED),
        ...b.pen(2, BLUE, 4),
        rect(20, 10, 100, 60),
        b.NULL_BRUSH,
        [42, i(120, 10, 180, 70)],
      ]),
    );
    const all = paths(doc);
    expect(all[0]!.a).toContain('fill="#ff0000"');
    expect(all[0]!.a).toContain('stroke="#0000ff"');
    expect(all[1]!.a).toContain('fill="none"');
    expect(doc).toContain('width="1920" height="960"');
  });

  it('follows the world and the window, and brings back a saved state', async () => {
    const doc = await svg(
      emf(200, 100, [
        ...b.brush(1, RED),
        b.NULL_PEN,
        [33],
        [17, i(8)], // anisotropic
        [9, i(400, 200)],
        [11, i(200, 100)],
        [35, b.f(1, 0, 0, 1, 40, 0)],
        [3, [...i(0, 0, 0, 0, 3), ...i(0, 0, 100, 0, 100, 100)]],
        [34, i(-1)],
        [3, [...i(0, 0, 0, 0, 3), ...i(0, 0, 100, 0, 100, 100)]],
      ]),
    );
    const [moved, plain] = paths(doc).map((p) => shares(p.d));
    near(moved!, [0.1, 0, 0.35, 0, 0.35, 0.25]);
    near(plain!, [0, 0, 0.5, 0, 0.5, 0.5]);
  });

  it('draws a path of curves, filled by the rule the file sets', async () => {
    const doc = await svg(
      emf(100, 100, [
        ...b.brush(1, RED),
        b.NULL_PEN,
        [19, i(1)],
        [59],
        [27, i(10, 10)],
        [5, [...i(0, 0, 0, 0, 3), ...i(40, 10, 60, 40, 90, 90)]],
        [61],
        [60],
        [62, i(0, 0, 100, 100)],
      ]),
    );
    const [p] = paths(doc);
    expect(p!.d).toMatch(/^M\S+ \S+C.*Z$/);
    expect(p!.a).toContain('fill="#ff0000"');
    expect(p!.a).toContain('evenodd');
  });

  it('clips to a rectangle until the clip is undone', async () => {
    const doc = await svg(
      emf(100, 100, [
        ...b.brush(1, RED),
        [33],
        [30, i(20, 20, 60, 60)],
        rect(0, 0, 100, 100),
        [34, i(-1)],
        rect(0, 0, 9, 9),
      ]),
    );
    const clip = /<clipPath id="(c\d)"><path d="([^"]*)"/.exec(doc)!;
    expect(shares(clip[2]!).every((v) => v > 0.19 && v < 0.61)).toBe(true);
    expect(doc).toMatch(new RegExp(`<g clip-path="url\\(#${clip[1]}\\)"><path [^>]*/></g><path`));
  });

  it('draws a bitmap in the box it is stretched to', async () => {
    const d = b.dib(2, 2, (x, y) => (x === y ? 0xff0000 : 0x0000ff));
    const head = 80;
    const stretch: Rec = [
      81,
      [
        ...i(0, 0, -1, -1, 50, 20, 0, 0, 2, 2, head, 40, head + 40, d.length - 40, 0, 0x00cc0020, 100, 60),
        ...b.bytes(d),
      ],
    ];
    const doc = await svg(emf(200, 100, [stretch]));
    const img =
      /<image width="2" height="2"[^>]*transform="matrix\(([^)]*)\)"[^>]*href="data:image\/png;base64,([^"]*)"/.exec(
        doc,
      )!;
    const m = img[1]!.split(' ').map(Number);
    near(
      [m[0]! * 2, m[3]! * 2, m[4]!, m[5]!].map((v) => v / 4096),
      [0.5, 0.3, 0.25, 0.1],
    );
    const png = Buffer.from(img[2]!, 'base64');
    // One row a filter byte and two pixels: the first as it is, the next less it.
    const raw = inflateSync(png.subarray(41, png.length - 16));
    expect([...raw]).toEqual([1, 255, 0, 0, 1, 0, 255, 1, 0, 0, 255, 255, 0, 1]);
  });

  it('is the bitmap itself when it holds nothing else', async () => {
    const d = b.dib(20, 10, () => 0x123456);
    const got = await convertMetafile(
      emf(200, 100, [
        [
          81,
          [
            ...i(0, 0, -1, -1, 0, 0, 0, 0, 20, 10, 80, 40, 120, d.length - 40, 0, 0x00cc0020, 200, 100),
            ...b.bytes(d),
          ],
        ],
      ]),
    );
    expect(got).toMatchObject({ picture: { kind: 'raster', mime: 'image/png', width: 20, height: 10 } });
  });

  it('writes text with the places the file gives each character, turned as the font is, and escapes it', async () => {
    const doc = await svg(
      emf(200, 100, [...b.font(1, -20, 'Arial'), [24, i(RED)], b.text(10, 20, '<&>"', [10, 12, 14, 16])]),
    );
    expect(doc).toContain('&lt;&amp;&gt;&quot;</text>');
    expect(doc).toContain("font-family=\"'Arial','Liberation Sans',sans-serif\"");
    const x = /<text [^>]*x="([^"]*)"/.exec(doc)![1]!.split(' ').map(Number);
    expect(x.map((v) => v - x[0]!)).toEqual([0, 10, 22, 36]);
    const turned = await svg(
      emf(200, 100, [...b.font(1, -20, 'Arial', { escapement: 900 }), b.text(50, 80, 'Up', [10, 10])]),
    );
    const m = /<text [^>]*matrix\(([^)]*)\)/.exec(turned)![1]!.split(' ').map(Number);
    expect(Math.abs(m[0]!)).toBeLessThan(0.01 * Math.abs(m[1]!));
    expect(m[1]!).toBeLessThan(0);
  });

  it('takes a hostile font name as a name', async () => {
    const doc = await svg(
      emf(200, 100, [...b.font(1, -20, `a'"><script>x</script>`), b.text(0, 0, 'x', [9])]),
    );
    expect(doc).not.toContain('<script');
    expect(doc.match(/font-family="[^"]*"/)).not.toBeNull();
  });
});

describe('WMF', () => {
  it('draws polygons with the objects of its table, and frees a slot for the next', async () => {
    const doc = await svg(
      wmf(1000, 500, [
        [0x020b, s(0, 0)],
        [0x020c, s(500, 1000)],
        [0x02fa, [...s(5, 0, 0), ...i(0)]],
        [0x012d, s(0)],
        [0x02fc, [...s(0), ...i(RED), ...s(0)]],
        [0x012d, s(1)],
        [0x0324, s(3, 0, 0, 500, 0, 500, 250)],
        [0x02fc, [...s(0), ...i(BLUE), ...s(0)]],
        [0x012d, s(2)],
        [0x01f0, s(1)],
        [0x02fc, [...s(0), ...i(rgb(0, 255, 0)), ...s(0)]],
        [0x0324, s(3, 500, 0, 1000, 0, 1000, 250)],
        [0x012d, s(1)],
        [0x041b, s(500, 500, 250, 0)],
      ]),
    );
    const all = paths(doc);
    expect(all.map((p) => /fill="(#\w+)"/.exec(p.a)![1])).toEqual(['#ff0000', '#0000ff', '#00ff00']);
    near(shares(all[0]!.d), [0, 0, 0.5, 0, 0.5, 0.25]);
  });

  it('reads symbols by the font that names them, drawn as large as Webdings draws them', async () => {
    const logfont = (face: string) => [
      ...s(-100, 0, 0, 0, 400),
      ...b.bytes([0, 0, 0, 2, 0, 0, 0, 2]),
      ...b.bytes([...face].map((c) => c.charCodeAt(0)).concat(0, 0)),
    ];
    const doc = await svg(
      wmf(1000, 500, [
        [0x02fb, logfont('Webdings')],
        [0x012d, s(0)],
        [0x0a32, [...s(100, 100, 1, 0), ...b.bytes([0x6e, 0]), ...s(100)]],
      ]),
    );
    const v = shares(paths(doc)[0]!.d);
    const xs = v.filter((_, k) => k % 2 === 0);
    // The curve's own points: a disc of nearly the whole em (100 of 1,000 units).
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.095);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.11);
  });
});

describe('EMF+', () => {
  const header: [number, number, b.Field[]] = [0x4001, 0, i(0xdbc01002, 0, 96, 96)];
  const fillRect = (argb: number): [number, number, b.Field[]] => [
    0x400a,
    0x8000,
    [...i(argb, 1), ...b.f(10, 10, 50, 40)],
  ];

  it('is drawn in place of the plain records beside it, with its own alpha', async () => {
    const doc = await svg(
      emf(200, 100, [
        plus([header, fillRect(0x8000ff00)]),
        ...b.brush(1, RED),
        rect(0, 0, 200, 100),
        plus([[0x4002, 0]]),
      ]),
    );
    expect(doc).toContain('fill="#00ff00"');
    expect(doc).toMatch(/fill-opacity="0\.50/);
    expect(doc).not.toContain('#ff0000');
  });

  it('gives way to the plain records of a dual file when it holds something unknown', async () => {
    const file = (dual: boolean) =>
      emf(200, 100, [
        plus([
          [0x4001, dual ? 1 : 0, header[2]],
          [0x4ff0, 0],
        ]),
        ...b.brush(1, RED),
        rect(0, 0, 90, 90),
        plus([[0x4002, 0]]),
      ]);
    expect(await svg(file(true))).toContain('#ff0000');
    expect(await why(file(false))).toBeDefined();
  });

  it('draws what comes between GetDC and the next of its records', async () => {
    const doc = await svg(
      emf(200, 100, [
        plus([header, [0x4004, 0]]),
        ...b.brush(1, RED),
        rect(0, 0, 90, 90),
        plus([fillRect(0xff0000ff)]),
      ]),
    );
    expect(paths(doc).map((p) => /fill="(#\w+)"/.exec(p.a)![1])).toEqual(['#ff0000', '#0000ff']);
  });
});

describe('what stays with LibreOffice', () => {
  const ok = [...b.brush(1, RED), rect(0, 0, 50, 50)];
  it('is every file with a record nobody described, whatever else it draws', async () => {
    expect(await why(emf(100, 100, ok))).toBeUndefined();
    expect(await why(emf(100, 100, [...ok, [200]]))).toMatch(/200|record/);
    expect(await why(wmf(100, 100, [[0x0fff]]))).toBeDefined();
  });
  it('is a drawing over what is under it (XOR), and words that join or stack', async () => {
    expect(await why(emf(100, 100, [[20, i(7)], ...ok]))).toBe('rop2:xor');
    expect(await why(emf(100, 100, [...b.font(1, -20, 'Arial'), b.text(0, 0, '\u05e9\u05dc', [9, 9])]))).toBe(
      'text:complex',
    );
  });
  it('is a file cut short, an empty one, and what is no metafile', async () => {
    const whole = emf(100, 100, ok);
    expect(await why(whole.subarray(0, whole.length - 40))).toBe('malformed');
    expect(await why(emf(100, 100, []))).toBe('empty');
    expect(await why(new Uint8Array([1, 0, 0, 0]))).toBe('format');
    expect(await why(new Uint8Array(0))).toBe('format');
    expect(isMetafileBytes(whole)).toBe(true);
  });
  it('is a file past the limits', async () => {
    const many = Array.from({ length: METAFILE_LIMITS.ops + 2 }, (): Rec => rect(0, 0, 50, 50));
    expect(await why(emf(100, 100, [...b.brush(1, RED), ...many]))).toMatch(/^limit:/);
    const deep = Array.from({ length: METAFILE_LIMITS.saves + 1 }, (): Rec => [33]);
    expect(await why(emf(100, 100, [...deep, ...ok]))).toBe('limit:saves');
    // A bitmap that says it is larger than any picture is refused before its pixels are made.
    const huge = [...i(40, 60_000, 60_000), ...s(1, 1), ...i(0, 0, 0, 0, 0, 0), ...i(0, 0xffffff)];
    const at: Rec = [
      81,
      [...i(0, 0, -1, -1, 0, 0, 0, 0, 9, 9, 80, 48, 128, 0, 0, 0x00cc0020, 9, 9), ...huge],
    ];
    expect(await why(emf(100, 100, [at]))).toMatch(/dib|limit|malformed/);
  });
});

describe('words as outlines', () => {
  const FONT = '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf';
  const face = outlineFace(new Uint8Array(readFileSync(FONT)))!;
  const fonts: OutlineSource = (family) => (family === 'Liberation Sans' ? face : undefined);
  const word = (t: string) =>
    emf(200, 100, [
      ...b.font(1, -20, 'Arial'),
      b.text(
        10,
        40,
        t,
        [...t].map(() => 12),
      ),
    ]);

  it('are drawn from the face that stands in for the family', async () => {
    const doc = await svg(word('Hi é'), fonts);
    expect(doc).not.toContain('<text');
    // Over the box of its opaque background.
    const p = paths(doc)[1];
    expect(p!.d).toMatch(/Q/);
    // An H's first stem starts where the file puts it.
    const xs = (p!.d.match(/[ML](-?[\d.]+)/g) ?? []).map((v) => Number(v.slice(1)) / 4096);
    expect(Math.min(...xs)).toBeGreaterThan(0.05);
    expect(Math.min(...xs)).toBeLessThan(0.065);
  });
  it('are text where the face lacks a letter', async () => {
    expect(await svg(word('a\u4e00'), fonts)).toContain('<text');
  });
  it('are none from a file that is no face, or a broken one', () => {
    const file = new Uint8Array(readFileSync(FONT));
    expect(outlineFace(new Uint8Array(20))).toBeUndefined();
    for (let cut = 0; cut < file.length; cut += 9_973) {
      const part = outlineFace(file.slice(0, cut));
      for (const c of 'Aé') part?.outline(c.codePointAt(0)!);
    }
  });
});

describe('the picture made of it', () => {
  it('takes a size and a blip’s colours without being read again', async () => {
    const doc = await svg(emf(200, 100, [...b.brush(1, RED), b.NULL_PEN, rect(0, 0, 50, 50)]));
    expect(metafileSvgAt(doc, 3840)).toContain('width="3840" height="1920"');
    expect(metafileSvgAt('<svg width="1"/>', 3840)).toBe('<svg width="1"/>');
    const gray = recolorSvg(doc, [{ kind: 'grayscale' }]);
    const c = /fill="#(..)(..)(..)"/.exec(gray)!;
    expect(c[1]).toBe(c[2]);
    expect(c[2]).toBe(c[3]);
    expect(c[1]).not.toBe('ff');
  });
  it('is a PNG any reader opens', async () => {
    const png = await pngOf({
      w: 1,
      h: 2,
      alpha: true,
      rgba: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
    } as never);
    expect([...inflateSync(png.subarray(41, png.length - 16))]).toEqual([1, 1, 2, 3, 4, 1, 5, 6, 7, 8]);
  });
  it('never throws', () => {
    expect(readMetafile(undefined as never)).toHaveProperty('unsupported');
  });
});
