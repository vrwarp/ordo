/**
 * Enhanced metafiles (MS-EMF), with the EMF+ records they may carry (`emfplus.ts`): the EMF+ drawing when ordo reads
 * all of it, else, in a file that holds both, the EMF one.
 */
import { decodeDib } from './dib.ts';
import { type Color, Display, IDENTITY, type Matrix, mul, type Pixels, type Rect } from './display.ts';
import { hasPlus, PlusPlayer, plusOf } from './emfplus.ts';
import { type Brush, type Device, type Font, Gdi, type GdiObject, type Pen, SRC } from './gdi.ts';
import { Budget, Bytes, METAFILE_LIMITS, MetafileUnsupported, unsupported } from './limits.ts';
import { fromBottom, src } from './wmf.ts';

export function isEmf(b: Uint8Array): boolean {
  if (b.length < 88) return false;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return v.getUint32(0, true) === 1 && v.getUint32(40, true) === 0x464d4520;
}

type Rec = { type: number; b: Bytes };

export function readEmf(file: Uint8Array): Display {
  const f = new Bytes(file);
  const budget = new Budget();
  const records: Rec[] = [];
  let at = 0;
  let plus = false;
  let both = false;
  for (;;) {
    if (at + 8 > f.length) unsupported('malformed');
    const type = f.u32(at);
    const n = f.u32(at + 4);
    if (n < 8 || n % 4) unsupported('malformed');
    budget.spend('records');
    // Whole records, so the offsets in them count from their start.
    const b = f.sub(at, n);
    if (type === 14) break;
    records.push({ type, b });
    const p = type === 70 ? plusOf(b) : undefined;
    if (p) {
      const found = hasPlus(p);
      plus ||= found.drawing;
      both ||= found.both;
    }
    at += n;
  }
  if (!plus) return play(f, records, budget, false);
  try {
    return play(f, records, budget, true);
  } catch (e) {
    if (!both || !(e instanceof MetafileUnsupported)) throw e;
    const reason = e.message;
    try {
      return play(f, records, new Budget(), false);
    } catch (e2) {
      if (e2 instanceof MetafileUnsupported) return unsupported(`${reason} ${e2.message}`);
      throw e2;
    }
  }
}

function play(f: Bytes, records: readonly Rec[], budget: Budget, plus: boolean): Display {
  // The frame in hundredths of a millimetre, and the device's pixels and millimetres (or micrometres).
  const [fl, ft, fr, fb] = [f.i32(24), f.i32(28), f.i32(32), f.i32(36)];
  const dev = [f.i32(72), f.i32(76)] as const;
  const head = f.u32(4);
  const mm: [number, number] = [f.i32(80), f.i32(84)];
  if (head >= 108 && f.i32(100) > 0 && f.i32(104) > 0) {
    mm[0] = f.i32(100) / 1000;
    mm[1] = f.i32(104) / 1000;
  }
  if (!(dev[0] > 0 && dev[1] > 0 && mm[0] > 0 && mm[1] > 0)) unsupported('device');
  const per: [number, number] = [dev[0] / mm[0], dev[1] / mm[1]];
  let x = (fl / 100) * per[0];
  let y = (ft / 100) * per[1];
  let w = ((fr - fl) / 100) * per[0];
  let h = ((fb - ft) / 100) * per[1];
  if (!(w > 0 && h > 0)) {
    // No frame: what is drawn, in pixels.
    [x, y] = [f.i32(8), f.i32(12)];
    [w, h] = [f.i32(16) - x + 1, f.i32(20) - y + 1];
  }
  // The picture has the frame's own shape: a device's pixels need not be square.
  const shape = (w / per[0]) * per[1];
  const out = new Display(shape, h, 1, budget);
  const toView: Matrix = [out.w / w, 0, 0, out.h / h, (-x * out.w) / w, (-y * out.h) / h];
  const device: Device = { toView, perMm: per };
  const gdi = new Gdi(out, device);
  const player = new Player(gdi, budget);
  const drawer = plus ? new PlusPlayer(out, toView, per, budget) : undefined;
  for (const r of records) {
    const p = drawer && r.type === 70 ? plusOf(r.b) : undefined;
    if (p && drawer) {
      gdi.settle();
      const next = drawer.play(p);
      if (hasPlus(p).any) gdi.mute = next !== 'gdi';
      continue;
    }
    player.record(r.type, r.b);
  }
  gdi.settle();
  drawer?.done();
  return out;
}

