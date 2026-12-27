/**
 * EMF+ (MS-EMFPLUS): GDI+ records inside an enhanced metafile's comments. Drawn with floating coordinates, a world and
 * a page transform, and antialiased always. What needs GDI+'s own rendering (path gradients, textures, glyph
 * numbers, custom line ends, wrapped text) refuses the file, so its EMF part is drawn, or LibreOffice draws it.
 */
import { fileOf } from './dib.ts';
import {
  apply,
  type Bitmap,
  type Clip,
  clipTo,
  type Color,
  type Display,
  IDENTITY,
  type Matrix,
  mul,
  type Paint,
  Path,
  type Rule,
  scaleOf,
  type Stroke,
  VIEW,
} from './display.ts';
import { areaOf, complexText, ellipse, everything } from './gdi.ts';
import { type Budget, Bytes, METAFILE_LIMITS, unsupported } from './limits.ts';

const SIGNATURE = 0x2b464d45;

/** The EMF+ records of a comment record, or undefined when it is another comment. */
export function plusOf(b: Bytes): Bytes | undefined {
  if (b.length < 16 || b.u32(12) !== SIGNATURE) return undefined;
  const n = b.u32(8);
  if (n < 4 || 12 + n > b.length) unsupported('malformed');
  return b.sub(16, n - 4);
}

/** Whether a comment's records draw or set anything, and whether the header says the EMF part draws the same. */
export function hasPlus(b: Bytes): { any: boolean; drawing: boolean; both: boolean } {
  const out = { any: false, drawing: false, both: false };
  each(b, (type, flags) => {
    out.any = true;
    if (type === 0x4001) out.both ||= (flags & 1) !== 0;
    // Everything but the header, the objects and the state: a record nobody described may draw.
    const quiet =
      type <= 0x4003 ||
      type === 0x4008 ||
      (type >= 0x401d && type <= 0x4035) ||
      (type >= 0x4038 && type <= 0x403a);
    if (!quiet) out.drawing = true;
    return true;
  });
  return out;
}

function each(b: Bytes, f: (type: number, flags: number, data: Bytes, total: number) => boolean): void {
  let at = 0;
  while (at + 12 <= b.length) {
    const type = b.u16(at);
    const flags = b.u16(at + 2);
    const size = b.u32(at + 4);
    const data = b.u32(at + 8);
    if (size < 12 || size % 4 || data > size - 12) unsupported('malformed');
    // A continued object counts its whole size before its data.
    if (!f(type, flags, b.sub(at + 12, data), size)) return;
    at += size;
  }
}

type PlusObject =
  | { t: 'brush'; brush: PlusBrush }
  | { t: 'pen'; pen: PlusPen }
  | { t: 'path'; path: Figures }
  | { t: 'region'; region: Region }
  | { t: 'image'; image: Bitmap }
  | { t: 'font'; font: { size: number; unit: number; style: number; family: string } }
  | { t: 'format'; h: 0 | 1 | 2; v: 0 | 1 | 2; flags: number }
  | { t: 'attributes' };
type PlusBrush =
  | { kind: 'solid'; color: Color }
  | {
      kind: 'linear';
      rect: [number, number, number, number];
      m: Matrix;
      stops: [number, Color][];
      wrap: number;
    };
type PlusPen = {
  color: Color;
  width: number;
  unit: number;
  cap: Stroke['cap'];
  join: Stroke['join'];
  miter: number;
  dash?: number[];
  offset: number;
};
type Figures = { pts: [number, number][]; types: Uint8Array };
type Region =
  | { op: 'infinite' | 'empty' }
  | { op: 'rect'; rect: [number, number, number, number] }
  | { op: 'path'; path: Figures }
  | { op: 'and' | 'exclude'; a: Region; b: Region };

type State = { world: Matrix; clip: Clip | undefined; base: Matrix };

/** A colour as EMF+ holds it: blue, green, red, alpha. */
function argb(v: number): Color {
  const a = v >>> 24;
  return { r: (v >>> 16) & 255, g: (v >>> 8) & 255, b: v & 255, ...(a < 255 ? { a: a / 255 } : {}) };
}

export class PlusPlayer {
  private readonly out: Display;
  private readonly toView: Matrix;
  private readonly budget: Budget;
  private readonly objects = new Map<number, PlusObject>();
  private s: State = { world: IDENTITY, clip: undefined, base: IDENTITY };
  private page: Matrix = IDENTITY;
  private pageScale = 1;
  private pageUnit = 2;
  /** Dots an inch: the header's, else the device's. */
  private dpi: [number, number];
  private readonly saved = new Map<number, State>();
  /** An object cut into several records: its first word, its size and what of it has come. */
  private part: { flags: number; total: number; pieces: Uint8Array[]; got: number } | undefined;
  private copy = false;

  constructor(out: Display, toView: Matrix, perMm: readonly [number, number], budget: Budget) {
    this.out = out;
    this.toView = toView;
    this.budget = budget;
    this.dpi = [perMm[0] * 25.4, perMm[1] * 25.4];
  }

