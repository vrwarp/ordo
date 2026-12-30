/** What a shape takes from its layout, its master and the theme. */
import { child, children, firstChild, num, path, type XNode } from '@ordo/pptx-scene/xml.ts';
import type {
  Inherited,
  Layout,
  Master,
  ParaCtx,
  PartCtx,
  Placeholder,
  Placeholders,
  ShapeCtx,
  Theme,
} from './types.ts';
import { shadowOf } from './color.ts';

export function readTheme(root: XNode | undefined): Theme {
  const els = child(root, 'a:themeElements');
  const font = (n: XNode | undefined) => ({
    latin: typeface(child(n, 'a:latin')),
    ea: typeface(child(n, 'a:ea')),
  });
  const colors: Record<string, string> = {};
  for (const c of path(els, 'a:clrScheme')?.children ?? []) {
    if (c.name === '#text') continue;
    const srgb = child(c, 'a:srgbClr')?.attrs.val ?? child(c, 'a:sysClr')?.attrs.lastClr;
    if (srgb && /^[0-9a-f]{6}$/i.test(srgb)) colors[c.name.replace(/^a:/, '')] = srgb.toUpperCase();
  }
  return {
    major: font(path(els, 'a:fontScheme', 'a:majorFont')),
    minor: font(path(els, 'a:fontScheme', 'a:minorFont')),
    colors,
    effects: children(path(els, 'a:fmtScheme', 'a:effectStyleLst'), 'a:effectStyle'),
  };
}

export function typeface(n: XNode | undefined): string | undefined {
  const t = n?.attrs.typeface?.trim();
  return t ? t : undefined;
}

/**
 * Placeholders of a layout or master tree (groups included), indexed once: every run of a slide looks its
 * placeholder up, and a layout can hold tens of thousands of them.
 */
export function placeholdersOf(root: XNode | undefined): Placeholders {
  const out: Placeholders = { byIdx: new Map(), byType: new Map(), byMasterType: new Map() };
  const visit = (n: XNode | undefined) => {
    if (!n) return;
    for (const c of n.children) {
      if (c.name === 'p:sp') {
        const ph = path(c, 'p:nvSpPr', 'p:nvPr', 'p:ph');
        if (!ph) continue;
        const p: Placeholder = {
          type: ph.attrs.type ?? 'obj',
          idx: ph.attrs.idx,
          lstStyle: path(c, 'p:txBody', 'a:lstStyle'),
          bodyPr: path(c, 'p:txBody', 'a:bodyPr'),
          xfrm: path(c, 'p:spPr', 'a:xfrm'),
        };
        // The first of each wins, as a search in document order would find it.
        if (p.idx !== undefined && !out.byIdx.has(p.idx)) out.byIdx.set(p.idx, p);
        if (!out.byType.has(p.type)) out.byType.set(p.type, p);
        const mt = masterType(p.type);
        if (!out.byMasterType.has(mt)) out.byMasterType.set(mt, p);
      } else if (c.name !== '#text') visit(c);
    }
  };
  visit(path(root, 'p:cSld', 'p:spTree'));
  return out;
}

/** The master placeholder type a layout or slide placeholder type falls back to. */
export function masterType(type: string): string {
  if (type === 'ctrTitle' || type === 'title') return 'title';
  if (type === 'dt' || type === 'ftr' || type === 'sldNum' || type === 'hdr') return type;
  return 'body';
}

export function findLayoutPh(
  l: Layout | undefined,
  ph: { type: string; idx?: string },
): Placeholder | undefined {
  if (!l) return undefined;
  return (
    (ph.idx !== undefined ? l.placeholders.byIdx.get(ph.idx) : undefined) ??
    l.placeholders.byType.get(ph.type)
  );
}

export function findMasterPh(m: Master | undefined, type: string): Placeholder | undefined {
  return m?.placeholders.byMasterType.get(masterType(type));
}

/** A list style's paragraph properties for a level: the level's own, then the list's default. */
function lvlPPr(list: XNode | undefined, lvl: number): XNode[] {
  if (!list) return [];
  const out: XNode[] = [];
  const own = child(list, `a:lvl${lvl + 1}pPr`);
  if (own) out.push(own);
  const dflt = child(list, 'a:defPPr');
  if (dflt) out.push(dflt);
  return out;
}

/**
 * The paragraph-property nodes that apply to a paragraph, nearest first: its own, the shape's list style,
 * the layout's and the master's placeholder, the master's text styles, the presentation's defaults.
 * Computed once per paragraph, for all of its runs.
 */
