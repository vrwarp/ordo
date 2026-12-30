/** How the text of a shape is drawn: its box, paragraphs, bullets and runs. */
import { child, firstChild, num, path, type XNode } from '@ordo/pptx-scene/xml.ts';
import {
  type BodyStyle,
  EMU_PER_PT,
  type Numbering,
  type ParaCtx,
  type ParaStyle,
  type PartCtx,
  type RunStyle,
  type ShapeCtx,
  type Spacing,
  type TextShadow,
} from './types.ts';
import {
  FILLS,
  findLayoutPh,
  findMasterPh,
  inheritedOf,
  masterType,
  paraChain,
  resolveFace,
  typeface,
} from './inherit.ts';
import { colorOf, shadowOf } from './color.ts';

/** Preset shapes whose text area is the whole shape, as pptx-preview draws them. */
const FULL_TEXT_AREA = new Set([
  'rect',
  'roundRect',
  'snip1Rect',
  'snip2SameRect',
  'round1Rect',
  'round2SameRect',
]);

export const EMU_INSET_LR = 91_440;
export const EMU_INSET_TB = 45_720;

/**
 * `a:spcBef` / `a:spcAft`: the nearest one decides, so an explicit zero overrides an inherited value. A
 * percentage is a share of the font size (LibreOffice's reading; PowerPoint's may be of the line).
 */
function spacing(nodes: XNode[], name: string): Spacing | undefined {
  const s = nodes.map((n) => child(n, name)).find((x) => x);
  if (!s) return undefined;
  const pts = num(child(s, 'a:spcPts')?.attrs.val);
  if (pts !== undefined) return { pt: Math.max(0, Math.min(1584, pts / 100)) };
  const pct = num(child(s, 'a:spcPct')?.attrs.val);
  if (pct !== undefined) return { em: Math.max(0, Math.min(1_320_000, pct)) / 100_000 };
  return undefined;
}

const ALIGNS = new Set(['l', 'ctr', 'r', 'just', 'dist', 'justLow', 'thaiDist']);

export function paraStyle(part: PartCtx, shape: ShapeCtx, para: ParaCtx): ParaStyle {
  const st: ParaStyle = {};
  const nodes = paraChain(part, shape, para);
  const algn = nodes.map((n) => n.attrs.algn).find((a) => a !== undefined && ALIGNS.has(a));
  st.align = (algn ?? 'l') as NonNullable<ParaStyle['align']>;
  const bef = spacing(nodes, 'a:spcBef');
  if (bef) st.spcBef = bef;
  const aft = spacing(nodes, 'a:spcAft');
  if (aft) st.spcAft = aft;
  const ln = nodes.map((n) => child(n, 'a:lnSpc')).find((x) => x);
  const pts = num(child(ln, 'a:spcPts')?.attrs.val);
  if (pts !== undefined) {
    st.lnSpcPt = Math.max(0, Math.min(1584, pts / 100));
    return st;
  }
  const pct = num(child(ln, 'a:spcPct')?.attrs.val);
  if (pct !== undefined) st.lnSpcPct = Math.max(0, Math.min(1_320_000, pct));
  return st;
}

export const BULLET_COLORS = ['a:buClr', 'a:buClrTx'] as const;

const BULLETS = ['a:buNone', 'a:buChar', 'a:buAutoNum', 'a:buBlip'] as const;

/** Whether a paragraph has any text (an empty one draws no bullet and does not count in a numbering). */
export function hasText(p: XNode): boolean {
  return p.children.some(
    (r) => (r.name === 'a:r' || r.name === 'a:fld') && (child(r, 'a:t')?.children.length ?? 0) > 0,
  );
}

/**
 * A paragraph's bullet: the nearest bullet setting along its chain decides. Automatic numbers continue
 * from the box's previous numbered paragraph of the same level and format; a paragraph of that level
 * without one, or a shallower one, ends the sequence.
 */
export function bulletOf(
  chain: XNode[],
  lvl: number,
  text: boolean,
  numbering: Numbering | undefined,
): ParaStyle['bullet'] {
  if (!text) return undefined;
  let b: XNode | undefined;
  for (const n of chain) {
    b = firstChild(n, BULLETS);
    if (b) break;
  }
  if (numbering) numbering.length = Math.min(numbering.length, lvl + 1);
  if (!b || b.name === 'a:buNone') {
    if (numbering) numbering[lvl] = undefined;
    return { none: true };
  }
  if (b.name !== 'a:buAutoNum') {
    if (numbering) numbering[lvl] = undefined;
    return { char: true };
  }
  const type = b.attrs.type ?? 'arabicPeriod';
  const start = Math.max(1, Math.min(32_767, num(b.attrs.startAt) ?? 1));
  const key = `${type}:${start}`;
  const prev = numbering?.[lvl];
  const n = prev && prev.key === key ? prev.n + 1 : start;
  if (numbering) numbering[lvl] = { key, n };
  return { num: autoNumber(type, n) };
}

