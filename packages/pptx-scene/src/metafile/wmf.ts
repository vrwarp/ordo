/**
 * Windows metafiles (MS-WMF): 16-bit records over one window. With a placeable header the picture's size is its
 * bounding box, else the window's; either way the first window fills the picture.
 */
import { decodeDib } from './dib.ts';
import { type Color, Display, type Rect } from './display.ts';
import { type Brush, type Font, Gdi, type GdiObject, type Pen } from './gdi.ts';
import { Budget, Bytes, METAFILE_LIMITS, unsupported } from './limits.ts';

export const PLACEABLE = 0x9ac6cdd7;

export function isWmf(b: Uint8Array): boolean {
  if (b.length < 18) return false;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(0, true) === PLACEABLE) return true;
  const type = v.getUint16(0, true);
  const version = v.getUint16(4, true);
  return (type === 1 || type === 2) && v.getUint16(2, true) === 9 && (version === 0x300 || version === 0x100);
}

export function readWmf(file: Uint8Array): Display {
  const f = new Bytes(file);
  const budget = new Budget();
  let at = 0;
  let box: { x: number; y: number; w: number; h: number; inch: number } | undefined;
  if (f.u32(0) === PLACEABLE) {
    const [l, t, r, b] = [f.i16(6), f.i16(8), f.i16(10), f.i16(12)];
    box = {
      x: Math.min(l, r),
      y: Math.min(t, b),
      w: Math.abs(r - l),
      h: Math.abs(b - t),
      inch: f.u16(14) || 1440,
    };
    at = 22;
  }
  at += f.u16(at + 2) * 2;
  // The records, and the window of the whole picture: the first one set.
  const records: { fn: number; b: Bytes }[] = [];
  let org: [number, number] | undefined;
  let ext: [number, number] | undefined;
  while (at < f.length) {
    // Padding after the last record.
    if (f.length - at < 6) break;
    const words = f.u32(at);
    const fn = f.u16(at + 4);
    if (fn === 0) break;
    if (words < 3 || words > f.length) unsupported('malformed');
    budget.spend('records');
    const b = f.sub(at + 6, words * 2 - 6);
    if (fn === 0x020b) org ??= [b.i16(2), b.i16(0)];
    if (fn === 0x020c) ext ??= [b.i16(2), b.i16(0)];
    records.push({ fn, b });
    at += words * 2;
  }
  if (!ext) {
    if (!box) return unsupported('size');
    ext = [box.w, box.h];
    org ??= [box.x, box.y];
  }
  const [ww, wh] = [Math.abs(ext[0]), Math.abs(ext[1])];
  const w = box?.w || ww;
  const h = box?.h || wh;
  if (!w || !h || !ww || !wh) unsupported('size');
  // A pixel of the screens these files were made for.
  const px = box ? box.inch / 96 : Math.max(w, h) / 960;
  const out = new Display(w, h, px, budget);
  const gdi = new Gdi(out, {
    toView: [out.w / ww, 0, 0, out.h / wh, 0, 0],
    perMm: [1, 1],
    window: { w: ww, h: wh },
  });
  gdi.s.winOrg = org ?? [0, 0];
  gdi.s.winExt = ext;
  gdi.s.viewExt = [ww, wh];
  const play = new Player(gdi, budget);
  for (const r of records) play.record(r.fn, r.b);
  gdi.settle();
  return out;
}

/** Records that change nothing drawn: printer escapes and comments, palettes' housekeeping, text layout hints. */
const IGNORED = new Set([
  0x0035, // RealizePalette
  0x0105, // SetRelAbs
  0x0107, // SetStretchBltMode
  0x0231, // SetMapperFlags
  0x0626, // Escape
]);

class Player {
  private readonly g: Gdi;
  private readonly budget: Budget;
  private readonly slots: (GdiObject | undefined)[] = [];
  constructor(g: Gdi, budget: Budget) {
    this.g = g;
    this.budget = budget;
  }

