import type { Gradient, Rgba, TextStyle } from '@ordo/domain';
import type { Msg } from './proto.ts';

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };

/** proto3 writes no zeros: a colour without `alpha` is clear (hollow text), as one without `red` has none. */
export function colorOf(c: Msg | undefined): Rgba | undefined {
  if (!c) return undefined;
  const unit = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  const ch = (v: unknown) => Math.round(unit(v) * 255);
  return { r: ch(c.red), g: ch(c.green), b: ch(c.blue), a: unit(c.alpha) };
}

/**
 * A backdrop's colour (a slide's own, the presentation's or a stage layout's): see-through without an `alpha`, as any
 * other, and black where there is no colour at all. That it is see-through is inferred (design/20 "Missing values").
 */
export function backdropColorOf(c: Msg | undefined): Rgba {
  return colorOf(c) ?? BLACK;
}

/**
 * A drop shadow of a text, shape or picture. Its angle turns clockwise from the right on a canvas with y
 * down (315 falls to the upper right), unlike a rotation or a gradient's angle, and it does not turn with the
 * element. ProPresenter moves it by whole pixels. Fields left out are 0, as proto3 writes them.
 */
export function shadowOf(sh: Msg | undefined, scale: number): TextStyle['shadow'] {
  if (!sh?.enable) return undefined;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const angle = (num(sh.angle) * Math.PI) / 180;
  const off = num(sh.offset) * scale;
  const color = colorOf(sh.color) ?? BLACK;
  const a = color.a * Math.max(0, Math.min(1, num(sh.opacity)));
  if (!(a > 0)) return undefined;
  return {
    dx: Math.round(Math.cos(angle) * off) || 0,
    dy: Math.round(Math.sin(angle) * off) || 0,
    blur: num(sh.radius) * scale,
    color: { ...color, a },
  };
}

/**
 * A text outline of `pct` percent of the size on each side of the glyph's edge (the stroke's sign says only
 * whether the glyphs are filled, which their colour says too), mitred and part of what casts the text's shadow.
 */
export function outlineFrom(pct: number, sizePx: number, color: Rgba | undefined): TextStyle['outline'] {
  const width = Math.round((Math.abs(pct) / 100) * sizePx * 100) / 100;
  return width > 0 ? { width, color: color ?? BLACK, join: 'miter', cast: true } : undefined;
}

/** The colour halfway along a gradient, for text that can only take one. */
export function middleColor(g: Gradient): Rgba {
  const at = g.stops.findIndex((s) => s.at >= 0.5);
  const b = g.stops[at] ?? g.stops[g.stops.length - 1]!;
  const a = g.stops[at - 1] ?? b;
  const t = b.at > a.at ? (0.5 - a.at) / (b.at - a.at) : 0;
  const mix = (x: number, y: number) => x + (y - x) * t;
  return {
    r: Math.round(mix(a.color.r, b.color.r)),
    g: Math.round(mix(a.color.g, b.color.g)),
    b: Math.round(mix(a.color.b, b.color.b)),
    a: mix(a.color.a, b.color.a),
  };
}

export function sameColor(a: Rgba | undefined, b: Rgba | undefined): boolean {
  if (!a || !b) return a === b;
  return a.r === b.r && a.g === b.g && a.b === b.b && Math.abs(a.a - b.a) < 0.001;
}

export function gradientFrom(g: Msg | undefined): Gradient | undefined {
  if (!g) return undefined;
  const rawStops = (g.stops ?? []) as Msg[];
  if (!rawStops.length) return undefined;
  const proAngle = typeof g.angle === 'number' ? g.angle : 0;
  const angle = (360 - (proAngle % 360) + 360) % 360;
  const isRadial = g.type === 'TYPE_RADIAL' || g.type === 'GRADIENT_TYPE_RADIAL' || g.type === 1;
  const kind: 'linear' | 'radial' = isRadial ? 'radial' : 'linear';

  const mapped = rawStops.map((s, idx) => {
    const rawPos =
      typeof s.position === 'number' ? s.position : typeof s.location === 'number' ? s.location : undefined;
    const at =
      rawPos !== undefined && (rawPos > 0 || (idx === 0 && rawStops.length > 1))
        ? Math.max(0, Math.min(1, rawPos))
        : idx / Math.max(1, rawStops.length - 1);
    return {
      at: Math.round(at * 1000) / 1000,
      color: colorOf(s.color) ?? BLACK,
    };
  });
  mapped.sort((a, b) => a.at - b.at);
  if (mapped.length === 1) {
    mapped.push({ at: 1, color: mapped[0]!.color });
  }
  const stops = mapped.slice(0, 16);
  if (stops.length < 2) return undefined;
  return {
    kind,
    angle,
    stops,
  };
}
