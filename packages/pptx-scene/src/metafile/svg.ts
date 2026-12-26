/**
 * A display list as an SVG document: paths, bitmaps as PNG or JPEG data, words as outlines (`glyphs.ts`). Everything in
 * it is written here from numbers; the only text of the file's own is a word no face draws, escaped. No script, no
 * link, no reference outside the document.
 */
import { recolorRaster } from '../bake.ts';
import { substituteOf } from '../fontmap.ts';
import {
  apply,
  type Clip,
  type Color,
  type Def,
  type Display,
  type Matrix,
  mul,
  n1,
  type Op,
  type Paint,
  type TextOp,
} from './display.ts';
import { type OutlineFace, type OutlineSource, WEBDINGS } from './glyphs.ts';
import type { Recolor } from '../ir.ts';
import { METAFILE_LIMITS, unsupported } from './limits.ts';
import { base64, pngOf } from './png.ts';

/** Faces where a family is not in the library, by its kind, and for characters it lacks. */
const GENERIC = { sans: 'Liberation Sans', serif: 'Liberation Serif', mono: 'Liberation Mono' } as const;
const LAST = ['Noto Sans', 'DejaVu Sans'];
/** Windows's cell measures of the usual faces, where no face file is at hand. */
const CELL = { sans: [0.905, 0.212], serif: [0.891, 0.216], mono: [0.833, 0.3] } as const;

const hex = (c: Color) =>
  `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
/** A share, to three places. */
const n3 = (v: number) => String(Math.round(v * 1000) / 1000);
/** A matrix's own numbers: four of the scale can be small beside a bitmap's pixels. */
const n6 = (v: number) => (Number.isFinite(v) ? String(Number(v.toPrecision(7))) : unsupported('range'));
const matrix = (m: Matrix) => `matrix(${m.map(n6).join(' ')})`;

export function escapeText(s: string): string {
  return (
    s
      // XML has no control characters or lone surrogates.
      .replace(/[\p{Cc}\p{Cs}\ufffe\uffff]/gu, ' ')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  );
}

/** The document, `long` pixels on its longer side. */
export async function svgOf(p: Display, fonts: OutlineSource | undefined, long: number): Promise<string> {
  const files: string[] = [];
  for (const b of p.images) {
    const data =
      'rgba' in b
        ? `data:image/png;base64,${base64(await pngOf(b))}`
        : `data:${b.mime};base64,${base64(b.file)}`;
    files.push(data);
    if (files.reduce((s, f) => s + f.length, 0) > METAFILE_LIMITS.svgBytes) unsupported('size:svg');
  }
  const defs: string[] = [];
  p.defs.forEach((d, i) => {
    defs.push(defOf(d, i, files));
  });
  const clips = new Map<Clip, string>();
  const byShape = new Map<string, string>();
  const clipId = (c: Clip): string => {
    let id = clips.get(c);
    if (id === undefined) {
      const parent = c.parent ? ` clip-path="url(#${clipId(c.parent)})"` : '';
      const shape = `${parent}><path d="${c.d}"${c.rule === 'evenodd' ? ' clip-rule="evenodd"' : ''}/></clipPath>`;
      id = byShape.get(shape);
      if (id === undefined) {
        id = `c${byShape.size}`;
        byShape.set(shape, id);
        defs.push(`<clipPath id="${id}"${shape}`);
      }
      clips.set(c, id);
    }
    return id;
  };
  const words = new Words(fonts);
  const body: string[] = [];
  let open: string | undefined;
  for (const op of p.ops) {
    const id = op.clip ? clipId(op.clip) : undefined;
    if (id !== open) {
      if (open !== undefined) body.push('</g>');
      if (id !== undefined) body.push(`<g clip-path="url(#${id})">`);
      open = id;
    }
    body.push(opOf(op, p, files, words));
  }
  if (open !== undefined) body.push('</g>');
  const svg = `${header(p, long)}${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body.join('')}</svg>`;
  if (svg.length > METAFILE_LIMITS.svgBytes) unsupported('size:svg');
  return svg;
}

function header(p: { w: number; h: number }, long: number): string {
  const k = long / Math.max(p.w, p.h);
  const side = (v: number) => Math.max(1, Math.round(v * k));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${side(p.w)}" height="${side(p.h)}" viewBox="0 0 ${n1(p.w)} ${n1(p.h)}">`;
}

/** The size the document asks to be drawn at, set anew. Only a document written here has this head. */
export function metafileSvgAt(svg: string, long: number): string {
  const m = /^<svg xmlns="[^"]*" width="\d+" height="\d+" viewBox="0 0 ([\d.]+) ([\d.]+)">/.exec(
    svg.slice(0, 300),
  );
  return m ? header({ w: Number(m[1]), h: Number(m[2]) }, long) + svg.slice(m[0].length) : svg;
}