  /** A new object takes the lowest free place. */
  private keep(o: GdiObject): void {
    let i = this.slots.indexOf(undefined);
    if (i < 0) i = this.slots.length;
    if (i >= 4096) unsupported('limit:objects');
    this.slots[i] = o;
  }
  private points(b: Bytes, at: number, n: number): [number, number][] {
    const out: [number, number][] = [];
    if (n > METAFILE_LIMITS.points || at + n * 4 > b.length) unsupported('malformed');
    for (let i = 0; i < n; i++) out.push([b.i16(at + i * 4), b.i16(at + i * 4 + 2)]);
    return out;
  }
  private dib(b: Bytes, usage: number): ReturnType<typeof decodeDib> {
    const { palette } = this.g.s;
    return decodeDib(b, undefined, { usage, palette }, this.budget);
  }

  record(fn: number, b: Bytes): void {
    const g = this.g;
    const s = g.s;
    // The parameters of most records are 16-bit, the last argument first.
    const i = (n: number) => b.i16(n * 2);
    switch (fn) {
      case 0x001e:
        g.save();
        return;
      case 0x0127:
        g.restore(i(0));
        return;
      case 0x0103: {
        const mode = b.u16(0);
        // The physical modes need a device the file does not have.
        if (mode !== 7 && mode !== 8) unsupported(`mapmode:${mode}`);
        return;
      }
      case 0x020b:
        s.winOrg = [i(1), i(0)];
        return;
      case 0x020c:
        s.winExt = [i(1), i(0)];
        if (!i(0) || !i(1)) unsupported('window');
        return;
      case 0x020f:
        s.winOrg = [s.winOrg[0] + i(1), s.winOrg[1] + i(0)];
        return;
      case 0x0410:
        if (!i(0) || !i(2)) unsupported('window');
        s.winExt = [(s.winExt[0] * i(3)) / i(2), (s.winExt[1] * i(1)) / i(0)];
        return;
      case 0x0102:
        s.opaque = b.u16(0) === 2;
        return;
      case 0x0104:
        s.rop = b.u16(0);
        return;
      case 0x0106:
        s.rule = b.u16(0) === 2 ? 'nonzero' : 'evenodd';
        return;
      case 0x0108:
        s.extra = i(0);
        return;
      case 0x012e:
        s.align = b.u16(0);
        return;
      case 0x020a:
        s.justify = i(0) ? i(1) / i(0) : 0;
        return;
      case 0x0149:
        if (b.u16(0) & 1) unsupported('layout');
        return;
      case 0x0201:
        s.back = g.color(b.u32(0));
        return;
      case 0x0209:
        s.text = g.color(b.u32(0));
        return;
      // Objects
      case 0x02fa: {
        const pen: Pen = { style: b.u16(0), width: Math.abs(i(1)), color: g.color(b.u32(6)) };
        this.keep({ t: 'pen', pen });
        return;
      }
      case 0x02fb:
        this.keep({ t: 'font', font: fontOf(b) });
        return;
      case 0x02fc:
        this.keep({ t: 'brush', brush: this.brush(b.u16(0), b.u32(2), b.u16(6)) });
        return;
      case 0x0142: {
        const kind = b.u16(0);
        const image = this.dib(b.from(4), b.u16(2));
        if (kind !== 3 && kind !== 5 && kind !== 6) unsupported('brush');
        if (!('rgba' in image)) {
          unsupported('brush');
          return;
        }
        this.keep({ t: 'brush', brush: { kind: 'pattern', image } });
        return;
      }
      case 0x00f7: {
        const n = b.u16(2);
        if (n > 1024) unsupported('palette');
        const colors: Color[] = [];
        for (let k = 0; k < n; k++)
          colors.push({ r: b.u8(4 + k * 4), g: b.u8(5 + k * 4), b: b.u8(6 + k * 4) });
        this.keep({ t: 'palette', colors });
        return;
      }
      case 0x06ff:
        this.keep({ t: 'region', rects: this.region(b) });
        return;
      case 0x01f0:
        this.slots[b.u16(0)] = undefined;
        return;
      case 0x012d:
        g.select(this.slots[b.u16(0)]);
        return;
      case 0x0234:
        g.select(this.slots[b.u16(0)]);
        return;
      // Clips
      case 0x0416:
        g.clipRect(i(3), i(2), i(1), i(0));
        return;
      case 0x0415:
        g.excludeRect(i(3), i(2), i(1), i(0));
        return;
      case 0x0220:
        g.offsetClip(i(1), i(0));
        return;
      case 0x012c: {
        const n = b.u16(0);
        const o = this.slots[n];
        // A zero handle that names no region clears the clip.
        if (o?.t === 'region') {
          g.clipRegion(o.rects, 5);
          return;
        }
        if (n === 0) {
          g.clipRegion(undefined, 5);
          return;
        }
        unsupported('region');
        return;
      }
      // Shapes
      case 0x0214:
        g.moveTo(i(1), i(0));
        return;
      case 0x0213:
        g.lineTo(i(1), i(0));
        return;
      case 0x0325:
        g.poly(this.points(b, 2, b.u16(0)), {});
        return;
      case 0x0324:
        g.poly(this.points(b, 2, b.u16(0)), { close: true });
        return;
      case 0x0538: {
        const n = b.u16(0);
        let at = 2 + n * 2;
        const list: [number, number][][] = [];
        for (let k = 0; k < n; k++) {
          const c = b.u16(2 + k * 2);
          list.push(this.points(b, at, c));
          at += c * 4;
        }
        g.polys(list, true);
        return;
      }
      case 0x041b:
        g.rect(i(3), i(2), i(1), i(0));
        return;
      case 0x061c:
        g.roundRect(i(5), i(4), i(3), i(2), i(1), i(0));
        return;
      case 0x0418:
        g.arc([i(3), i(2), i(1), i(0)], undefined, 'full');
        return;
      case 0x0817:
      case 0x081a:
      case 0x0830:
        g.arc(
          [i(7), i(6), i(5), i(4)],
          [i(3), i(2), i(1), i(0)],
          fn === 0x0817 ? 'arc' : fn === 0x081a ? 'pie' : 'chord',
        );
        return;
      case 0x041f: {
        // One pixel, as a square of it.
        const c = g.color(b.u32(0));
        const was = s.brush;
        s.brush = { kind: 'solid', color: c };
        g.patBlt(i(3), i(2), 1, 1, 0x00f00021);
        s.brush = was;
        return;
      }
      case 0x061d:
        g.patBlt(i(5), i(4), i(3), i(2), b.u32(0));
        return;
      case 0x0228: {
        const r = this.slots[b.u16(0)];
        const br = this.slots[b.u16(2)];
        if (r?.t !== 'region' || br?.t !== 'brush') {
          unsupported('object');
          return;
        }
        g.fillRegion(r.rects, br.brush);
        return;
      }
      case 0x012b: {
        const r = this.slots[b.u16(0)];
        if (r?.t !== 'region') {
          unsupported('object');
          return;
        }
        g.fillRegion(r.rects, s.brush);
        return;
      }
      // Text
      case 0x0521: {
        const n = b.u16(0);
        const at = 2 + n + (n & 1);
        const t = g.decode(b.sub(2, n).b);
        g.text(b.i16(at + 2), b.i16(at), t.text, {});
        return;
      }
      case 0x0a32: {
        const n = b.u16(4);
        const options = b.u16(6);
        if (options & 0x10) unsupported('text:glyphs');
        if (options & 0x80) unsupported('text:complex');
        const rect: [number, number, number, number] | undefined =
          options & 6 ? [b.i16(8), b.i16(10), b.i16(12), b.i16(14)] : undefined;
        const at = rect ? 16 : 8;
        const t = g.decode(b.sub(at, n).b);
        const dxAt = at + n + (n & 1);
        let dx: number[] | undefined;
        if (n && b.length >= dxAt + n * 2) {
          dx = [];
          let k = 0;
          for (const bytes of t.bytes) {
            let v = 0;
            for (let j = 0; j < bytes; j++) v += b.i16(dxAt + k++ * 2);
            dx.push(v);
          }
        }
        g.text(b.i16(2), b.i16(0), t.text, {
          ...(dx ? { dx } : {}),
          ...(rect ? { rect, opaque: (options & 2) !== 0, clipped: (options & 4) !== 0 } : {}),
        });
        return;
      }
      // Bitmaps
      case 0x0940:
      case 0x0922: {
        const rop = b.u32(0);
        if (b.length === 18) {
          g.patBlt(i(8), i(7), i(6), i(5), rop);
          return;
        }
        if (fn === 0x0922) {
          unsupported('wmf:bitmap16');
          return;
        }
        const d = this.dib(b.from(16), 0);
        const [h, w] = [i(4), i(5)];
        g.bitmap(d, src(i(3), i(2), w, h), [i(7), i(6), w, h], rop);
        return;
      }
      case 0x0b41:
      case 0x0b23: {
        const rop = b.u32(0);
        if (b.length === 22) {
          g.patBlt(i(10), i(9), i(8), i(7), rop);
          return;
        }
        if (fn === 0x0b23) {
          unsupported('wmf:bitmap16');
          return;
        }
        const d = this.dib(b.from(20), 0);
        g.bitmap(d, src(i(5), i(4), i(3), i(2)), [i(9), i(8), i(7), i(6)], rop);
        return;
      }
      case 0x0f43: {
        const d = this.dib(b.from(22), b.u16(4));
        const [h, w, y, x] = [i(3), i(4), i(5), i(6)];
        g.bitmap(d, fromBottom(d, x, y, w, h), [i(10), i(9), i(8), i(7)], b.u32(0));
        return;
      }
      default:
        if (IGNORED.has(fn)) return;
        unsupported(`wmf:0x${fn.toString(16)}`);
    }
  }