/** The label of automatic number `n` in an OOXML format (`ST_TextAutonumberScheme`). */
export function autoNumber(type: string, n: number): string {
  const m = /^(arabic|romanUc|romanLc|alphaUc|alphaLc)(Period|ParenR|ParenBoth|Plain|Minus)$/.exec(type);
  if (!m) {
    if (type === 'circleNumDbPlain' || type === 'circleNumWdBlackPlain' || type === 'circleNumWdWhitePlain')
      return n >= 1 && n <= 20 ? String.fromCodePoint(0x2460 + n - 1) : String(n);
    return `${n}.`;
  }
  const [, kind, punct] = m;
  let v: string;
  if (kind === 'arabic') v = String(n);
  else if (kind!.startsWith('roman')) {
    v = roman(n);
    if (kind === 'romanLc') v = v.toLowerCase();
  } else {
    // a..z, then aa..zz, then aaa...: the letter repeated, as PowerPoint and LibreOffice count.
    const letter = String.fromCharCode(97 + ((n - 1) % 26));
    v = letter.repeat(Math.floor((n - 1) / 26) + 1);
    if (kind === 'alphaUc') v = v.toUpperCase();
  }
  switch (punct) {
    case 'Period':
      return `${v}.`;
    case 'ParenR':
      return `${v})`;
    case 'ParenBoth':
      return `(${v})`;
    case 'Minus':
      return `- ${v} -`;
    default:
      return v;
  }
}

function roman(n: number): string {
  if (n < 1 || n > 3999) return String(n);
  const table: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let out = '';
  for (const [v, s] of table)
    while (n >= v) {
      out += s;
      n -= v;
    }
  return out;
}

const FIT = ['a:normAutofit', 'a:spAutoFit', 'a:noAutofit'] as const;

/** Margins of a text box: its own `a:bodyPr`, then the layout's and master's placeholder, then defaults. */
export function bodyStyle(part: PartCtx, shape: ShapeCtx, bodyPr: XNode | undefined): BodyStyle {
  const nodes: XNode[] = [];
  if (bodyPr) nodes.push(bodyPr);
  const ph = shape.ph;
  if (ph && part.kind === 'slide') {
    const l = findLayoutPh(part.layout, ph)?.bodyPr;
    if (l) nodes.push(l);
  }
  if (ph && part.kind !== 'master') {
    const m = findMasterPh(part.master, ph.type)?.bodyPr;
    if (m) nodes.push(m);
  }
  const inset = (attr: string, dflt: number) => {
    for (const n of nodes) {
      const v = num(n.attrs[attr]);
      if (v !== undefined) return Math.max(0, v) / EMU_PER_PT;
    }
    return dflt / EMU_PER_PT;
  };
  const anchorAttr = nodes.map((n) => n.attrs.anchor).find((a) => a !== undefined);
  // The size: the shape's own transform, else its layout's, else its master's placeholder's.
  let xfrm = shape.xfrm;
  if (!xfrm && ph && part.kind === 'slide') xfrm = findLayoutPh(part.layout, ph)?.xfrm;
  if (!xfrm && ph && part.kind !== 'master') xfrm = findMasterPh(part.master, ph.type)?.xfrm;
  const ext = child(xfrm, 'a:ext');
  const cx = num(ext?.attrs.cx);
  const cy = num(ext?.attrs.cy);
  const vert = nodes.map((n) => n.attrs.vert).find((v) => v !== undefined);
  const size =
    !shape.grouped && cx !== undefined && cy !== undefined && cx > 0 && cy > 0 && (!vert || vert === 'horz')
      ? { w: cx / EMU_PER_PT, h: cy / EMU_PER_PT }
      : undefined;
  const anchor = anchorAttr === 'ctr' || anchorAttr === 'b' ? anchorAttr : 't';
  const wrap = nodes.map((n) => n.attrs.wrap).find((v) => v !== undefined);
  // The nearest body that says how text fits decides; the stored scale is only ever on the shape itself.
  const fit = nodes.map((n) => firstChild(n, FIT)).find((c) => c);
  const fraction = (v: string | undefined, dflt: number) =>
    Math.max(0, Math.min(1, (num(v) ?? dflt) / 100_000));
  const autofit =
    fit?.name === 'a:normAutofit'
      ? {
          fontScale: fraction(fit.attrs.fontScale, 100_000),
          lnSpcReduction: fraction(fit.attrs.lnSpcReduction, 0),
        }
      : undefined;
  return {
    insets: [
      inset('lIns', EMU_INSET_LR),
      inset('tIns', EMU_INSET_TB),
      inset('rIns', EMU_INSET_LR),
      inset('bIns', EMU_INSET_TB),
    ],
    anchor,
    paras: [],
    ...(autofit ? { autofit } : {}),
    ...(size ? { size } : {}),
    ...(vert && vert !== 'horz' ? { vertical: true } : {}),
    ...(wrap === 'none' ? { nowrap: true } : {}),
    ...(shape.prst && !FULL_TEXT_AREA.has(shape.prst) ? { shaped: true } : {}),
  };
}