/** Records that change nothing drawn. */
const IGNORED = new Set([
  1, // Header
  13, // SetBrushOrgEx
  16, // SetMapperFlags
  21, // SetStretchBltMode
  23, // SetColorAdjustment
  52, // RealizePalette
  65, // FlattenPath
  70, // Comment
  98, // SetICMMode
  99, // CreateColorSpace
  100, // SetColorSpace
  101, // DeleteColorSpace
  104, // PixelFormat
  105, // DrawEscape
  106, // ExtEscape
  109, // ForceUFIMapping
  110, // NamedEscape
  111, // ColorCorrectPalette
  112, // SetICMProfileA
  113, // SetICMProfileW
  119, // SetLinkedUFIs
  121, // ColorMatchToTargetW
  122, // CreateColorSpaceW
]);

class Player {
  private readonly g: Gdi;
  private readonly budget: Budget;
  constructor(g: Gdi, budget: Budget) {
    this.g = g;
    this.budget = budget;
  }

  private keep(i: number, o: GdiObject): void {
    if (i <= 0 || i >= METAFILE_LIMITS.objects) unsupported('object');
    this.g.objects.set(i, o);
  }
  /** `n` points at `at`: 32-bit, or 16-bit when `short`. */
  private points(b: Bytes, at: number, n: number, short: boolean): [number, number][] {
    const out: [number, number][] = [];
    if (n > METAFILE_LIMITS.points || at + n * (short ? 4 : 8) > b.length) unsupported('malformed');
    for (let i = 0; i < n; i++)
      out.push(
        short ? [b.i16(at + i * 4), b.i16(at + i * 4 + 2)] : [b.i32(at + i * 8), b.i32(at + i * 8 + 4)],
      );
    return out;
  }
  private lists(b: Bytes, short: boolean): [number, number][][] {
    const n = b.u32(24);
    if (n > METAFILE_LIMITS.points) unsupported('malformed');
    let at = 32 + n * 4;
    const out: [number, number][][] = [];
    for (let i = 0; i < n; i++) {
      const c = b.u32(32 + i * 4);
      out.push(this.points(b, at, c, short));
      at += c * (short ? 4 : 8);
    }
    return out;
  }
  private rects(b: Bytes, at: number): Rect[] {
    // RGNDATA: its header, then rectangles.
    const head = b.u32(at);
    const n = b.u32(at + 8);
    if (head < 32 || n > METAFILE_LIMITS.points) unsupported('region');
    const out: Rect[] = [];
    for (let i = 0; i < n; i++) {
      const o = at + head + i * 16;
      out.push([b.i32(o), b.i32(o + 4), b.i32(o + 8), b.i32(o + 12)]);
    }
    return out;
  }
  private matrix(b: Bytes, at: number): Matrix {
    return [b.f32(at), b.f32(at + 4), b.f32(at + 8), b.f32(at + 12), b.f32(at + 16), b.f32(at + 20)];
  }
  private dib(b: Bytes, at: number, use: { usage: number; alpha?: boolean }): ReturnType<typeof decodeDib> {
    // Offset and size of the header, then of the bits.
    const info = b.sub(b.u32(at), b.u32(at + 4));
    const bits = b.sub(b.u32(at + 8), b.u32(at + 12));
    const { palette } = this.g.s;
    return decodeDib(info, bits, { usage: use.usage, palette }, this.budget, use.alpha);
  }