  /** Draw a comment's records; 'gdi' when the plain records after it draw next (`GetDC`). */
  play(b: Bytes): 'gdi' | undefined {
    let last: 'gdi' | undefined;
    each(b, (type, flags, data) => {
      this.budget.spend('records');
      last = undefined;
      if (this.part && type !== 0x4008) unsupported('plus:object');
      if (type === 0x4004) last = 'gdi';
      else this.record(type, flags, data);
      return true;
    });
    return last;
  }
  done(): void {
    if (this.part) unsupported('plus:object');
  }

  private matrix(): Matrix {
    return mul(this.toView, mul(this.page, mul(this.s.base, this.s.world)));
  }
  private get<T extends PlusObject['t']>(i: number, t: T): Extract<PlusObject, { t: T }> {
    const o = this.objects.get(i & 0xff);
    return o?.t === t ? (o as Extract<PlusObject, { t: T }>) : unsupported('plus:object');
  }
  private clipped(): { clip?: Clip } {
    return this.s.clip ? { clip: this.s.clip } : {};
  }

  private record(type: number, flags: number, b: Bytes): void {
    const s = this.s;
    const short = (flags & 0x4000) !== 0;
    switch (type) {
      case 0x4001: {
        const [dx, dy] = [b.u32(8), b.u32(12)];
        if (dx > 0 && dy > 0 && dx < 100_000 && dy < 100_000) this.dpi = [dx, dy];
        return;
      }
      case 0x4002:
      case 0x4003:
      case 0x401d: // rendering origin (hatches)
      case 0x401e: // antialiasing
      case 0x401f:
      case 0x4020:
      case 0x4021:
      case 0x4022:
      case 0x4024:
      case 0x403a:
      case 0x4039:
        return;
      case 0x4023:
        this.copy = (flags & 1) === 1;
        return;
      case 0x4008:
        this.object(flags, b);
        return;
      case 0x4009: {
        const c = argb(b.u32(0));
        // Clearing to nothing over nothing, or to a colour: a fill of the picture.
        if (c.a === 0) {
          if (this.out.ops.length) unsupported('plus:clear');
          return;
        }
        const o = this.out;
        o.add({ k: 'path', d: `M0 0H${VIEW}V${VIEW}H0Z`, rule: 'nonzero', fill: c });
        return;
      }
      // Fills
      case 0x400a: {
        const fill = this.brush(flags, b.u32(0));
        const n = b.u32(4);
        const m = this.matrix();
        let d = '';
        this.count(n, b, 8, short ? 8 : 16);
        for (let i = 0; i < n; i++) {
          const r = this.rect(b, 8 + i * (short ? 8 : 16), short);
          d += areaOf(m, r[0], r[1], r[0] + r[2], r[1] + r[3]).d;
        }
        this.fill(d, 'nonzero', fill);
        return;
      }
      case 0x400c: {
        const fill = this.brush(flags, b.u32(0));
        this.fill(this.lines(this.points(b, 8, b.u32(4), flags), true), 'evenodd', fill);
        return;
      }
      case 0x400e:
        this.fill(this.round(this.rect(b, 4, short)), 'nonzero', this.brush(flags, b.u32(0)));
        return;
      case 0x4010:
        this.fill(
          this.pie(this.rect(b, 12, short), b.f32(4), b.f32(8), true),
          'nonzero',
          this.brush(flags, b.u32(0)),
        );
        return;
      case 0x4014: {
        const { path } = this.get(flags, 'path');
        this.fill(this.figures(path), 'evenodd', this.brush(flags, b.u32(0)));
        return;
      }
      case 0x4013: {
        const { region } = this.get(flags, 'region');
        const a = this.areaOfRegion(region);
        if (a === 'all') {
          this.fill(everything(), 'nonzero', this.brush(flags, b.u32(0)));
          return;
        }
        a ? this.fill(a.d, a.rule, this.brush(flags, b.u32(0))) : undefined;
        return;
      }
      case 0x4016: {
        const fill = this.brush(flags, b.u32(0));
        const p = this.points(b, 12, b.u32(8), flags);
        this.fill(this.spline(p, b.f32(4), true), (flags & 0x2000) !== 0 ? 'nonzero' : 'evenodd', fill);
        return;
      }
      // Lines
      case 0x400b: {
        const n = b.u32(0);
        this.count(n, b, 4, short ? 8 : 16);
        const m = this.matrix();
        let d = '';
        for (let i = 0; i < n; i++) {
          const r = this.rect(b, 4 + i * (short ? 8 : 16), short);
          d += areaOf(m, r[0], r[1], r[0] + r[2], r[1] + r[3]).d;
        }
        this.stroke(d, flags);
        return;
      }
      case 0x400d:
        this.stroke(this.lines(this.points(b, 4, b.u32(0), flags), (flags & 0x2000) !== 0), flags);
        return;
      case 0x400f:
        this.stroke(this.round(this.rect(b, 0, short)), flags);
        return;
      case 0x4011:
      case 0x4012:
        this.stroke(this.pie(this.rect(b, 8, short), b.f32(0), b.f32(4), type === 0x4011), flags);
        return;
      case 0x4015:
        this.stroke(this.figures(this.get(flags, 'path').path), b.u32(0));
        return;
      case 0x4017:
        this.stroke(this.spline(this.points(b, 8, b.u32(4), flags), b.f32(0), true), flags);
        return;
      case 0x4018: {
        const n = b.u32(12);
        const all = this.points(b, 16, n, flags);
        if (b.u32(4) !== 0 || b.u32(8) !== n - 1) unsupported('plus:curve');
        this.stroke(this.spline(all, b.f32(0), false), flags);
        return;
      }
      case 0x4019: {
        const p = this.points(b, 4, b.u32(0), flags);
        const m = this.matrix();
        const d = new Path(this.budget);
        const at = (i: number) => apply(m, p[i]![0], p[i]![1]);
        if (p.length) d.move(at(0));
        for (let i = 1; i + 2 < p.length; i += 3) d.curve(at(i), at(i + 1), at(i + 2));
        this.stroke(d.d, flags);
        return;
      }
      // Pictures
      case 0x401a:
      case 0x401b: {
        const { image } = this.get(flags, 'image');
        const unit = b.i32(4);
        const from = [b.f32(8), b.f32(12), b.f32(16), b.f32(20)] as const;
        if (unit !== 2) unsupported('plus:unit');
        let corners: [number, number][];
        if (type === 0x401a) {
          const r = this.rect(b, 24, short);
          corners = [
            [r[0], r[1]],
            [r[0] + r[2], r[1]],
            [r[0], r[1] + r[3]],
          ];
        } else {
          if (b.u32(24) !== 3) unsupported('plus:image');
          corners = this.points(b, 28, 3, flags);
        }
        this.image(image, from, corners);
        return;
      }
      case 0x401c:
        this.string(flags, b);
        return;
      case 0x4036:
        this.driverString(flags, b);
        return;
      // Transforms
      case 0x402a:
        s.world = this.m6(b, 0);
        return;
      case 0x402b:
        s.world = IDENTITY;
        return;
      case 0x402c:
        this.world(this.m6(b, 0), flags);
        return;
      case 0x402d:
        this.world([1, 0, 0, 1, b.f32(0), b.f32(4)], flags);
        return;
      case 0x402e:
        this.world([b.f32(0), 0, 0, b.f32(4), 0, 0], flags);
        return;
      case 0x402f: {
        const a = (b.f32(0) * Math.PI) / 180;
        this.world([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0], flags);
        return;
      }
      case 0x4030:
        this.pageScale = b.f32(0);
        this.pageUnit = flags & 0xff;
        if (!(this.pageScale > 0)) unsupported('plus:page');
        this.page = this.pageMatrix();
        return;
      case 0x4025:
      case 0x4028:
        if (this.saved.size >= METAFILE_LIMITS.saves) unsupported('limit:saves');
        this.saved.set(b.u32(0), { ...s });
        // A container starts from the transform it is opened in, inside its clip.
        if (type === 0x4028) this.s = { world: IDENTITY, base: mul(s.base, s.world), clip: s.clip };
        return;
      case 0x4026:
      case 0x4029: {
        const was = this.saved.get(b.u32(0));
        if (!was) {
          unsupported('plus:restore');
          return;
        }
        this.s = { ...was };
        return;
      }
      // Clips
      case 0x4031:
        s.clip = undefined;
        return;
      case 0x4032: {
        const r = [b.f32(0), b.f32(4), b.f32(8), b.f32(12)] as const;
        const a = areaOf(this.matrix(), r[0], r[1], r[0] + r[2], r[1] + r[3]);
        this.clip({ d: a.d, rule: 'nonzero', ...(a.rect ? { rect: a.rect } : {}) }, (flags >> 8) & 15);
        return;
      }
      case 0x4033:
        this.clip({ d: this.figures(this.get(flags, 'path').path), rule: 'evenodd' }, (flags >> 8) & 15);
        return;
      case 0x4034:
        this.clip(this.areaOfRegion(this.get(flags, 'region').region), (flags >> 8) & 15);
        return;
      default:
        unsupported(`emf+:0x${type.toString(16)}`);
    }
  }

