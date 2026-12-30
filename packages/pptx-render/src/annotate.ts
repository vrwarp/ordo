import JSZip from 'jszip';
import {
  type Acc,
  type Annotation,
  type BodyStyle,
  EMU_PER_PT,
  type Layout,
  type Master,
  type ParaCtx,
  type ParaStyle,
  type PartCtx,
  type RunStyle,
  type ShapeCtx,
  type Theme,
} from './annotate/types.ts';
import { MAX_PART_BYTES, PART_RE, readText, relTarget } from './annotate/zip.ts';
import {
  applyColorOverrides,
  completeGroupTransforms,
  moveGroupOrigins,
  placeOrphanPlaceholders,
  repairContentTypes,
  repairStrict,
  topPlaceholders,
} from './annotate/repair.ts';
import {
  child,
  firstChild,
  num,
  parseXml,
  path,
  rootOf,
  startTags,
  type XNode,
} from '@ordo/pptx-scene/xml.ts';
import {
  findLayoutPh,
  findMasterPh,
  paraChain,
  placeholdersOf,
  readTheme,
  shapeCtx,
} from './annotate/inherit.ts';
import { encodeMarker, MAX_MARKED_RUNS } from './markers.ts';
import { previewSlides, shownOrder, slideOrder } from './annotate/order.ts';
import { backgroundFills, masterShapesHidden, themeBackgrounds } from './annotate/backgrounds.ts';
import {
  MAX_MEDIA_BYTES,
  pictureClips,
  renameMedia,
  stripColorProfiles,
  titleCharts,
} from './annotate/pictures.ts';
import {
  bodyStyle,
  BULLET_COLORS,
  bulletOf,
  EMU_INSET_LR,
  EMU_INSET_TB,
  hasText,
  paraStyle,
  runStyle,
} from './annotate/text.ts';
import { colorOf } from './annotate/color.ts';

/** Most paragraphs and text boxes described (a deck of a few KB can hold millions of empty ones). */
const MAX_PARAS = 1 << 16;
const MAX_BODIES = 1 << 15;
/** Most XML read in all, over every part (once for the text walk, once more for the passes after it). */
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
/**
 * Most `a:t` elements walked in a deck, empty ones included: each is styled before it is marked (or left
 * unmarked), and a few KB of deck can hold hundreds of thousands of empty runs.
 */
const MAX_TEXTS = 1 << 18;