/**
 * A document written here with a blip's colour effects applied to each of its colours, as a bake applies them to each
 * pixel (`bake.ts`). For one without bitmaps (`MetafileKind` 'vector').
 */
export function recolorSvg(svg: string, effects: readonly Recolor[]): string {
  const made = new Map<string, string>();
  return svg.replace(/="#([0-9a-f]{6})"/g, (_, from: string) => {
    let to = made.get(from);
    if (to === undefined) {
      const v = Number.parseInt(from, 16);
      const data = new Uint8Array([v >> 16, (v >> 8) & 255, v & 255, 255]);
      recolorRaster({ width: 1, height: 1, data }, effects, 0);
      // The alpha a colour is changed to follows it, and is left out while opaque.
      to = [...(data[3] === 255 ? data.subarray(0, 3) : data)]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      made.set(from, to);
    }
    return `="#${to}"`;
  });
}

function defOf(d: Def, i: number, files: readonly string[]): string {
  const id = `d${i}`;
  if (d.kind === 'linear') {
    const stops = d.stops
      .map(
        ([at, c]) =>
          `<stop offset="${n3(at)}" stop-color="${hex(c)}"${c.a !== undefined ? ` stop-opacity="${n3(c.a)}"` : ''}/>`,
      )
      .join('');
    return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n1(d.from[0])}" y1="${n1(d.from[1])}" x2="${n1(d.to[0])}" y2="${n1(d.to[1])}"${d.reflect ? ' spreadMethod="reflect"' : ''}>${stops}</linearGradient>`;
  }
  if (d.kind === 'tile')
    return `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${d.w}" height="${d.h}" patternTransform="${matrix(d.m)}"><image width="${d.w}" height="${d.h}" style="image-rendering:pixelated" href="${files[d.image]}"/></pattern>`;
  const lines = ['M0 4H8', 'M4 0V8', 'M-1 -1L9 9M-1 7L1 9M7 -1L9 1', 'M-1 9L9 -1M-1 1L1 -1M7 9L9 7'];
  const s = d.style;
  const path = s < 4 ? lines[s] : s === 4 ? lines[0]! + lines[1]! : lines[2]! + lines[3]!;
  return `<pattern id="${id}" patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="scale(${n6(d.px)})">${
    d.back ? `<path d="M0 0H8V8H0Z" fill="${hex(d.back)}"/>` : ''
  }<path d="${path}" stroke="${hex(d.color)}"/></pattern>`;
}

function paint(name: 'fill' | 'stroke', p: Paint): string {
  if ('def' in p) return ` ${name}="url(#d${p.def})"`;
  return ` ${name}="${hex(p)}"${p.a !== undefined ? ` ${name}-opacity="${n3(p.a)}"` : ''}`;
}

function opOf(op: Op, p: Display, files: readonly string[], words: Words): string {
  if (op.k === 'image') {
    const b = p.images[op.image]!;
    return `<image width="${b.w}" height="${b.h}" preserveAspectRatio="none" transform="${matrix(mul(op.m, [1 / b.w, 0, 0, 1 / b.h, 0, 0]))}"${
      op.alpha !== undefined ? ` opacity="${n3(op.alpha)}"` : ''
    } href="${files[op.image]}"/>`;
  }
  if (op.k === 'text') return words.draw(op);
  const s = op.stroke;
  let a = op.fill ? paint('fill', op.fill) : ' fill="none"';
  if (op.fill && op.rule === 'evenodd') a += ' fill-rule="evenodd"';
  if (s) {
    a += `${paint('stroke', s.paint)} stroke-width="${n1(s.width)}"`;
    if (s.cap !== 'butt') a += ` stroke-linecap="${s.cap}"`;
    if (s.join !== 'miter') a += ` stroke-linejoin="${s.join}"`;
    else if (s.miter !== undefined) a += ` stroke-miterlimit="${n3(s.miter)}"`;
    if (s.dash?.length)
      a += ` stroke-dasharray="${s.dash.map(n1).join(' ')}"${s.dashOffset ? ` stroke-dashoffset="${n1(s.dashOffset)}"` : ''}`;
  }
  return `<path d="${op.d}"${a}/>`;
}

class Words {
  private readonly fonts: OutlineSource | undefined;
  private left = METAFILE_LIMITS.glyphPoints;
  constructor(fonts: OutlineSource | undefined) {
    this.fonts = fonts;
  }

  private faces(op: TextOp): OutlineFace[] {
    const out: OutlineFace[] = op.family.trim().toLowerCase() === 'webdings' ? [WEBDINGS] : [];
    if (!this.fonts) return out;
    const names = [op.family, substituteOf(op.family), GENERIC[op.generic], ...LAST];
    for (const name of new Set(names)) {
      const f = name && this.fonts(name, op.bold, op.italic);
      if (f) out.push(f);
    }
    return out;
  }