export function paraChain(part: PartCtx, shape: ShapeCtx, para: ParaCtx): XNode[] {
  if (para.chain) return para.chain;
  const { lvl, pPr } = para;
  const out: XNode[] = [];
  if (pPr) out.push(pPr);
  out.push(...lvlPPr(shape.lstStyle, lvl));
  const ph = shape.ph;
  if (ph && part.kind === 'slide') out.push(...lvlPPr(findLayoutPh(part.layout, ph)?.lstStyle, lvl));
  if (ph && part.kind !== 'master') out.push(...lvlPPr(findMasterPh(part.master, ph.type)?.lstStyle, lvl));
  const m = part.master;
  const mt = ph ? masterType(ph.type) : 'other';
  const tx = mt === 'title' ? m?.txStyles.title : mt === 'body' ? m?.txStyles.body : m?.txStyles.other;
  para.local = out.length;
  out.push(...lvlPPr(tx, lvl));
  out.push(...lvlPPr(part.defaultTextStyle, lvl));
  para.chain = out;
  return out;
}

/**
 * What a paragraph's runs inherit: for each property, the first value along the run-property defaults
 * (`a:defRPr`) of the paragraph chain. Computed once per paragraph; a run's own properties come first.
 */
export function inheritedOf(part: PartCtx, shape: ShapeCtx, para: ParaCtx): Inherited {
  if (para.inherited) return para.inherited;
  const defs: XNode[] = [];
  let fill: XNode | undefined;
  let localFill = false;
  paraChain(part, shape, para).forEach((n, i) => {
    const d = child(n, 'a:defRPr');
    if (!d) return;
    defs.push(d);
    if (fill) return;
    fill = firstChild(d, FILLS);
    localFill = i < (para.local ?? 0);
  });
  const first = (pick: (n: XNode) => string | undefined) => {
    for (const n of defs) {
      const v = pick(n);
      if (v !== undefined) return v;
    }
    return undefined;
  };
  para.inherited = {
    latin: first((n) => typeface(child(n, 'a:latin'))),
    ea: first((n) => typeface(child(n, 'a:ea'))),
    sz: first((n) => n.attrs.sz),
    spc: first((n) => n.attrs.spc),
    baseline: first((n) => n.attrs.baseline),
  };
  const ln = defs.map((n) => child(n, 'a:ln')).find((c) => c);
  if (ln) para.inherited.ln = ln;
  if (fill) {
    para.inherited.fill = fill;
    if (localFill) para.inherited.localFill = true;
  }
  return para.inherited;
}

export function resolveFace(face: string | undefined, theme: Theme | undefined): string | undefined {
  if (!face) return undefined;
  if (!face.startsWith('+')) return face;
  const t = theme;
  if (!t) return undefined;
  switch (face) {
    case '+mj-lt':
      return t.major.latin;
    case '+mn-lt':
      return t.minor.latin;
    case '+mj-ea':
      return t.major.ea;
    case '+mn-ea':
      return t.minor.ea;
    default:
      return undefined;
  }
}

export const FILLS = [
  'a:noFill',
  'a:solidFill',
  'a:gradFill',
  'a:blipFill',
  'a:pattFill',
  'a:grpFill',
] as const;

export function shapeCtx(sp: XNode, part: PartCtx): ShapeCtx {
  const phNode = path(sp, 'p:nvSpPr', 'p:nvPr', 'p:ph');
  const ctx: ShapeCtx = {};
  if (phNode) ctx.ph = { type: phNode.attrs.type ?? 'obj', idx: phNode.attrs.idx };
  const spPr = child(sp, 'p:spPr');
  const xfrm = child(spPr, 'a:xfrm');
  if (xfrm) ctx.xfrm = xfrm;
  const prst = child(spPr, 'a:prstGeom')?.attrs.prst;
  if (prst) ctx.prst = prst;
  // A shape's shadow falls on its text only when the shape itself is not filled.
  const filled =
    !child(spPr, 'a:noFill') &&
    (child(spPr, 'a:solidFill') ||
      child(spPr, 'a:gradFill') ||
      child(spPr, 'a:blipFill') ||
      child(spPr, 'a:pattFill') ||
      (num(path(sp, 'p:style', 'a:fillRef')?.attrs.idx) ?? 0) > 0);
  if (filled) return ctx;
  const effectLst = child(spPr, 'a:effectLst');
  if (effectLst) {
    const s = shadowOf(child(effectLst, 'a:outerShdw'), part, undefined);
    if (s) ctx.shadow = s;
    return ctx;
  }
  const ref = path(sp, 'p:style', 'a:effectRef');
  const idx = num(ref?.attrs.idx) ?? 0;
  const style = idx > 0 ? part.master?.theme.effects[idx - 1] : undefined;
  const s = shadowOf(path(style, 'a:effectLst', 'a:outerShdw'), part, ref);
  if (s) ctx.shadow = s;
  return ctx;
}