/** Annotate a deck for pptx-preview: mark every text run and say how ordo styles it after rendering. */
export async function annotatePptx(
  input: Uint8Array,
  /** `signal` stops the work between parts (in the hub it runs on a worker thread, which is terminated). */
  opts: { signal?: AbortSignal } = {},
): Promise<Annotation> {
  const signal = opts.signal;
  signal?.throwIfAborted();
  const zip = await JSZip.loadAsync(input);
  const notes: string[] = [];
  /** A reader of XML parts that reads nothing more once `total` characters have been read. */
  const reader = (total: number) => {
    let budget = total;
    return async (name: string): Promise<string | undefined> => {
      signal?.throwIfAborted();
      if (!zip.file(name)) return undefined;
      if (budget <= 0) return undefined;
      const limit = Math.min(MAX_PART_BYTES, budget);
      const xml = await readText(zip, name, limit);
      if (xml === undefined) {
        notes.push(`${name}: larger than ${limit} bytes, not read`);
        // Out of budget: read nothing more. One oversized part is only skipped.
        if (limit < MAX_PART_BYTES) budget = 0;
      } else budget -= xml.length;
      return xml;
    };
  };
  const read = reader(MAX_TOTAL_BYTES);
  /** The passes after the text walk (picture shapes, chart titles, relationships) read on their own budget. */
  const readLater = reader(MAX_TOTAL_BYTES);
  /** The repairs before it (Strict OOXML, group transforms, placeholders) too. */
  const readRepair = reader(MAX_TOTAL_BYTES);
  // First, as everything after reads Transitional names and values.
  let changed = await repairStrict(zip, notes, readRepair);
  const parse = async (name: string): Promise<XNode | undefined> => {
    const xml = await read(name);
    if (xml === undefined) return undefined;
    try {
      return rootOf(parseXml(xml, name));
    } catch (e) {
      notes.push(`${name}: ${(e as Error).message}`);
      return undefined;
    }
  };

  const pres = await parse('ppt/presentation.xml');
  const sz = child(pres, 'p:sldSz');
  const slideWidthPt = (num(sz?.attrs.cx) ?? 9_144_000) / EMU_PER_PT;
  const slideHeightPt = (num(sz?.attrs.cy) ?? 6_858_000) / EMU_PER_PT;
  const defaultTextStyle = child(pres, 'p:defaultTextStyle');

  const themes = new Map<string, Theme>();
  const masters = new Map<string, Master>();
  const layouts = new Map<string, Layout>();

  const themeOf = async (p: string): Promise<Theme> => {
    let t = themes.get(p);
    if (!t) {
      t = readTheme(await parse(p));
      themes.set(p, t);
    }
    return t;
  };
  const masterOf = async (p: string): Promise<Master> => {
    let m = masters.get(p);
    if (!m) {
      const root = await parse(p);
      const themePath = await relTarget(zip, p, 'theme');
      const theme = themePath ? await themeOf(themePath) : readTheme(undefined);
      m = {
        path: p,
        theme,
        clrMap: child(root, 'p:clrMap')?.attrs ?? {},
        txStyles: {
          title: path(root, 'p:txStyles', 'p:titleStyle'),
          body: path(root, 'p:txStyles', 'p:bodyStyle'),
          other: path(root, 'p:txStyles', 'p:otherStyle'),
        },
        placeholders: placeholdersOf(root),
      };
      masters.set(p, m);
    }
    return m;
  };
  const layoutOf = async (p: string): Promise<Layout> => {
    let l = layouts.get(p);
    if (!l) {
      const root = await parse(p);
      const mp = await relTarget(zip, p, 'slideMaster');
      l = { path: p, master: mp ? await masterOf(mp) : undefined, placeholders: placeholdersOf(root) };
      layouts.set(p, l);
    }
    return l;
  };

  const runs: RunStyle[] = [];
  const paras: ParaStyle[] = [];
  const bodies: BodyStyle[] = [];
  const families = new Set<string>();
  if (await repairContentTypes(zip, notes)) changed = true;
  if (await applyColorOverrides(zip, notes)) changed = true;
  let full = false;
  /** Text tags walked so far, over every part. */
  let texts = 0;
  const names = Object.keys(zip.files)
    .filter((n) => PART_RE.test(n))
    .sort();
  /** What pptx-preview finds on each layout (see `topPlaceholders`). */
  const layoutTops = new Map<string, { idx: Set<string>; type: Set<string> }>();
  for (const name of names) {
    const xml = await readRepair(name);
    if (xml === undefined) continue;
    let fixed = xml.includes('<p:grpSpPr') ? completeGroupTransforms(xml) : xml;
    if (fixed !== xml) notes.push(`${name}: group transforms completed`);
    if (name.startsWith('ppt/slides/') && fixed.includes('<p:ph')) {
      const lp = await relTarget(zip, name, 'slideLayout');
      // Without a layout pptx-preview draws no placeholder at all; there is nothing to match.
      const layout = lp && zip.file(lp) ? await layoutOf(lp) : undefined;
      if (lp && layout) {
        let top = layoutTops.get(lp);
        if (!top) {
          top = topPlaceholders(await parse(lp));
          layoutTops.set(lp, top);
        }
        const r = placeOrphanPlaceholders(
          fixed,
          top,
          (ph) => findLayoutPh(layout, ph)?.xfrm ?? findMasterPh(layout.master, ph.type)?.xfrm,
          { cx: Math.round(slideWidthPt * EMU_PER_PT), cy: Math.round(slideHeightPt * EMU_PER_PT) },
        );
        if (r.placed || r.dropped)
          notes.push(`${name}: placeholders not on the layout: ${r.placed} placed, ${r.dropped} dropped`);
        fixed = r.xml;
      }
    }
    if (fixed !== xml) {
      zip.file(name, fixed);
      changed = true;
    }
  }
  for (const name of names) {
    if (full) break;
    const raw = await read(name);
    if (raw === undefined || !raw.includes('<a:t')) continue;
    let xml = raw;
    let tags = startTags(xml, 'a:t');
    if (texts + tags.length > MAX_TEXTS) {
      notes.push(`more than ${MAX_TEXTS} text elements; ${name} and the parts after it are left unmarked`);
      break;
    }
    texts += tags.length;
    let root: XNode | undefined;
    try {
      root = rootOf(parseXml(xml, name));
    } catch (e) {
      notes.push(`${name}: ${(e as Error).message}`);
      continue;
    }
    const moved = moveGroupOrigins(xml, root);
    if (moved !== xml) {
      xml = moved;
      tags = startTags(xml, 'a:t');
    }
    const ctx: PartCtx = { kind: 'slide', defaultTextStyle };
    if (name.startsWith('ppt/slideMasters/')) {
      ctx.kind = 'master';
      ctx.master = await masterOf(name);
    } else if (name.startsWith('ppt/slideLayouts/')) {
      ctx.kind = 'layout';
      ctx.layout = await layoutOf(name);
      ctx.master = ctx.layout.master;
    } else {
      const lp = await relTarget(zip, name, 'slideLayout');
      ctx.layout = lp ? await layoutOf(lp) : undefined;
      ctx.master = ctx.layout?.master;
    }
    // One entry per `a:t` in document order: the style of its run, or null outside a run.
    const acc: Acc = { styles: [], paras, bodies, limit: tags.length };
    walk(root, ctx, {}, undefined, undefined, acc);
    const styles = acc.styles;
    if (acc.over || tags.length !== styles.length) {
      const parsed = acc.over ? `more than ${tags.length}` : String(styles.length);
      notes.push(`${name}: ${tags.length} text tags but ${parsed} parsed; left unmarked`);
      continue;
    }
    let out = '';
    let last = 0;
    for (let i = 0; i < tags.length; i++) {
      const [start, end] = tags[i]!;
      const st = styles[i];
      // `<a:t/>`: an empty run, nothing to mark.
      if (!st || (end - 2 >= start + 4 && xml[end - 2] === '/')) continue;
      if (runs.length >= MAX_MARKED_RUNS) {
        notes.push(`more than ${MAX_MARKED_RUNS} runs; the rest are unmarked`);
        full = true;
        break;
      }
      out += xml.slice(last, end) + encodeMarker(runs.length);
      last = end;
      runs.push(st);
      if (st.latin) families.add(st.latin);
      if (st.ea) families.add(st.ea);
    }
    if (last > 0 || xml !== raw) {
      zip.file(name, out + xml.slice(last));
      changed = true;
    }
  }
  let drawn: string[] = [];
  let slideOrder: number[] = [];
  try {
    drawn = await previewSlides(zip);
    slideOrder = await shownOrder(zip, pres, drawn, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    notes.push(`slide order: ${(e as Error).message}`);
  }
  // Relationships first: they are small, and a renamed picture needs every one pointing to it rewritten.
  // Before the renames: the relationships it adds point to pictures that may be renamed.
  if (await themeBackgrounds(zip, notes, readLater)) changed = true;
  if (await renameMedia(zip, notes, readLater)) changed = true;
  const pictures = await pictureClips(drawn, readLater, notes);
  const backgrounds = await backgroundFills(zip, drawn, readLater, notes, slideWidthPt, slideHeightPt);
  const hiddenMasterShapes = await masterShapesHidden(zip, drawn, readLater);
  if (await stripColorProfiles(zip, notes, MAX_MEDIA_BYTES, signal)) changed = true;
  if (await titleCharts(zip, notes, readLater)) changed = true;
  signal?.throwIfAborted();
  const bytes = changed
    ? await zip.generateAsync({
        type: 'uint8array',
        compression: 'DEFLATE',
        compressionOptions: { level: 1 },
      })
    : input;
  return {
    bytes,
    runs,
    paras,
    bodies,
    pictures,
    backgrounds,
    hiddenMasterShapes,
    slideOrder,
    families: [...families].sort(),
    slideWidthPt,
    slideHeightPt,
    notes,
  };
}

/**
 * Walk a part in document order. Every `a:t` adds one entry to `styles`: the style of its run (`a:r` or
 * `a:fld`), or null when it is not in a run. The walk stops (`acc.over`) past `acc.limit` entries.
 */
function walk(
  n: XNode | undefined,
  part: PartCtx,
  shape: ShapeCtx,
  p: ParaCtx | undefined,
  rPr: XNode | null | undefined,
  acc: Acc,
): void {
  if (!n) return;
  for (const c of n.children) {
    if (acc.over) return;
    switch (c.name) {
      case '#text':
        break;
      case 'a:t': {
        if (acc.styles.length >= acc.limit) {
          acc.over = true;
          return;
        }
        if (rPr === undefined || !p) {
          acc.styles.push(null);
          break;
        }
        const st = runStyle(part, shape, p, rPr ?? undefined);
        if (p.index >= 0) st.p = p.index;
        if (shape.body !== undefined) st.b = shape.body;
        acc.styles.push(st);
        break;
      }
      case 'p:sp':
      case 'p:cxnSp': {
        const ctx = shapeCtx(c, part);
        if (shape.grouped) ctx.grouped = true;
        walk(c, part, ctx, undefined, undefined, acc);
        break;
      }
      case 'p:grpSp':
        walk(c, part, { grouped: true }, undefined, undefined, acc);
        break;
      case 'p:graphicFrame':
        walk(c, part, {}, undefined, undefined, acc);
        break;
      case 'p:txBody': {
        // A shape's text box: its margins come from its body properties (table cells have their own).
        const bodyPr = child(c, 'a:bodyPr');
        const inner: ShapeCtx = {
          ...shape,
          lstStyle: child(c, 'a:lstStyle') ?? shape.lstStyle,
          bodyPr,
          numbering: [],
        };
        if (acc.bodies.length < MAX_BODIES) {
          acc.bodies.push(bodyStyle(part, shape, bodyPr));
          inner.body = acc.bodies.length - 1;
        } else delete inner.body;
        walk(c, part, inner, undefined, undefined, acc);
        break;
      }
      case 'a:tc': {
        const tcPr = child(c, 'a:tcPr');
        const mar = (attr: string, dflt: number) =>
          Math.max(0, Math.min(4000, (num(tcPr?.attrs[attr]) ?? dflt) / EMU_PER_PT));
        const cell: [number, number, number, number] = [
          mar('marL', EMU_INSET_LR),
          mar('marT', EMU_INSET_TB),
          mar('marR', EMU_INSET_LR),
          mar('marB', EMU_INSET_TB),
        ];
        walk(c, part, { ...shape, cell }, undefined, undefined, acc);
        break;
      }
      case 'a:txBody':
        walk(
          c,
          part,
          { ...shape, lstStyle: child(c, 'a:lstStyle') ?? shape.lstStyle, numbering: [] },
          undefined,
          undefined,
          acc,
        );
        break;
      case 'a:p': {
        const pPr = child(c, 'a:pPr');
        const para: ParaCtx = { lvl: Math.max(0, Math.min(8, num(pPr?.attrs.lvl) ?? 0)), pPr, index: -1 };
        if (acc.paras.length < MAX_PARAS) {
          const ps = paraStyle(part, shape, para);
          const chain = paraChain(part, shape, para);
          const bullet = bulletOf(chain, para.lvl, hasText(c), shape.numbering);
          if (bullet && !('none' in bullet)) {
            const clr = chain.map((n) => firstChild(n, BULLET_COLORS)).find((x) => x);
            const color = clr?.name === 'a:buClr' ? colorOf(clr, part) : undefined;
            if (color) bullet.color = color;
          }
          if (bullet) ps.bullet = bullet;
          const pt = (attr: string) => {
            const v = num(chain.map((n) => n.attrs[attr]).find((x) => x !== undefined));
            return v === undefined ? undefined : Math.max(-4000, Math.min(4000, v / EMU_PER_PT));
          };
          const marL = pt('marL');
          const indent = pt('indent');
          if (marL) ps.marL = marL;
          if (indent) ps.indent = indent;
          if (shape.cell) ps.cell = shape.cell;
          ps.end = runStyle(part, shape, para, child(c, 'a:endParaRPr'));
          delete ps.end.shadows;
          delete ps.end.gradient;
          delete ps.end.color;
          delete ps.end.hollow;
          acc.paras.push(ps);
          para.index = acc.paras.length - 1;
        }
        // A box whose paragraphs are not all described gets none: the page then matches by markers only.
        const box = shape.body !== undefined ? acc.bodies[shape.body] : undefined;
        if (box) {
          if (para.index >= 0) box.paras.push(para.index);
          else box.paras.length = 0;
        }
        walk(c, part, shape, para, undefined, acc);
        break;
      }
      case 'a:r':
      case 'a:fld':
        walk(c, part, shape, p, child(c, 'a:rPr') ?? null, acc);
        break;
      default:
        walk(c, part, shape, p, rPr, acc);
    }
  }
}