  draw(op: TextOp): string {
    const faces = this.faces(op);
    const first = faces[0];
    const cell = CELL[op.generic];
    const [asc, desc] = first ? [first.ascent, first.descent] : cell;
    const em = op.cell ? op.size / (asc + desc) : op.size;
    if (!(em > 0)) return '';
    const chars = [...op.text];
    const of = chars.map((c) => {
      const cp = c.codePointAt(0)!;
      return faces.find((f) => f.advance(cp) !== undefined);
    });
    // Where each character starts: the file's own places, else the face's widths.
    const stretch = op.width && first ? Math.min(4, Math.max(0.25, op.width / (first.average * em))) : 1;
    const xs: number[] = [0];
    let unit = 0;
    let known = true;
    chars.forEach((c, i) => {
      unit += c.length;
      if (op.xs) xs.push(op.xs[unit] ?? xs[i]!);
      else {
        const w = of[i]?.advance(c.codePointAt(0)!);
        if (w === undefined) known = false;
        xs.push(
          xs[i]! + (w ?? 0.5) * em * stretch + (op.spacing ?? 0) + (c === ' ' ? (op.wordSpacing ?? 0) : 0),
        );
      }
    });
    const width = xs[chars.length]!;
    const dx = op.h === 'middle' ? -width / 2 : op.h === 'end' ? -width : 0;
    const base = op.v === 'top' ? asc * em : op.v === 'bottom' ? -desc * em : 0;
    const box = (x0: number, y0: number, x1: number, y1: number, c: Color) => {
      const at = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ].map(([x, y]) => apply(op.m, x!, y!));
      return `<path d="${at.map((q, i) => `${i ? 'L' : 'M'}${n1(q[0])} ${n1(q[1])}`).join('')}Z"${paint('fill', c)}/>`;
    };
    let out = '';
    if (op.back) out += box(dx, base - asc * em, dx + width, base + desc * em, op.back);
    const d = known || op.xs ? this.outlines(op, chars, of, xs, dx, base, em, stretch) : undefined;
    if (d !== undefined) out += d && `<path d="${d}"${paint('fill', op.color)}/>`;
    else out += this.written(op, chars, xs, dx, base, em);
    if (op.underline) out += box(dx, base + 0.075 * em, dx + width, base + 0.14 * em, op.color);
    if (op.strike) out += box(dx, base - 0.28 * em, dx + width, base - 0.22 * em, op.color);
    return out;
  }

  /** The words' outlines in the picture's units, or undefined when a character has none. */
  private outlines(
    op: TextOp,
    chars: readonly string[],
    of: readonly (OutlineFace | undefined)[],
    xs: readonly number[],
    dx: number,
    base: number,
    em: number,
    stretch: number,
  ): string | undefined {
    let d = '';
    for (let i = 0; i < chars.length; i++) {
      const cp = chars[i]!.codePointAt(0)!;
      if (/[\s\p{Cc}]/u.test(chars[i]!)) continue;
      const o = of[i]?.outline(cp);
      if (!o || (this.left -= o.length) < 0) return undefined;
      const x0 = xs[i]! + dx;
      const at = (x: number, y: number) => {
        const q = apply(op.m, x0 + x * em * stretch, base - y * em);
        return `${n1(q[0])} ${n1(q[1])}`;
      };
      for (const c of o)
        d +=
          c[0] === 'Z'
            ? 'Z'
            : c[0] === 'Q'
              ? `Q${at(c[1], c[2])} ${at(c[3], c[4])}`
              : `${c[0]}${at(c[1], c[2])}`;
    }
    return d;
  }

  /** The words as text, in the computer's own face for the family. */
  private written(
    op: TextOp,
    chars: readonly string[],
    xs: readonly number[],
    dx: number,
    base: number,
    em: number,
  ): string {
    const text = chars.join('');
    if (!text.trim()) return '';
    const list = [op.family, substituteOf(op.family), GENERIC[op.generic]]
      .filter((f): f is string => !!f)
      .map((f) => `'${f.replace(/['"\\<>&]/g, '').slice(0, 100)}'`);
    list.push(op.generic === 'mono' ? 'monospace' : op.generic === 'serif' ? 'serif' : 'sans-serif');
    // Its own widths decide where a line without places starts.
    const anchor = op.xs || op.h === 'start' ? '' : ` text-anchor="${op.h}"`;
    const x = op.xs
      ? xs
          .slice(0, chars.length)
          .map((v) => n3(v + dx))
          .join(' ')
      : '0';
    return `<text xml:space="preserve" transform="${matrix(op.m)}" x="${x}" y="${n3(base)}" font-family="${[...new Set(list)].join(',')}" font-size="${n3(em)}"${
      op.bold ? ' font-weight="700"' : ''
    }${op.italic ? ' font-style="italic"' : ''}${anchor}${paint('fill', op.color)}>${escapeText(text)}</text>`;
  }
}