  // ── Geometry ──────────────────────────────────────────────────────────────────────────────────────────

  private pageMatrix(): Matrix {
    const [x, y] = this.dpi;
    const k = this.pageScale;
    const per = { 0: 0, 1: 0, 2: 0, 3: 72, 4: 1, 5: 300, 6: 25.4 }[this.pageUnit];
    if (per === undefined) return unsupported('plus:unit');
    return per === 0 ? [k, 0, 0, k, 0, 0] : [(x / per) * k, 0, 0, (y / per) * k, 0, 0];
  }
  private world(m: Matrix, flags: number): void {
    // The flag: after the present transform, else before it.
    this.s.world = flags & 0x2000 ? mul(m, this.s.world) : mul(this.s.world, m);
  }
  private m6(b: Bytes, at: number): Matrix {
    return [b.f32(at), b.f32(at + 4), b.f32(at + 8), b.f32(at + 12), b.f32(at + 16), b.f32(at + 20)];
  }
  private count(n: number, b: Bytes, at: number, each: number): void {
    if (n > METAFILE_LIMITS.points || at + n * each > b.length) unsupported('malformed');
    this.budget.spend('points', n * 4);
  }
  private rect(b: Bytes, at: number, short: boolean): [number, number, number, number] {
    return short
      ? [b.i16(at), b.i16(at + 2), b.i16(at + 4), b.i16(at + 6)]
      : [b.f32(at), b.f32(at + 4), b.f32(at + 8), b.f32(at + 12)];
  }
  /** Points: 16-bit (flag 0x4000), floats, or (flag 0x0800) steps from the one before. */
  private points(b: Bytes, at: number, n: number, flags: number): [number, number][] {
    if (flags & 0x0800) return unsupported('plus:relative');
    const short = (flags & 0x4000) !== 0;
    if (n > METAFILE_LIMITS.points || at + n * (short ? 4 : 8) > b.length) unsupported('malformed');
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++)
      out.push(
        short ? [b.i16(at + i * 4), b.i16(at + i * 4 + 2)] : [b.f32(at + i * 8), b.f32(at + i * 8 + 4)],
      );
    return out;
  }
  private lines(p: readonly [number, number][], close: boolean): string {
    const m = this.matrix();
    const d = new Path(this.budget);
    p.forEach((q, i) => {
      if (i) d.line(apply(m, q[0], q[1]));
      else d.move(apply(m, q[0], q[1]));
    });
    if (close) d.close();
    return d.d;
  }
  private round(r: readonly [number, number, number, number]): string {
    const d = new Path(this.budget);
    ellipse(d, this.matrix(), r[0] + r[2] / 2, r[1] + r[3] / 2, r[2] / 2, r[3] / 2, 0, 2 * Math.PI, false);
    d.close();
    return d.d;
  }
  private pie(
    r: readonly [number, number, number, number],
    start: number,
    sweep: number,
    pie: boolean,
  ): string {
    const [rx, ry] = [r[2] / 2, r[3] / 2];
    const [cx, cy] = [r[0] + rx, r[1] + ry];
    if (!(rx > 0 && ry > 0)) return '';
    const d = new Path(this.budget);
    const m = this.matrix();
    // GDI+ measures angles on the drawn ellipse; the curve's own parameter differs unless it is a circle.
    const param = (deg: number) => {
      const a = (deg * Math.PI) / 180;
      const t = Math.atan2(Math.sin(a) / ry, Math.cos(a) / rx);
      return t + Math.round((a - t) / (2 * Math.PI)) * 2 * Math.PI;
    };
    const a = param(start);
    const b = Math.abs(sweep) >= 360 ? a + Math.sign(sweep) * 2 * Math.PI : param(start + sweep);
    if (pie) d.move(apply(m, cx, cy));
    ellipse(d, m, cx, cy, rx, ry, a, b - a, pie);
    if (pie) d.close();
    return d.d;
  }
  /** A cardinal spline through the points. */
  private spline(p: readonly [number, number][], tension: number, closed: boolean): string {
    const n = p.length;
    const m = this.matrix();
    const d = new Path(this.budget);
    if (n < 2) return '';
    const k = tension / 3;
    const at = (i: number) => (closed ? p[((i % n) + n) % n]! : p[Math.max(0, Math.min(n - 1, i))]!);
    d.move(apply(m, p[0]![0], p[0]![1]));
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      d.curve(
        apply(m, b[0] + (c[0] - a[0]) * k, b[1] + (c[1] - a[1]) * k),
        apply(m, c[0] - (e[0] - b[0]) * k, c[1] - (e[1] - b[1]) * k),
        apply(m, c[0], c[1]),
      );
    }
    if (closed) d.close();
    return d.d;
  }
  private figures(f: Figures): string {
    const m = this.matrix();
    const d = new Path(this.budget);
    const at = (i: number) => apply(m, f.pts[i]![0], f.pts[i]![1]);
    for (let i = 0; i < f.pts.length; i++) {
      const kind = f.types[i]! & 7;
      let end = i;
      if (kind === 0) d.move(at(i));
      else if (kind === 1) d.line(at(i));
      else if (kind === 3) {
        if (i + 2 >= f.pts.length) return unsupported('plus:path');
        end = i + 2;
        d.curve(at(i), at(i + 1), at(end));
      } else return unsupported('plus:path');
      if (f.types[end]! & 0x80) d.close();
      i = end;
    }
    return d.d;
  }

  // ── Painting ──────────────────────────────────────────────────────────────────────────────────────────

  private brush(flags: number, v: number): Paint {
    if (flags & 0x8000) return argb(v);
    const { brush } = this.get(v, 'brush');
    if (brush.kind === 'solid') return brush.color;
    const m = mul(this.matrix(), brush.m);
    const [x, y, w] = brush.rect;
    // Tiled along its line, or mirrored tile by tile.
    const from = apply(m, x, y);
    const to = apply(m, x + w, y);
    // The colours' lines must stay square to the gradient's: a sheared mapping turns them.
    if (Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-3 * scaleOf(m) ** 2) unsupported('plus:gradient');
    if (brush.wrap === 4) unsupported('plus:gradient');
    const reflect = brush.wrap === 1 || brush.wrap === 3;
    return { def: this.out.def({ kind: 'linear', from, to, stops: brush.stops, reflect }) };
  }
  private fill(d: string, rule: Rule, fill: Paint): void {
    if (!d || ('a' in fill && fill.a === 0)) return;
    this.over('a' in fill && fill.a !== undefined);
    this.out.add({ k: 'path', d, rule, fill, ...this.clipped() });
  }
  /** `SourceCopy` writes transparent pixels over what is drawn; opaque ones are the same either way. */
  private over(translucent: boolean): void {
    if (this.copy && translucent && this.out.ops.length) unsupported('plus:copy');
  }
  private stroke(d: string, flags: number): void {
    const { pen } = this.get(flags, 'pen');
    if (!d || pen.color.a === 0) return;
    const m = this.matrix();
    let width: number;
    if (pen.unit === 0) width = pen.width * scaleOf(m);
    else {
      const per = { 1: 0, 2: 0, 3: 72, 4: 1, 5: 300, 6: 25.4 }[pen.unit];
      if (per === undefined) {
        unsupported('plus:unit');
        return;
      }
      width = pen.width * (per ? this.dpi[0] / per : 1) * scaleOf(this.toView);
    }
    width = Math.max(width, this.out.px);
    this.over(pen.color.a !== undefined);
    this.out.add({
      k: 'path',
      d,
      rule: 'nonzero',
      stroke: {
        paint: pen.color,
        width,
        cap: pen.cap,
        join: pen.join,
        miter: pen.miter,
        ...(pen.dash ? { dash: pen.dash.map((v) => v * width), dashOffset: pen.offset * width } : {}),
      },
      ...this.clipped(),
    });
  }
  private image(
    b: Bitmap,
    from: readonly [number, number, number, number],
    to: readonly (readonly [number, number])[],
  ): void {
    const [x, y, w, h] = from;
    if (!(w > 0 && h > 0)) {
      unsupported('plus:image');
      return;
    }
    const [o, r, d] = to as [[number, number], [number, number], [number, number]];
    // The source rectangle onto the corners; the whole picture is drawn, cut to them when only a part is shown.
    const unit: Matrix = [r[0] - o[0], r[1] - o[1], d[0] - o[0], d[1] - o[1], o[0], o[1]];
    const m = this.matrix();
    const place = mul(m, mul(unit, [b.w / w, 0, 0, b.h / h, -x / w, -y / h]));
    const part = x > 0.5 || y > 0.5 || x + w < b.w - 0.5 || y + h < b.h - 0.5;
    let clip = this.s.clip;
    if (part) {
      const a = areaOf(mul(m, unit), 0, 0, 1, 1);
      clip = clipTo(clip, a.d, 'nonzero', a.rect);
    }
    this.over('rgba' in b ? b.alpha : b.mime === 'image/png');
    this.out.add({ k: 'image', image: this.out.image(b), m: place, ...(clip ? { clip } : {}) });
  }

  // ── Clips ─────────────────────────────────────────────────────────────────────────────────────────────

  private clip(
    a: { d: string; rule: Rule; rect?: [number, number, number, number] } | 'all' | undefined,
    mode: number,
  ): void {
    const s = this.s;
    const none = {
      d: 'M0 0H0V0H0Z',
      rule: 'nonzero' as const,
      rect: [0, 0, 0, 0] as [number, number, number, number],
    };
    if (a === 'all') {
      if (mode === 0) s.clip = undefined;
      else if (mode !== 1) unsupported('plus:clip');
      return;
    }
    const c = a ?? none;
    if (mode === 0) s.clip = clipTo(undefined, c.d, c.rule, c.rect);
    else if (mode === 1) s.clip = clipTo(s.clip, c.d, c.rule, c.rect);
    else if (mode === 4) s.clip = clipTo(s.clip, everything() + c.d, 'evenodd');
    else unsupported('plus:clip');
  }
  /** A region of one area; 'all' of everything, undefined of nothing. */
  private areaOfRegion(
    r: Region,
  ): { d: string; rule: Rule; rect?: [number, number, number, number] } | 'all' | undefined {
    if (r.op === 'infinite') return 'all';
    if (r.op === 'empty') return undefined;
    if (r.op === 'path') return { d: this.figures(r.path), rule: 'evenodd' };
    if (r.op === 'rect') {
      const [x, y, w, h] = r.rect;
      return { ...areaOf(this.matrix(), x, y, x + w, y + h), rule: 'nonzero' };
    }
    if (r.op === 'and') {
      const [a, b] = [this.areaOfRegion(r.a), this.areaOfRegion(r.b)];
      if (a === 'all') return b;
      if (b === 'all') return a;
      if (!a || !b) return undefined;
      if (a.rect && b.rect) {
        const c = clipTo(clipTo(undefined, a.d, 'nonzero', a.rect), b.d, 'nonzero', b.rect);
        return { d: c.d, rule: 'nonzero', ...(c.rect ? { rect: c.rect } : {}) };
      }
    }
    return unsupported('plus:region');
  }

  // ── Text ──────────────────────────────────────────────────────────────────────────────────────────────

  private emSize(f: { size: number; unit: number }): number {
    if (f.unit === 0 || f.unit === 2) return f.size;
    const per = { 3: 72, 4: 1, 5: 300, 6: 25.4 }[f.unit];
    // Sizes in physical units are in the page's; a world unit is a pixel where the page says nothing else.
    return per ? (f.size * this.dpi[1]) / per / (this.page[3] || 1) : unsupported('plus:unit');
  }
  private textColor(flags: number, v: number): Color {
    const p = this.brush(flags, v);
    return 'def' in p ? unsupported('plus:text') : p;
  }
  private string(flags: number, b: Bytes): void {
    const color = this.textColor(flags, b.u32(0));
    const formatId = b.u32(4);
    const n = b.u32(8);
    const box = this.rect(b, 12, false);
    if (n > METAFILE_LIMITS.chars) unsupported('malformed');
    const t = b.sub(28, n * 2);
    let text = '';
    for (let i = 0; i < n; i++) text += String.fromCharCode(t.u16(i * 2));
    text = text.replace(/[\r\n]+$/, '');
    if (complexText(text) || /\p{Cc}/u.test(text)) unsupported('plus:text');
    if (!text) return;
    const { font } = this.get(flags, 'font');
    const format =
      this.objects.has(formatId & 255) && formatId < 64 ? this.get(formatId, 'format') : undefined;
    const size = this.emSize(font);
    // Right to left, vertical.
    if ((format?.flags ?? 0) & 3) unsupported('plus:text');
    // A line that may be wrapped: its width here is an estimate, a third over an average face's.
    if (box[2] > 0 && !((format?.flags ?? 0) & 0x1000) && text.length * size * 0.75 > box[2])
      unsupported('plus:wrap');
    this.budget.spend('chars', n);
    const [h, v] = [format?.h ?? 0, format?.v ?? 0];
    // GDI+ leaves a sixth of the em beside the text.
    const pad = h === 0 ? size / 6 : h === 2 ? -size / 6 : 0;
    const x = box[0] + (box[2] * h) / 2 + pad;
    const y = box[1] + (box[3] * v) / 2;
    if (v === 1) unsupported('plus:text');
    this.out.add({
      k: 'text',
      m: mul(this.matrix(), [1, 0, 0, 1, x, y]),
      text,
      family: font.family,
      generic: 'sans',
      size,
      bold: (font.style & 1) !== 0,
      italic: (font.style & 2) !== 0,
      ...(font.style & 4 ? { underline: true } : {}),
      ...(font.style & 8 ? { strike: true } : {}),
      h: h === 1 ? 'middle' : h === 2 ? 'end' : 'start',
      v: v === 2 ? 'bottom' : 'top',
      color,
      ...this.clipped(),
    });
  }
  private driverString(flags: number, b: Bytes): void {
    const color = this.textColor(flags, b.u32(0));
    const options = b.u32(4);
    const hasMatrix = b.u32(8) !== 0;
    const n = b.u32(12);
    // Glyph numbers mean nothing without the very font file.
    if (!(options & 1) || options & 2 || options & 4) unsupported('plus:glyphs');
    if (n > METAFILE_LIMITS.chars) unsupported('malformed');
    const { font } = this.get(flags, 'font');
    this.budget.spend('chars', n);
    const at = 16 + n * 2;
    const own = hasMatrix ? this.m6(b, at + n * 8) : IDENTITY;
    const m = this.matrix();
    const size = this.emSize(font);
    for (let i = 0; i < n; i++) {
      const c = String.fromCharCode(b.u16(16 + i * 2));
      if (complexText(c) || /[\p{Cc}\p{Cs}]/u.test(c)) unsupported('plus:text');
      this.out.add({
        k: 'text',
        m: mul(m, mul([1, 0, 0, 1, b.f32(at + i * 8), b.f32(at + i * 8 + 4)], own)),
        text: c,
        family: font.family,
        generic: 'sans',
        size,
        bold: (font.style & 1) !== 0,
        italic: (font.style & 2) !== 0,
        h: 'start',
        v: 'base',
        color,
        ...this.clipped(),
      });
    }
  }

  // ── Objects ───────────────────────────────────────────────────────────────────────────────────────────

  private object(flags: number, b: Bytes): void {
    if (flags & 0x8000 || this.part) {
      // Continued: each piece starts with the whole object's size.
      const more = (flags & 0x8000) !== 0;
      const p = this.part ?? { flags, total: b.u32(0), pieces: [], got: 0 };
      if ((p.flags & 0x7fff) !== (flags & 0x7fff) || p.total > METAFILE_LIMITS.bytes)
        unsupported('plus:object');
      const piece = more ? b.from(4).b : b.b;
      p.pieces.push(piece);
      p.got += piece.length;
      if (p.got < p.total && more) {
        this.part = p;
        return;
      }
      this.part = undefined;
      const all = new Uint8Array(p.got);
      let at = 0;
      for (const q of p.pieces) {
        all.set(q, at);
        at += q.length;
      }
      b = new Bytes(all);
    }
    const id = flags & 0xff;
    const kind = (flags >> 8) & 0x7f;
    this.objects.set(id, this.read(kind, b));
  }

  private read(kind: number, b: Bytes): PlusObject {
    switch (kind) {
      case 1:
        return { t: 'brush', brush: brushOf(b) };
      case 2:
        return { t: 'pen', pen: penOf(b) };
      case 3:
        return { t: 'path', path: this.pathOf(b) };
      case 4: {
        const at = { o: 8, left: 256 };
        return { t: 'region', region: this.regionOf(b, at, 0) };
      }
      case 5:
        return { t: 'image', image: this.imageOf(b) };
      case 6: {
        const n = b.u32(20);
        if (n > 256) unsupported('plus:font');
        let family = '';
        for (let i = 0; i < n; i++) family += String.fromCharCode(b.u16(24 + i * 2));
        return { t: 'font', font: { size: b.f32(4), unit: b.u32(8), style: b.i32(12), family } };
      }
      case 7: {
        const [h, v] = [b.u32(12), b.u32(16)];
        if (h > 2 || v > 2) unsupported('plus:format');
        return { t: 'format', flags: b.u32(4), h: h as 0 | 1 | 2, v: v as 0 | 1 | 2 };
      }
      case 8:
        return { t: 'attributes' };
      default:
        return unsupported(`plus:object${kind}`);
    }
  }

  private pathOf(b: Bytes): Figures {
    const n = b.u32(4);
    const flags = b.u32(8);
    // Run-length types and relative points: rare, and refused.
    if (flags & 0x1000) unsupported('plus:path');
    const pts = this.points(b, 12, n, flags & 0x4800);
    const at = 12 + n * (flags & 0x4000 ? 4 : 8);
    return { pts, types: b.sub(at, n).b };
  }
  private regionOf(b: Bytes, at: { o: number; left: number }, depth: number): Region {
    if (depth > 16 || --at.left < 0) unsupported('plus:region');
    const type = b.u32(at.o);
    at.o += 4;
    if (type === 0x10000002) return { op: 'empty' };
    if (type === 0x10000003) return { op: 'infinite' };
    if (type === 0x10000000) {
      const o = at.o;
      at.o += 16;
      return { op: 'rect', rect: [b.f32(o), b.f32(o + 4), b.f32(o + 8), b.f32(o + 12)] };
    }
    if (type === 0x10000001) {
      const n = b.u32(at.o);
      const path = this.pathOf(b.sub(at.o + 4, n));
      at.o += 4 + n;
      return { op: 'path', path };
    }
    if (type === 1 || type === 4) {
      const a = this.regionOf(b, at, depth + 1);
      return { op: type === 1 ? 'and' : 'exclude', a, b: this.regionOf(b, at, depth + 1) };
    }
    return unsupported('plus:region');
  }
  private imageOf(b: Bytes): Bitmap {
    if (b.u32(4) !== 1) return unsupported('plus:metafile');
    const [w, h, stride, format, type] = [b.i32(8), b.i32(12), b.i32(16), b.u32(20), b.u32(24)];
    const data = b.from(28);
    if (type === 1) return fileOf(data.b, this.budget);
    if (type !== 0 || !(w > 0 && h > 0 && w <= METAFILE_LIMITS.side && h <= METAFILE_LIMITS.side))
      return unsupported('plus:image');
    const kinds: Record<number, [bytes: number, alpha: boolean, pre: boolean]> = {
      137224: [3, false, false],
      139273: [4, false, false],
      2498570: [4, true, false],
      925707: [4, true, true],
    };
    const k = kinds[format];
    if (!k || stride < w * k[0]) return unsupported('plus:pixels');
    this.budget.spend('pixels', w * h);
    if (data.length < stride * (h - 1) + w * k[0]) unsupported('malformed');
    const rgba = new Uint8Array(w * h * 4);
    const src = data.b;
    let alpha = false;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * stride + x * k[0];
        const o = (y * w + x) * 4;
        const a = k[1] ? src[p + 3]! : 255;
        const f = k[2] && a && a < 255 ? 255 / a : 1;
        rgba[o] = Math.min(255, Math.round(src[p + 2]! * f));
        rgba[o + 1] = Math.min(255, Math.round(src[p + 1]! * f));
        rgba[o + 2] = Math.min(255, Math.round(src[p]! * f));
        rgba[o + 3] = a;
        if (a < 255) alpha = true;
      }
    return { w, h, rgba, alpha };
  }
}