  record(type: number, b: Bytes): void {
    const g = this.g;
    const s = g.s;
    const i = (o: number) => b.i32(o);
    switch (type) {
      // Curves and lines
      case 2:
        g.poly(this.points(b, 28, b.u32(24), false), { bezier: true });
        return;
      case 85:
        g.poly(this.points(b, 28, b.u32(24), true), { bezier: true });
        return;
      case 3:
        g.poly(this.points(b, 28, b.u32(24), false), { close: true });
        return;
      case 86:
        g.poly(this.points(b, 28, b.u32(24), true), { close: true });
        return;
      case 4:
        g.poly(this.points(b, 28, b.u32(24), false), {});
        return;
      case 87:
        g.poly(this.points(b, 28, b.u32(24), true), {});
        return;
      case 5:
        g.poly(this.points(b, 28, b.u32(24), false), { bezier: true, from: true });
        return;
      case 88:
        g.poly(this.points(b, 28, b.u32(24), true), { bezier: true, from: true });
        return;
      case 6:
        g.poly(this.points(b, 28, b.u32(24), false), { from: true });
        return;
      case 89:
        g.poly(this.points(b, 28, b.u32(24), true), { from: true });
        return;
      case 7:
        g.polys(this.lists(b, false), false);
        return;
      case 90:
        g.polys(this.lists(b, true), false);
        return;
      case 8:
        g.polys(this.lists(b, false), true);
        return;
      case 91:
        g.polys(this.lists(b, true), true);
        return;
      case 27:
        g.moveTo(i(8), i(12));
        return;
      case 54:
        g.lineTo(i(8), i(12));
        return;
      case 42:
        g.arc([i(8), i(12), i(16), i(20)], undefined, 'full');
        return;
      case 43:
        g.rect(i(8), i(12), i(16), i(20));
        return;
      case 44:
        g.roundRect(i(8), i(12), i(16), i(20), i(24), i(28));
        return;
      case 45:
      case 46:
      case 47:
      case 55:
        g.arc(
          [i(8), i(12), i(16), i(20)],
          [i(24), i(28), i(32), i(36)],
          type === 45 ? 'arc' : type === 46 ? 'chord' : type === 47 ? 'pie' : 'arcTo',
        );
        return;
      case 41: {
        // A circle's arc, counterclockwise from its start angle, joined to the current point.
        const r = b.u32(16);
        const rad = Math.PI / 180;
        g.arcSweep(i(8), i(12), r, r, -b.f32(20) * rad, -b.f32(24) * rad, 'arcTo');
        return;
      }
      case 15: {
        const was = s.brush;
        s.brush = { kind: 'solid', color: g.color(b.u32(16)) };
        g.patBlt(i(8), i(12), 1, 1, 0x00f00021);
        s.brush = was;
        return;
      }
      // Mapping
      case 9:
        if (!i(8) || !i(12)) unsupported('window');
        s.winExt = [i(8), i(12)];
        return;
      case 10:
        s.winOrg = [i(8), i(12)];
        return;
      case 11:
        s.viewExt = [i(8), i(12)];
        return;
      case 12:
        s.viewOrg = [i(8), i(12)];
        return;
      case 31:
      case 32: {
        if (!i(12) || !i(20)) unsupported('window');
        const e = type === 31 ? s.viewExt : s.winExt;
        const v: [number, number] = [(e[0] * i(8)) / i(12), (e[1] * i(16)) / i(20)];
        if (type === 31) s.viewExt = v;
        else s.winExt = v;
        return;
      }
      case 17:
        s.mode = b.u32(8);
        return;
      case 35:
        s.world = this.matrix(b, 8);
        return;
      case 36: {
        const m = this.matrix(b, 8);
        const mode = b.u32(32);
        if (mode === 1) s.world = IDENTITY;
        else if (mode === 2) s.world = mul(s.world, m);
        else if (mode === 3) s.world = mul(m, s.world);
        else if (mode === 4) s.world = m;
        else unsupported('transform');
        return;
      }
      case 33:
        g.save();
        return;
      case 34:
        g.restore(i(8));
        return;
      // Attributes
      case 18:
        s.opaque = b.u32(8) === 2;
        return;
      case 19:
        s.rule = b.u32(8) === 2 ? 'nonzero' : 'evenodd';
        return;
      case 20:
        s.rop = b.u32(8);
        return;
      case 22:
        s.align = b.u32(8);
        return;
      case 24:
        s.text = g.color(b.u32(8));
        return;
      case 25:
        s.back = g.color(b.u32(8));
        return;
      case 57:
        s.clockwise = b.u32(8) === 2;
        return;
      case 58: {
        const v = b.f32(8);
        // Some writers hold it as an integer.
        s.miter = Math.min(100, Math.max(1, v < 1e-6 ? b.u32(8) : v));
        return;
      }
      case 115:
        if (b.u32(8) & 1) unsupported('layout');
        return;
      case 120:
        s.justify = i(12) ? i(8) / i(12) : 0;
        return;
      // Objects
      case 37: {
        const n = b.u32(8);
        if (n >= 0x80000000) {
          g.stock(n - 0x80000000);
          return;
        }
        g.select(g.objects.get(n));
        return;
      }
      case 40:
        g.objects.delete(b.u32(8));
        return;
      case 38: {
        const pen: Pen = { style: b.u32(12), width: Math.abs(i(16)), color: g.color(b.u32(24)) };
        this.keep(b.u32(8), { t: 'pen', pen });
        return;
      }
      case 95:
        this.keep(b.u32(8), { t: 'pen', pen: this.extPen(b) });
        return;
      case 39:
        this.keep(b.u32(8), { t: 'brush', brush: this.brush(b.u32(12), b.u32(16), b.u32(20)) });
        return;
      case 93:
      case 94: {
        const usage = b.u32(12);
        const d = this.dib(b, 16, { usage: type === 93 ? 0 : usage });
        if (!('rgba' in d)) {
          unsupported('brush');
          return;
        }
        this.keep(b.u32(8), {
          t: 'brush',
          brush: { kind: 'pattern', image: type === 93 ? twoColors(d, s.text, s.back) : d },
        });
        return;
      }
      case 82:
        this.keep(b.u32(8), { t: 'font', font: fontOf(b, 12) });
        return;
      case 48:
        if (b.u32(8) < 0x80000000) g.select(g.objects.get(b.u32(8)));
        return;
      case 49: {
        const n = b.u16(14);
        if (n > 1024) unsupported('palette');
        const colors: Color[] = [];
        for (let k = 0; k < n; k++)
          colors.push({ r: b.u8(16 + k * 4), g: b.u8(17 + k * 4), b: b.u8(18 + k * 4) });
        this.keep(b.u32(8), { t: 'palette', colors });
        return;
      }
      // Paths and clips
      case 59:
        g.beginPath();
        return;
      case 60:
        g.endPath();
        return;
      case 61:
        g.closeFigure();
        return;
      case 62:
        g.paintPath(true, false);
        return;
      case 63:
        g.paintPath(true, true);
        return;
      case 64:
        g.paintPath(false, true);
        return;
      case 68:
        g.abortPath();
        return;
      case 67:
        g.clipPath(b.u32(8));
        return;
      case 26:
        g.offsetClip(i(8), i(12));
        return;
      case 28:
        g.metaClip();
        return;
      case 29:
        g.excludeRect(i(8), i(12), i(16), i(20));
        return;
      case 30:
        g.clipRect(i(8), i(12), i(16), i(20));
        return;
      case 75: {
        const size = b.u32(8);
        g.clipRegion(size ? this.rects(b, 16) : undefined, b.u32(12));
        return;
      }
      case 71: {
        const o = g.objects.get(b.u32(28));
        const n = b.u32(28);
        if (n >= 0x80000000) {
          const was = s.brush;
          g.stock(n - 0x80000000);
          const { brush } = s;
          s.brush = was;
          g.fillRegion(this.rects(b, 32), brush);
          return;
        }
        g.fillRegion(this.rects(b, 32), o?.t === 'brush' ? o.brush : undefined);
        return;
      }
      case 74:
        g.fillRegion(this.rects(b, 28), s.brush);
        return;
      // Text
      case 83:
      case 84:
        this.text(b, 36, type === 84);
        return;
      case 108:
        this.smallText(b);
        return;
      // Bitmaps
      case 76:
      case 77:
      case 114:
      case 116:
        this.blt(type, b);
        return;
      case 81: {
        const d = this.dib(b, 48, { usage: b.u32(64) });
        const [w, h] = [i(40), i(44)];
        // A negative size mirrors: both sides' signs count together.
        const from = 'rgba' in d ? fromBottom(d, i(32), i(36), w, h) : src(i(32), i(36), w, h);
        g.bitmap(d, from, [i(24), i(28), i(72), i(76)], b.u32(68));
        return;
      }
      case 80: {
        const d = this.dib(b, 48, { usage: b.u32(64) });
        const [w, h] = [i(40), i(44)];
        if (b.u32(68) !== 0 || b.u32(72) < d.h) unsupported('image:scans');
        g.bitmap(d, fromBottom(d, i(32), i(36), w, h), [i(24), i(28), w, h], SRC.copy, {
          device: true,
        });
        return;
      }
      default:
        if (IGNORED.has(type)) return;
        unsupported(`emf:${type}`);
    }
  }

