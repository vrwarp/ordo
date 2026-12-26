/** Small metafiles written record by record, for the tests of the reader. */

/** Little-endian bytes from numbers: `i` 32-bit, `s` 16-bit, `f` a float, `b` as they are. */
export type Field = { i: number } | { s: number } | { f: number } | { b: ArrayLike<number> };
export const i = (...v: number[]): Field[] => v.map((n) => ({ i: n }));
export const s = (...v: number[]): Field[] => v.map((n) => ({ s: n }));
export const f = (...v: number[]): Field[] => v.map((n) => ({ f: n }));
export const bytes = (b: ArrayLike<number>): Field[] => [{ b }];
/** A string in UTF-16, padded with zeros to `chars`. */
export const utf16 = (t: string, chars = t.length): Field[] =>
  s(...Array.from({ length: chars }, (_, k) => t.charCodeAt(k) || 0));

export function pack(fields: readonly Field[]): Uint8Array {
  const size = fields.reduce((n, x) => n + ('b' in x ? x.b.length : 's' in x ? 2 : 4), 0);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  let o = 0;
  for (const x of fields) {
    if ('b' in x) {
      out.set(Array.from(x.b), o);
      o += x.b.length;
    } else if ('s' in x) {
      v.setUint16(o, x.s & 0xffff, true);
      o += 2;
    } else {
      if ('i' in x) v.setUint32(o, x.i >>> 0, true);
      else v.setFloat32(o, x.f, true);
      o += 4;
    }
  }
  return out;
}

const pad4 = (b: Uint8Array) => {
  const out = new Uint8Array(Math.ceil(b.length / 4) * 4);
  out.set(b);
  return out;
};

export type Rec = [type: number, fields?: Field[]];

/** An EMF of `w` x `h` device pixels, ten to the millimetre. */
export function emf(
  w: number,
  h: number,
  records: readonly Rec[],
  header: { bytes?: number } = {},
): Uint8Array {
  const body = [...records, [14, i(0, 16, 20)] as Rec].map(([type, fields = []]) => {
    const b = pad4(pack(fields));
    return pack([...i(type, 8 + b.length), ...bytes(b)]);
  });
  const total = 88 + body.reduce((n, b) => n + b.length, 0);
  const head = pack([
    ...i(1, 88, 0, 0, w - 1, h - 1, 0, 0, w * 10, h * 10),
    ...i(0x464d4520, 0x10000, header.bytes ?? total, body.length + 1),
    ...s(8, 0),
    ...i(0, 0, 0, 1000, 1000, 100, 100),
  ]);
  return pack([head, ...body].flatMap((b) => bytes(b)));
}

/** EMF+ records as the comment that carries them. */
export function plus(records: readonly [type: number, flags: number, fields?: Field[]][]): Rec {
  const body = records.flatMap(([type, flags, fields = []]) => {
    const b = pad4(pack(fields));
    return [...s(type, flags), ...i(12 + b.length, b.length), ...bytes(b)];
  });
  const b = pack(body);
  return [70, [...i(4 + b.length, 0x2b464d45), ...bytes(b)]];
}

/** A placeable WMF, 1,000 units to the inch. */
export function wmf(w: number, h: number, records: readonly Rec[]): Uint8Array {
  const body = [...records, [0] as Rec].map(([fn, fields = []]) => {
    const b = pack(fields);
    const even = b.length % 2 ? pack([...bytes(b), ...bytes([0])]) : b;
    return pack([...i(3 + even.length / 2), ...s(fn), ...bytes(even)]);
  });
  const placeable = [...i(0x9ac6cdd7), ...s(0, 0, 0, w, h, 1000), ...i(0), ...s(0)];
  const words = 9 + body.reduce((n, b) => n + b.length / 2, 0);
  const max = Math.max(...body.map((b) => b.length / 2));
  return pack([
    ...placeable,
    ...s(1, 9, 0x300),
    ...i(words),
    ...s(16),
    ...i(max),
    ...s(0),
    ...body.flatMap((b) => bytes(b)),
  ]);
}

/** A 24-bit DIB of `w` x `h` pixels, each a colour of `at` (0xRRGGBB), its rows from the bottom up. */
export function dib(w: number, h: number, at: (x: number, y: number) => number): Uint8Array {
  const stride = Math.ceil((w * 3) / 4) * 4;
  const bits = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = at(x, h - 1 - y);
      bits.set([c & 255, (c >> 8) & 255, c >> 16], y * stride + x * 3);
    }
  return pack([...i(40, w, h), ...s(1, 24), ...i(0, bits.length, 0, 0, 0, 0), ...bytes(bits)]);
}

/** Colour as a file holds it: red in the low byte. */
export const rgb = (r: number, g: number, b: number) => r | (g << 8) | (b << 16);
/** EMF: a solid brush (or pen, 1 unit wide) made as object `n` and selected. */
export const brush = (n: number, c: number): Rec[] => [
  [39, i(n, 0, c, 0)],
  [37, i(n)],
];
export const pen = (n: number, c: number, width = 1): Rec[] => [
  [38, i(n, 0, width, 0, c)],
  [37, i(n)],
];
export const NULL_PEN: Rec = [37, i(0x80000008)];
export const NULL_BRUSH: Rec = [37, i(0x80000005)];
/** EMF: `CreateFont` as object `n`, selected. */
export const font = (
  n: number,
  height: number,
  face: string,
  o: { escapement?: number; bold?: boolean } = {},
): Rec[] => [
  [
    82,
    [
      ...i(n, height, 0, o.escapement ?? 0, o.escapement ?? 0, o.bold ? 700 : 400),
      ...bytes([0, 0, 0, 0, 0, 0, 0, 0]),
      ...utf16(face, 32),
    ],
  ],
  [37, i(n)],
];
/** EMF: `ExtTextOutW` at a point, with each character's advance. */
export const text = (x: number, y: number, t: string, dx: number[]): Rec => {
  const n = t.length + (t.length % 2);
  return [
    84,
    [
      ...i(0, 0, -1, -1, 1),
      ...f(1, 1),
      ...i(x, y, t.length, 76, 0, 0, 0, -1, -1, 76 + n * 2),
      ...utf16(t, n),
      ...i(...dx),
    ],
  ];
};
/** Decode a picture's document. */
export const svgText = (b: Uint8Array) => new TextDecoder().decode(b);
