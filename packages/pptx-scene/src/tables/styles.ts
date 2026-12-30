import { child, textOf, type XNode } from '../xml.ts';
import type { SlideCtx } from '../context.ts';
import { predefinedTableStyle } from '../tablestyles.ts';
import { type Anchor, clamp } from './units.ts';
import type { Fill } from '../ir.ts';
import { colorIn, readFill, styleFill } from '../color.ts';
import type { Rgba as OrdoRgba } from '@ordo/domain';
import { typefaceName } from '../theme.ts';

/*
 * A table's style: the deck's or a built-in one, the parts of it that apply to a cell, their fills and text.
 */

/** `a:tblStyle` elements of `ppt/tableStyles.xml` indexed. */
const MAX_STYLE_SCAN = 1_000;

/** The `a:tblStyle` elements of a `ppt/tableStyles.xml` by id (upper case), indexed once per deck. */
const styleLists = new WeakMap<XNode, Map<string, XNode>>();

/**
 * The table's style: inline, else by id from the deck's style list, else a built-in one. A table that names
 * none has none: LibreOffice 24.2 leaves its cells unfilled whatever `a:tblStyleLst def` says (probed with the
 * default named and undefined, and defined in the list; the worship deck "Depression" draws white text on
 * black cells that the default would fill light blue).
 */
export function tableStyleOf(ctx: SlideCtx, tblPr: XNode | undefined): XNode | undefined {
  const inline = child(tblPr, 'a:tableStyle');
  if (inline) return inline;
  const id = textOf(child(tblPr, 'a:tableStyleId')).trim().slice(0, 64).toUpperCase();
  if (!id) return undefined;
  return deckStyles(ctx)?.get(id) ?? predefinedTableStyle(id);
}

function deckStyles(ctx: SlideCtx): Map<string, XNode> | undefined {
  const rel = ctx.pkg.relOfType(ctx.deck.presentationPart, 'tableStyles');
  if (!rel || rel.external) return undefined;
  let root: XNode | undefined;
  try {
    root = ctx.pkg.xml(rel.target);
  } catch {
    return undefined; // a style list that cannot be read is no list: built-in styles still apply
  }
  if (!root) return undefined;
  let byId = styleLists.get(root);
  if (byId) return byId;
  byId = new Map();
  const list = root.children;
  for (let i = 0; i < list.length && i < MAX_STYLE_SCAN; i++) {
    const s = list[i]!;
    const id = s.name === 'a:tblStyle' ? s.attrs.styleId?.trim().slice(0, 64).toUpperCase() : undefined;
    if (id && !byId.has(id)) byId.set(id, s);
  }
  styleLists.set(root, byId);
  return byId;
}

type Flags = Record<'firstRow' | 'lastRow' | 'firstCol' | 'lastCol' | 'bandRow' | 'bandCol', boolean>;

/** The style parts of a cell in the order they apply (`CT_TableStyle` order: later ones override). */
export function partsOf(a: Anchor, M: number, N: number, f: Flags): string[] {
  const top = a.row === 0;
  const bottom = a.row + a.rows === M;
  const left = a.col === 0;
  const right = a.col + a.cols === N;
  const headRow = (f.firstRow && top) || (f.lastRow && bottom);
  const headCol = (f.firstCol && left) || (f.lastCol && right);
  const out = ['wholeTbl'];
  if (f.bandRow && !headRow) out.push((a.row - (f.firstRow ? 1 : 0)) % 2 === 0 ? 'band1H' : 'band2H');
  if (f.bandCol && !headRow && !headCol)
    out.push((a.col - (f.firstCol ? 1 : 0)) % 2 === 0 ? 'band1V' : 'band2V');
  if (f.lastCol && right) out.push('lastCol');
  if (f.firstCol && left) out.push('firstCol');
  if (f.lastRow && bottom) out.push('lastRow');
  if (f.firstRow && top) out.push('firstRow');
  if (f.lastRow && f.lastCol && bottom && right) out.push('seCell');
  if (f.lastRow && f.firstCol && bottom && left) out.push('swCell');
  if (f.firstRow && f.lastCol && top && right) out.push('neCell');
  if (f.firstRow && f.firstCol && top && left) out.push('nwCell');
  return out;
}