  private brush(style: number, color: number, hatch: number): Brush {
    if (style === 1) return { kind: 'null' };
    if (style === 0) return { kind: 'solid', color: this.g.color(color) };
    if (style === 2 && hatch < 6) return { kind: 'hatch', style: hatch, color: this.g.color(color) };
    return unsupported('brush');
  }

  private extPen(b: Bytes): Pen {
    const style = b.u32(28);
    const brush = b.u32(36);
    if (brush === 1) return { style: 5, width: 0, color: { r: 0, g: 0, b: 0 } };
    if (brush !== 0) unsupported('pen:brush');
    const n = b.u32(48);
    if (n > 64) unsupported('pen');
    const user: number[] = [];
    for (let k = 0; k < n; k++) user.push(b.u32(52 + k * 4));
    const geometric = (style & 0xf0000) === 0x10000;
    return {
      style,
      // A cosmetic pen is a pixel wide.
      width: geometric ? b.u32(32) : 0,
      color: this.g.color(b.u32(40)),
      geometric,
      ...(user.length ? { user } : {}),
    };
  }

  /** EMRTEXT at `at`: its reference point, text, options, rectangle and advances. */
  private text(b: Bytes, at: number, wide: boolean): void {
    const g = this.g;
    const n = b.u32(at + 8);
    const options = b.u32(at + 16);
    if (n > METAFILE_LIMITS.chars) unsupported('malformed');
    if (options & 0x10 && n) unsupported('text:glyphs');
    if (options & 0x80) unsupported('text:complex');
    const off = b.u32(at + 12);
    const offDx = b.u32(at + 36);
    let text: string;
    let bytes: number[] | undefined;
    if (wide) {
      const t = b.sub(off, n * 2);
      text = '';
      for (let k = 0; k < n; k++) text += String.fromCharCode(t.u16(k * 2));
    } else ({ text, bytes } = g.decode(b.sub(off, n).b));
    let dx: number[] | undefined;
    if (offDx && n) {
      const pair = (options & 0x2000) !== 0;
      const t = b.sub(offDx, n * (pair ? 8 : 4));
      dx = [];
      let k = 0;
      for (let c = 0; c < text.length; c++) {
        let v = 0;
        for (let j = 0; j < (bytes?.[c] ?? 1); j++, k++) {
          v += t.i32(k * (pair ? 8 : 4));
          if (pair && t.i32(k * 8 + 4)) unsupported('text:rise');
        }
        dx.push(v);
      }
    }
    const rect: [number, number, number, number] = [
      b.i32(at + 20),
      b.i32(at + 24),
      b.i32(at + 28),
      b.i32(at + 32),
    ];
    g.text(b.i32(at), b.i32(at + 4), text, {
      ...(dx ? { dx } : {}),
      ...(options & 6 ? { rect, opaque: (options & 2) !== 0, clipped: (options & 4) !== 0 } : {}),
    });
  }