  private brush(style: number, color: number, hatch: number): Brush {
    if (style === 1) return { kind: 'null' };
    if (style === 0) return { kind: 'solid', color: this.g.color(color) };
    if (style === 2 && hatch < 6) return { kind: 'hatch', style: hatch, color: this.g.color(color) };
    return unsupported('brush');
  }

  private region(b: Bytes): Rect[] {
    const scans = b.u16(10);
    const out: Rect[] = [];
    let at = 22;
    for (let k = 0; k < scans; k++) {
      const n = b.u16(at);
      const [top, bottom] = [b.i16(at + 2), b.i16(at + 4)];
      at += 6;
      this.budget.spend('points', n);
      for (let j = 0; j + 1 < n; j += 2) out.push([b.i16(at + j * 2), top, b.i16(at + j * 2 + 2), bottom]);
      at += n * 2 + 2;
    }
    return out;
  }
}

/** The part of a bitmap drawn; all of it when the record names a size and no other part. */
export function src(
  x: number,
  y: number,
  w: number,
  h: number,
): readonly [number, number, number, number] | undefined {
  if (w < 0 || h < 0) return unsupported('image:source');
  return [x, y, w, h];
}
/** `StretchDIBits` counts a bottom-up bitmap's rows from its last. */
export function fromBottom(
  d: { h: number },
  x: number,
  y: number,
  w: number,
  h: number,
): readonly [number, number, number, number] | undefined {
  return src(x, d.h - y - h, w, h);
}

/** `LOGFONT` with 8-bit names. */
function fontOf(b: Bytes): Font {
  let face = '';
  for (let k = 18; k < Math.min(b.length, 50) && b.u8(k); k++) face += String.fromCharCode(b.u8(k));
  return {
    height: b.i16(0),
    width: b.i16(2),
    escapement: b.i16(4),
    orientation: b.i16(6),
    weight: b.i16(8),
    italic: b.u8(10) !== 0,
    underline: b.u8(11) !== 0,
    strike: b.u8(12) !== 0,
    charset: b.u8(13),
    pitch: b.u8(17),
    face: face.trim() || 'Arial',
  };
}