function brushOf(b: Bytes): PlusBrush {
  const type = b.u32(4);
  if (type === 0) return { kind: 'solid', color: argb(b.u32(8)) };
  if (type !== 4) return unsupported(`plus:brush${type}`);
  const flags = b.u32(8);
  const wrap = b.i32(12);
  const rect: [number, number, number, number] = [b.f32(16), b.f32(20), b.f32(24), b.f32(28)];
  const [c0, c1] = [argb(b.u32(32)), argb(b.u32(36))];
  let at = 48;
  let m = IDENTITY;
  if (flags & 2) {
    m = [b.f32(at), b.f32(at + 4), b.f32(at + 8), b.f32(at + 12), b.f32(at + 16), b.f32(at + 20)];
    at += 24;
  }
  let stops: [number, Color][] = [
    [0, c0],
    [1, c1],
  ];
  if (flags & 4) {
    const n = b.u32(at);
    if (n < 2 || n > 256) unsupported('plus:gradient');
    stops = [];
    for (let i = 0; i < n; i++) stops.push([b.f32(at + 4 + i * 4), argb(b.u32(at + 4 + n * 4 + i * 4))]);
  } else if (flags & 8) {
    const n = b.u32(at);
    if (n < 2 || n > 256) unsupported('plus:gradient');
    stops = [];
    for (let i = 0; i < n; i++) {
      const f = b.f32(at + 4 + n * 4 + i * 4);
      const mix = (p: number, q: number) => Math.round(p + (q - p) * Math.min(1, Math.max(0, f)));
      const a = (c0.a ?? 1) + ((c1.a ?? 1) - (c0.a ?? 1)) * f;
      stops.push([
        b.f32(at + 4 + i * 4),
        {
          r: mix(c0.r, c1.r),
          g: mix(c0.g, c1.g),
          b: mix(c0.b, c1.b),
          ...(a < 1 ? { a: Math.max(0, a) } : {}),
        },
      ]);
    }
  } else if (flags & 0x10) unsupported('plus:gradient');
  return { kind: 'linear', rect, m, stops, wrap };
}