/** A run's style: its own properties (`rPr`), then what its paragraph's chain gives it. */
export function runStyle(part: PartCtx, shape: ShapeCtx, para: ParaCtx, rPr: XNode | undefined): RunStyle {
  const inh = inheritedOf(part, shape, para);
  const theme = part.master?.theme;
  const st: RunStyle = {};
  // No typeface anywhere: PowerPoint uses the theme's heading font for titles, its body font otherwise.
  const theme0 = shape.ph && masterType(shape.ph.type) === 'title' ? '+mj' : '+mn';
  const latin = resolveFace(typeface(child(rPr, 'a:latin')) ?? inh.latin ?? `${theme0}-lt`, theme);
  if (latin) st.latin = latin;
  const ea = resolveFace(typeface(child(rPr, 'a:ea')) ?? inh.ea ?? `${theme0}-ea`, theme);
  if (ea) st.ea = ea;
  const sz = num(rPr?.attrs.sz ?? inh.sz);
  st.size = Math.max(1, Math.min(4000, (sz ?? 1800) / 100));
  const spc = num(rPr?.attrs.spc ?? inh.spc);
  if (spc) st.spc = Math.max(-4000, Math.min(4000, spc)) / 100;
  const baseline = num(rPr?.attrs.baseline ?? inh.baseline);
  if (baseline) st.baseline = Math.max(-100_000, Math.min(100_000, baseline));
  // The run's own text shadow, then the shadow an unfilled shape casts with its text.
  const own = child(rPr, 'a:effectLst');
  const shadows = [own ? shadowOf(child(own, 'a:outerShdw'), part, undefined) : undefined, shape.shadow];
  const list = shadows.filter((x): x is TextShadow => x !== undefined);
  if (list.length) st.shadows = list;
  // The run's own fill decides (a solid fill or none overrides an inherited gradient).
  const ownFill = firstChild(rPr, FILLS);
  const fill = ownFill ?? inh.fill;
  if (fill?.name === 'a:gradFill') {
    const gradient = gradientOf(fill, part);
    if (gradient) st.gradient = gradient;
  }
  // A colour from the shape's own list style (or its placeholders'): pptx-preview reads the master's text
  // styles but not these, and draws such text black.
  if (!ownFill && inh.localFill && fill?.name === 'a:solidFill') {
    const color = colorOf(fill, part);
    if (color) st.color = color;
  }
  if (fill?.name === 'a:noFill') {
    // PowerPoint's default text outline is 0.75 pt; an outline without a solid fill is not drawn.
    const ln = child(rPr, 'a:ln') ?? inh.ln;
    const color = colorOf(child(ln, 'a:solidFill'), part);
    const width = Math.max(0, Math.min(100, (num(ln?.attrs.w) ?? 9525) / EMU_PER_PT));
    st.hollow = color ? { width: Math.round(width * 100) / 100, color } : { width: 0 };
  }
  return st;
}

/**
 * A DrawingML gradient as a CSS one. Linear (`a:lin ang`: degrees clockwise from left-to-right, CSS's 0
 * is bottom-to-top); path gradients (`a:path`: circle, rect, shape) radiate from the centre of
 * `a:fillToRect`, stop 0 at the centre, and are drawn as radial gradients. Undefined when no stop has a
 * colour.
 */
function gradientOf(grad: XNode, part: PartCtx): string | undefined {
  const stops: [number, string][] = [];
  for (const gs of child(grad, 'a:gsLst')?.children ?? []) {
    if (gs.name !== 'a:gs' || stops.length >= 16) continue;
    const color = colorOf(gs, part);
    const pos = num(gs.attrs.pos);
    if (color && pos !== undefined) stops.push([Math.max(0, Math.min(100, pos / 1000)), color]);
  }
  if (!stops.length) return undefined;
  stops.sort((a, b) => a[0] - b[0]);
  if (stops.length === 1) stops.push([100, stops[0]![1]]);
  const list = stops.map(([pos, c]) => `${c} ${Math.round(pos * 100) / 100}%`).join(', ');
  const path = child(grad, 'a:path');
  if (path) {
    const r = child(path, 'a:fillToRect');
    const f = (v: string | undefined) => Math.max(-100, Math.min(100, (num(v) ?? 0) / 1000));
    const cx = (f(r?.attrs.l) + (100 - f(r?.attrs.r))) / 2;
    const cy = (f(r?.attrs.t) + (100 - f(r?.attrs.b))) / 2;
    const shape = path.attrs.path === 'circle' ? 'circle' : 'ellipse';
    const at = `${Math.round(cx * 100) / 100}% ${Math.round(cy * 100) / 100}%`;
    return `radial-gradient(${shape} farthest-corner at ${at}, ${list})`;
  }
  const ang = ((num(child(grad, 'a:lin')?.attrs.ang) ?? 0) / 60_000) % 360;
  return `linear-gradient(${Math.round((ang + 90) * 100) / 100}deg, ${list})`;
}