/** Each part's region [row0, row1) × [col0, col1), in the order the parts apply. */
export function partRegions(M: number, N: number, f: Flags): [string, number, number, number, number][] {
  const out: [string, number, number, number, number][] = [['wholeTbl', 0, M, 0, N]];
  const r0 = f.firstRow ? 1 : 0;
  const r1 = M - (f.lastRow ? 1 : 0);
  const c0 = f.firstCol ? 1 : 0;
  const c1 = N - (f.lastCol ? 1 : 0);
  if (f.bandRow) for (let r = r0; r < r1; r++) out.push([(r - r0) % 2 ? 'band2H' : 'band1H', r, r + 1, 0, N]);
  if (f.bandCol)
    for (let c = c0; c < c1; c++) out.push([(c - c0) % 2 ? 'band2V' : 'band1V', r0, r1, c, c + 1]);
  if (f.lastCol) out.push(['lastCol', 0, M, N - 1, N]);
  if (f.firstCol) out.push(['firstCol', 0, M, 0, 1]);
  if (f.lastRow) out.push(['lastRow', M - 1, M, 0, N]);
  if (f.firstRow) out.push(['firstRow', 0, 1, 0, N]);
  if (f.lastRow && f.lastCol) out.push(['seCell', M - 1, M, N - 1, N]);
  if (f.lastRow && f.firstCol) out.push(['swCell', M - 1, M, 0, 1]);
  if (f.firstRow && f.lastCol) out.push(['neCell', 0, 1, N - 1, N]);
  if (f.firstRow && f.firstCol) out.push(['nwCell', 0, 1, 0, 1]);
  return out;
}

/** A part's cell fill: `a:tcStyle/a:fill`, else its `a:fillRef` into the theme; undefined when it sets none. */
export function partFill(ctx: SlideCtx, p: XNode | undefined): Fill | undefined {
  const st = child(p, 'a:tcStyle');
  if (!st) return undefined;
  const fill = child(st, 'a:fill');
  if (fill) return readFill(fill, ctx.color);
  const ref = child(st, 'a:fillRef');
  return ref ? styleFill(ctx.theme, ref, ctx.color) : undefined;
}

export function styleBackground(ctx: SlideCtx, bg: XNode | undefined): Fill | undefined {
  const fill = child(bg, 'a:fill');
  if (fill) return readFill(fill, ctx.color);
  const ref = child(bg, 'a:fillRef');
  return ref ? styleFill(ctx.theme, ref, ctx.color) : undefined;
}

/**
 * The cell's text style from its parts (`a:tcTxStyle`), as an `a:pPr` whose `a:defRPr` the text chain reads
 * (`readTextBody`'s `styled`): bold, italic, colour and typefaces, each from the last part that sets it.
 */
export function textStyleOf(ctx: SlideCtx, parts: (XNode | undefined)[]): XNode | undefined {
  let bold: boolean | undefined;
  let italic: boolean | undefined;
  let color: OrdoRgba | undefined;
  const faces: Partial<Record<'latin' | 'ea' | 'cs', string>> = {};
  for (const p of parts) {
    const tx = child(p, 'a:tcTxStyle');
    if (!tx) continue;
    if (tx.attrs.b === 'on') bold = true;
    else if (tx.attrs.b === 'off') bold = false;
    if (tx.attrs.i === 'on') italic = true;
    else if (tx.attrs.i === 'off') italic = false;
    const ref = child(tx, 'a:fontRef');
    color = colorIn(tx, ctx.color) ?? colorIn(ref, ctx.color) ?? color;
    const set = ref?.attrs.idx === 'major' ? 'mj' : ref?.attrs.idx === 'minor' ? 'mn' : undefined;
    if (set) {
      faces.latin = `+${set}-lt`;
      faces.ea = `+${set}-ea`;
      faces.cs = `+${set}-cs`;
    }
    const font = child(tx, 'a:font');
    for (const k of ['latin', 'ea', 'cs'] as const) {
      const t = typefaceName(child(font, `a:${k}`)?.attrs.typeface);
      if (t) faces[k] = t;
    }
  }
  const attrs: Record<string, string> = {};
  if (bold !== undefined) attrs.b = bold ? '1' : '0';
  if (italic !== undefined) attrs.i = italic ? '1' : '0';
  const kids: XNode[] = [];
  if (color) kids.push(el('a:solidFill', {}, [el('a:srgbClr', { val: hex(color) }, alphaOf(color))]));
  for (const k of ['latin', 'ea', 'cs'] as const)
    if (faces[k]) kids.push(el(`a:${k}`, { typeface: faces[k]! }));
  if (!kids.length && !Object.keys(attrs).length) return undefined;
  return el('a:pPr', {}, [el('a:defRPr', attrs, kids)]);
}

export function el(name: string, attrs: Record<string, string>, children: XNode[] = []): XNode {
  return { name, attrs: Object.assign(Object.create(null), attrs), children, text: '' };
}

function hex(c: { r: number; g: number; b: number }): string {
  const h = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `${h(c.r)}${h(c.g)}${h(c.b)}`;
}

function alphaOf(c: { a: number }): XNode[] {
  return c.a < 1 ? [el('a:alpha', { val: String(Math.round(clamp(c.a, 0, 1) * 100_000)) })] : [];
}