  private smallText(b: Bytes): void {
    const n = b.u32(16);
    const options = b.u32(20);
    if (n > METAFILE_LIMITS.chars) unsupported('malformed');
    if (options & 0x10) unsupported('text:glyphs');
    if (options & 0x80) unsupported('text:complex');
    const plain = (options & 0x100) !== 0;
    const at = plain ? 36 : 52;
    const small = (options & 0x200) !== 0;
    const t = b.sub(at, small ? n : n * 2);
    let text = '';
    for (let k = 0; k < n; k++) text += String.fromCharCode(small ? t.u8(k) : t.u16(k * 2));
    const rect: [number, number, number, number] | undefined = plain
      ? undefined
      : [b.i32(36), b.i32(40), b.i32(44), b.i32(48)];
    this.g.text(b.i32(8), b.i32(12), text, {
      ...(rect && options & 6 ? { rect, opaque: (options & 2) !== 0, clipped: (options & 4) !== 0 } : {}),
    });
  }

  /** BitBlt, StretchBlt, AlphaBlend and TransparentBlt: one layout, the last three with the source's size. */
  private blt(type: number, b: Bytes): void {
    const g = this.g;
    const i = (o: number) => b.i32(o);
    const to = [i(24), i(28), i(32), i(36)] as const;
    const op = b.u32(40);
    const has = b.u32(88) > 0;
    if (!has) {
      if (type !== 76 && type !== 77) {
        unsupported('image:none');
        return;
      }
      g.patBlt(to[0], to[1], to[2], to[3], op);
      return;
    }
    // The source has a mapping of its own: a scale and an offset.
    const x = this.matrix(b, 52);
    if (x[1] || x[2]) unsupported('image:source');
    const size = type === 76 ? [to[2], to[3]] : [i(100), i(104)];
    const perPixel = type === 114 && b.u8(43) === 1;
    const d = this.dib(b, 84, { usage: b.u32(80), alpha: perPixel });
    if (!('rgba' in d)) {
      unsupported('image:file');
      return;
    }
    const from = src(
      Math.round(i(44) * x[0] + x[4]),
      Math.round(i(48) * x[3] + x[5]),
      Math.round(size[0]! * x[0]),
      Math.round(size[1]! * x[3]),
    );
    if (type === 114) {
      if (b.u8(40) !== 0) unsupported('blend');
      if (perPixel) straighten(d);
      g.bitmap(d, from, to, SRC.copy, { alpha: b.u8(42) / 255 });
      return;
    }
    if (type === 116) {
      g.bitmap(d, from, to, SRC.copy, { key: g.color(op) });
      return;
    }
    g.bitmap(d, from, to, op);
  }
}