function penOf(b: Bytes): PlusPen {
  if (b.u32(4) !== 0) unsupported('plus:pen');
  const flags = b.u32(8);
  const pen: PlusPen = {
    color: { r: 0, g: 0, b: 0 },
    unit: b.u32(12),
    width: b.f32(16),
    cap: 'butt',
    join: 'miter',
    miter: 10,
    offset: 0,
  };
  let at = 20;
  const next = () => {
    at += 4;
    return at - 4;
  };
  // A transform of the pen's tip, a gradient of parallel lines, line ends of the file's own.
  if (flags & 1) unsupported('plus:pen');
  const capOf = (v: number): Stroke['cap'] =>
    v === 0 ? 'butt' : v === 1 ? 'square' : v === 2 ? 'round' : unsupported('plus:cap');
  const start = flags & 2 ? capOf(b.i32(next())) : 'butt';
  const end = flags & 4 ? capOf(b.i32(next())) : 'butt';
  if (start !== end) unsupported('plus:cap');
  pen.cap = start;
  if (flags & 8) {
    const j = b.i32(next());
    pen.join = j === 1 ? 'bevel' : j === 2 ? 'round' : 'miter';
  }
  if (flags & 0x10) pen.miter = Math.min(100, Math.max(1, b.f32(next())));
  let style = 0;
  if (flags & 0x20) style = b.i32(next());
  if (flags & 0x40) {
    const v = b.i32(next());
    if (v !== 0 && v !== 2) unsupported('plus:cap');
  }
  if (flags & 0x80) pen.offset = b.f32(next());
  if (flags & 0x100) {
    const n = b.u32(next());
    if (n < 1 || n > 64) unsupported('plus:pen');
    pen.dash = [];
    for (let i = 0; i < n; i++) pen.dash.push(Math.abs(b.f32(next())));
  } else if (style)
    pen.dash =
      { 1: [3, 1], 2: [1, 1], 3: [3, 1, 1, 1], 4: [3, 1, 1, 1, 1, 1] }[style] ?? unsupported('plus:pen');
  if (flags & 0x200) if (b.i32(next()) !== 0) unsupported('plus:pen');
  if (flags & (0x400 | 0x800 | 0x1000)) unsupported('plus:pen');
  // Its brush, an object of its own.
  const brush = brushOf(b.from(at));
  if (brush.kind !== 'solid') return unsupported('plus:pen');
  pen.color = brush.color;
  return pen;
}