/** Premultiplied pixels as straight ones. */
export function straighten(p: Pixels): void {
  const c = p.rgba;
  for (let i = 0; i < c.length; i += 4) {
    const a = c[i + 3]!;
    if (a === 0 || a === 255) continue;
    c[i] = Math.min(255, Math.round((c[i]! * 255) / a));
    c[i + 1] = Math.min(255, Math.round((c[i + 1]! * 255) / a));
    c[i + 2] = Math.min(255, Math.round((c[i + 2]! * 255) / a));
  }
}

/** A monochrome pattern in the text colour (its zeros) and the background's (its ones). */
function twoColors(p: Pixels, zero: Color, one: Color): Pixels {
  const rgba = new Uint8Array(p.rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const c = p.rgba[i] ? one : zero;
    rgba.set([c.r, c.g, c.b, 255], i);
  }
  return { ...p, rgba };
}

/** `LOGFONTW`. */
function fontOf(b: Bytes, at: number): Font {
  let face = '';
  for (let k = 0; k < 32 && at + 28 + k * 2 + 2 <= b.length; k++) {
    const c = b.u16(at + 28 + k * 2);
    if (!c) break;
    face += String.fromCharCode(c);
  }
  return {
    height: b.i32(at),
    width: b.i32(at + 4),
    escapement: b.i32(at + 8),
    orientation: b.i32(at + 12),
    weight: b.i32(at + 16),
    italic: b.u8(at + 20) !== 0,
    underline: b.u8(at + 21) !== 0,
    strike: b.u8(at + 22) !== 0,
    charset: b.u8(at + 23),
    pitch: b.u8(at + 27),
    face: face.trim() || 'Arial',
  };
}
